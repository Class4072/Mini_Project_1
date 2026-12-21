import { fireEvent, within } from "@testing-library/react";
import { createMap, MIN_FIT_LEVEL } from "./createMap";
import { ROUTE_LINE_COLOR, Z_INDEX } from "./routeOverlays";

// 카카오 SDK 대신 쓰는 가짜 window.kakao. 만든 오버레이·선을 기록해 검사한다.
function installFakeKakao() {
  const created = { overlays: [], polylines: [], controls: [], listeners: [], maps: [] };
  class LatLng {
    constructor(lat, lng) {
      this.lat = lat;
      this.lng = lng;
    }
    getLat() {
      return this.lat;
    }
    getLng() {
      return this.lng;
    }
  }
  class Drawn {
    constructor(options) {
      Object.assign(this, options);
    }
    setMap(map) {
      this.map = map;
    }
  }
  class CustomOverlay extends Drawn {
    constructor(options) {
      super(options);
      created.overlays.push(this);
      document.body.append(options.content);
    }
    setMap(map) {
      super.setMap(map);
      if (!map) this.content.remove();
    }
  }
  class Polyline extends Drawn {
    constructor(options) {
      super(options);
      created.polylines.push(this);
    }
  }
  class Point {
    constructor(x, y) {
      this.x = x;
      this.y = y;
    }
  }
  class LatLngBounds {
    points = [];
    extend(point) {
      this.points.push(point);
    }
  }
  class Map {
    level = 8;
    constructor(container, options) {
      this.level = options.level;
      this.center = options.center;
      this.setBounds = jest.fn();
      this.setMapTypeId = jest.fn();
      this.panTo = jest.fn();
      this.relayout = jest.fn();
      this.setDraggable = jest.fn();
      this.setZoomable = jest.fn();
      this.options = options;
      created.maps.push(this);
    }
    // 간단한 선형 투영: 확대 수준이 1 줄면 2배 커진다. 지도 가운데가 (400, 300).
    getProjection() {
      const scale = 2000 / 2 ** (this.level - 5);
      const center = this.center;
      return {
        containerPointFromCoords: (latLng) =>
          new Point(
            400 + (latLng.getLng() - center.getLng()) * scale,
            300 - (latLng.getLat() - center.getLat()) * scale,
          ),
        coordsFromContainerPoint: (point) =>
          new LatLng(
            center.getLat() - (point.y - 300) / scale,
            center.getLng() + (point.x - 400) / scale,
          ),
      };
    }
    addControl(control) {
      created.controls.push(control);
    }
    getLevel() {
      return this.level;
    }
    setLevel(level) {
      this.level = level;
    }
    setCenter(center) {
      this.center = center;
    }
    getCenter() {
      return this.center;
    }
  }
  window.kakao = {
    maps: {
      Map,
      LatLng,
      LatLngBounds,
      CustomOverlay,
      Polyline,
      Point,
      ZoomControl: class {},
      ControlPosition: { BOTTOMRIGHT: "BR" },
      MapTypeId: { ROADMAP: "ROADMAP", HYBRID: "HYBRID" },
      event: {
        addListener: jest.fn((target, type, handler) =>
          created.listeners.push({ target, type, handler }),
        ),
        removeListener: jest.fn((target, type, handler) => {
          created.listeners = created.listeners.filter((l) => l.handler !== handler);
        }),
      },
    },
  };
  return created;
}

const STOPS = [
  {
    step: 1,
    name: "성산일출봉",
    lat: 33.45,
    lng: 126.94,
    timeLabel: "09:00 – 10:30",
    nextMoveLabel: "6분",
  },
  {
    step: 2,
    name: "광치기해변",
    lat: 33.45,
    lng: 126.92,
    timeLabel: "10:40 – 11:20",
    nextMoveLabel: null,
  },
  {
    step: 3,
    name: "비자림",
    lat: 33.49,
    lng: 126.81,
    timeLabel: "14:00 – 15:30",
    nextMoveLabel: null,
  },
];

