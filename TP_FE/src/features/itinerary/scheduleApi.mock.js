import { MOCK_DELAY_MS, MOCK_TRIP } from "./tripApi.mock";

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

// 일차별 마지막 저장 상태 { placeIds, routeDescription, places: [{ placeId, startTime, endTime }] }
let savedState = new Map();
const toSavedTimes = (places) =>
  places.map((p) => ({
    placeId: p.placeId,
    startTime: p.startTime ?? null,
    endTime: p.endTime ?? null,
  }));
export function resetSaveScheduleMock() {
  savedState = new Map(
    MOCK_TRIP.dailySchedules.map((day) => [
      day.scheduleId,
      {
        placeIds: day.places.map((p) => p.placeId),
        routeDescription: day.routeDescription,
        places: toSavedTimes(day.places),
      },
    ]),
  );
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

export function buildSaveScheduleMockResponse(request) {
  const schedule = findSchedule(request.scheduleId);
  const before = savedState.get(request.scheduleId);
  if (!schedule || !before) return null;

  const placeIds = request.places.map((item) => item.placeId);
  const routeDescription = sameIds(placeIds, before.placeIds) ? before.routeDescription : null;
  savedState.set(request.scheduleId, {
    placeIds,
    routeDescription,
    places: toSavedTimes(request.places),
  });

  const infos = placeIds.map((id) => MOCK_PLACES.get(id));
  const moves = toMoves(infos);
  const places = request.places.map((item, index) => {
    const startTime = item.startTime ?? null;
    const endTime = item.endTime ?? null;
    return {
      ...infos[index],
      step: index + 1,
      startTime,
      endTime,
      stayTimeMinutes: stayMinutes(startTime, endTime),
      reason: item.reason ?? null,
      memo: item.memo ?? null,
      moveToNext: moves[index],
    };
  });
  return toDayResponse(schedule, places, routeDescription);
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
      const response = buildSaveScheduleMockResponse(request);
      if (response) resolve(response);
      else reject(new Error("일정을 찾을 수 없습니다."));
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
