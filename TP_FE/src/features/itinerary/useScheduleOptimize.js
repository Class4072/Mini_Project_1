import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { hasRepeatedPlaces, orderFromOptimized, toScheduleOptimizeRequest } from "./itineraryDraft";
import { isAbortError, OPTIMIZE_FAILED_MESSAGE, optimizeSchedule } from "./scheduleApi";

// 장소가 이보다 적으면(2곳 이하) 최적화 버튼을 막는다. 3곳은 고정을 풀면 바꿀 수 있어 허용
export const OPTIMIZE_MIN_PLACES = 3;

// 최적화 중에는 저장·적용·순서 변경·삭제를 막는다 (결정 0030 8항). 패널 로딩 문구와 막힌 버튼 title 에 쓴다
export const OPTIMIZE_LOCK_TEXT = "경로를 최적화하는 동안에는 저장하거나 순서를 바꿀 수 없어요.";

export const OPTIMIZE_STATUS = Object.freeze({
  IDLE: "idle",
  LOADING: "loading",
  ERROR: "error",
});

export function canOptimize(day) {
  return (day?.places?.length ?? 0) >= OPTIMIZE_MIN_PLACES;
}

const orderOf = (day) => (day?.places ?? []).map((place) => place.uid);
const orderKey = (order) => order.join("|");

/*
 * 하루 동선 최적화(이슈 #42) 호출. days 는 편집이 반영된 화면용 일정(useItineraryDraft 의 days).
 * 저장하지 않는다. 결과 순서는 onOptimized(dayIndex, order) 로 넘겨 바로 draft 에 적용한다
 * (useItineraryDraft 의 applyOrder). 그러면 미리보기(#41)가 이어서 돌고, 저장은 기존 흐름(PLAN-001)이다.
 *
 * - run(dayIndex, fixedUids): 지금 화면 순서로 요청한다. 같은 일차의 이전 요청은 취소
 * - cancel(dayIndex): 요청 취소 (상태 idle)
 * - 기다리는 동안 그 일차 순서·구성이 바뀌거나 일차가 사라지면 취소한다. 응답 때도 순서를 다시 확인해
 *   요청한 순서와 다르면 버린다 (지난 결과 무시). 언마운트 때 모두 취소
 * - 순서가 그대로인 응답(이미 최적)은 draft 를 바꾸지 않고 changed: false 결과만 남긴다
 *
 * 돌려주는 값: { status, errors, results, run, cancel, clearResult }
 *   - status: { [dayIndex]: "idle" | "loading" | "error" }
 *   - errors: { [dayIndex]: 문구 } (error 인 일차만. BE message 가 있으면 그 문구)
 *   - results: { [dayIndex]: result } — 지금 화면 순서가 결과 순서와 같은 일차만 (다시 끌면 빠진다)
 *     result: { order, previousOrder, changed, suggestion, beforeTotalMoveMinutes, beforeTotalDistanceMeters,
 *               afterTotalMoveMinutes, afterTotalDistanceMeters }
 *       - previousOrder: 최적화 직전 순서 ([최적화 전으로] → applyOrder(dayIndex, previousOrder))
 *       - suggestion: BE 응답 원문 그대로 (AI 직선거리 기준이라 미리보기 수치와 다를 수 있음).
 *         같은 일차에 같은 장소가 두 번 이상 있으면 문구가 어긋나므로 null. 이동 합계도 AI 추정값
 *   - clearResult(dayIndex): 그 일차 결과를 지운다
 */
