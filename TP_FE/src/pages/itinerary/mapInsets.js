// 지도 위에 떠 있는 패널이 가리는 영역을 실제 크기로 재서 fitRoute / panIntoView 여백을 만든다.
// 패널 요소에는 data-map-inset="top|right|bottom|left" 를 붙인다. 접힌 패널은 작게, 없는 패널은 0 으로 잡힌다.
export const MAP_INSET_MARGIN = 24;

// screenRect: 지도 화면 전체, obstacles: [{ side, rect }] (getBoundingClientRect 값)
export function computeMapInsets(screenRect, obstacles, margin = MAP_INSET_MARGIN) {
  const insets = { top: 0, right: 0, bottom: 0, left: 0 };
  obstacles.forEach(({ side, rect }) => {
    if (!rect.width || !rect.height) return; // 숨김·빈 요소
    const size = {
      top: rect.bottom - screenRect.top,
      right: screenRect.right - rect.left,
      bottom: screenRect.bottom - rect.top,
      left: rect.right - screenRect.left,
    }[side];
    if (size > insets[side]) insets[side] = size;
  });
  return {
    top: Math.round(insets.top + margin),
    right: Math.round(insets.right + margin),
    bottom: Math.round(insets.bottom + margin),
    left: Math.round(insets.left + margin),
  };
}

export function measureMapInsets(screenElement) {
  if (!screenElement) return computeMapInsets({ top: 0, right: 0, bottom: 0, left: 0 }, []);
  const obstacles = [...screenElement.querySelectorAll("[data-map-inset]")].map((element) => ({
    side: element.dataset.mapInset,
    rect: element.getBoundingClientRect(),
  }));
  return computeMapInsets(screenElement.getBoundingClientRect(), obstacles);
}
