import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toScheduleSaveRequest } from "./itineraryDraft";
import { isAbortError, previewSchedule } from "./scheduleApi";

export const PREVIEW_DEBOUNCE_MS = 400;

export const PREVIEW_STATUS = Object.freeze({
  IDLE: "idle",
  LOADING: "loading",
  ERROR: "error",
});

// 미리보기가 필요한 일차면 순서 키(uid 목록), 아니면 null.
// 순서가 바뀐 일차(dirty)만. 처음 일정 그대로(restoresInitial)면 처음 값을 쓰므로 부르지 않는다.
function previewKey(day) {
  if (!day?.dirty || day.restoresInitial || day.places.length === 0) return null;
  return day.places.map((place) => place.uid).join("|");
}

/*
 * 편집 미리보기(이슈 #41) 호출. days 는 편집이 반영된 화면용 일정(useItineraryDraft 의 days).
 * - 순서가 바뀐 일차(dirty, restoresInitial 아님)의 순서(uid 목록)가 바뀌면 PREVIEW_DEBOUNCE_MS 뒤 previewSchedule
 * - 같은 일차의 이전 요청·대기는 취소(AbortController), 언마운트 때 모두 취소
 * - 성공하면 onPreviewed(dayIndex, order, day) — 결과 반영은 useItineraryDraft 의 applyPreview 가 한다
 * 돌려주는 값: { status, retry }
 *   - status: { [dayIndex]: "idle" | "loading" | "error" }. loading 은 대기(디바운스) 중부터.
 *     미리보기가 준비됐는지는 화면용 일차의 previewed 로 판단한다. 취소는 error 가 아니다
 *   - retry(dayIndex): error 인 일차를 같은 순서로 바로(디바운스 없이) 다시 부른다
 */
export function useSchedulePreview({ days, onPreviewed }) {
  const [status, setStatus] = useState({});
  const onPreviewedRef = useRef(onPreviewed);
  const daysRef = useRef(days);
  const statusRef = useRef(status);
  const pending = useRef(new Map()); // dayIndex → { key, timer, controller }

  useEffect(() => {
    onPreviewedRef.current = onPreviewed;
    daysRef.current = days;
    statusRef.current = status;
  });

  const setDayStatus = useCallback(
    (dayIndex, value) =>
      setStatus((prev) => (prev[dayIndex] === value ? prev : { ...prev, [dayIndex]: value })),
    [],
  );

  const cancel = useCallback((dayIndex) => {
    const entry = pending.current.get(dayIndex);
    if (!entry) return;
    clearTimeout(entry.timer);
    entry.controller?.abort();
    pending.current.delete(dayIndex);
  }, []);

  // 그 일차를 delay 뒤에 부른다 (이전 대기·요청은 취소)
  const schedule = useCallback(
    (dayIndex, day, key, delay) => {
      cancel(dayIndex);
      const order = day.places.map((place) => place.uid);
      const request = toScheduleSaveRequest(day);
      const entry = { key, timer: null, controller: null };
      const run = async () => {
        const controller = new AbortController();
        entry.controller = controller;
        try {
          const result = await previewSchedule(request, { signal: controller.signal });
          if (controller.signal.aborted) return;
          onPreviewedRef.current?.(dayIndex, order, result);
          setDayStatus(dayIndex, PREVIEW_STATUS.IDLE);
        } catch (error) {
          if (controller.signal.aborted || isAbortError(error)) return;
          setDayStatus(dayIndex, PREVIEW_STATUS.ERROR);
        }
      };
      pending.current.set(dayIndex, entry);
      setDayStatus(dayIndex, PREVIEW_STATUS.LOADING);
      if (delay > 0) entry.timer = setTimeout(run, delay);
      else run();
    },
    [cancel, setDayStatus],
  );

  useEffect(() => {
    // 사라진 일차 정리
    [...pending.current.keys()].forEach((dayIndex) => {
      if (dayIndex >= days.length) cancel(dayIndex);
    });

    days.forEach((day, dayIndex) => {
      const key = previewKey(day);
      if (key === (pending.current.get(dayIndex)?.key ?? null)) return;
      if (key === null) {
        cancel(dayIndex);
        setDayStatus(dayIndex, PREVIEW_STATUS.IDLE);
        return;
      }
      schedule(dayIndex, day, key, PREVIEW_DEBOUNCE_MS);
    });
  }, [days, cancel, schedule, setDayStatus]);

  // 언마운트 때 모두 취소
  useEffect(() => {
    const entries = pending.current;
    return () => {
      entries.forEach((entry) => {
        clearTimeout(entry.timer);
        entry.controller?.abort();
      });
      entries.clear();
    };
  }, []);

  const retry = useCallback(
    (dayIndex) => {
      if (statusRef.current[dayIndex] !== PREVIEW_STATUS.ERROR) return;
      const day = daysRef.current[dayIndex];
      const key = previewKey(day);
      if (key === null) return;
      schedule(dayIndex, day, key, 0);
    },
    [schedule],
  );

  // 모든 일차에 상태를 채워 돌려준다 (기록이 없으면 idle)
  const filled = useMemo(
    () => Object.fromEntries(days.map((_, index) => [index, status[index] ?? PREVIEW_STATUS.IDLE])),
    [days, status],
  );
  return useMemo(() => ({ status: filled, retry }), [filled, retry]);
}
