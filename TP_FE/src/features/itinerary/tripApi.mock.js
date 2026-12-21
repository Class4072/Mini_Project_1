import { TripNotFoundError } from "./tripErrors";

// 백엔드 없이 일정 화면을 볼 때 쓰는 TR-002 가짜 응답 (env.useMock 이 true 일 때 tripApi 가 사용).
// 응답 모양은 BE TripDetailResponse 와 같다 (moveToNext·일자 합계·routeDescription·memo 포함, toTripView.js 상단 참고).
// 화면 확인용 특수 id: mock-failed(생성 실패), mock-generating(생성 중), mock-empty(3일차 장소 없음), mock-404(없는 일정)
export const MOCK_DELAY_MS = 500;

const place = (step, placeId, placeName, category, isIndoor, lat, lng, start, end, extra = {}) => ({
  step,
  placeId,
  placeName,
  category,
  isIndoor,
  address: null,
  imageUrl: null,
  latitude: lat,
  longitude: lng,
  startTime: start,
  endTime: end,
  stayTimeMinutes: minutesBetween(start, end),
  reason: null,
  memo: null,
  moveToNext: null,
  ...extra,
});

function minutesBetween(start, end) {
  const toMin = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  return toMin(end) - toMin(start);
}

// source: "KAKAO"(카카오 길찾기) / "ESTIMATE"(직선거리 추정, 화면에 "약 " 표시 — 결정 0021)
const move = (durationMinutes, distanceMeters, source = "KAKAO") => ({
  durationMinutes,
  distanceMeters,
  source,
});

export const MOCK_TRIP = {
  tripId: 1,
  title: null,
  status: "COMPLETED",
  regionCode: "39",
  regionName: "제주",
  regions: [{ regionCode: "39", regionName: "제주" }],
  startDate: "2026-10-10",
  endDate: "2026-10-12",
  companionType: "FRIENDS",
  travelerCount: 2,
  transport: "CAR",
  themes: ["NATURE", "CAFE"],
  placesPerDay: "NORMAL",
  startTime: "NORMAL",
  weatherSummary: "대체로 맑음",
  memo: null,
  createdAt: "2026-10-01T10:00:00+09:00",
  dailySchedules: [
    {
      scheduleId: 101,
      dayNumber: 1,
      date: "2026-10-10",
      weatherCondition: "CLOUDY",
      temperature: 19.4,
      precipitationProbability: 30,
      totalMoveMinutes: 52,
      totalDistanceMeters: 31200,
      routeDescription:
        "공항에서 가까운 용두암부터 시작해 시장에서 점심을 먹고, 동쪽 함덕으로 이동해 바다를 보며 하루를 마무리해요.",
      places: [
        place(1, 1001, "용두암", "TOUR_SPOT", false, 33.5165, 126.512, "10:00", "10:40", {
          reason: "공항에서 10분 거리라 도착 직후 가볍게 들르기 좋아요.",
          moveToNext: move(8, 2300),
        }),
        place(2, 1002, "동문재래시장", "SHOPPING", true, 33.5116, 126.5262, "11:00", "12:30", {
          reason: "흐린 날씨에도 실내에서 점심과 구경을 함께 할 수 있어요.",
          memo: "메모 · 고기국수 줄 서는 곳",
          moveToNext: move(28, 17800),
        }),
        place(3, 1003, "함덕해수욕장", "TOUR_SPOT", false, 33.5434, 126.6697, "13:00", "15:00", {
          reason: "오후 썰물 때 물빛이 가장 예뻐요.",
          moveToNext: move(16, 11100),
        }),
        place(4, 1004, "서우봉 카페거리", "CAFE", true, 33.5512, 126.6822, "15:20", "16:30", {
          reason: "해변 바로 옆이라 이동 부담 없이 쉬어 갈 수 있어요.",
          memo: "메모 · 일몰 18:05",
        }),
      ],
    },
    {
      scheduleId: 102,
      dayNumber: 2,
      date: "2026-10-11",
      weatherCondition: "SUNNY",
      temperature: 21.2,
      precipitationProbability: 0,
      totalMoveMinutes: 73,
      totalDistanceMeters: 47900,
      routeDescription:
        "동쪽 해안의 일출 명소부터 둘러보고, 햇빛이 강한 오후엔 그늘진 비자림으로 들어가요. 마지막은 월정리에서 일몰을 보는 순서라 되돌아가는 구간이 없어요.",
      places: [
        place(1, 2001, "성산일출봉", "TOUR_SPOT", false, 33.4581, 126.9425, "09:00", "10:30", {
          reason: "아침 일찍 올라야 덜 붐비고 시야가 맑아요.",
          memo: "메모 · 등반로 왕복 약 50분",
          moveToNext: move(6, 2800),
        }),
        place(2, 2002, "광치기해변", "TOUR_SPOT", false, 33.4521, 126.9244, "10:40", "11:20", {
          reason: "성산일출봉 바로 옆이라 이동 시간이 거의 없어요.",
          memo: "메모 · 썰물 시간 확인",
          moveToNext: move(12, 7100),
        }),
        place(3, 2003, "섭지코지", "TOUR_SPOT", false, 33.424, 126.9306, "11:40", "13:10", {
          reason: "근처 식당에서 점심을 함께 해결할 수 있어요.",
          memo: "점심 포함",
          moveToNext: move(38, 27000),
        }),
        place(4, 2004, "비자림", "LEISURE", false, 33.49, 126.8106, "14:00", "15:30", {
          reason: "햇빛이 강한 오후 시간이라 그늘진 숲길을 배치했어요.",
          memo: "입장료 3,000원",
          moveToNext: move(17, 11000),
        }),
        place(5, 2005, "월정리 해변", "CAFE", false, 33.5563, 126.7958, "16:00", "18:00", {
          reason: "해 질 녘 카페 창가에서 바다를 보기 좋아요.",
          memo: "메모 · 일몰 18:02",
        }),
      ],
    },
    {
      scheduleId: 103,
      dayNumber: 3,
      date: "2026-10-12",
      weatherCondition: "RAIN",
      temperature: 18.6,
      precipitationProbability: 70,
      totalMoveMinutes: 41,
      totalDistanceMeters: 29400,
      routeDescription:
        "비 예보가 있어 실내 위주로 짰어요. 서쪽 한림에서 시작해 오설록에서 차를 마시고 공항으로 돌아가는 길에 맞췄어요.",
      places: [
        place(1, 3001, "한림공원", "TOUR_SPOT", false, 33.3893, 126.2393, "10:00", "11:30", {
          reason: "온실과 동굴 구간이 있어 비가 와도 둘러볼 수 있어요.",
          moveToNext: move(18, 13600),
        }),
        place(2, 3002, "오설록 티뮤지엄", "CULTURE", true, 33.3059, 126.2895, "11:50", "13:00", {
          reason: "실내 전시와 카페를 함께 즐길 수 있어요.",
          memo: "메모 · 녹차 아이스크림",
          moveToNext: move(23, 15800, "ESTIMATE"), // 3일차는 KAKAO·ESTIMATE 섞인 일자
        }),
        place(3, 3003, "제주항공우주박물관", "CULTURE", true, 33.3044, 126.3896, "13:30", "15:00", {
          reason: "비 오는 날 아이·어른 모두 즐길 수 있는 실내 전시예요.",
        }),
      ],
    },
  ],
};

