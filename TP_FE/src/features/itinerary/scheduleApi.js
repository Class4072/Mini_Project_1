import { apiClient } from "../../api/client";
import { env } from "../../config/env";
import { saveScheduleMock } from "./scheduleApi.mock";
import { toDayView } from "./toTripView";

export const SCHEDULE_PATH = "/api/v1/schedules";
export const SAVE_FAILED_MESSAGE = "저장하지 못했어요. 잠시 후 다시 시도해 주세요.";

// 실패하면 BE ApiResponse.message 가 있으면 그 문구로, 없으면 기본 문구로 Error 를 던진다.
function toSaveError(error) {
  const message = error?.response?.data?.message;
  return new Error(typeof message === "string" && message.trim() ? message : SAVE_FAILED_MESSAGE);
}

// FRONTEND.md 8장: apiClient 가 아직 ApiResponse 를 벗기지 않으므로 data.data 를 꺼낸다.
async function postSchedule(request) {
  let response;
  try {
    response = await apiClient.post(SCHEDULE_PATH, request);
  } catch (error) {
    throw toSaveError(error);
  }
  const body = response?.data;
  if (!body?.success || !body.data) throw toSaveError({ response: { data: body } });
  return body.data;
}

// PLAN-001 일정 저장 (그 일차 방문 장소를 통째로 바꾼다) → 화면용 일차(toDayView).
// request: toScheduleSaveRequest 결과 { scheduleId, places: [{ placeId, reason, memo, startTime?, endTime? }] }
export async function saveSchedule(request) {
  const raw = env.useMock ? await saveScheduleMock(request) : await postSchedule(request);
  if (raw.scheduleId !== request.scheduleId) throw new Error(SAVE_FAILED_MESSAGE);
  return toDayView(raw);
}