export function useScheduleOptimize({ days, onOptimized }) {
  const [status, setStatus] = useState({});
  const [errors, setErrors] = useState({});
  const [stored, setStored] = useState({}); // dayIndex → result (지금 순서와 맞는지는 아래에서 거른다)
  const onOptimizedRef = useRef(onOptimized);
  const daysRef = useRef(days);
  const pending = useRef(new Map()); // dayIndex → { key, controller }

  useEffect(() => {
    onOptimizedRef.current = onOptimized;
    daysRef.current = days;
  });

  const setDayStatus = useCallback((dayIndex, value, message = null) => {
    setStatus((prev) => (prev[dayIndex] === value ? prev : { ...prev, [dayIndex]: value }));
    setErrors((prev) => {
      if ((prev[dayIndex] ?? null) === message) return prev;
      const next = { ...prev };
      if (message === null) delete next[dayIndex];
      else next[dayIndex] = message;
      return next;
    });
  }, []);

  const abort = useCallback((dayIndex) => {
    const entry = pending.current.get(dayIndex);
    if (!entry) return false;
    entry.controller.abort();
    pending.current.delete(dayIndex);
    return true;
  }, []);

  const cancel = useCallback(
    (dayIndex) => {
      abort(dayIndex);
      setDayStatus(dayIndex, OPTIMIZE_STATUS.IDLE);
    },
    [abort, setDayStatus],
  );

  const clearResult = useCallback(
    (dayIndex) =>
      setStored((prev) => {
        if (!(dayIndex in prev)) return prev;
        const next = { ...prev };
        delete next[dayIndex];
        return next;
      }),
    [],
  );

  const run = useCallback(
    async (dayIndex, fixedUids = []) => {
      const day = daysRef.current[dayIndex];
      if (!canOptimize(day)) return;
      abort(dayIndex);
      const previousOrder = orderOf(day);
      const key = orderKey(previousOrder);
      const controller = new AbortController();
      const entry = { key, controller };
      pending.current.set(dayIndex, entry);
      setDayStatus(dayIndex, OPTIMIZE_STATUS.LOADING);

      try {
        const response = await optimizeSchedule(
          day.scheduleId,
          toScheduleOptimizeRequest(day, fixedUids),
          { signal: controller.signal },
        );
        if (controller.signal.aborted || pending.current.get(dayIndex) !== entry) return;
        pending.current.delete(dayIndex);

        // 응답이 온 지금도 같은 순서인가 (지난 결과 무시)
        const current = daysRef.current[dayIndex];
        if (!current || orderKey(orderOf(current)) !== key) {
          setDayStatus(dayIndex, OPTIMIZE_STATUS.IDLE);
          return;
        }
        const order = orderFromOptimized(
          current,
          response.places.map((place) => place.placeId),
        );
        if (!order) throw new Error(OPTIMIZE_FAILED_MESSAGE);

        const changed = orderKey(order) !== key;
        setStored((prev) => ({
          ...prev,
          [dayIndex]: {
            order,
            previousOrder,
            changed,
            suggestion: hasRepeatedPlaces(current) ? null : (response.suggestion ?? null),
            beforeTotalMoveMinutes: response.beforeTotalMoveMinutes ?? null,
            beforeTotalDistanceMeters: response.beforeTotalDistanceMeters ?? null,
            afterTotalMoveMinutes: response.afterTotalMoveMinutes ?? null,
            afterTotalDistanceMeters: response.afterTotalDistanceMeters ?? null,
          },
        }));
        setDayStatus(dayIndex, OPTIMIZE_STATUS.IDLE);
        if (changed) onOptimizedRef.current?.(dayIndex, order);
      } catch (error) {
        if (controller.signal.aborted || isAbortError(error)) return;
        if (pending.current.get(dayIndex) === entry) pending.current.delete(dayIndex);
        const message = error?.message?.trim() ? error.message : OPTIMIZE_FAILED_MESSAGE;
        setDayStatus(dayIndex, OPTIMIZE_STATUS.ERROR, message);
      }
    },
    [abort, setDayStatus],
  );

  // 기다리는 동안 순서·구성이 바뀌었거나 사라진 일차는 취소
  useEffect(() => {
    pending.current.forEach((entry, dayIndex) => {
      const day = days[dayIndex];
      if (!day || orderKey(orderOf(day)) !== entry.key) cancel(dayIndex);
    });
  }, [days, cancel]);

  // 언마운트 때 모두 취소
  useEffect(() => {
    const entries = pending.current;
    return () => {
      entries.forEach((entry) => entry.controller.abort());
      entries.clear();
    };
  }, []);

  const filledStatus = useMemo(
    () =>
      Object.fromEntries(days.map((_, index) => [index, status[index] ?? OPTIMIZE_STATUS.IDLE])),
    [days, status],
  );
  const results = useMemo(
    () =>
      Object.fromEntries(
        Object.entries(stored).filter(([index, result]) => {
          const day = days[index];
          return day && orderKey(orderOf(day)) === orderKey(result.order);
        }),
      ),
    [days, stored],
  );

  return useMemo(
    () => ({ status: filledStatus, errors, results, run, cancel, clearResult }),
    [filledStatus, errors, results, run, cancel, clearResult],
  );
}
