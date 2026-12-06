import { useCallback, useMemo, useReducer } from "react";
import { applyDraft, createEditState, editReducer } from "./itineraryDraft";

// 일차별 편집 상태(순서 변경·삭제·저장 반영). initialDays 는 toTripView 결과(처음 받은 일정)이고,
// 돌려주는 days 는 편집이 반영된 화면용 일정. 일차를 바꿔도 다른 일차의 draft 는 그대로 남는다.
export function useItineraryDraft(initialDays) {
  const [state, dispatch] = useReducer(editReducer, initialDays, createEditState);

  const days = useMemo(() => applyDraft(state.baseDays, state.draft), [state]);
  const hasChanges = Object.keys(state.draft).length > 0;

  const movePlace = useCallback(
    (dayIndex, fromIndex, toIndex) => dispatch({ type: "move", dayIndex, fromIndex, toIndex }),
    [],
  );
  const removePlace = useCallback(
    (dayIndex, uid) => dispatch({ type: "remove", dayIndex, uid }),
    [],
  );
  const revertDay = useCallback((dayIndex) => dispatch({ type: "revert", dayIndex }), []);
  const applySaved = useCallback((dayIndex, day) => dispatch({ type: "saved", dayIndex, day }), []);

  return { days, hasChanges, movePlace, removePlace, revertDay, applySaved };
}
