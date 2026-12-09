import { useEffect } from "react";

// when 이 true 인 동안 새로고침·탭 닫기 때 브라우저 기본 확인 창을 띄운다.
// (문구는 브라우저가 정해서 바꿀 수 없다)
export function useBeforeUnload(when) {
  useEffect(() => {
    if (!when) return undefined;
    const handleBeforeUnload = (event) => {
      event.preventDefault();
      event.returnValue = ""; // 일부 브라우저는 이 값이 있어야 확인 창을 띄운다
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [when]);
}
