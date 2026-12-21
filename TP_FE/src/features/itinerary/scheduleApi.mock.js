import { MOCK_DELAY_MS, MOCK_TRIP, resetMockSavedDays, setMockSavedDay } from "./tripApi.mock";

/*
 * 백엔드 없이 저장(PLAN-001)을 확인할 때 쓰는 가짜 응답 (env.useMock 이 true 일 때 scheduleApi 가 사용).
 *
 * ── BE 규칙 흉내 ──────────────────────────────────────────────────
 * 근거: BACKEND.md PLAN-001, PR #37 (feat/27-schedule-move-info) 의
 *   ScheduleCommandService.replacePlaces / TripDtos.kt / RouteLegCalculator.kt(MoveEstimator)
 *   - places: 보낸 순서대로. 장소 정보는 MOCK_TRIP 에서 placeId 로 찾는다
 *   - stayTimeMinutes: startTime·endTime 이 둘 다 있고 끝이 시작보다 앞이 아니면 그 차이(분), 아니면 null
 *   - moveToNext: 마지막 장소는 null. 나머지는 자동차 추정식(결정 0018) — 하버사인 직선거리 × 1.3,
 *     시속 30km, 초는 반올림 후 분 올림, source "ESTIMATE" (mock 은 카카오 길찾기를 부르지 않는다)
 *   - totalMoveMinutes·totalDistanceMeters: 장소 2곳 이상이고 모든 구간이 있을 때만 합계, 아니면 null
 *   - routeDescription: 보낸 장소(placeId)·순서가 저장 전과 같으면 기존 값 유지, 다르면 null
 *     (저장 전 상태는 이 모듈 안에 기억한다. 새로고침하면 MOCK_TRIP 으로 돌아간다)
 *   - reason: 서버가 관리한다 (PR #115, #68). 요청의 reason 은 쓰지 않고 같은 장소(앞에서부터 짝지음)의 지금 이유를
 *     옮긴다. 새 장소는 null. 다른 순서에서 원본(MOCK_TRIP) 순서로 되돌리면 원본 이유·설명을 되살린다
 *   - 저장 뒤 AI 갱신(@Async) 흉내: 순서가 바뀌었고 원본 복원이 아니면, 일정 시간 뒤 이 일차의 routeDescription 과
 *     새 장소·위치가 바뀐 장소의 reason 을 "(mock AI)" 문구로 채운다. 그 사이 다시 저장하면 버린다.
 *     저장된 일차는 getTripMock(기본 일정)에도 반영된다 (저장 뒤 재조회 확인용, 결정 0035)
 *     지연은 브라우저 콘솔 localStorage "tp.mock.aiRefreshDelayMs": 밀리초 숫자(기본 8000), "never" 면 채우지 않음(시간 초과 확인)
 *
 * 미리보기(POST /api/v1/schedules/preview, 이슈 #41) — 근거: TP_DOCS/api/schedule-edit-rules.md 2장,
 * PR #51 (feat/41-schedule-preview) ScheduleService.previewSchedule / RoutePreviewService.isBacktrack
 *   - 저장 상태는 바꾸지 않는다. 이동값은 위 저장과 같은 자동차 추정식
 *   - 첫 장소 시작: 요청 places[0].startTime → 저장 상태의 그 일차 첫 장소 startTime → "10:00"
 *   - 체류: 요청 startTime·endTime 차이 → 저장 상태의 같은 placeId 체류 시간 → 60분
 *   - 다음 장소 시작 = 직전 endTime + 직전 이동분, 종료 = 시작 + 체류 (시각은 23:59 상한)
 *   - moveToNext.backtrack: A→B→C 에서 A→B·B→C 직선거리가 둘 다 200m 이상이고
 *     진행 방향(위경도 차 벡터) cos < -0.35 이면 B 의 구간에 true
 *   - 일자 합계는 저장과 같은 규칙, routeDescription 은 null
 *
 * 하루 동선 최적화(POST /api/v1/schedules/{scheduleId}/optimize, 이슈 #42) — 근거: TP_DOCS/api/schedule-edit-rules.md 3장,
 * BE ScheduleService.optimizeSchedule, TP_AI app/core/route_planner.py RoutePlanner.optimize_day_route
 *   - 저장 상태는 바꾸지 않는다. places 를 생략하면 저장 상태의 그 일차 장소(fixed 없음)로 한다
 *   - BE: 장소가 2곳 이하면 AI 를 부르지 않고 그대로 + 이동 합계 모두 0 + suggestion null
 *   - AI 거리: 하버사인(지구 반경 6371km) km 소수 둘째 자리 반올림, 미터는 km × 1000 반올림
 *   - AI 시간(분, 구간마다): 0.1km 이하 0분. WALK max(3, ⌈km×1.15/4.5h⌉),
 *     PUBLIC_TRANSIT max(8, ⌈km×1.25/22h⌉+8), 그 밖(CAR) max(5, ⌈km×1.25/38h⌉+5)
 *   - 고정: pinFirst 면 0번, fixed 면 보낸 목록의 그 인덱스. 자유 슬롯이 1개 이하면 그대로
 *   - 정렬: 앞 슬롯에서 가장 가까운 자유 장소(Nearest Neighbor) → 자유 슬롯 두 곳 맞바꾸기를 개선이 없을 때까지
 *     ((분, 미터) 사전순 비교). 원래보다 나아지지 않으면 원래 순서 + suggestion null
 *   - suggestion: 원래 위치에서 가장 많이 옮겨진 장소(1번 이후)와 그 앞 장소로
 *     "{장소}은(는) {앞 장소} 바로 다음 순서가 N분 더 짧아요", 분이 같고 거리만 줄면
 *     "{장소}을(를) {앞 장소} 바로 다음으로 옮기면 이동 거리가 Nm 줄어요"
 * ──────────────────────────────────────────────────────────────────
 */

