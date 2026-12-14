import { apiClient } from "../../api/client";
import { env } from "../../config/env";
import { logger } from "../../utils/logger";
import { generateItineraryMock } from "./tripRequestApi.mock";

export const GENERATE_ITINERARY_PATH = "/api/v1/trips";

// LLM 생성이 오래 걸려 이 요청만 타임아웃을 늘린다.
export const GENERATE_ITINERARY_TIMEOUT_MS = 120_000;

async function postGenerateItinerary(requestBody, { signal } = {}) {
  const { data } = await apiClient.post(GENERATE_ITINERARY_PATH, requestBody, {
    timeout: GENERATE_ITINERARY_TIMEOUT_MS,
    signal,
  });
  return { itineraryId: data.data.tripId };
}

// requestBody 는 toTripRequest(state) 결과. → Promise<{ itineraryId }>
// signal(AbortSignal)로 중단하면 요청을 끊고 오류로 끝난다. 서버의 생성 작업은 멈추지 않는다.
export async function generateItinerary(requestBody, { signal } = {}) {
  const startedAt = performance.now();
  try {
    const request = env.useMock ? generateItineraryMock : postGenerateItinerary;
    return await request(requestBody, { signal });
  } finally {
    // 실제 생성 시간 측정용 (logger.debug 는 개발 모드에서만 출력)
    logger.debug(`[일정 생성] ${Math.round(performance.now() - startedAt)}ms`);
  }
}
