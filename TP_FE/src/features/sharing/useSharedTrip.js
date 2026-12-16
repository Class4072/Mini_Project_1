import { useCallback, useEffect, useState } from "react";
import { logger } from "../../utils/logger";
import { toTripView } from "../itinerary/toTripView";
import { getSharedTrip } from "./shareApi";
import { ShareExpiredError, ShareNotFoundError } from "./shareErrors";

// 공유 화면(/s/:token) 데이터. 응답(TripDetailResponse)은 일정 화면과 같은 toTripView 로 바꾼다.
// status: 'loading' | 'ok' | 'notFound' | 'expired' | 'error'
// token 이 바뀌거나 retry() 하면 다시 불러온다. 이전 요청의 늦은 응답은 버린다 (useTrip 과 같은 방식).
export function useSharedTrip(token) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState({ key: null });
  const requestKey = `${token}#${attempt}`;

  useEffect(() => {
    let cancelled = false;
    getSharedTrip(token)
      .then((raw) => {
        const trip = toTripView(raw);
        if (!cancelled) setResult({ key: requestKey, status: "ok", trip });
      })
      .catch((error) => {
        if (cancelled) return;
        if (error instanceof ShareNotFoundError) {
          setResult({ key: requestKey, status: "notFound" });
          return;
        }
        if (error instanceof ShareExpiredError) {
          setResult({ key: requestKey, status: "expired" });
          return;
        }
        logger.error("[공유 일정 조회] 실패", error);
        setResult({ key: requestKey, status: "error", error });
      });
    return () => {
      cancelled = true;
    };
  }, [token, requestKey]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  if (result.key !== requestKey) return { status: "loading", trip: null, error: null, retry };
  return { status: result.status, trip: result.trip ?? null, error: result.error ?? null, retry };
}
