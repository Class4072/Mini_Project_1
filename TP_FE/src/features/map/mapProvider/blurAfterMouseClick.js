// 지도 위 버튼(마커·펼치기·지역 라벨) 전용. 지도 영역에서는 mousedown preventDefault 를 쓰지 않는다
// (카카오 지도 드래그가 mousedown 에서 시작하므로). 마우스 클릭(detail > 0)이면 클릭 처리 뒤 포커스를 푼다.
// 키보드 Enter·Space 로 누른 클릭은 detail 이 0 이라 포커스가 그대로 남는다.
export function blurAfterMouseClick(event) {
  if (event.detail > 0) event.currentTarget?.blur?.();
}