const MOCK_PLACES = new Map(
  MOCK_TRIP.dailySchedules.flatMap((day) => day.places.map((place) => [place.placeId, place])),
);

const EARTH_RADIUS_METERS = 6_371_000;
const ROAD_DETOUR_FACTOR = 1.3;
const CAR_METERS_PER_SECOND = 30_000 / 3_600;

const toRadians = (degrees) => (degrees * Math.PI) / 180;

// BE Geo.distanceMeters (하버사인)
export function distanceMeters(from, to) {
  const dLat = toRadians(to.latitude - from.latitude);
  const dLng = toRadians(to.longitude - from.longitude);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(from.latitude)) * Math.cos(toRadians(to.latitude)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.sqrt(Math.min(1, a)));
}

// BE MoveEstimator.estimate(CAR) + RouteLegCalculator.ceilMinutes
export function estimateCarMove(from, to) {
  const distance = Math.round(distanceMeters(from, to) * ROAD_DETOUR_FACTOR);
  const seconds = Math.round(distance / CAR_METERS_PER_SECOND);
  return { durationMinutes: Math.ceil(seconds / 60), distanceMeters: distance, source: "ESTIMATE" };
}

// BE SchedulePlaceResponse.stayMinutes ("HH:mm" 또는 "HH:mm:ss")
export function stayMinutes(start, end) {
  if (!start || !end) return null;
  const toMinutes = (time) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
  const diff = toMinutes(end) - toMinutes(start);
  return diff >= 0 ? diff : null;
}

const BACKTRACK_MIN_METERS = 200;
const BACKTRACK_COS_THRESHOLD = -0.35;

// BE RoutePreviewService.isBacktrack: A(prev) → B(curr) → C(next) 에서 B → C 가 되돌아가는 구간인가
export function isBacktrack(prev, curr, next) {
  if (
    distanceMeters(prev, curr) < BACKTRACK_MIN_METERS ||
    distanceMeters(curr, next) < BACKTRACK_MIN_METERS
  ) {
    return false;
  }
  const ab = [curr.latitude - prev.latitude, curr.longitude - prev.longitude];
  const bc = [next.latitude - curr.latitude, next.longitude - curr.longitude];
  const magAB = Math.hypot(...ab);
  const magBC = Math.hypot(...bc);
  if (magAB === 0 || magBC === 0) return false;
  return (ab[0] * bc[0] + ab[1] * bc[1]) / (magAB * magBC) < BACKTRACK_COS_THRESHOLD;
}

