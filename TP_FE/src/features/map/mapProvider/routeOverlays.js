import { blurAfterMouseClick } from "./blurAfterMouseClick";
import { labelOffset, LABEL_MAX_WIDTH, layoutRoute } from "./routeLayout";
import styles from "./RouteOverlay.module.css";

// 카카오 Polyline 은 CSS 변수를 쓸 수 없어 global.css 와 같은 값을 상수로 둔다 (FRONTEND.md 6장).
export const ROUTE_LINE_COLOR = "#3949ab"; // --color-secondary
export const ROUTE_CASING_COLOR = "#ffffff"; // --color-surface

// 겹칠 때 위에 오는 순서: 선택 마커 > 마커 > 이름표 > 칩
export const Z_INDEX = { chip: 1, label: 2, selectedLabel: 3, marker: 4, selectedMarker: 5 };

// 아직 DOM 에 붙지 않아 크기를 잴 수 없을 때 쓰는 이름표 크기 추정값(px)
const CHAR_WIDTH = 12;
function estimateLabelSize(stop, expandable) {
  const nameWidth = Math.min(stop.name.length * CHAR_WIDTH, LABEL_MAX_WIDTH);
  if (expandable) return { width: nameWidth + (stop.timeLabel ? 96 : 0) + 44, height: 32 };
  return { width: nameWidth + 16, height: 22 };
}

const SVG_NS = "http://www.w3.org/2000/svg";

function chevronDown() {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("width", "16");
  svg.setAttribute("height", "16");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2.4");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", styles.expandIcon);
  const path = document.createElementNS(SVG_NS, "path");
  path.setAttribute("d", "M6 9l6 6 6-6");
  svg.append(path);
  return svg;
}

function span(className, text) {
  const el = document.createElement("span");
  el.className = className;
  el.textContent = text;
  return el;
}

// 클릭 처리. 지도 안에서는 mousedown 을 막지 않는다(지도 드래그 보호). 대신 마우스로 누른 버튼은
// 클릭 뒤 포커스를 풀어 테두리가 남지 않게 한다. 키보드(Enter·Space)는 포커스·:focus-visible 그대로.
function listen(element, cleanups, handler) {
  const handleClick = (event) => {
    handler();
    blurAfterMouseClick(event);
  };
  element.addEventListener("click", handleClick);
  cleanups.push(() => element.removeEventListener("click", handleClick));
}

// 읽기 전용(공유 화면): 누를 일이 없으므로 버튼이 아닌 표시용 요소로 그리고 손가락 커서를 띄우지 않는다.
function createReadOnlyMarker(stop) {
  const marker = document.createElement("span");
  marker.className = `${styles.marker} ${styles.markerReadOnly}`;
  marker.textContent = String(stop.step);
  marker.setAttribute("role", "img");
  marker.setAttribute("aria-label", `${stop.step}번 ${stop.name}`);
  return marker;
}

function createMarker(stop, selected, onMarkerClick, cleanups) {
  const marker = document.createElement("button");
  marker.type = "button";
  marker.className = [styles.marker, selected && styles.markerSelected].filter(Boolean).join(" ");
  marker.textContent = String(stop.step);
  marker.setAttribute("aria-label", `${stop.step}번 ${stop.name}`);
  marker.setAttribute("aria-pressed", String(selected));
  listen(marker, cleanups, () => onMarkerClick?.(stop.step));
  return marker;
}

// 마커 오른쪽에 붙는 이름표(또는 펼치기 버튼). wrapper 는 마커 반지름만큼 왼쪽 여백을 둔다.
function createLabel(stop, { selected, expandable, onExpand }, cleanups) {
  const wrapper = document.createElement("div");
  wrapper.className = styles.labelWrap;
  wrapper.style.paddingLeft = `${labelOffset(selected)}px`;
  wrapper.setAttribute("data-route-label", String(stop.step));

  let label;
  if (expandable) {
    label = document.createElement("button");
    label.type = "button";
    label.className = styles.expand;
    label.setAttribute("aria-label", `${stop.name} 장소 정보 펼치기`);
    label.setAttribute("aria-expanded", "false");
    label.title = stop.name;
    label.append(span(styles.expandName, stop.name));
    if (stop.timeLabel) label.append(span(styles.expandTime, stop.timeLabel));
    label.append(chevronDown());
    listen(label, cleanups, () => onExpand?.(stop.step));
  } else {
    label = span(styles.label, stop.name);
    label.title = stop.name; // 긴 이름은 말줄임
  }
  wrapper.append(label);
  return { wrapper, label };
}

function setShown(element, shown) {
  element.style.display = shown ? "" : "none";
}

