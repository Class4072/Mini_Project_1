// 동선 오버레이의 화면 좌표 기준 배치 규칙 (SDK 무관 순수 함수).
// - 이름표: 화면에서 겹치면 선택(또는 펼치기 버튼) 마커의 이름표를 먼저 두고, 나머지는 번호 순으로
//   이미 둔 이름표와 겹치지 않을 때만 보인다.
// - 구간 칩: 화면상 두 마커 사이 거리가 짧으면 숨긴다.

export const MARKER_RADIUS = 15;
export const SELECTED_MARKER_RADIUS = 18;
export const LABEL_GAP = 6; // 마커 가장자리 ~ 이름표 사이
export const MIN_CHIP_SEGMENT_PX = 100; // 마커 두 개 반지름 + 칩 폭이 들어갈 거리
export const LABEL_MAX_WIDTH = 160; // 이름표 이름 최대 폭(px). RouteOverlay.module.css 와 같은 값

export function labelOffset(selected) {
  return (selected ? SELECTED_MARKER_RADIUS : MARKER_RADIUS) + LABEL_GAP;
}

function overlaps(a, b) {
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
}

function distance(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

// items: [{ step, point: { x, y }, labelWidth, labelHeight }] (방문 순서, 지도 컨테이너 좌표)
// priorityStep: 항상 이름표를 보일 마커(선택 마커)
// → { visibleLabels: Set<step>, visibleChips: Set<출발 step> }
export function layoutRoute(items, priorityStep, { minChipSegmentPx = MIN_CHIP_SEGMENT_PX } = {}) {
  const labelBox = (item) => {
    const left = item.point.x + labelOffset(item.step === priorityStep);
    return {
      left,
      right: left + item.labelWidth,
      top: item.point.y - item.labelHeight / 2,
      bottom: item.point.y + item.labelHeight / 2,
    };
  };

  const ordered = [...items].sort(
    (a, b) => Number(b.step === priorityStep) - Number(a.step === priorityStep) || a.step - b.step,
  );
  const placed = [];
  const visibleLabels = new Set();
  ordered.forEach((item) => {
    const box = labelBox(item);
    if (item.step === priorityStep || !placed.some((other) => overlaps(other, box))) {
      placed.push(box);
      visibleLabels.add(item.step);
    }
  });

  const visibleChips = new Set();
  items.forEach((item, index) => {
    const next = items[index + 1];
    if (next && distance(item.point, next.point) >= minChipSegmentPx) visibleChips.add(item.step);
  });

  return { visibleLabels, visibleChips };
}
