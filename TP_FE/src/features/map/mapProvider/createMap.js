import { renderRegionLabels } from "./regionLabels";
import { renderRoute } from "./routeOverlays";

const ZOOM_ANIMATION_MS = 300;
const SINGLE_STOP_LEVEL = 5;
const MARKER_SAFE_MARGIN = 24; // 선택 마커(반지름 18px)가 패널 가장자리에 붙지 않게
const noop = () => {};

function isSameCenter(a, b) {
  return Math.abs(a.getLat() - b.getLat()) < 1e-6 && Math.abs(a.getLng() - b.getLng()) < 1e-6;
}

// 카카오 지도를 만들고, 카카오 객체 대신 아래 함수들만 담은 핸들을 돌려준다.
// loadMapSdk() 가 끝난 뒤에 호출해야 한다.
// - zoomControl: 카카오 기본 확대·축소 컨트롤 표시 여부 (직접 버튼을 그리는 화면은 false)
export function createMap(container, { center, level, zoomControl = true }) {
  const { maps } = window.kakao;
  const map = new maps.Map(container, {
    center: new maps.LatLng(center.lat, center.lng),
    level,
  });
  if (zoomControl) map.addControl(new maps.ZoomControl(), maps.ControlPosition.BOTTOMRIGHT);

  let clearLabels = noop;
  let clearRoute = noop;
  let routeStops = [];
  let cancelPendingZoom = noop;

  const zoomBy = (delta) => {
    map.setLevel(map.getLevel() + delta, { animate: { duration: ZOOM_ANIMATION_MS } });
  };

  return {
    // 중심을 부드럽게 옮긴 뒤(idle) 확대 수준을 바꾼다. 연속 호출되면 이전 예약은 취소한다.
    focus({ lat, lng }, nextLevel) {
      cancelPendingZoom();
      const target = new maps.LatLng(lat, lng);
      const zoom = () => {
        if (map.getLevel() !== nextLevel) {
          map.setLevel(nextLevel, { animate: { duration: ZOOM_ANIMATION_MS } });
        }
      };

      if (isSameCenter(map.getCenter(), target)) {
        zoom();
        return;
      }
      const handleIdle = () => {
        cancelPendingZoom();
        zoom();
      };
      maps.event.addListener(map, "idle", handleIdle);
      cancelPendingZoom = () => {
        maps.event.removeListener(map, "idle", handleIdle);
        cancelPendingZoom = noop;
      };
      map.panTo(target);
    },

    // 애니메이션 없이 바로 중심·확대 수준을 바꾼다.
    setView({ center: { lat, lng }, level: nextLevel }) {
      cancelPendingZoom();
      map.setLevel(nextLevel);
      map.setCenter(new maps.LatLng(lat, lng));
    },

    setRegionLabels(labels, options) {
      clearLabels();
      clearLabels = renderRegionLabels(maps, map, labels, options);
    },

    // 일차 동선(번호 마커·이름표·선·구간 칩)을 다시 그린다. 지도 범위는 바꾸지 않는다(fitRoute).
    // route: { stops, selectedStep, expandableStep, onMarkerClick(step), onExpand(step) }
    setRoute(route) {
      clearRoute();
      routeStops = route.stops;
      clearRoute = renderRoute(maps, map, route);
    },

    clearRoute() {
      clearRoute();
      clearRoute = noop;
      routeStops = [];
    },

    // 지금 그려진 동선의 장소가 모두 보이게 범위를 맞춘다. padding 은 지도 위에 떠 있는 패널 크기(px).
    fitRoute({ top = 0, right = 0, bottom = 0, left = 0 } = {}) {
      cancelPendingZoom();
      if (routeStops.length === 0) return;
      if (routeStops.length === 1) {
        const [only] = routeStops;
        map.setLevel(SINGLE_STOP_LEVEL);
        map.setCenter(new maps.LatLng(only.lat, only.lng));
        return;
      }
      const bounds = new maps.LatLngBounds();
      routeStops.forEach((stop) => bounds.extend(new maps.LatLng(stop.lat, stop.lng)));
      map.setBounds(bounds, top, right, bottom, left);
    },

    // step 마커가 패널(padding)에 가려지는 위치면, 패널이 없는 영역의 가운데로 오게 지도를 옮긴다.
    panIntoView(step, { top = 0, right = 0, bottom = 0, left = 0 } = {}) {
      const stop = routeStops.find((s) => s.step === step);
      const width = container.clientWidth;
      const height = container.clientHeight;
      if (!stop || !width || !height) return;
      const safe = {
        left: left + MARKER_SAFE_MARGIN,
        top: top + MARKER_SAFE_MARGIN,
        right: width - right - MARKER_SAFE_MARGIN,
        bottom: height - bottom - MARKER_SAFE_MARGIN,
      };
      if (safe.right <= safe.left || safe.bottom <= safe.top) return;

      const projection = map.getProjection();
      const point = projection.containerPointFromCoords(new maps.LatLng(stop.lat, stop.lng));
      const inside =
        point.x >= safe.left &&
        point.x <= safe.right &&
        point.y >= safe.top &&
        point.y <= safe.bottom;
      if (inside) return;

      const center = projection.containerPointFromCoords(map.getCenter());
      const target = { x: (safe.left + safe.right) / 2, y: (safe.top + safe.bottom) / 2 };
      cancelPendingZoom();
      map.panTo(
        projection.coordsFromContainerPoint(
          new maps.Point(center.x + point.x - target.x, center.y + point.y - target.y),
        ),
      );
    },

    // 지도 컨테이너 크기가 바뀐 뒤(창 크기 변경) 지도 크기를 다시 잡는다.
    relayout() {
      map.relayout();
    },

    // 'roadmap' | 'skyview' (스카이뷰는 지명이 보이도록 HYBRID 를 쓴다)
    setMapType(type) {
      map.setMapTypeId(type === "skyview" ? maps.MapTypeId.HYBRID : maps.MapTypeId.ROADMAP);
    },

    zoomIn() {
      zoomBy(-1);
    },

    zoomOut() {
      zoomBy(1);
    },

    destroy() {
      cancelPendingZoom();
      clearLabels();
      clearLabels = noop;
      clearRoute();
      clearRoute = noop;
      routeStops = [];
    },
  };
}
