import { readFileSync } from "node:fs";
import path from "node:path";
import {
  computeMapInsets,
  MAP_INSET_MARGIN,
  measureMapInsets,
  MIN_SAFE_RATIO,
  PANEL_LAYOUT,
  planMapInsets,
  safeWidthRatio,
  shouldStartPopupCollapsed,
} from "./mapInsets";

const rect = (left, top, width, height) => ({
  left,
  top,
  width,
  height,
  right: left + width,
  bottom: top + height,
});
const SCREEN = rect(0, 0, 1440, 900);
const m = MAP_INSET_MARGIN;

describe("computeMapInsets", () => {
  it("패널 쪽 방향별로 화면 가장자리부터 패널 끝까지를 여백으로 잡는다 (가장 큰 값 + margin)", () => {
    const insets = computeMapInsets(SCREEN, [
      { side: "top", rect: rect(16, 16, 1408, 64) }, // 헤더
      { side: "left", rect: rect(16, 96, 668, 420) }, // 동선 카드 + 장소 팝업
      { side: "right", rect: rect(1250, 96, 174, 96) }, // 지도 종류·모두 접기
      { side: "right", rect: rect(1380, 548, 44, 88) }, // 확대·축소
      { side: "bottom", rect: rect(0, 652, 1440, 248) }, // 타임라인
    ]);
    expect(insets).toEqual({ top: 80 + m, left: 684 + m, right: 190 + m, bottom: 248 + m });
  });

  it("패널을 접으면 여백도 줄고, 크기가 0 인 요소는 무시한다", () => {
    const open = computeMapInsets(SCREEN, [{ side: "left", rect: rect(16, 96, 668, 420) }]);
    const collapsed = computeMapInsets(SCREEN, [{ side: "left", rect: rect(16, 96, 320, 48) }]);
    expect(collapsed.left).toBeLessThan(open.left);
    expect(collapsed.left).toBe(336 + m);
    expect(computeMapInsets(SCREEN, [{ side: "left", rect: rect(0, 0, 0, 0) }]).left).toBe(m);
  });
});

describe("measureMapInsets", () => {
  it("data-map-inset 요소의 실제 크기를 잰다", () => {
    const screen = document.createElement("div");
    screen.innerHTML = `<header data-map-inset="top"></header><div data-map-inset="left"></div>`;
    screen.getBoundingClientRect = () => SCREEN;
    screen.querySelector("header").getBoundingClientRect = () => rect(16, 16, 1408, 64);
    screen.querySelector("div").getBoundingClientRect = () => rect(16, 96, 360, 300);
    expect(measureMapInsets(screen)).toEqual({ top: 80 + m, left: 376 + m, right: m, bottom: m });
    expect(measureMapInsets(null)).toEqual({ top: m, left: m, right: m, bottom: m });
  });
});

// 세 기준 폭에서 패널 실측값(헤더 64, 오른쪽 위 컨트롤 174×96, 확대·축소 44×88, 타임라인 248)
function panels(width, { cardWidth = 360, cardHeight = 300, popup = true } = {}) {
  const leftWidth = cardWidth + (popup ? 16 + 292 : 0);
  return {
    screen: rect(0, 0, width, 900),
    card: rect(16, 96, cardWidth, cardHeight),
    obstacles: [
      { side: "top", rect: rect(16, 16, width - 32, 64) },
      { side: "top", rect: rect(width - 190, 96, 174, 96) },
      { side: "right", rect: rect(width - 60, 548, 44, 88) },
      { side: "bottom", rect: rect(0, 652, width, 248) },
      { side: "left", rect: rect(16, 96, leftWidth, 420) },
    ],
  };
}

describe("좁은 화면 (1024 / 1280 / 1440)", () => {
  it.each([
    [1024, true],
    [1280, true],
    [1440, false],
  ])("창 폭 %ipx: 장소 팝업 접힌 상태로 시작 = %s", (width, collapsed) => {
    expect(shouldStartPopupCollapsed(width)).toBe(collapsed);
  });

  it.each([1024, 1280])("%ipx 에서 팝업이 접혀 있으면 카드 옆(왼쪽 여백)으로 충분하다", (width) => {
    const { screen, obstacles, card } = panels(width, { popup: false });
    const { insets, mode } = planMapInsets(screen, obstacles, card);
    expect(mode).toBe("side");
    expect(insets).toEqual({ top: 192 + m, right: 60 + m, bottom: 248 + m, left: 376 + m });
    expect(safeWidthRatio(width, insets)).toBeGreaterThanOrEqual(MIN_SAFE_RATIO);
  });

  it("1440px 에서는 카드 + 팝업이 펼쳐져 있어도 카드 옆에 동선을 둔다", () => {
    const { screen, obstacles, card } = panels(1440);
    const { insets, mode } = planMapInsets(screen, obstacles, card);
    expect(mode).toBe("side");
    expect(insets.left).toBe(684 + m);
    expect(safeWidthRatio(1440, insets)).toBeGreaterThanOrEqual(MIN_SAFE_RATIO);
  });

  it.each([1024, 1280])(
    "%ipx 에서 팝업까지 펼치면 왼쪽 여백 대신 동선 카드 아래로 위쪽 여백을 준다",
    (width) => {
      const { screen, obstacles, card } = panels(width);
      const { insets, mode } = planMapInsets(screen, obstacles, card);
      expect(mode).toBe("below");
      expect(insets).toEqual({ top: 396 + m, right: 60 + m, bottom: 248 + m, left: m });
    },
  );

  it("카드를 접으면(한 줄) 아래 여백 모드에서도 위쪽 여백이 줄어든다", () => {
    const { screen, obstacles, card } = panels(1024, { cardWidth: 320, cardHeight: 48 });
    const { insets, mode } = planMapInsets(screen, obstacles, card);
    expect(mode).toBe("below");
    expect(insets.top).toBe(192 + m); // 카드(144)보다 오른쪽 위 컨트롤(192)이 더 아래
  });

  it("PANEL_LAYOUT 은 CSS 의 패널 폭과 같다", () => {
    const read = (file) =>
      // eslint-disable-next-line no-undef -- Jest(CommonJS) 에서 제공
      readFileSync(path.join(__dirname, "components", file), "utf8");
    expect(read("RouteSummaryCard.module.css")).toContain(`width: ${PANEL_LAYOUT.cardWidth}px;`);
    expect(read("PlacePopup.module.css")).toContain(`width: ${PANEL_LAYOUT.popupWidth}px;`);
    expect(read("ItineraryMap.module.css")).toContain(`width: ${PANEL_LAYOUT.zoomWidth}px;`);
  });
});
