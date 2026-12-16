import { MOCK_DELAY_MS, MOCK_TRIP } from "../itinerary/tripApi.mock";
import { ShareExpiredError, ShareNotFoundError } from "./shareErrors";

// VITE_USE_MOCK=true 일 때 쓰는 공유·내보내기 mock.
// 토큰 "mock-missing" 은 404, "mock-expired" 는 410 화면을 볼 때 쓴다.
export const MOCK_MISSING_TOKEN = "mock-missing";
export const MOCK_EXPIRED_TOKEN = "mock-expired";

const delay = (value) =>
  new Promise((resolve) => {
    setTimeout(() => resolve(value), MOCK_DELAY_MS);
  });

export function createShareLinkMock(scheduleId) {
  const token = `mock-share-${scheduleId}`;
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  return delay({ shareUrl: `${origin}/s/${token}`, token });
}

export async function getSharedTripMock(token) {
  await delay();
  if (token === MOCK_MISSING_TOKEN) throw new ShareNotFoundError();
  if (token === MOCK_EXPIRED_TOKEN) throw new ShareExpiredError();
  // BE 와 같이 여행 메모·장소 메모는 빼서 돌려준다.
  return {
    ...MOCK_TRIP,
    memo: null,
    dailySchedules: MOCK_TRIP.dailySchedules.map((day) => ({
      ...day,
      places: day.places.map((place) => ({ ...place, memo: null })),
    })),
  };
}

export async function downloadExportMock(scheduleId, format) {
  await delay();
  const ext = format === "pdf" ? "pdf" : "xlsx";
  return {
    blob: new Blob([`mock ${format} for schedule ${scheduleId}`], { type: "text/plain" }),
    filename: `${MOCK_TRIP.title ?? "TP 일정"}_${MOCK_TRIP.startDate}.${ext}`,
  };
}
