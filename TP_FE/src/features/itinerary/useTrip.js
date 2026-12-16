import { useCallback, useEffect, useState } from "react";
import { logger } from "../../utils/logger";
import { getTrip } from "./tripApi";
import { TripForbiddenError, TripNotFoundError } from "./tripErrors";

// status: 'loading' | 'success' | 'notFound' | 'forbidden' | 'error'
// tripId 가 바뀌거나 retry() 하면 다시 불러온다. 이전 요청의 늦은 응답은 버린다.
export function useTrip(tripId) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState({ key: null });
  const requestKey = `${tripId}#${attempt}`;

  useEffect(() => {
    let cancelled = false;
    getTrip(tripId)
      .then((trip) => {
        if (!cancelled) setResult({ key: requestKey, status: "success", trip });
      })
      .catch((error) => {
        if (cancelled) return;
        if (error instanceof TripNotFoundError) {
          setResult({ key: requestKey, status: "notFound" });
          return;
        }
        if (error instanceof TripForbiddenError) {
          setResult({ key: requestKey, status: "forbidden" });
          return;
        }
        logger.error("[일정 조회] 실패", error);
        setResult({ key: requestKey, status: "error", error });
      });
    return () => {
      cancelled = true;
    };
  }, [tripId, requestKey]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  // 지금 요청의 결과가 아직 없으면 로딩 중이다.
  if (result.key !== requestKey) return { status: "loading", trip: null, error: null, retry };
  return { status: result.status, trip: result.trip ?? null, error: result.error ?? null, retry };
}
