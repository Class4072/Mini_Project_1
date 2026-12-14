import { useCallback, useEffect, useState } from "react";
import { logger } from "../../utils/logger";
import { getMyTrips } from "./tripListApi";

// status: 'idle'(enabled=false, 요청 안 함) | 'loading' | 'success' | 'error'
// enabled 가 true 가 되거나 retry() 하면 다시 불러온다. 이전 요청의 늦은 응답은 버린다 (useTrip 과 같은 방식).
export function useMyTrips(enabled) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState({ key: null });
  const requestKey = enabled ? `on#${attempt}` : null;

  useEffect(() => {
    if (!requestKey) return undefined;
    let cancelled = false;
    getMyTrips()
      .then((trips) => {
        if (!cancelled) setResult({ key: requestKey, status: "success", trips });
      })
      .catch((error) => {
        if (cancelled) return;
        logger.error("[내 일정 목록] 실패", error);
        setResult({ key: requestKey, status: "error", error });
      });
    return () => {
      cancelled = true;
    };
  }, [requestKey]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  if (!requestKey) return { status: "idle", trips: [], retry };
  if (result.key !== requestKey) return { status: "loading", trips: [], retry };
  return { status: result.status, trips: result.trips ?? [], retry };
}
