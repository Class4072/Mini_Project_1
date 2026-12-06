/*
 * 일정 편집(순서 변경) 상태. 화면 안에서만 바뀌고 저장(PLAN-001)은 아직 하지 않는다.
 *
 * draft: { [일차 index]: uid[] } — 순서를 바꾼 일차만 키가 있다. 원래 순서와 같아지면 키를 지운다.
 * 원본 일정(toTripView 결과)은 그대로 두고, applyDraft 로 화면용 일정을 새로 만든다.
 *
 * 순서가 바뀐 일차(dirty)의 표시 규칙 — 미리보기 API(이슈 #41) 전까지:
 *   - 이동 정보(moveToNext·일자 합계·지도 구간 칩)는 숨긴다 (예전 순서 기준 값이라 틀림)
 *   - 방문 시각은 "시간 미정" (timePending)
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

// dayIndex 일차에서 fromIndex 번째 장소를 toIndex 로 옮긴다 (0부터). 잘못된 index 면 그대로 돌려준다.
export function movePlace(draft, days, dayIndex, fromIndex, toIndex) {
  const day = days[dayIndex];
  if (!day) return draft;
  const original = originalOrder(day);
  const current = draft[dayIndex] ?? original;
  const inRange = (index) => Number.isInteger(index) && index >= 0 && index < current.length;
  if (!inRange(fromIndex) || !inRange(toIndex) || fromIndex === toIndex) return draft;

  const moved = arrayMove(current, fromIndex, toIndex);
  if (sameOrder(moved, original)) return withoutKey(draft, dayIndex);
  return { ...draft, [dayIndex]: moved };
}

export function revertDay(draft, dayIndex) {
  return withoutKey(draft, dayIndex);
}

export function isDayDirty(draft, dayIndex) {
  return Boolean(draft[dayIndex]);
}

// 원본 일차 + 순서(uid[] 또는 없음) → 화면용 일차.
// 모든 장소에 originalStep·orderChanged·timePending, 일차에 dirty 를 붙인다.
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
  const places = order
    .map((uid) => byUid.get(uid))
    .filter(Boolean)
    .map((place, index) => ({
      ...place,
      step: index + 1,
      originalStep: place.step,
      orderChanged: place.step !== index + 1,
      moveToNext: null,
      startTime: null,
      endTime: null,
      timeRangeLabel: TIME_PENDING_LABEL,
      timePending: true,
    }));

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
