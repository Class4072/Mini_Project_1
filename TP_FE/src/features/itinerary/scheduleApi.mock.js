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

// 일차별 마지막 저장 상태 { placeIds, routeDescription }
let savedState = new Map();
export function resetSaveScheduleMock() {
  savedState = new Map(
    MOCK_TRIP.dailySchedules.map((day) => [
      day.scheduleId,
      { placeIds: day.places.map((p) => p.placeId), routeDescription: day.routeDescription },
    ]),
  );
}
resetSaveScheduleMock();

const sameIds = (a, b) => a.length === b.length && a.every((id, i) => id === b[i]);

export function buildSaveScheduleMockResponse(request) {
  const schedule = MOCK_TRIP.dailySchedules.find((day) => day.scheduleId === request.scheduleId);
  const before = savedState.get(request.scheduleId);
  if (!schedule || !before) return null;

  const placeIds = request.places.map((item) => item.placeId);
  const routeDescription = sameIds(placeIds, before.placeIds) ? before.routeDescription : null;
  savedState.set(request.scheduleId, { placeIds, routeDescription });

  const infos = placeIds.map((id) => MOCK_PLACES.get(id));
  const places = request.places.map((item, index) => {
    const startTime = item.startTime ?? null;
    const endTime = item.endTime ?? null;
    const next = infos[index + 1];
    return {
      ...infos[index],
      step: index + 1,
      startTime,
      endTime,
      stayTimeMinutes: stayMinutes(startTime, endTime),
      reason: item.reason ?? null,
      memo: item.memo ?? null,
      moveToNext: next ? estimateCarMove(infos[index], next) : null,
    };
  });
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

export function saveScheduleMock(request) {
  return new Promise((resolve, reject) => {
    setTimeout(() => {
      const response = buildSaveScheduleMockResponse(request);
      if (response) resolve(response);
      else reject(new Error("일정을 찾을 수 없습니다."));
    }, MOCK_DELAY_MS);
  });
}
