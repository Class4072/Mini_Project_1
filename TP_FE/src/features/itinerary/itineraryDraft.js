/*
 * 일정 편집 상태 (순서 변경·삭제). 저장(PLAN-001) 전까지는 화면 안에서만 바뀐다.
 *
 * state: { baseDays, draft }
 *   - baseDays: 마지막으로 받은(조회·저장 응답) 일정. 되돌리기는 여기로 돌아간다
 *   - draft: { [일차 index]: uid[] } — 순서를 바꾸거나 장소를 뺀 일차만 키가 있다.
 *     원래 순서·구성과 같아지면 키를 지운다 (dirty 해제)
 * applyDraft 로 화면용 일정을 새로 만든다. baseDays 객체는 바꾸지 않는다.
 *
 * 바뀐 일차(dirty)의 표시 규칙 — 미리보기 API(이슈 #41) 전까지:
 *   - 이동 정보(moveToNext·일자 합계·지도 구간 칩)는 숨긴다 (예전 순서 기준 값이라 틀림)
 *   - 방문 시각은 "시간 미정" (timePending). 저장할 때도 시각은 보내지 않는다
 *   - AI 동선 설명(routeDescription)은 숨긴다 (화면은 대신 "저장 후 다시 계산" 안내)
 */

export const EMPTY_DRAFT = Object.freeze({});
export const TIME_PENDING_LABEL = "시간 미정";

function originalOrder(day) {
  return (day?.places ?? []).map((place) => place.uid);
}

function sameOrder(a, b) {
  return a.length === b.length && a.every((uid, index) => uid === b[index]);
}

export function arrayMove(list, fromIndex, toIndex) {
  const next = [...list];
  const [item] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, item);
  return next;
}

function withoutKey(draft, key) {
  if (!(key in draft)) return draft;
  const next = { ...draft };
  delete next[key];
  return next;
}

function withOrder(draft, days, dayIndex, order) {
  if (sameOrder(order, originalOrder(days[dayIndex]))) return withoutKey(draft, dayIndex);
  return { ...draft, [dayIndex]: order };
}

// dayIndex 일차에서 fromIndex 번째 장소를 toIndex 로 옮긴다 (0부터). 잘못된 index 면 그대로 돌려준다.
export function movePlace(draft, days, dayIndex, fromIndex, toIndex) {
  const day = days[dayIndex];
  if (!day) return draft;
  const current = draft[dayIndex] ?? originalOrder(day);
  const inRange = (index) => Number.isInteger(index) && index >= 0 && index < current.length;
  if (!inRange(fromIndex) || !inRange(toIndex) || fromIndex === toIndex) return draft;
  return withOrder(draft, days, dayIndex, arrayMove(current, fromIndex, toIndex));
}

// dayIndex 일차에서 uid 장소를 뺀다. 없는 장소면 그대로 돌려준다.
export function removePlace(draft, days, dayIndex, uid) {
  const day = days[dayIndex];
  if (!day) return draft;
  const current = draft[dayIndex] ?? originalOrder(day);
  if (!current.includes(uid)) return draft;
  return withOrder(
    draft,
    days,
    dayIndex,
    current.filter((item) => item !== uid),
  );
}

export function revertDay(draft, dayIndex) {
  return withoutKey(draft, dayIndex);
}

export function isDayDirty(draft, dayIndex) {
  return Boolean(draft[dayIndex]);
}

// 원본 일차 + 순서(uid[] 또는 없음) → 화면용 일차.
// 모든 장소에 originalStep·orderChanged·timePending, 일차에 dirty 를 붙인다.
// orderChanged 는 남은 장소끼리의 앞뒤 순서가 바뀐 경우만 (삭제로 번호만 당겨진 장소는 아님).
export function applyDraftToDay(day, order) {
  if (!order) {
    return {
      ...day,
      dirty: false,
      places: day.places.map((place) => ({
        ...place,
        originalStep: place.step,
        orderChanged: false,
        timePending: false,
      })),
    };
  }

  const byUid = new Map(day.places.map((place) => [place.uid, place]));
  const kept = order.filter((uid) => byUid.has(uid));
  const keptInOriginalOrder = originalOrder(day).filter((uid) => kept.includes(uid));
  const places = kept.map((uid, index) => {
    const place = byUid.get(uid);
    return {
      ...place,
      step: index + 1,
      originalStep: place.step,
      orderChanged: keptInOriginalOrder[index] !== uid,
      moveToNext: null,
      startTime: null,
      endTime: null,
      timeRangeLabel: TIME_PENDING_LABEL,
      timePending: true,
    };
  });

  return {
    ...day,
    dirty: true,
    places,
    totalMoveMinutes: null,
    totalDistanceMeters: null,
    totalMoveLabel: null,
    totalDistanceLabel: null,
    routeDescription: null,
  };
}

export function applyDraft(days, draft) {
  return days.map((day, index) => applyDraftToDay(day, draft[index]));
}

/*
 * PLAN-001 요청 본문. PLAN-001 은 그 일차 방문 장소를 통째로 바꾸므로 reason·memo 를 빼면 지워진다.
 * → 화면용 일차(applyDraftToDay 결과)의 장소에서 placeId·reason·memo 를 그대로 보낸다
 *   (toTripView 가 응답 값을 앞뒤 공백만 정리해 담은 원래 값. 표시용 라벨 아님).
 * 바뀐 일차(dirty)는 시각을 보내지 않는다 (예전 순서 기준 시각이라 틀림). 안 바뀐 일차는 시각도 그대로.
 */
export function toScheduleSaveRequest(viewDay) {
  return {
    scheduleId: viewDay.scheduleId,
    places: viewDay.places.map((place) => {
      const item = { placeId: place.placeId, reason: place.reason, memo: place.memo };
      if (!viewDay.dirty) {
        item.startTime = place.startTime;
        item.endTime = place.endTime;
      }
      return item;
    }),
  };
}

// ---- 상태 전이 (useItineraryDraft 의 reducer) ----

export function createEditState(days) {
  return { baseDays: days, draft: EMPTY_DRAFT };
}

// action:
//   { type: "move", dayIndex, fromIndex, toIndex }
//   { type: "remove", dayIndex, uid }
//   { type: "revert", dayIndex }
//   { type: "saved", dayIndex, day }  — 저장 응답(화면용 일차)으로 그 일차를 바꾸고 draft 를 비운다
export function editReducer(state, action) {
  const { baseDays, draft } = state;
  let nextDraft = draft;
  switch (action.type) {
    case "move":
      nextDraft = movePlace(draft, baseDays, action.dayIndex, action.fromIndex, action.toIndex);
      break;
    case "remove":
      nextDraft = removePlace(draft, baseDays, action.dayIndex, action.uid);
      break;
    case "revert":
      nextDraft = revertDay(draft, action.dayIndex);
      break;
    case "saved": {
      if (!baseDays[action.dayIndex]) return state;
      const days = baseDays.map((day, index) => (index === action.dayIndex ? action.day : day));
      return { baseDays: days, draft: revertDay(draft, action.dayIndex) };
    }
    default:
      return state;
  }
  return nextDraft === draft ? state : { baseDays, draft: nextDraft };
}
