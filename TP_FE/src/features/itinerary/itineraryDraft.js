/*
 * 일정 편집 상태 (순서 변경·삭제·처음 일정으로 되돌리기). 저장(PLAN-001) 전까지는 화면 안에서만 바뀐다.
 *
 * state: { initialDays, baseDays, draft, preview }
 *   - initialDays: 이 화면에서 일정을 처음 받았을 때의 일정. 저장해도 바뀌지 않는다
 *     (새로고침·다른 일정으로 이동하면 그 시점이 새 "처음")
 *   - baseDays: 마지막으로 받은(조회·저장 응답) 일정. [기존 순서로 되돌리기]는 여기로 돌아간다
 *   - draft: { [일차 index]: uid[] } — baseDays 와 순서·구성이 다른 일차만 키가 있다.
 *     baseDays 와 같아지면 키를 지운다 (dirty 해제). uid 는 baseDays·initialDays 어느 쪽 장소든 가리킬 수 있다
 *     (uid = scheduleId-placeId 라 저장해도 같은 장소는 같은 uid)
 *   - preview: { [일차 index]: { order: uid[], day: 화면용 일차 } } — 미리보기(이슈 #41) 응답.
 *     그 일차 draft 순서와 order 가 같을 때만 쓰인다. 순서를 또 바꾸면 order 가 달라져 저절로 무시되고,
 *     되돌리기·저장·처음 일정으로 되돌리기 때 지운다
 * applyDraft 로 화면용 일정을 새로 만든다. 상태의 일정 객체는 바꾸지 않는다.
 *
 * 바뀐 일차(dirty)의 표시 규칙:
 *   - 같은 순서의 미리보기 결과가 있으면(previewed) 장소별 방문 시각·체류 시간·이동 정보와
 *     일자 합계(isTotalEstimate 포함)를 미리보기 값으로 보인다. uid·reason·memo 등은 draft 값 그대로
 *   - 미리보기 결과가 없으면(계산 중·실패) 이동 정보(moveToNext·일자 합계·지도 구간 칩)는 숨기고,
 *     방문 시각은 "시간 미정"(timePending)
 *   - AI 동선 설명(routeDescription)은 미리보기가 있어도 숨긴다 (화면은 대신 "저장 후 다시 계산" 안내)
 *   - 저장할 때 시각은 미리보기가 있으면 미리보기 값을, 없으면 보내지 않는다 (toScheduleSaveRequest)
 *   - 예외: 처음 일정과 장소·순서가 완전히 같으면(restoresInitial) 순서가 같으니 처음 값이 정확하다 →
 *     미리보기는 쓰지 않고 처음 일정의 시각·체류 시간·이동 정보·일자 합계·AI 동선 설명을 그대로 보이고,
 *     저장 때 시각도 보낸다
 */

export const EMPTY_DRAFT = Object.freeze({});
export const EMPTY_PREVIEW = Object.freeze({});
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

// dayIndex 일차를 처음 일정의 순서·구성으로 (지웠던 장소도 돌아온다). 저장은 하지 않는다.
export function restoreInitialDay(draft, days, initialDays, dayIndex) {
  if (!days[dayIndex] || !initialDays[dayIndex]) return draft;
  return withOrder(draft, days, dayIndex, originalOrder(initialDays[dayIndex]));
}

