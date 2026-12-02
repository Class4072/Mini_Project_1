import { useSyncExternalStore } from "react";

// 창 너비(px). resize 는 한 프레임에 한 번만 반영한다.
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

const getSnapshot = () => window.innerWidth;

export function useViewportWidth() {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
