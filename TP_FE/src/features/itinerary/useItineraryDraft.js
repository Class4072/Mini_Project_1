import { useCallback, useMemo, useState } from "react";
import { applyDraft, EMPTY_DRAFT, movePlace, revertDay } from "./itineraryDraft";

// 일차별 순서 편집 상태. days 는 toTripView 결과(원본)이고, 돌려주는 days 는 화면용(applyDraft).
// 일차를 바꿔도 다른 일차의 draft 는 그대로 남는다.
export function useItineraryDraft(originalDays) {
  const [draft, setDraft] = useState(EMPTY_DRAFT);

  const days = useMemo(() => applyDraft(originalDays, draft), [originalDays, draft]);

  const handleMovePlace = useCallback(
    (dayIndex, fromIndex, toIndex) =>
      setDraft((prev) => movePlace(prev, originalDays, dayIndex, fromIndex, toIndex)),
    [originalDays],
  );

  const handleRevertDay = useCallback(
    (dayIndex) => setDraft((prev) => revertDay(prev, dayIndex)),
    [],
  );

  return { days, movePlace: handleMovePlace, revertDay: handleRevertDay };
}
