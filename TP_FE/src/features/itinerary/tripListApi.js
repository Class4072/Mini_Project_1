import { apiClient } from "../../api/client";
import { env } from "../../config/env";
import { isAuthMock } from "../auth/authBackend";
import { daysBetween } from "../trip-request/date";
import { getMyTripsMock } from "./tripListApi.mock";

// 내 여행 목록 (#38, 결정 0015 가정 필드 방식). BE 가 확정되면 이 파일만 고친다.
//
// 가정 API: GET /api/v1/trips (로그인 사용자의 여행 목록, 쿠키 인증)
// 가정 필드 (#38 제안):
//   tripId, title, regionNames(string[]) 또는 regionName(string), startDate, endDate,
//   dayCount, createdAt, updatedAt
// 응답 형태(배열 / 페이지 객체)와 정렬은 BE 가 정한다 → normalizeTripList 에서 하나로 맞춘다.
// FE 는 따로 정렬하지 않고 받은 순서 그대로 보인다.
// TODO(#38): 페이지네이션이 정해지면 요청 파라미터와 "더 보기"를 붙인다. 지금은 전체를 받는다고 가정한다.
export const TRIP_LIST_PATH = "/api/v1/trips";

const textOrNull = (value) => (typeof value === "string" && value.trim() ? value.trim() : null);

// ApiResponse 로 감쌌으면 data 를 꺼낸다.
function unwrap(body) {
  return body && typeof body === "object" && !Array.isArray(body) && "success" in body
    ? body.data
    : body;
}

// 배열 또는 페이지 객체(Spring Page content, items, trips)에서 목록 배열을 찾는다.
function toArray(data) {
  if (Array.isArray(data)) return data;
  if (data && typeof data === "object") {
    for (const key of ["content", "items", "trips"]) {
      if (Array.isArray(data[key])) return data[key];
    }
  }
  return [];
}

function toRegionNames(raw) {
  if (Array.isArray(raw.regionNames)) return raw.regionNames.map(textOrNull).filter(Boolean);
  if (Array.isArray(raw.regions)) {
    return raw.regions.map((r) => textOrNull(r?.regionName ?? r?.name)).filter(Boolean);
  }
  const single = textOrNull(raw.regionName);
  return single ? [single] : [];
}

// 일차 수: BE 값이 있으면 그대로, 없으면 시작·종료일로 센다 (같은 날이면 1일).
function toDayCount(raw) {
  if (Number.isInteger(raw.dayCount) && raw.dayCount > 0) return raw.dayCount;
  const diff = daysBetween(raw.startDate, raw.endDate);
  return diff === null || diff < 0 ? null : diff + 1;
}

// 목록 항목 내부 형태 (화면은 이 모양만 안다)
export function normalizeTripListItem(raw) {
  if (!raw || typeof raw !== "object") return null;
  const tripId = raw.tripId ?? raw.id;
  if (tripId === undefined || tripId === null || tripId === "") return null;
  return {
    tripId: String(tripId),
    title: textOrNull(raw.title),
    regionNames: toRegionNames(raw),
    startDate: raw.startDate ?? null,
    endDate: raw.endDate ?? null,
    dayCount: toDayCount(raw),
    createdAt: raw.createdAt ?? null,
    updatedAt: raw.updatedAt ?? null,
  };
}

export function normalizeTripList(body) {
  return toArray(unwrap(body)).map(normalizeTripListItem).filter(Boolean);
}

// VITE_USE_MOCK 이거나 개발용 인증 mock(로그인이 가짜라 BE 에 물어볼 수 없음)이면 mock 목록.
export async function getMyTrips() {
  if (env.useMock || isAuthMock()) return normalizeTripList(await getMyTripsMock());
  const { data } = await apiClient.get(TRIP_LIST_PATH);
  return normalizeTripList(data);
}
