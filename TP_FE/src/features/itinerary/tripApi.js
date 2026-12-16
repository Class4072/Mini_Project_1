import { apiClient } from "../../api/client";
import { env } from "../../config/env";
import { TripForbiddenError, TripNotFoundError } from "./tripErrors";
import { getTripMock } from "./tripApi.mock";
import { toTripView } from "./toTripView";

export const tripPath = (tripId) => `/api/v1/trips/${encodeURIComponent(tripId)}`;

const TRIP_ID_PATTERN = /^\d+$/;

function isNotFound(error) {
  return error?.response?.status === 404 || error?.response?.data?.code === "TRIP_NOT_FOUND";
}

function isForbidden(error) {
  return error?.response?.status === 403 || error?.response?.data?.code === "FORBIDDEN";
}

// FRONTEND.md 8장: apiClient 가 아직 ApiResponse 를 벗기지 않으므로 data.data 를 꺼낸다.
async function fetchTrip(tripId) {
  // BE tripId 는 숫자(Long). 숫자가 아니면 요청 없이 없는 일정으로 본다.
  if (!TRIP_ID_PATTERN.test(String(tripId))) throw new TripNotFoundError();
  try {
    const { data } = await apiClient.get(tripPath(tripId));
    if (!data?.data) throw new TripNotFoundError();
    return data.data;
  } catch (error) {
    if (isNotFound(error)) throw new TripNotFoundError();
    if (isForbidden(error)) throw new TripForbiddenError();
    throw error;
  }
}

// TR-002 여행·일정 조회 → toTripView 결과. 없는 일정이면 TripNotFoundError, 권한이 없으면 TripForbiddenError.
export async function getTrip(tripId) {
  const raw = env.useMock ? await getTripMock(tripId) : await fetchTrip(tripId);
  return toTripView(raw);
}
