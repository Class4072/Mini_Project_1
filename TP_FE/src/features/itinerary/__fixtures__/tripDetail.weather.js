// 날씨 표시 확인용 TR-002 응답(data) 픽스처. 일차마다 날씨 경우가 다르다.
//   1일차 예보 흐림 (최고 19°, 강수 40%)   2일차 예보 비 (강수 80%, 비 예보 배지)
//   3일차 예보 눈 (-0.4℃ → "최고 0°")     4일차 예보 전 (AI 가정 SUNNY, 기온·강수 없음)
//   5일차 상태 없음 (칩 없음)
// 2026-12 실제 배포 DB 에는 예보가 없어(날씨 batch 미등록) 모든 일차가 4일차 모양이다.
// 장소는 날씨와 무관해 비워 둔다.
// 지난 날짜 판정(dayWeather.isPastDate)이 실행 날짜에 따라 바뀌지 않게, 테스트는 기준 시각을 이 값으로 준다.
export const WEATHER_TRIP_NOW = new Date("2026-12-12T12:00:00+09:00");
const day = (dayNumber, date, weather) => ({
  scheduleId: 900 + dayNumber,
  dayNumber,
  date,
  places: [],
  ...weather,
});

export const WEATHER_TRIP = {
  tripId: 900,
  title: "강원 날씨 확인 여행",
  status: "COMPLETED",
  regionCode: "GANGWON",
  regionName: "강원특별자치도",
  startDate: "2026-12-15",
  endDate: "2026-12-19",
  travelerCount: 2,
  transport: "CAR",
  weatherSummary: "둘째 날 비, 셋째 날 눈 예보가 있어 실내 위주로 구성했어요.",
  dailySchedules: [
    day(1, "2026-12-15", {
      weatherCondition: "CLOUDY",
      temperature: 19.4,
      precipitationProbability: 40,
    }),
    day(2, "2026-12-16", {
      weatherCondition: "RAIN",
      temperature: 16.2,
      precipitationProbability: 80,
    }),
    day(3, "2026-12-17", {
      weatherCondition: "SNOW",
      temperature: -0.4,
      precipitationProbability: 60,
    }),
    day(4, "2026-12-18", {
      weatherCondition: "SUNNY",
      temperature: null,
      precipitationProbability: null,
    }),
    day(5, "2026-12-19", {
      weatherCondition: null,
      temperature: null,
      precipitationProbability: null,
    }),
  ],
};
