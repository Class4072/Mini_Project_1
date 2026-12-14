// 백엔드 없이 내 일정 목록을 볼 때 쓰는 가짜 응답 (env.useMock 이 true 일 때 tripListApi 가 사용).
// 모양은 tripListApi.js 상단의 가정 필드를 따른다 (BE #38 확정 전).
export const MOCK_DELAY_MS = 400;

export const MOCK_TRIP_LIST = [
  {
    // 일정 화면 mock(tripApi.mock.js MOCK_TRIP, tripId 1)과 같은 여행: 지역·기간·일차 수·생성일을 맞춘다
    tripId: 1,
    title: "제주 2박 3일",
    regionNames: ["제주"],
    startDate: "2026-10-10",
    endDate: "2026-10-12",
    dayCount: 3,
    createdAt: "2026-10-01T10:00:00+09:00",
    updatedAt: "2026-12-10T21:30:00+09:00",
  },
  {
    // 대응하는 일정 화면 mock 이 없다 (tripApi.mock.js 는 모르는 id 에 MOCK_TRIP(제주)을 돌려준다)
    tripId: 2,
    title: null, // 생성 중이거나 제목이 없는 여행 → 화면은 지역·기간으로 제목을 만든다
    regionNames: ["부산", "경남"],
    startDate: "2026-11-02",
    endDate: "2026-11-02",
    dayCount: 1,
    createdAt: "2026-11-20T09:00:00+09:00",
    updatedAt: "2026-11-20T09:00:00+09:00",
  },
];

export function getMyTripsMock() {
  return new Promise((resolve) => {
    setTimeout(() => resolve({ success: true, data: MOCK_TRIP_LIST }), MOCK_DELAY_MS);
  });
}
