import { useCallback, useEffect, useRef, useState } from "react";
import { logger } from "../../utils/logger";
import { createShareLink } from "./shareApi";

// 복사 완료 표시를 보여주는 시간
export const COPIED_RESET_MS = 2000;

const IDLE = { key: undefined, status: "idle", shareUrl: null, error: null };

const hasId = (id) => id !== null && id !== undefined && id !== "";

async function copyText(text) {
  if (!navigator.clipboard?.writeText) throw new Error("clipboard 를 쓸 수 없어요");
  await navigator.clipboard.writeText(text);
}

// 공유 링크 만들기 + 클립보드 복사.
// status: 'idle' | 'loading' | 'done'(복사됨, 2초 뒤 idle) | 'fallback'(복사 실패: shareUrl 을 직접 보여줄 것) | 'error'
// scheduleId 가 없으면(일차 없는 일정) share() 는 아무것도 하지 않는다.
// 같은 scheduleId 로 만든 링크는 기억해 두고 다시 요청하지 않는다 (BE 도 같은 여행이면 같은 링크).
export function useShareLink(scheduleId) {
  const [state, setState] = useState(IDLE);
  const cacheRef = useRef({ scheduleId: null, shareUrl: null });
  const timerRef = useRef(null);
  const mountedRef = useRef(true);
  const requestRef = useRef(0);

  const clearTimer = () => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = null;
  };

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearTimer();
    };
  }, []);

  const share = useCallback(async () => {
    if (!hasId(scheduleId)) return;
    clearTimer();
    const requestId = ++requestRef.current;
    const isCurrent = () => mountedRef.current && requestRef.current === requestId;

    let shareUrl = cacheRef.current.scheduleId === scheduleId ? cacheRef.current.shareUrl : null;
    if (!shareUrl) {
      setState({ key: scheduleId, status: "loading", shareUrl: null, error: null });
      try {
        ({ shareUrl } = await createShareLink(scheduleId));
      } catch (error) {
        if (!isCurrent()) return;
        logger.error("[공유] 링크 만들기 실패", error);
        setState({ key: scheduleId, status: "error", shareUrl: null, error });
        return;
      }
      cacheRef.current = { scheduleId, shareUrl };
      if (!isCurrent()) return;
    }

    try {
      await copyText(shareUrl);
    } catch (error) {
      if (!isCurrent()) return;
      logger.warn("[공유] 클립보드 복사 실패, 링크를 직접 보여준다", error);
      setState({ key: scheduleId, status: "fallback", shareUrl, error: null });
      return;
    }
    if (!isCurrent()) return;
    setState({ key: scheduleId, status: "done", shareUrl, error: null });
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      if (mountedRef.current) setState((prev) => ({ ...prev, status: "idle" }));
    }, COPIED_RESET_MS);
  }, [scheduleId]);

  const reset = useCallback(() => {
    clearTimer();
    setState((prev) => ({ ...prev, status: "idle", error: null }));
  }, []);

  // 다른 일정으로 바뀌면 이전 결과는 보이지 않는다 (진행 중이던 요청 결과도 key 가 달라 버려진다).
  const view = state.key === scheduleId ? state : IDLE;
  return {
    status: view.status,
    shareUrl: view.shareUrl,
    error: view.error,
    share,
    reset,
    canShare: hasId(scheduleId),
  };
}