const page = () => within(document.body);
const labelOf = (step) => document.querySelector(`[data-route-label="${step}"]`);
const chipOf = (step) => document.querySelector(`[data-route-chip="${step}"]`);
const isShown = (el) => el.style.display !== "none";

describe("createMap 동선 표시", () => {
  let created;
  let handle;
  const center = { lat: 33.4, lng: 126.5 };

  beforeEach(() => {
    document.body.innerHTML = "";
    created = installFakeKakao();
    handle = createMap(document.createElement("div"), { center, level: 10, zoomControl: false });
  });

  afterEach(() => {
    delete window.kakao;
  });

  it("zoomControl: false 면 카카오 기본 확대·축소 컨트롤을 붙이지 않는다", () => {
    expect(created.controls).toHaveLength(0);
    createMap(document.createElement("div"), { center, level: 10 });
    expect(created.controls).toHaveLength(1);
  });

  it("번호 마커·이름표, 순서대로 잇는 선, moveToNext 가 있는 구간에만 칩을 그린다", () => {
    handle.setRoute({ stops: STOPS, selectedStep: 1 });

    expect(page().getByRole("button", { name: "1번 성산일출봉" })).toHaveTextContent("1");
    expect(page().getByRole("button", { name: "3번 비자림" })).toBeInTheDocument();
    expect(page().getByText("비자림")).toBeInTheDocument();

    // 흰 테두리 + 색 선, 경로는 응답 좌표 순서
    expect(created.polylines).toHaveLength(2);
    const line = created.polylines.find((p) => p.strokeColor === ROUTE_LINE_COLOR);
    expect(line.path.map((p) => [p.lat, p.lng])).toEqual(STOPS.map((s) => [s.lat, s.lng]));

    const chips = document.querySelectorAll("[data-route-chip]");
    expect([...chips].map((c) => c.textContent)).toEqual(["6분"]);
    const chipOverlay = created.overlays.find((o) => o.content === chips[0]);
    expect(chipOverlay.position.lat).toBeCloseTo(33.45);
    expect(chipOverlay.position.lng).toBeCloseTo(126.93);
  });

  it("겹치는 순서는 선택 마커 > 마커 > 이름표 > 칩", () => {
    handle.setRoute({ stops: STOPS, selectedStep: 2 });
    const zOf = (el) =>
      created.overlays.find((o) => o.content === el || o.content.contains(el)).zIndex;
    const selectedMarker = zOf(page().getByRole("button", { name: "2번 광치기해변" }));
    const marker = zOf(page().getByRole("button", { name: "1번 성산일출봉" }));
    const label = zOf(labelOf(1));
    const chip = zOf(chipOf(1));
    expect(selectedMarker).toBe(Z_INDEX.selectedMarker);
    expect(selectedMarker).toBeGreaterThan(marker);
    expect(marker).toBeGreaterThan(label);
    expect(label).toBeGreaterThan(chip);
    expect(zOf(labelOf(2))).toBeLessThan(marker);
  });

  describe("화면 좌표 기준 겹침 처리", () => {
    it("가까운 두 마커의 이름표가 겹치면 선택 마커 이름표만 남긴다", () => {
      // level 10 에서 1·2번은 화면상 1px 남짓 떨어져 있다
      handle.setRoute({ stops: STOPS, selectedStep: 2 });
      expect(isShown(labelOf(2))).toBe(true);
      expect(isShown(labelOf(1))).toBe(false);

      handle.setRoute({ stops: STOPS, selectedStep: 1 });
      expect(isShown(labelOf(1))).toBe(true);
      expect(isShown(labelOf(2))).toBe(false);
    });

    it("화면상 두 마커 사이가 짧으면 칩을 숨기고, 확대해서 멀어지면(zoom_changed) 다시 보인다", () => {
      handle.setRoute({ stops: STOPS, selectedStep: 3 });
      expect(isShown(chipOf(1))).toBe(false);

      const map = created.overlays[0].map;
      map.setLevel(3);
      created.listeners.filter((l) => l.type === "zoom_changed").forEach((l) => l.handler());
      expect(isShown(chipOf(1))).toBe(true);
      expect(isShown(labelOf(1))).toBe(true);
      expect(isShown(labelOf(2))).toBe(true);

      map.setLevel(10);
      created.listeners.filter((l) => l.type === "zoom_changed").forEach((l) => l.handler());
      expect(isShown(chipOf(1))).toBe(false);
    });

    it("펼치기 버튼이 된 마커의 이름표는 겹쳐도 남긴다", () => {
      handle.setRoute({ stops: STOPS, selectedStep: 2, expandableStep: 2 });
      expect(isShown(labelOf(2))).toBe(true);
      expect(page().getByRole("button", { name: "광치기해변 장소 정보 펼치기" })).toBeVisible();
    });
  });

  it("선택 마커는 aria-pressed 와 더 높은 zIndex 로 강조한다", () => {
    handle.setRoute({ stops: STOPS, selectedStep: 2 });
    const selected = page().getByRole("button", { name: "2번 광치기해변" });
    expect(selected).toHaveAttribute("aria-pressed", "true");
    expect(page().getByRole("button", { name: "1번 성산일출봉" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    const overlayOf = (el) => created.overlays.find((o) => o.content.contains(el));
    expect(overlayOf(selected).zIndex).toBeGreaterThan(
      overlayOf(page().getByRole("button", { name: "1번 성산일출봉" })).zIndex,
    );
  });

  it("마커를 누르면 onMarkerClick(step), 펼치기 버튼을 누르면 onExpand(step)", () => {
    const onMarkerClick = jest.fn();
    const onExpand = jest.fn();
    handle.setRoute({ stops: STOPS, selectedStep: 3, expandableStep: 3, onMarkerClick, onExpand });

    fireEvent.click(page().getByRole("button", { name: "2번 광치기해변" }));
    expect(onMarkerClick).toHaveBeenCalledWith(2);

    const expand = page().getByRole("button", { name: "비자림 장소 정보 펼치기" });
    expect(expand).toHaveTextContent("비자림14:00 – 15:30");
    expect(expand).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(expand);
    expect(onExpand).toHaveBeenCalledWith(3);
    // 펼치기 버튼이 된 장소는 일반 이름표를 그리지 않는다
    expect(page().getAllByText("비자림")).toHaveLength(1);
  });

  it("readOnly 면 마커를 버튼이 아닌 표시용으로 그리고 클릭을 받지 않는다 (공유 화면)", () => {
    const onMarkerClick = jest.fn();
    handle.setRoute({ stops: STOPS, selectedStep: null, onMarkerClick, readOnly: true });

    expect(page().queryByRole("button", { name: /번 / })).not.toBeInTheDocument();
    const marker = page().getByRole("img", { name: "2번 광치기해변" });
    expect(marker).toHaveTextContent("2");
    expect(marker.className).toContain("markerReadOnly");
    const overlay = created.overlays.find((o) => o.content === marker);
    expect(overlay.clickable).toBe(false);
    fireEvent.click(marker);
    expect(onMarkerClick).not.toHaveBeenCalled();
  });

  it("readOnly 가 아니면 마커 오버레이는 클릭을 받는다 (일정 편집 화면)", () => {
    handle.setRoute({ stops: STOPS, selectedStep: 1 });
    const marker = page().getByRole("button", { name: "2번 광치기해변" });
    expect(marker.className).not.toContain("markerReadOnly");
    expect(created.overlays.find((o) => o.content === marker).clickable).toBe(true);
  });

  it("다시 그리면 이전 오버레이·선을 지운다", () => {
    handle.setRoute({ stops: STOPS, selectedStep: 1 });
    const first = [...created.overlays, ...created.polylines];
    handle.setRoute({ stops: STOPS.slice(0, 1), selectedStep: 1 });
    expect(first.every((o) => o.map === null)).toBe(true);
    expect(page().getAllByRole("button")).toHaveLength(1);
  });

  it("fitRoute 는 모든 장소가 들어가는 범위로 맞추고 여백을 넘긴다", () => {
    handle.setRoute({ stops: STOPS, selectedStep: 1 });
    handle.fitRoute({ top: 100, right: 20, bottom: 260, left: 390 });
    const map = created.overlays[0].map;
    const [bounds, ...padding] = map.setBounds.mock.calls[0];
    expect(bounds.points).toHaveLength(3);
    expect(padding).toEqual([100, 20, 260, 390]);
  });

  it("장소가 하나면 그 장소를 가운데로, 없으면 범위를 바꾸지 않는다", () => {
    handle.setRoute({ stops: STOPS.slice(2), selectedStep: 3 });
    const map = created.overlays[0].map;
    handle.fitRoute();
    expect(map.getCenter()).toMatchObject({ lat: 33.49, lng: 126.81 });
    expect(map.setBounds).not.toHaveBeenCalled();

    handle.clearRoute();
    handle.fitRoute();
    expect(map.setBounds).not.toHaveBeenCalled();
  });

  it("relayout 은 카카오 map.relayout 을 부른다 (창 크기 변경)", () => {
    handle.setRoute({ stops: STOPS, selectedStep: 1 });
    handle.relayout();
    expect(created.overlays[0].map.relayout).toHaveBeenCalledTimes(1);
  });

  describe("지도 영역 마우스 처리 (드래그 보호)", () => {
    it("마커·펼치기 버튼의 mousedown 은 preventDefault 하지 않는다 (지도 드래그가 mousedown 에서 시작)", () => {
      handle.setRoute({ stops: STOPS, selectedStep: 1, expandableStep: 1 });
      expect(fireEvent.mouseDown(page().getByRole("button", { name: "2번 광치기해변" }))).toBe(
        true,
      );
      const expand = page().getByRole("button", { name: "성산일출봉 장소 정보 펼치기" });
      expect(fireEvent.mouseDown(expand)).toBe(true);
    });

    it("마우스 클릭이면 클릭 처리 뒤 포커스를 풀고, 키보드(Enter·Space) 클릭이면 포커스를 그대로 둔다", () => {
      const onMarkerClick = jest.fn();
      handle.setRoute({ stops: STOPS, selectedStep: 1, onMarkerClick });
      const marker = page().getByRole("button", { name: "2번 광치기해변" });

      marker.focus();
      fireEvent.click(marker, { detail: 1 }); // 마우스
      expect(onMarkerClick).toHaveBeenLastCalledWith(2);
      expect(marker).not.toHaveFocus();

      marker.focus();
      fireEvent.click(marker, { detail: 0 }); // 키보드 Enter·Space 가 만드는 click
      expect(onMarkerClick).toHaveBeenCalledTimes(2);
      expect(marker).toHaveFocus();
    });

    it("지도를 드래그 불가로 만들지 않는다 (draggable/zoomable 옵션·setDraggable 호출 없음)", () => {
      const map = created.maps[0];
      expect(map.options).not.toHaveProperty("draggable");
      expect(map.options).not.toHaveProperty("scrollwheel");
      handle.setRoute({ stops: STOPS, selectedStep: 1 });
      handle.fitRoute();
      handle.panIntoView(1, {});
      expect(map.setDraggable).not.toHaveBeenCalled();
      expect(map.setZoomable).not.toHaveBeenCalled();
    });
  });

  describe("사용자가 지도를 직접 움직였는지 (hasUserMoved)", () => {
    const fire = (type) =>
      created.listeners.filter((l) => l.type === type).forEach((l) => l.handler());

    it("드래그·휠·확대/축소 버튼이면 true, 범위 맞춤(fitRoute·setView)을 하면 다시 false", () => {
      handle.setRoute({ stops: STOPS, selectedStep: 1 });
      expect(handle.hasUserMoved()).toBe(false);
      fire("dragstart");
      expect(handle.hasUserMoved()).toBe(true);
      handle.fitRoute();
      expect(handle.hasUserMoved()).toBe(false);

      handle.zoomIn();
      expect(handle.hasUserMoved()).toBe(true);
      handle.setView({ center, level: 9 });
      expect(handle.hasUserMoved()).toBe(false);
    });

    it("휠은 지도 컨테이너의 wheel 이벤트로 알아채고, 기본 동작을 막지 않는다", () => {
      const container = document.createElement("div");
      const own = createMap(container, { center, level: 10, zoomControl: false });
      expect(fireEvent.wheel(container, { deltaY: -100 })).toBe(true);
      expect(own.hasUserMoved()).toBe(true);
      own.destroy();
      own.setView({ center, level: 9 }); // false 로 되돌린 뒤
      fireEvent.wheel(container, { deltaY: -100 });
      expect(own.hasUserMoved()).toBe(false); // destroy 뒤에는 듣지 않는다
    });
  });

  it("좌표가 전부 같거나 매우 가까우면 범위 대신 가운데로, 그 밖에도 MIN_FIT_LEVEL 보다 더 확대하지 않는다", () => {
    const same = STOPS.map((stop) => ({ ...stop, lat: 33.45, lng: 126.94 }));
    handle.setRoute({ stops: same, selectedStep: 1 });
    const map = created.overlays[0].map;
    handle.fitRoute({ top: 10 });
    expect(map.setBounds).not.toHaveBeenCalled();
    expect(map.getLevel()).toBe(5);
    expect(map.getCenter()).toMatchObject({ lat: 33.45, lng: 126.94 });

    // 약 100m 떨어진 두 곳: setBounds 가 level 1 까지 확대해도 MIN_FIT_LEVEL 에서 멈춘다
    const near = [STOPS[0], { ...STOPS[1], lat: STOPS[0].lat + 0.001, lng: STOPS[0].lng }];
    handle.setRoute({ stops: near, selectedStep: 1 });
    map.setBounds.mockImplementation(() => map.setLevel(1));
    handle.fitRoute();
    expect(map.setBounds).toHaveBeenCalledTimes(1);
    expect(map.getLevel()).toBe(MIN_FIT_LEVEL);
  });

  it("긴 장소 이름의 이름표·펼치기 버튼은 전체 이름을 title 로 둔다 (화면은 CSS 말줄임)", () => {
    const longName = "제주특별자치도 서귀포시 안덕면 아주아주 긴 이름의 테마파크와 카페";
    const stops = [{ ...STOPS[0], name: longName }, STOPS[2]];
    handle.setRoute({ stops, selectedStep: 3, expandableStep: 3 });
    expect(page().getByTitle(longName)).toHaveTextContent(longName);
    expect(page().getByRole("button", { name: "비자림 장소 정보 펼치기" })).toHaveAttribute(
      "title",
      "비자림",
    );
  });

  it("setView·지도 종류·확대·축소", () => {
    handle.setRoute({ stops: STOPS, selectedStep: 1 });
    const map = created.overlays[0].map;
    handle.setView({ center: { lat: 33.1, lng: 126.2 }, level: 9 });
    expect(map.getLevel()).toBe(9);
    expect(map.getCenter()).toMatchObject({ lat: 33.1, lng: 126.2 });

    handle.setMapType("skyview");
    expect(map.setMapTypeId).toHaveBeenLastCalledWith("HYBRID");
    handle.setMapType("roadmap");
    expect(map.setMapTypeId).toHaveBeenLastCalledWith("ROADMAP");

    handle.zoomIn();
    expect(map.getLevel()).toBe(8);
    handle.zoomOut();
    handle.zoomOut();
    expect(map.getLevel()).toBe(10);
  });

  describe("panIntoView", () => {
    // 지도 800×600, 왼쪽 패널 400px. level 10 에서 1px ≈ 0.016° (scale 62.5)
    let container;
    let map;

    beforeEach(() => {
      container = document.createElement("div");
      Object.defineProperty(container, "clientWidth", { value: 800 });
      Object.defineProperty(container, "clientHeight", { value: 600 });
      handle = createMap(container, { center, level: 10, zoomControl: false });
    });

    const stopAt = (x, y) => ({
      step: 1,
      name: "한림공원",
      lat: center.lat - (y - 300) / 62.5,
      lng: center.lng + (x - 400) / 62.5,
      timeLabel: null,
      nextMoveLabel: null,
    });

    function draw(stop) {
      handle.setRoute({ stops: [stop], selectedStep: 1 });
      map = created.overlays.at(-1).map;
    }

    it("마커가 패널에 가려지는 위치면 패널 없는 영역의 가운데로 옮긴다", () => {
      draw(stopAt(100, 300)); // 왼쪽 패널(0~400) 안
      handle.panIntoView(1, { top: 80, right: 0, bottom: 200, left: 400 });
      expect(map.panTo).toHaveBeenCalledTimes(1);

      // 옮긴 중심 기준으로 마커가 안전 영역(여백 24px 포함: x 424~776, y 104~376) 가운데에 온다
      const next = map.panTo.mock.calls[0][0];
      const { lat, lng } = stopAt(100, 300);
      expect(400 + (lng - next.getLng()) * 62.5).toBeCloseTo(600);
      expect(300 - (lat - next.getLat()) * 62.5).toBeCloseTo(240);
    });

    it("이미 보이는 위치면 옮기지 않는다", () => {
      draw(stopAt(600, 250));
      handle.panIntoView(1, { top: 80, right: 0, bottom: 200, left: 400 });
      expect(map.panTo).not.toHaveBeenCalled();
    });

    it("패널이 접혀 여백이 줄면 같은 위치도 가려지지 않은 것으로 본다", () => {
      draw(stopAt(300, 250));
      handle.panIntoView(1, { top: 80, right: 0, bottom: 200, left: 400 });
      expect(map.panTo).toHaveBeenCalledTimes(1);
      map.panTo.mockClear();
      handle.panIntoView(1, { top: 80, right: 0, bottom: 200, left: 120 });
      expect(map.panTo).not.toHaveBeenCalled();
    });
  });

  it("destroy 하면 마커·이름표·칩·선과 클릭 이벤트를 모두 정리한다", () => {
    const onMarkerClick = jest.fn();
    handle.setRoute({ stops: STOPS, selectedStep: 1, expandableStep: 1, onMarkerClick });
    const marker = page().getByRole("button", { name: "2번 광치기해변" });

    handle.destroy();
    expect(created.overlays.every((o) => o.map === null)).toBe(true);
    expect(created.polylines.every((p) => p.map === null)).toBe(true);
    expect(document.body).toBeEmptyDOMElement();

    fireEvent.click(marker);
    expect(onMarkerClick).not.toHaveBeenCalled();
    expect(created.listeners.filter((l) => l.type === "zoom_changed")).toHaveLength(0);
    expect(created.listeners.filter((l) => l.type === "dragstart")).toHaveLength(0);
  });

  it("지운 뒤 늦게 도착한 zoom_changed 처리기는 아무것도 하지 않는다", () => {
    handle.setRoute({ stops: STOPS, selectedStep: 3 });
    const [late] = created.listeners.filter((l) => l.type === "zoom_changed");
    const label = labelOf(1);
    const display = label.style.display;
    handle.destroy();
    created.maps[0].setLevel(3);
    expect(() => late.handler()).not.toThrow();
    expect(label.style.display).toBe(display);
  });
});
