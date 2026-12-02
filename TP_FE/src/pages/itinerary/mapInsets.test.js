import { computeMapInsets, MAP_INSET_MARGIN, measureMapInsets } from "./mapInsets";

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
