import { useSyncExternalStore } from "react";

// 창 크기. resize 는 한 프레임에 한 번만 반영하고, 크기가 그대로면 다시 그리지 않는다
// (스냅샷이 "너비x높이" 문자열이라 값이 같으면 React 가 리렌더하지 않음).
function subscribe(callback) {
  let frame = 0;
  const handleResize = () => {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      callback();
    });
  };
  window.addEventListener("resize", handleResize);
  return () => {
    cancelAnimationFrame(frame);
    window.removeEventListener("resize", handleResize);
  };
}

const getSizeKey = () => `${window.innerWidth}x${window.innerHeight}`;
const getWidth = () => window.innerWidth;

// "1440x900" 형태. 실제로 창 크기가 바뀌었을 때만 값이 바뀐다.
export function useViewportSizeKey() {
  return useSyncExternalStore(subscribe, getSizeKey, getSizeKey);
}

export function useViewportWidth() {
  return useSyncExternalStore(subscribe, getWidth, getWidth);
}
