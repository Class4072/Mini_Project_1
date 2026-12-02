import { fireEvent, within } from "@testing-library/react";
import { createMap } from "./createMap";
import { ROUTE_LINE_COLOR, Z_INDEX } from "./routeOverlays";

// 카카오 SDK 대신 쓰는 가짜 window.kakao. 만든 오버레이·선을 기록해 검사한다.
function installFakeKakao() {
  const created = { overlays: [], polylines: [], controls: [], listeners: [] };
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
        addListener: jest.fn((target, type, handler) => created.listeners.push({ type, handler })),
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

  it("마커·펼치기 버튼은 마우스로 눌러도 포커스를 옮기지 않는다 (클릭은 동작)", () => {
    const onMarkerClick = jest.fn();
    handle.setRoute({ stops: STOPS, selectedStep: 1, expandableStep: 1, onMarkerClick });
    const marker = page().getByRole("button", { name: "2번 광치기해변" });
    expect(fireEvent.mouseDown(marker)).toBe(false);
    const expand = page().getByRole("button", { name: "성산일출봉 장소 정보 펼치기" });
    expect(fireEvent.mouseDown(expand)).toBe(false);
    fireEvent.click(marker);
    expect(onMarkerClick).toHaveBeenCalledWith(2);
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
  });
});
