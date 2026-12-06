import { MOCK_DELAY_MS, MOCK_TRIP } from "./tripApi.mock";

// 백엔드 없이 저장(PLAN-001)을 확인할 때 쓰는 가짜 응답 (env.useMock 이 true 일 때 scheduleApi 가 사용).
// 보낸 순서대로 places 를 돌려준다. 장소 정보는 MOCK_TRIP 에서 placeId 로 찾는다.
// 이동 정보·AI 동선 설명은 다시 계산 전이라 null, 시각은 보낸 값(보내지 않았으면 null).
const MOCK_PLACES = new Map(
  MOCK_TRIP.dailySchedules.flatMap((day) => day.places.map((place) => [place.placeId, place])),
);

export function buildSaveScheduleMockResponse(request) {
  const schedule = MOCK_TRIP.dailySchedules.find((day) => day.scheduleId === request.scheduleId);
  if (!schedule) return null;
  return {
    tripId: MOCK_TRIP.tripId,
    scheduleId: schedule.scheduleId,
    dayNumber: schedule.dayNumber,
    date: schedule.date,
    weatherCondition: schedule.weatherCondition,
    temperature: schedule.temperature,
    precipitationProbability: schedule.precipitationProbability,
    routeDescription: null,
    totalMoveMinutes: null,
    totalDistanceMeters: null,
    places: request.places.map((item, index) => ({
      ...MOCK_PLACES.get(item.placeId),
      step: index + 1,
      startTime: item.startTime ?? null,
      endTime: item.endTime ?? null,
      stayTimeMinutes: null,
      reason: item.reason ?? null,
      memo: item.memo ?? null,
      moveToNext: null,
    })),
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
