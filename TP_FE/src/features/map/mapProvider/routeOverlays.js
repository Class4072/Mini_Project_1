import styles from "./RouteOverlay.module.css";

// 카카오 Polyline 은 CSS 변수를 쓸 수 없어 global.css 와 같은 값을 상수로 둔다 (FRONTEND.md 6장).
export const ROUTE_LINE_COLOR = "#3949ab"; // --color-secondary
export const ROUTE_CASING_COLOR = "#ffffff"; // --color-surface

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

// 번호 마커 + 옆 이름표(또는 펼치기 버튼) 하나를 만든다. 정리용 함수 목록을 cleanups 에 쌓는다.
function createStopElement(stop, { selected, expandable, onMarkerClick, onExpand }, cleanups) {
  const root = document.createElement("div");
  root.className = [styles.stop, selected && styles.selected].filter(Boolean).join(" ");

  const marker = document.createElement("button");
  marker.type = "button";
  marker.className = styles.marker;
  marker.textContent = String(stop.step);
  marker.setAttribute("aria-label", `${stop.step}번 ${stop.name}`);
  marker.setAttribute("aria-pressed", String(selected));
  const handleMarker = () => onMarkerClick?.(stop.step);
  marker.addEventListener("click", handleMarker);
  cleanups.push(() => marker.removeEventListener("click", handleMarker));
  root.append(marker);

  if (expandable) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = styles.expand;
    button.setAttribute("aria-label", `${stop.name} 장소 정보 펼치기`);
    button.setAttribute("aria-expanded", "false");
    button.append(span(styles.expandName, stop.name));
    if (stop.timeLabel) button.append(span(styles.expandTime, stop.timeLabel));
    button.append(chevronDown());
    const handleExpand = () => onExpand?.(stop.step);
    button.addEventListener("click", handleExpand);
    cleanups.push(() => button.removeEventListener("click", handleExpand));
    root.append(button);
  } else {
    root.append(span(styles.label, stop.name));
  }
  return root;
}

// 일차 동선을 그리고, 모두 지우는 함수를 돌려준다.
// stops: [{ step, name, lat, lng, timeLabel, nextMoveLabel }] (방문 순서)
// - 번호 마커·이름표: CustomOverlay. selectedStep 은 강조, expandableStep 은 이름표 대신 펼치기 버튼
// - 방문 순서 선: Polyline (응답 좌표를 순서대로 잇는다. 도로 경로가 아님)
// - 구간 칩: nextMoveLabel 이 있는 구간만, 두 장소의 가운데
export function renderRoute(
  maps,
  map,
  { stops, selectedStep, expandableStep, onMarkerClick, onExpand },
) {
  const overlays = [];
  const cleanups = [];
  const path = stops.map((stop) => new maps.LatLng(stop.lat, stop.lng));

  if (path.length >= 2) {
    // 흰 테두리 선 위에 색 선을 겹쳐 지도 위에서 잘 보이게 한다.
    overlays.push(
      new maps.Polyline({
        map,
        path,
        strokeWeight: 8,
        strokeColor: ROUTE_CASING_COLOR,
        strokeOpacity: 1,
        strokeStyle: "solid",
        zIndex: 1,
      }),
      new maps.Polyline({
        map,
        path,
        strokeWeight: 4,
        strokeColor: ROUTE_LINE_COLOR,
        strokeOpacity: 1,
        strokeStyle: "solid",
        zIndex: 2,
      }),
    );
  }

  stops.forEach((stop, index) => {
    const next = stops[index + 1];
    if (!next || !stop.nextMoveLabel) return;
    const chip = span(styles.chip, stop.nextMoveLabel);
    chip.setAttribute("data-route-chip", String(stop.step));
    overlays.push(
      new maps.CustomOverlay({
        map,
        position: new maps.LatLng((stop.lat + next.lat) / 2, (stop.lng + next.lng) / 2),
        content: chip,
        xAnchor: 0.5,
        yAnchor: 0.5,
        zIndex: 3,
      }),
    );
  });

  stops.forEach((stop, index) => {
    const selected = stop.step === selectedStep;
    const content = createStopElement(
      stop,
      { selected, expandable: stop.step === expandableStep, onMarkerClick, onExpand },
      cleanups,
    );
    overlays.push(
      new maps.CustomOverlay({
        map,
        position: path[index],
        content,
        xAnchor: 0.5,
        yAnchor: 0.5,
        zIndex: selected ? 6 : 5,
        clickable: true,
      }),
    );
  });

  return () => {
    cleanups.forEach((cleanup) => cleanup());
    overlays.forEach((overlay) => overlay.setMap(null));
  };
}
