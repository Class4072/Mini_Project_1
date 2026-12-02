// 지도 위에 떠 있는 패널이 가리는 영역을 실제 크기로 재서 fitRoute / panIntoView 여백을 만든다.
// 패널 요소에는 data-map-inset="top|right|bottom|left" 를 붙이고, 동선 설명 카드에는 data-map-panel="card" 를 붙인다.
export const MAP_INSET_MARGIN = 24;

// 안전 영역(패널을 뺀 지도 영역) 폭이 지도 폭의 이 비율보다 좁으면 좁은 화면으로 본다.
export const MIN_SAFE_RATIO = 0.4;

// 일정 화면 지원 최소 폭, 헤더 버튼을 아이콘만 보이는 폭
export const MIN_SCREEN_WIDTH = 1024;
export const COMPACT_HEADER_WIDTH = 1280;

// 패널 배치값(px). CSS 와 같은 값이다 (ItineraryPage·RouteSummaryCard·PlacePopup·ItineraryMap .module.css).
// 팝업을 그리기 전에 "팝업을 열면 좁아지는가" 를 판단할 때만 쓴다. 실제 여백은 measureMapInsets 로 잰다.
export const PANEL_LAYOUT = {
  edge: 16, // 화면 가장자리 ~ 패널
  cardWidth: 360, // 동선 설명 카드(펼침)
  popupGap: 16, // 카드 ~ 장소 팝업
  popupWidth: 292, // 장소 팝업
  zoomWidth: 44, // 오른쪽 아래 확대·축소
};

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

export function safeWidthRatio(screenWidth, insets) {
  return screenWidth > 0 ? (screenWidth - insets.left - insets.right) / screenWidth : 0;
}

// 여백을 정한다. 왼쪽 패널 때문에 안전 영역이 좁으면(MIN_SAFE_RATIO 미만) 왼쪽 여백 대신
// 위쪽 여백을 동선 카드 아래까지 줘서 동선이 카드 아래 공간에 들어가게 한다.
// → { insets, mode: 'side' | 'below' }
export function planMapInsets(screenRect, obstacles, cardRect, options = {}) {
  const { margin = MAP_INSET_MARGIN, minSafeRatio = MIN_SAFE_RATIO } = options;
  const insets = computeMapInsets(screenRect, obstacles, margin);
  if (!cardRect?.height || safeWidthRatio(screenRect.width, insets) >= minSafeRatio) {
    return { insets, mode: "side" };
  }
  const withoutLeft = computeMapInsets(
    screenRect,
    obstacles.filter((o) => o.side !== "left"),
    margin,
  );
  const belowCard = Math.round(cardRect.bottom - screenRect.top + margin);
  return { insets: { ...withoutLeft, top: Math.max(withoutLeft.top, belowCard) }, mode: "below" };
}

// 창 폭에서 동선 카드 + 장소 팝업을 펼쳤을 때 안전 영역이 좁으면 팝업을 접힌 상태로 시작한다.
export function shouldStartPopupCollapsed(viewportWidth, options = {}) {
  const { margin = MAP_INSET_MARGIN, minSafeRatio = MIN_SAFE_RATIO } = options;
  const { edge, cardWidth, popupGap, popupWidth, zoomWidth } = PANEL_LAYOUT;
  const insets = {
    left: edge + cardWidth + popupGap + popupWidth + margin,
    right: edge + zoomWidth + margin,
  };
  return safeWidthRatio(viewportWidth, insets) < minSafeRatio;
}

export function measureMapLayout(screenElement) {
  if (!screenElement) {
    return { insets: computeMapInsets({ top: 0, right: 0, bottom: 0, left: 0 }, []), mode: "side" };
  }
  const obstacles = [...screenElement.querySelectorAll("[data-map-inset]")].map((element) => ({
    side: element.dataset.mapInset,
    rect: element.getBoundingClientRect(),
  }));
  const card = screenElement.querySelector('[data-map-panel="card"]');
  return planMapInsets(
    screenElement.getBoundingClientRect(),
    obstacles,
    card?.getBoundingClientRect() ?? null,
  );
}

export function measureMapInsets(screenElement) {
  return measureMapLayout(screenElement).insets;
}
