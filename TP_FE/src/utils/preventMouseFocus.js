// 버튼의 onMouseDown 에 넣으면 마우스 클릭으로는 포커스가 옮겨가지 않는다.
// 일부 브라우저에서 클릭한 버튼이 :focus-visible 로 잡혀 선택 테두리 밖에 포커스 테두리가 겹쳐 보이는 것을 막는다.
// 클릭(onClick)은 그대로 동작하고, 키보드(Tab) 포커스와 :focus-visible 테두리도 그대로다.
export function preventMouseFocus(event) {
  event.preventDefault();
}
