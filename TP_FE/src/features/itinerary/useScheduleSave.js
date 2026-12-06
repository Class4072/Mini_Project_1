import { useCallback, useEffect, useRef, useState } from "react";
import { logger } from "../../utils/logger";
import { toScheduleSaveRequest } from "./itineraryDraft";
import { saveSchedule } from "./scheduleApi";

// 바뀐(dirty) 일차를 PLAN-001 로 하나씩 순서대로 저장한다.
// - 성공한 일차는 applySaved(dayIndex, 화면용 일차) 로 반영 (그 일차 draft 가 비워진다)
// - 실패한 일차는 draft 를 그대로 두고, 모은 문구를 error 로 보여준다 (BE message 가 있으면 그 문구)
// - onDaySaved(dayIndex, 저장 전 화면 일차, 저장된 일차): 선택 상태 옮기기 등
// 돌려주는 값: { saving, error, savedCount(성공 안내용, 모두 성공할 때마다 +1), save(dayIndices), clearError }
export function useScheduleSave({ days, applySaved, onDaySaved }) {
  const [state, setState] = useState({ saving: false, error: null, savedCount: 0 });
  const daysRef = useRef(days);
  const onDaySavedRef = useRef(onDaySaved);
  const savingRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    daysRef.current = days;
    onDaySavedRef.current = onDaySaved;
  });
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const save = useCallback(
    async (dayIndices) => {
      if (savingRef.current) return;
      const targets = dayIndices.filter((index) => daysRef.current[index]?.dirty);
      if (targets.length === 0) return;
      savingRef.current = true;
      setState((prev) => ({ ...prev, saving: true, error: null }));

      const failures = [];
      for (const index of targets) {
        const day = daysRef.current[index];
        try {
          const saved = await saveSchedule(toScheduleSaveRequest(day));
          if (!mountedRef.current) return;
          applySaved(index, saved);
          onDaySavedRef.current?.(index, day, saved);
        } catch (error) {
          if (!mountedRef.current) return;
          logger.error("[일정 저장] 실패", error);
          failures.push(`${day.dayNumber}일차: ${error.message}`);
        }
      }

      savingRef.current = false;
      setState((prev) => ({
        saving: false,
        error: failures.length > 0 ? failures.join(" / ") : null,
        savedCount: failures.length > 0 ? prev.savedCount : prev.savedCount + 1,
      }));
    },
    [applySaved],
  );

  const clearError = useCallback(() => setState((prev) => ({ ...prev, error: null })), []);

  return { ...state, save, clearError };
}