// 일차 동선을 그리고, 모두 지우는 함수를 돌려준다.
// stops: [{ step, name, lat, lng, timeLabel, nextMoveLabel, nextMoveBacktrack }] (방문 순서)
// - 번호 마커·이름표·구간 칩: 각각 CustomOverlay (겹침 순서는 Z_INDEX)
// - 방문 순서 선: Polyline (응답 좌표를 순서대로 잇는다. 도로 경로가 아님)
// - 구간 칩은 nextMoveLabel 이 있는 구간만. 되돌아가는 구간(nextMoveBacktrack)은 경고 스타일. 이름표·칩은 화면 좌표로 겹침을 계산해 숨기고,
//   확대 수준이 바뀌면(zoom_changed) 다시 계산한다 (routeLayout.js)
export function renderRoute(
  maps,
  map,
  { stops, selectedStep, expandableStep, onMarkerClick, onExpand, readOnly = false },
) {
  const overlays = [];
  const cleanups = [];
  const path = stops.map((stop) => new maps.LatLng(stop.lat, stop.lng));
  const addOverlay = (options) => overlays.push(new maps.CustomOverlay({ map, ...options }));

  if (path.length >= 2) {
    // 흰 테두리 선 위에 색 선을 겹쳐 지도 위에서 잘 보이게 한다.
    [
      { strokeWeight: 8, strokeColor: ROUTE_CASING_COLOR, zIndex: 1 },
      { strokeWeight: 4, strokeColor: ROUTE_LINE_COLOR, zIndex: 2 },
    ].forEach((style) =>
      overlays.push(
        new maps.Polyline({ map, path, strokeOpacity: 1, strokeStyle: "solid", ...style }),
      ),
    );
  }

  const chips = [];
  stops.forEach((stop, index) => {
    const next = stops[index + 1];
    if (!next || !stop.nextMoveLabel) return;
    const chipClass = stop.nextMoveBacktrack
      ? `${styles.chip} ${styles.chipBacktrack}`
      : styles.chip;
    const chip = span(chipClass, stop.nextMoveLabel);
    chip.setAttribute("data-route-chip", String(stop.step));
    chips.push({ step: stop.step, element: chip });
    addOverlay({
      position: new maps.LatLng((stop.lat + next.lat) / 2, (stop.lng + next.lng) / 2),
      content: chip,
      xAnchor: 0.5,
      yAnchor: 0.5,
      zIndex: Z_INDEX.chip,
    });
  });

  // 펼치기 버튼이 된 마커도 선택 마커처럼 이름표를 항상 보인다.
  const priorityStep = expandableStep ?? selectedStep;
  const labels = stops.map((stop, index) => {
    const selected = stop.step === selectedStep;
    const expandable = stop.step === expandableStep;
    const { wrapper, label } = createLabel(stop, { selected, expandable, onExpand }, cleanups);
    addOverlay({
      position: path[index],
      content: wrapper,
      xAnchor: 0,
      yAnchor: 0.5,
      zIndex: selected ? Z_INDEX.selectedLabel : Z_INDEX.label,
      clickable: expandable,
    });
    return { stop, wrapper, label, expandable };
  });

  stops.forEach((stop, index) => {
    const selected = stop.step === selectedStep;
    addOverlay({
      position: path[index],
      content: readOnly
        ? createReadOnlyMarker(stop)
        : createMarker(stop, selected, onMarkerClick, cleanups),
      xAnchor: 0.5,
      yAnchor: 0.5,
      zIndex: selected ? Z_INDEX.selectedMarker : Z_INDEX.marker,
      clickable: !readOnly,
    });
  });

  let active = true;
  const relayout = () => {
    if (!active) return; // 지운 뒤 늦게 도착한 이벤트·프레임은 무시
    const projection = map.getProjection?.();
    if (!projection) return;
    // 숨긴 요소는 크기가 0 이라 먼저 모두 보이게 한 뒤 잰다.
    labels.forEach(({ wrapper }) => setShown(wrapper, true));
    const items = labels.map(({ stop, label, expandable }, index) => {
      const point = projection.containerPointFromCoords(path[index]);
      const estimated = estimateLabelSize(stop, expandable);
      return {
        step: stop.step,
        point: { x: point.x, y: point.y },
        labelWidth: label.offsetWidth || estimated.width,
        labelHeight: label.offsetHeight || estimated.height,
      };
    });
    const { visibleLabels, visibleChips } = layoutRoute(items, priorityStep);
    labels.forEach(({ stop, wrapper }) => setShown(wrapper, visibleLabels.has(stop.step)));
    chips.forEach(({ step, element }) => setShown(element, visibleChips.has(step)));
  };

  relayout();
  maps.event.addListener(map, "zoom_changed", relayout);
  cleanups.push(() => maps.event.removeListener(map, "zoom_changed", relayout));
  // 오버레이가 DOM 에 붙은 뒤 실제 크기로 한 번 더 계산한다.
  const frame = requestAnimationFrame(relayout);
  cleanups.push(() => cancelAnimationFrame(frame));

  return () => {
    active = false;
    cleanups.forEach((cleanup) => cleanup());
    overlays.forEach((overlay) => overlay.setMap(null));
  };
}
