import { apiClient } from "../../api/client";
import { env } from "../../config/env";
import { previewScheduleMock, saveScheduleMock } from "./scheduleApi.mock";
import { toDayView } from "./toTripView";

export const SCHEDULE_PATH = "/api/v1/schedules";
export const SCHEDULE_PREVIEW_PATH = `${SCHEDULE_PATH}/preview`;
export const SAVE_FAILED_MESSAGE = "저장하지 못했어요. 잠시 후 다시 시도해 주세요.";
export const PREVIEW_FAILED_MESSAGE = "이동 시간을 미리 계산하지 못했어요";

// 요청 취소(AbortController.abort)로 난 오류인가. axios 는 CanceledError, mock 은 AbortError 를 던진다.
export function isAbortError(error) {
  return (
    error?.name === "AbortError" ||
    error?.name === "CanceledError" ||
    error?.code === "ERR_CANCELED"
  );
}

// 실패하면 BE ApiResponse.message 가 있으면 그 문구로, 없으면 기본 문구로 Error 를 던진다.
function toScheduleError(error, fallbackMessage) {
  const message = error?.response?.data?.message;
  return new Error(typeof message === "string" && message.trim() ? message : fallbackMessage);
}

// FRONTEND.md 8장: apiClient 가 아직 ApiResponse 를 벗기지 않으므로 data.data 를 꺼낸다.
// 취소는 오류 문구로 바꾸지 않고 그대로 던진다 (호출 쪽이 isAbortError 로 구분).
async function postSchedule(path, request, fallbackMessage, config) {
  let response;
  try {
    response = config
      ? await apiClient.post(path, request, config)
      : await apiClient.post(path, request);
  } catch (error) {
    if (isAbortError(error)) throw error;
    throw toScheduleError(error, fallbackMessage);
  }
  const body = response?.data;
  if (!body?.success || !body.data) {
    throw toScheduleError({ response: { data: body } }, fallbackMessage);
  }
  return body.data;
}

function abortError() {
  const error = new Error("요청이 취소되었습니다.");
  error.name = "AbortError";
  return error;
}

// mock 은 signal 을 받지 않으므로 여기서 취소를 흉내 낸다
function withAbort(promise, signal) {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(abortError());
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(abortError());
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", onAbort));
  });
}

// PLAN-001 일정 저장 (그 일차 방문 장소를 통째로 바꾼다) → 화면용 일차(toDayView).
// request: toScheduleSaveRequest 결과 { scheduleId, places: [{ placeId, reason, memo, startTime?, endTime? }] }
export async function saveSchedule(request) {
  const raw = env.useMock
    ? await saveScheduleMock(request)
    : await postSchedule(SCHEDULE_PATH, request, SAVE_FAILED_MESSAGE);
  if (raw.scheduleId !== request.scheduleId) throw new Error(SAVE_FAILED_MESSAGE);
  return toDayView(raw);
}

// 편집 미리보기 (이슈 #41, PR #51, TP_DOCS/api/schedule-edit-rules.md 2장) → 화면용 일차(toDayView).
// 저장하지 않고 그 순서의 구간 이동·방문 시각을 다시 계산한다. 요청 본문은 저장과 같다 (toScheduleSaveRequest).
// signal 로 취소하면 취소 오류를 그대로 던진다.
export async function previewSchedule(request, { signal } = {}) {
  const raw = env.useMock
    ? await withAbort(previewScheduleMock(request), signal)
    : await postSchedule(SCHEDULE_PREVIEW_PATH, request, PREVIEW_FAILED_MESSAGE, { signal });
  if (raw.scheduleId !== request.scheduleId) throw new Error(PREVIEW_FAILED_MESSAGE);
  return toDayView(raw);
}