function variant(tripId) {
  switch (tripId) {
    case "mock-404":
      return null;
    case "mock-failed":
      return { ...MOCK_TRIP, status: "FAILED", dailySchedules: [] };
    case "mock-generating":
      return { ...MOCK_TRIP, status: "GENERATING", dailySchedules: [] };
    case "mock-empty":
      return {
        ...MOCK_TRIP,
        dailySchedules: MOCK_TRIP.dailySchedules.map((day) =>
          day.dayNumber === 3
            ? {
                ...day,
                places: [],
                routeDescription: null,
                totalMoveMinutes: null,
                totalDistanceMeters: null,
              }
            : day,
        ),
      };
    default:
      return withSavedDays(MOCK_TRIP);
  }
}

// 저장 mock(scheduleApi.mock.js)이 고친 일차 { [scheduleId]: BE 일차 응답 }. 기본 일정 조회에 반영해서
// 저장 뒤 재조회(결정 0035)가 BE 처럼 저장된 순서·AI 가 늦게 쓴 문구를 받게 한다. 새로고침하면 처음으로 돌아간다
let savedDays = new Map();
export function setMockSavedDay(scheduleId, day) {
  savedDays.set(scheduleId, day);
}
export function getMockSavedDay(scheduleId) {
  return savedDays.get(scheduleId) ?? null;
}
export function resetMockSavedDays() {
  savedDays = new Map();
}
function withSavedDays(trip) {
  if (savedDays.size === 0) return trip;
  return {
    ...trip,
    dailySchedules: trip.dailySchedules.map((day) => {
      const saved = savedDays.get(day.scheduleId);
      if (!saved) return day;
      const { tripId: _tripId, ...rest } = saved;
      return { ...day, ...rest };
    }),
  };
}

export function getTripMock(tripId) {
  return new Promise((resolve, reject) => {
    setTimeout(() => {
      const trip = variant(String(tripId));
      if (trip) resolve(trip);
      else reject(new TripNotFoundError());
    }, MOCK_DELAY_MS);
  });
}
