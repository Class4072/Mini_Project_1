import { useCallback, useMemo, useReducer } from "react";
import { applyDraft, createEditState, differsFromInitial, editReducer } from "./itineraryDraft";

// 일차별 편집 상태(순서 변경·삭제·저장 반영·처음 일정으로 되돌리기). initialDays 는 toTripView 결과
// (이 화면에서 처음 받은 일정)이고, 돌려주는 days 는 편집이 반영된 화면용 일정.
// 일차를 바꿔도 다른 일차의 draft 는 그대로 남는다.
// changedFromInitial[i]: 그 일차 화면 순서·구성이 처음 일정과 다른가 ([처음 일정으로 되돌리기] 표시)
// baseDays: 마지막으로 받은(조회·저장 응답) 일정
// applyOrder(dayIndex, order): 순서(uid[])를 통째로 바꾼다 (동선 최적화 #42 결과·최적화 전으로). 재배열만 반영된다
// applyPreview(dayIndex, order, day): 미리보기(#41) 결과. 지금 순서와 같을 때만 반영된다 (useSchedulePreview)
// applyRefreshed(dayIndex, day): 저장 뒤 재조회한 일차의 reason·routeDescription 만 합친다 (useDescriptionRefresh)
export function useItineraryDraft(initialDays) {
  const [state, dispatch] = useReducer(editReducer, initialDays, createEditState);

  const days = useMemo(
    () => applyDraft(state.baseDays, state.draft, state.initialDays, state.preview),
    [state],
  );
  const changedFromInitial = useMemo(
    () => days.map((day, index) => differsFromInitial(day, state.initialDays[index])),
    [days, state.initialDays],
  );
  const hasChanges = Object.keys(state.draft).length > 0;

  const movePlace = useCallback(
    (dayIndex, fromIndex, toIndex) => dispatch({ type: "move", dayIndex, fromIndex, toIndex }),
    [],
  );
  const removePlace = useCallback(
    (dayIndex, uid) => dispatch({ type: "remove", dayIndex, uid }),
    [],
  );
  const applyOrder = useCallback(
    (dayIndex, order) => dispatch({ type: "reorder", dayIndex, order }),
    [],
  );
  const revertDay = useCallback((dayIndex) => dispatch({ type: "revert", dayIndex }), []);
  const restoreInitial = useCallback(
    (dayIndex) => dispatch({ type: "restoreInitial", dayIndex }),
    [],
  );
  const applySaved = useCallback((dayIndex, day) => dispatch({ type: "saved", dayIndex, day }), []);
  const applyPreview = useCallback(
    (dayIndex, order, day) => dispatch({ type: "previewed", dayIndex, order, day }),
    [],
  );

  const applyRefreshed = useCallback(
    (dayIndex, day) => dispatch({ type: "refreshed", dayIndex, day }),
    [],
  );

  return {
    days,
    baseDays: state.baseDays, // 마지막으로 저장된(받은) 일정. 비교 패널의 "기존" 합계

    hasChanges,
    changedFromInitial,
    movePlace,
    removePlace,
    applyOrder,
    revertDay,
    restoreInitial,
    applySaved,
    applyPreview,
    applyRefreshed,
  };
}