// 그 일차의 화면 순서(uid[])가 처음 일정과 다른가 ([처음 일정으로 되돌리기] 표시 조건)
export function differsFromInitial(viewDay, initialDay) {
  if (!initialDay) return false;
  return !sameOrder(originalOrder(viewDay), originalOrder(initialDay));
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

// 저장된 일차(day) + 순서(uid[] 또는 없음) + 처음 일차 → 화면용 일차.
// 모든 장소에 originalStep·orderChanged·timePending, 일차에 dirty·restoresInitial 을 붙인다.
// - originalStep·orderChanged 는 마지막 저장 순서 기준. orderChanged 는 저장된 장소끼리 앞뒤가 바뀐 경우만
//   (삭제로 번호만 당겨진 장소·처음 일정에서 되살린 장소는 아님. 되살린 장소는 originalStep null)
// 미리보기 장소 값 중 순서에 따라 달라지는 것 (시각·체류·이동). 나머지(uid·reason·memo 등)는 draft 값
function previewTiming(previewPlace) {
  return {
    startTime: previewPlace.startTime,
    endTime: previewPlace.endTime,
    timeRangeLabel: previewPlace.timeRangeLabel,
    stayTimeMinutes: previewPlace.stayTimeMinutes,
    stayLabel: previewPlace.stayLabel,
    moveToNext: previewPlace.moveToNext,
    timePending: false,
  };
}

// preview 가 이 순서(order)·장소(placeId) 그대로의 결과면 그 장소 목록, 아니면 null
function matchingPreviewPlaces(preview, order, places) {
  if (!preview || !sameOrder(preview.order, order)) return null;
  const previewPlaces = preview.day?.places ?? [];
  if (previewPlaces.length !== places.length) return null;
  const samePlaces = previewPlaces.every((p, i) => p.placeId === places[i].placeId);
  return samePlaces ? previewPlaces : null;
}

export function applyDraftToDay(day, order, initialDay, preview) {
  if (!order) {
    return {
      ...day,
      dirty: false,
      restoresInitial: false,
      places: day.places.map((place) => ({
        ...place,
        originalStep: place.step,
        orderChanged: false,
        timePending: false,
      })),
    };
  }

  const savedByUid = new Map(day.places.map((place) => [place.uid, place]));
  const initialByUid = new Map((initialDay?.places ?? []).map((place) => [place.uid, place]));
  const restoresInitial = initialDay !== undefined && sameOrder(order, originalOrder(initialDay));
  // 처음 일정 그대로면 처음 장소 값(시각 포함)을, 아니면 저장된 값을 쓴다
  const sourceOf = (uid) =>
    restoresInitial ? initialByUid.get(uid) : (savedByUid.get(uid) ?? initialByUid.get(uid));
  const kept = order.filter((uid) => sourceOf(uid));
  const savedKept = kept.filter((uid) => savedByUid.has(uid));
  const savedInSavedOrder = originalOrder(day).filter((uid) => savedKept.includes(uid));
  const changed = new Set(savedKept.filter((uid, i) => savedInSavedOrder[i] !== uid));

  const places = kept.map((uid, index) => {
    const place = sourceOf(uid);
    const saved = savedByUid.get(uid);
    // 처음 일정 그대로면 처음 값(시각·체류·이동 정보)이 그 순서에 정확히 맞으므로 그대로 둔다
    const timing = restoresInitial
      ? { timePending: false }
      : {
          startTime: null,
          endTime: null,
          timeRangeLabel: TIME_PENDING_LABEL,
          timePending: true,
          moveToNext: null,
        };
    return {
      ...place,
      step: index + 1,
      originalStep: saved ? saved.step : null,
      orderChanged: changed.has(uid),
      ...timing,
    };
  });

  if (restoresInitial) {
    return {
      ...day,
      dirty: true,
      restoresInitial,
      places,
      totalMoveMinutes: initialDay.totalMoveMinutes,
      totalDistanceMeters: initialDay.totalDistanceMeters,
      isTotalEstimate: initialDay.isTotalEstimate ?? false,
      totalMoveLabel: initialDay.totalMoveLabel,
      totalDistanceLabel: initialDay.totalDistanceLabel,
      routeDescription: initialDay.routeDescription,
    };
  }

  const previewPlaces = matchingPreviewPlaces(preview, order, places);
  if (previewPlaces) {
    return {
      ...day,
      dirty: true,
      restoresInitial,
      previewed: true,
      places: places.map((place, index) => ({ ...place, ...previewTiming(previewPlaces[index]) })),
      totalMoveMinutes: preview.day.totalMoveMinutes,
      totalDistanceMeters: preview.day.totalDistanceMeters,
      isTotalEstimate: preview.day.isTotalEstimate ?? false,
      totalMoveLabel: preview.day.totalMoveLabel,
      totalDistanceLabel: preview.day.totalDistanceLabel,
      routeDescription: null,
    };
  }

  return {
    ...day,
    dirty: true,
    restoresInitial,
    places,
    totalMoveMinutes: null,
    totalDistanceMeters: null,
    isTotalEstimate: false,
    totalMoveLabel: null,
    totalDistanceLabel: null,
    routeDescription: null,
  };
}

export function applyDraft(days, draft, initialDays = [], preview = EMPTY_PREVIEW) {
  return days.map((day, index) =>
    applyDraftToDay(day, draft[index], initialDays[index], preview[index]),
  );
}

/*
 * PLAN-001 요청 본문. PLAN-001은 방문 장소를 통째로 바꾸므로 memo를 빼면 지워진다.
 * reason은 서버가 관리해 보내지 않는다(#68). 저장 뒤 AI가 다시 쓴 이유는 재조회로 받는다 (useDescriptionRefresh).
 * → 화면용 일차(applyDraftToDay 결과)의 장소에서 placeId·memo 를 그대로 보낸다
 *   (toTripView 가 응답 값을 앞뒤 공백만 정리해 담은 원래 값. 표시용 라벨 아님).
 * 시각(startTime·endTime):
 *   - 안 바뀐 일차, 처음 일정 그대로 되돌린 일차(restoresInitial): 그대로 보낸다
 *   - 바뀐 일차에 같은 순서의 미리보기가 반영돼 있으면(previewed): 미리보기 시각을 보낸다 (결정 0024)
 *   - 바뀐 일차에 미리보기가 없으면(계산 중·실패): 보내지 않는다 (예전 순서 기준 시각이라 틀림)
 */
export function toScheduleSaveRequest(viewDay) {
  return {
    scheduleId: viewDay.scheduleId,
    places: viewDay.places.map((place) => {
      const item = { placeId: place.placeId, memo: place.memo };
      if (!viewDay.dirty || viewDay.restoresInitial || viewDay.previewed) {
        item.startTime = place.startTime;
        item.endTime = place.endTime;
      }
      return item;
    }),
  };
}

/*
 * 하루 동선 최적화(#42) 요청 본문 { pinFirst, places: [{ placeId, fixed }] }. 보내는 순서는 지금 화면 순서다.
 * 고정은 화면의 "고정" 체크 하나로만 다룬다 → pinFirst 는 항상 false 로 보내고 첫 장소도 fixedUids 로 고정한다.
 * fixedUids: 고정할 장소 uid 목록 (Set 또는 배열)
 */
export function toScheduleOptimizeRequest(viewDay, fixedUids = []) {
  const fixed = new Set(fixedUids);
  return {
    pinFirst: false,
    places: viewDay.places.map((place) => ({
      placeId: place.placeId,
      fixed: fixed.has(place.uid),
    })),
  };
}

// 그 일차에 같은 장소(placeId)가 두 번 이상 있는가. 있으면 최적화 suggestion 을 쓰지 않는다
export function hasRepeatedPlaces(viewDay) {
  const ids = viewDay.places.map((place) => place.placeId);
  return new Set(ids).size !== ids.length;
}

/*
 * 최적화 응답의 placeId 순서 → 화면 순서(uid[]). 응답 장소 구성이 지금 일차와 다르면 null.
 * 같은 placeId 가 여러 번 있으면(uid -2, -3) 응답에서 나온 차례대로 지금 순서의 uid 를 짝짓는다
 * (같은 장소라 어느 uid 든 내용은 같다).
 */
export function orderFromOptimized(viewDay, placeIds) {
  const queues = new Map();
  viewDay.places.forEach((place) => {
    const queue = queues.get(place.placeId) ?? [];
    queue.push(place.uid);
    queues.set(place.placeId, queue);
  });
  if (!Array.isArray(placeIds) || placeIds.length !== viewDay.places.length) return null;
  const order = [];
  for (const placeId of placeIds) {
    const uid = queues.get(placeId)?.shift();
    if (uid === undefined) return null;
    order.push(uid);
  }
  return order;
}

// dayIndex 일차를 order(uid[]) 순서로. order 가 지금 순서(draft 또는 저장 순서)의 재배열이 아니면 그대로.
export function reorderDay(draft, days, dayIndex, order) {
  const day = days[dayIndex];
  if (!day || !Array.isArray(order)) return draft;
  const current = draft[dayIndex] ?? originalOrder(day);
  const sorted = (list) => [...list].sort();
  if (!sameOrder(sorted(current), sorted(order))) return draft;
  if (sameOrder(current, order)) return draft;
  return withOrder(draft, days, dayIndex, [...order]);
}

/*
 * 저장 뒤 재조회한 일차(freshDay, 화면용)에서 AI 가 다시 쓴 reason·routeDescription 만 savedDay 에 합친다 (결정 0035).
 * 순서·시각·이동 정보·메모는 savedDay 그대로. 장소는 uid 로 짝짓는다.
 * 두 일차의 placeId 순서가 다르면(그 사이 다른 곳에서 저장됨 등) 합치지 않고 null.
 */
export function mergeRefreshedDay(savedDay, freshDay) {
  if (!savedDay || !freshDay || savedDay.scheduleId !== freshDay.scheduleId) return null;
  const ids = (day) => day.places.map((place) => place.placeId);
  const savedIds = ids(savedDay);
  const freshIds = ids(freshDay);
  if (savedIds.length !== freshIds.length || savedIds.some((id, i) => id !== freshIds[i])) {
    return null;
  }
  const reasonByUid = new Map(freshDay.places.map((place) => [place.uid, place.reason]));
  return {
    ...savedDay,
    routeDescription: freshDay.routeDescription,
    places: savedDay.places.map((place) =>
      reasonByUid.has(place.uid) ? { ...place, reason: reasonByUid.get(place.uid) } : place,
    ),
  };
}

// ---- 상태 전이 (useItineraryDraft 의 reducer) ----

export function createEditState(days) {
  return { initialDays: days, baseDays: days, draft: EMPTY_DRAFT, preview: EMPTY_PREVIEW };
}

// action:
//   { type: "move", dayIndex, fromIndex, toIndex }
//   { type: "remove", dayIndex, uid }
//   { type: "reorder", dayIndex, order }  — 순서를 통째로 (동선 최적화 #42 결과·최적화 전으로). 재배열만 받는다
//   { type: "revert", dayIndex }          — 마지막 저장 상태로
//   { type: "restoreInitial", dayIndex }  — 처음 일정으로 (draft, 저장 안 함)
//   { type: "saved", dayIndex, day }  — 저장 응답(화면용 일차)으로 그 일차를 바꾸고 draft 를 비운다
//   { type: "previewed", dayIndex, order, day } — 미리보기 응답(화면용 일차). 지금 draft 순서가 order 일 때만
//   { type: "refreshed", dayIndex, day }  — 저장 뒤 재조회한 일차. baseDays 의 reason·routeDescription 만 바꾼다
//                                          (mergeRefreshedDay). draft·preview·initialDays 는 그대로
// revert·saved·restoreInitial 은 그 일차 preview 도 지운다.
export function editReducer(state, action) {
  const { initialDays, baseDays, draft } = state;
  const preview = state.preview ?? EMPTY_PREVIEW;
  let nextDraft = draft;
  let nextPreview = preview;
  switch (action.type) {
    case "move":
      nextDraft = movePlace(draft, baseDays, action.dayIndex, action.fromIndex, action.toIndex);
      break;
    case "remove":
      nextDraft = removePlace(draft, baseDays, action.dayIndex, action.uid);
      break;
    case "reorder":
      nextDraft = reorderDay(draft, baseDays, action.dayIndex, action.order);
      break;
    case "revert":
      nextDraft = revertDay(draft, action.dayIndex);
      nextPreview = withoutKey(preview, action.dayIndex);
      break;
    case "restoreInitial":
      nextDraft = restoreInitialDay(draft, baseDays, initialDays, action.dayIndex);
      nextPreview = withoutKey(preview, action.dayIndex);
      break;
    case "saved": {
      if (!baseDays[action.dayIndex]) return state;
      const days = baseDays.map((day, index) => (index === action.dayIndex ? action.day : day));
      return {
        initialDays,
        baseDays: days,
        draft: revertDay(draft, action.dayIndex),
        preview: withoutKey(preview, action.dayIndex),
      };
    }
    case "refreshed": {
      const merged = mergeRefreshedDay(baseDays[action.dayIndex], action.day);
      if (!merged) return state;
      return {
        ...state,
        baseDays: baseDays.map((day, index) => (index === action.dayIndex ? merged : day)),
      };
    }
    case "previewed": {
      const current = draft[action.dayIndex];
      if (!current || !action.day || !sameOrder(current, action.order ?? [])) return state;
      nextPreview = {
        ...preview,
        [action.dayIndex]: { order: [...action.order], day: action.day },
      };
      break;
    }
    default:
      return state;
  }
  if (nextDraft === draft && nextPreview === preview) return state;
  return { initialDays, baseDays, draft: nextDraft, preview: nextPreview };
}