// ---- 시각 ("HH:mm" ↔ 분) ----
export const DEFAULT_START_TIME = "10:00";
export const DEFAULT_STAY_MINUTES = 60;
const LAST_MINUTE_OF_DAY = 23 * 60 + 59;

const toMinutes = (time) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
const toTime = (minutes) =>
  `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
const clampToDay = (minutes) => Math.min(minutes, LAST_MINUTE_OF_DAY);

// 일차별 마지막 저장 상태 { placeIds, routeDescription, places: [{ placeId, startTime, endTime, reason }], generation }
let savedState = new Map();
const toSavedTimes = (places, reasons = []) =>
  places.map((p, index) => ({
    placeId: p.placeId,
    startTime: p.startTime ?? null,
    endTime: p.endTime ?? null,
    reason: reasons[index] ?? null,
  }));
export function resetSaveScheduleMock() {
  savedState = new Map(
    MOCK_TRIP.dailySchedules.map((day) => [
      day.scheduleId,
      {
        placeIds: day.places.map((p) => p.placeId),
        routeDescription: day.routeDescription,
        places: toSavedTimes(
          day.places,
          day.places.map((p) => p.reason),
        ),
        generation: 0,
      },
    ]),
  );
  resetMockSavedDays();
}
resetSaveScheduleMock();

const sameIds = (a, b) => a.length === b.length && a.every((id, i) => id === b[i]);

// 장소 정보(placeId 순서) → 구간 이동(마지막은 null). withBacktrack 이면 미리보기처럼 backtrack 을 붙인다
function toMoves(infos, { withBacktrack = false } = {}) {
  return infos.map((info, index) => {
    const next = infos[index + 1];
    if (!next) return null;
    const move = estimateCarMove(info, next);
    if (!withBacktrack) return move;
    const prev = infos[index - 1];
    return { ...move, backtrack: Boolean(prev) && isBacktrack(prev, info, next) };
  });
}

function toDayResponse(schedule, places, routeDescription) {
  const moves = places.slice(0, -1).map((place) => place.moveToNext);
  const complete = places.length >= 2 && moves.every(Boolean);
  return {
    tripId: MOCK_TRIP.tripId,
    scheduleId: schedule.scheduleId,
    dayNumber: schedule.dayNumber,
    date: schedule.date,
    weatherCondition: schedule.weatherCondition,
    temperature: schedule.temperature,
    precipitationProbability: schedule.precipitationProbability,
    routeDescription,
    totalMoveMinutes: complete ? moves.reduce((sum, m) => sum + m.durationMinutes, 0) : null,
    totalDistanceMeters: complete ? moves.reduce((sum, m) => sum + m.distanceMeters, 0) : null,
    places,
  };
}

const findSchedule = (scheduleId) =>
  MOCK_TRIP.dailySchedules.find((day) => day.scheduleId === scheduleId);

// 새 순서의 장소마다 이전 순서에서 몇 번째였는지 (새 장소 null). 같은 장소가 여러 번이면 앞에서부터 짝짓는다 (BE matchPrevious)
function matchPrevious(before, after) {
  const remaining = new Map();
  before.forEach((id, index) => remaining.set(id, [...(remaining.get(id) ?? []), index]));
  return after.map((id) => remaining.get(id)?.shift() ?? null);
}

function buildDay(schedule, items, reasons, routeDescription) {
  const infos = items.map((item) => MOCK_PLACES.get(item.placeId));
  const moves = toMoves(infos);
  const places = items.map((item, index) => {
    const startTime = item.startTime ?? null;
    const endTime = item.endTime ?? null;
    return {
      ...infos[index],
      step: index + 1,
      startTime,
      endTime,
      stayTimeMinutes: stayMinutes(startTime, endTime),
      reason: reasons[index] ?? null,
      memo: item.memo ?? null,
      moveToNext: moves[index],
    };
  });
  return toDayResponse(schedule, places, routeDescription);
}

// 저장 응답. 저장 상태를 바꾸고, 저장된 일차를 getTripMock 에도 반영한다.
// 돌려주는 값의 refresh 는 AI 갱신을 흉내 낼 때 쓸 정보(없으면 null). 응답 본문에는 넣지 않는다 (saveScheduleMock)
function saveDay(request) {
  const schedule = findSchedule(request.scheduleId);
  const before = savedState.get(request.scheduleId);
  if (!schedule || !before) return null;

  const placeIds = request.places.map((item) => item.placeId);
  const sameOrder = sameIds(placeIds, before.placeIds);
  const restoresOriginal =
    !sameOrder &&
    sameIds(
      placeIds,
      schedule.places.map((p) => p.placeId),
    );
  const previousIndex = matchPrevious(before.placeIds, placeIds);
  const reasons = restoresOriginal
    ? schedule.places.map((p) => p.reason ?? null)
    : previousIndex.map((index) => (index === null ? null : before.places[index].reason));
  let routeDescription = null;
  if (sameOrder) routeDescription = before.routeDescription;
  else if (restoresOriginal) routeDescription = schedule.routeDescription;

  const generation = before.generation + 1;
  savedState.set(request.scheduleId, {
    placeIds,
    routeDescription,
    places: toSavedTimes(request.places, reasons),
    generation,
  });
  const day = buildDay(schedule, request.places, reasons, routeDescription);
  setMockSavedDay(request.scheduleId, day);

  const needsRefresh = !sameOrder && !restoresOriginal && placeIds.length > 0;
  const rewrite = previousIndex.map((index, i) => index === null || index !== i);
  return {
    day,
    refresh: needsRefresh ? { scheduleId: request.scheduleId, generation, request, rewrite } : null,
  };
}

export function buildSaveScheduleMockResponse(request) {
  return saveDay(request)?.day ?? null;
}

// AI 갱신 결과를 저장 상태에 쓴다. 그 사이 다시 저장했으면(세대가 다르면) 버리고 false
export function applyMockAiRefresh({ scheduleId, generation, request, rewrite }) {
  const schedule = findSchedule(scheduleId);
  const current = savedState.get(scheduleId);
  if (!schedule || !current || current.generation !== generation) return false;
  const names = request.places.map((item) => MOCK_PLACES.get(item.placeId)?.placeName ?? "장소");
  const reasons = current.places.map((place, index) =>
    rewrite[index] || !place.reason
      ? `(mock AI) ${index === 0 ? "하루의 시작으로" : `${names[index - 1]} 다음으로`} 들르기 좋아요.`
      : place.reason,
  );
  const routeDescription = `(mock AI) ${names.join(" → ")} 순서로 다시 짠 동선이에요.`;
  savedState.set(scheduleId, {
    ...current,
    routeDescription,
    places: current.places.map((place, index) => ({ ...place, reason: reasons[index] })),
  });
  setMockSavedDay(scheduleId, buildDay(schedule, request.places, reasons, routeDescription));
  return true;
}

export const MOCK_AI_REFRESH_DELAY_MS = 8000;
const AI_REFRESH_DELAY_KEY = "tp.mock.aiRefreshDelayMs";

// null 이면 채우지 않는다 ("never")
function aiRefreshDelayMs() {
  let value = null;
  try {
    value = globalThis.localStorage?.getItem(AI_REFRESH_DELAY_KEY) ?? null;
  } catch {
    value = null;
  }
  if (value === "never") return null;
  const ms = Number(value);
  return value !== null && Number.isFinite(ms) && ms >= 0 ? ms : MOCK_AI_REFRESH_DELAY_MS;
}

// 미리보기 응답 (저장 상태는 바꾸지 않는다). 없는 일차면 null
export function buildPreviewScheduleMockResponse(request) {
  const schedule = findSchedule(request.scheduleId);
  const saved = savedState.get(request.scheduleId);
  if (!schedule || !saved) return null;

  const infos = request.places.map((item) => MOCK_PLACES.get(item.placeId));
  const moves = toMoves(infos, { withBacktrack: true });
  const savedStay = (placeId) => {
    const place = saved.places.find((p) => p.placeId === placeId);
    return place ? stayMinutes(place.startTime, place.endTime) : null;
  };

  let cursor = toMinutes(
    request.places[0]?.startTime ?? saved.places[0]?.startTime ?? DEFAULT_START_TIME,
  );
  const places = request.places.map((item, index) => {
    const stay =
      stayMinutes(item.startTime, item.endTime) ?? savedStay(item.placeId) ?? DEFAULT_STAY_MINUTES;
    const start = cursor;
    const end = clampToDay(start + stay);
    const move = moves[index];
    if (move) cursor = clampToDay(end + move.durationMinutes);
    return {
      ...infos[index],
      step: index + 1,
      startTime: toTime(start),
      endTime: toTime(end),
      stayTimeMinutes: end - start,
      reason: item.reason ?? null,
      memo: item.memo ?? null,
      moveToNext: move,
    };
  });
  return toDayResponse(schedule, places, null);
}

export function saveScheduleMock(request) {
  return new Promise((resolve, reject) => {
    setTimeout(() => {
      const saved = saveDay(request);
      if (!saved) {
        reject(new Error("일정을 찾을 수 없습니다."));
        return;
      }
      if (saved.refresh) {
        const delay = aiRefreshDelayMs();
        if (delay !== null) setTimeout(() => applyMockAiRefresh(saved.refresh), delay);
      }
      resolve(saved.day);
    }, MOCK_DELAY_MS);
  });
}

export function previewScheduleMock(request) {
  return new Promise((resolve, reject) => {
    setTimeout(() => {
      const response = buildPreviewScheduleMockResponse(request);
      if (response) resolve(response);
      else reject(new Error("일정을 찾을 수 없습니다."));
    }, MOCK_DELAY_MS);
  });
}

// ---- 하루 동선 최적화 (AI route_planner 흉내) ----

// AI RoutePlanner.calculate_distance_km (소수 둘째 자리)
export function aiDistanceKm(from, to) {
  return Math.round((distanceMeters(from, to) / 1000) * 100) / 100;
}

// AI RoutePlanner.estimate_travel_time_min
export function aiTravelMinutes(km, transport) {
  if (km <= 0.1) return 0;
  const mode = (transport ?? "CAR").toUpperCase();
  if (mode.includes("WALK")) return Math.max(3, Math.ceil(((km * 1.15) / 4.5) * 60));
  if (mode.includes("TRANSIT")) return Math.max(8, Math.ceil(((km * 1.25) / 22) * 60) + 8);
  return Math.max(5, Math.ceil(((km * 1.25) / 38) * 60) + 5);
}

function aiTotals(places, transport) {
  let minutes = 0;
  let meters = 0;
  for (let i = 0; i < places.length - 1; i += 1) {
    const km = aiDistanceKm(places[i], places[i + 1]);
    meters += Math.round(km * 1000);
    minutes += aiTravelMinutes(km, transport);
  }
  return [minutes, meters];
}

const lessThan = ([m1, d1], [m2, d2]) => m1 < m2 || (m1 === m2 && d1 < d2);

// AI RoutePlanner._build_optimize_suggestion
function aiSuggestion(before, after, savedMinutes, savedMeters) {
  const beforeIndex = new Map(before.map((p, i) => [String(p.placeId), i]));
  let target = 1;
  let maxShift = -1;
  for (let i = 1; i < after.length; i += 1) {
    const shift = Math.abs((beforeIndex.get(String(after[i].placeId)) ?? i) - i);
    if (shift > maxShift) {
      maxShift = shift;
      target = i;
    }
  }
  const prev = after[target - 1].placeName;
  const curr = after[target].placeName;
  if (savedMinutes >= 1)
    return `${curr}은(는) ${prev} 바로 다음 순서가 ${savedMinutes}분 더 짧아요`;
  if (savedMeters > 0) {
    return `${curr}을(를) ${prev} 바로 다음으로 옮기면 이동 거리가 ${savedMeters}m 줄어요`;
  }
  return null;
}

/*
 * AI RoutePlanner.optimize_day_route. places: [{ placeId, placeName, latitude, longitude, fixed }]
 * → { places, before: [분, 미터], after: [분, 미터], suggestion }
 */
export function optimizeDayRoute(places, { transport = "CAR", pinFirst = true } = {}) {
  const before = aiTotals(places, transport);
  const unchanged = { places, before, after: before, suggestion: null };
  const n = places.length;
  if (n <= 2) return unchanged;

  const fixed = new Set(
    places.map((p, i) => ((i === 0 && pinFirst) || p.fixed ? i : -1)).filter((i) => i >= 0),
  );
  const free = places.map((_, i) => i).filter((i) => !fixed.has(i));
  if (free.length <= 1) return unchanged;

  // 1. Nearest Neighbor
  const remaining = free.map((i) => places[i]);
  const result = places.map((p, i) => (fixed.has(i) ? p : null));
  for (let i = 0; i < n; i += 1) {
    if (result[i] !== null) continue;
    const prev = i > 0 ? result[i - 1] : null;
    let best = remaining[0];
    if (prev) {
      for (const candidate of remaining) {
        if (aiDistanceKm(prev, candidate) < aiDistanceKm(prev, best)) best = candidate;
      }
    }
    remaining.splice(remaining.indexOf(best), 1);
    result[i] = best;
  }

  // 2. 자유 슬롯 두 곳 맞바꾸기 (AI 는 "2-opt" 라고 부른다)
  let ordered = result;
  let bestTotals = aiTotals(ordered, transport);
  let improved = true;
  while (improved) {
    improved = false;
    for (let a = 0; a < free.length - 1; a += 1) {
      for (let b = a + 1; b < free.length; b += 1) {
        const candidate = [...ordered];
        [candidate[free[a]], candidate[free[b]]] = [candidate[free[b]], candidate[free[a]]];
        const totals = aiTotals(candidate, transport);
        if (lessThan(totals, bestTotals)) {
          ordered = candidate;
          bestTotals = totals;
          improved = true;
        }
      }
    }
  }

  if (!lessThan(bestTotals, before)) return unchanged;
  return {
    places: ordered,
    before,
    after: bestTotals,
    suggestion: aiSuggestion(places, ordered, before[0] - bestTotals[0], before[1] - bestTotals[1]),
  };
}

// 최적화 응답 (BE ScheduleOptimizeResponse 모양). 없는 일차면 null, 없는 장소면 BE 와 같은 문구로 오류
export function buildOptimizeScheduleMockResponse(scheduleId, request = {}) {
  const schedule = findSchedule(scheduleId);
  const saved = savedState.get(scheduleId);
  if (!schedule || !saved) return null;

  const items = request.places ?? saved.placeIds.map((placeId) => ({ placeId, fixed: false }));
  const missing = [...new Set(items.map((item) => item.placeId))]
    .filter((id) => !MOCK_PLACES.has(id))
    .sort((a, b) => a - b);
  if (missing.length > 0) {
    throw new Error(`존재하지 않는 장소가 포함되어 있습니다: [${missing.join(", ")}]`);
  }
  const inputs = items.map((item) => {
    const info = MOCK_PLACES.get(item.placeId);
    return {
      placeId: info.placeId,
      placeName: info.placeName,
      latitude: info.latitude,
      longitude: info.longitude,
      fixed: item.fixed === true,
    };
  });
  const toPlaces = (list) =>
    list.map((p, index) => ({ step: index + 1, placeId: p.placeId, placeName: p.placeName }));

  if (inputs.length <= 2) {
    return {
      scheduleId,
      places: toPlaces(inputs),
      beforeTotalMoveMinutes: 0,
      beforeTotalDistanceMeters: 0,
      afterTotalMoveMinutes: 0,
      afterTotalDistanceMeters: 0,
      suggestion: null,
    };
  }
  const result = optimizeDayRoute(inputs, {
    transport: MOCK_TRIP.transport,
    pinFirst: request.pinFirst ?? true,
  });
  return {
    scheduleId,
    places: toPlaces(result.places),
    beforeTotalMoveMinutes: result.before[0],
    beforeTotalDistanceMeters: result.before[1],
    afterTotalMoveMinutes: result.after[0],
    afterTotalDistanceMeters: result.after[1],
    suggestion: result.suggestion,
  };
}

export function optimizeScheduleMock(scheduleId, request) {
  return new Promise((resolve, reject) => {
    setTimeout(() => {
      try {
        const response = buildOptimizeScheduleMockResponse(scheduleId, request);
        if (response) resolve(response);
        else reject(new Error("일정을 찾을 수 없습니다."));
      } catch (error) {
        reject(error);
      }
    }, MOCK_DELAY_MS);
  });
}
