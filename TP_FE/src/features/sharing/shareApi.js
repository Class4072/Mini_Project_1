import { apiClient } from "../../api/client";
import { env } from "../../config/env";
import { filenameFromContentDisposition } from "./contentDisposition";
import { createShareLinkMock, downloadExportMock, getSharedTripMock } from "./shareApi.mock";
import { ShareExpiredError, ShareNotFoundError } from "./shareErrors";

// 공유·내보내기 API (BACKEND.md 3.4 PLAN-002·003·004, 공유 조회).
// FRONTEND.md 8장: apiClient 가 아직 ApiResponse 를 벗기지 않으므로 여기서 data.data 를 꺼낸다.

export const SHARE_CREATE_PATH = "/api/v1/schedules/share";
export const sharedTripPath = (token) => `/api/v1/shares/${encodeURIComponent(token)}`;
export const exportPath = (scheduleId, format) =>
  `/api/v1/schedules/${encodeURIComponent(scheduleId)}/export/${format}`;

export const SHARE_FAILED_MESSAGE = "공유 링크를 만들지 못했어요. 잠시 후 다시 시도해 주세요.";
export const SHARED_TRIP_FAILED_MESSAGE = "공유된 일정을 불러오지 못했어요.";
export const EXPORT_FAILED_MESSAGE = "파일을 만들지 못했어요. 잠시 후 다시 시도해 주세요.";

export const EXPORT_FORMATS = ["excel", "pdf"];
const EXPORT_EXTENSIONS = { excel: "xlsx", pdf: "pdf" };
export const defaultExportFilename = (format) => `TP-일정.${EXPORT_EXTENSIONS[format]}`;

// BE 는 64자를 넘는 토큰을 찾지 않고 404 로 돌려준다. 요청 없이 같은 결과로 본다.
const MAX_TOKEN_LENGTH = 64;
// 파일 생성(특히 PDF)은 일반 요청보다 오래 걸릴 수 있어 apiClient 기본(10초)보다 길게 둔다.
const EXPORT_TIMEOUT_MS = 30000;

function messageOf(body, fallbackMessage) {
  const message = body?.message;
  return typeof message === "string" && message.trim() ? message : fallbackMessage;
}

function unwrap(response, fallbackMessage) {
  const body = response?.data;
  if (!body?.success || !body.data) throw new Error(messageOf(body, fallbackMessage));
  return body.data;
}

// PLAN-002 공유 링크 만들기. 여행의 아무 일차 ID 나 보내면 여행 전체 링크(같은 여행은 같은 링크)가 온다.
export async function createShareLink(scheduleId) {
  if (scheduleId === null || scheduleId === undefined || scheduleId === "") {
    throw new Error(SHARE_FAILED_MESSAGE);
  }
  if (env.useMock) return createShareLinkMock(scheduleId);

  let response;
  try {
    response = await apiClient.post(SHARE_CREATE_PATH, { scheduleId });
  } catch (error) {
    throw new Error(messageOf(error?.response?.data, SHARE_FAILED_MESSAGE));
  }
  const data = unwrap(response, SHARE_FAILED_MESSAGE);
  if (!data.shareUrl || !data.token) throw new Error(SHARE_FAILED_MESSAGE);
  return { shareUrl: data.shareUrl, token: data.token };
}

function toSharedTripError(error) {
  const status = error?.response?.status;
  const code = error?.response?.data?.code;
  if (status === 404 || code === "SHARE_NOT_FOUND") return new ShareNotFoundError();
  if (status === 410 || code === "SHARE_EXPIRED") return new ShareExpiredError();
  return error;
}

// 공유 조회 (로그인 없이). TripDetailResponse 를 그대로 돌려준다 (memo 는 BE 가 null 로 비움).
export async function getSharedTrip(token) {
  const value = typeof token === "string" ? token.trim() : "";
  if (!value || value.length > MAX_TOKEN_LENGTH) throw new ShareNotFoundError();
  if (env.useMock) return getSharedTripMock(value);

  let response;
  try {
    response = await apiClient.get(sharedTripPath(value));
  } catch (error) {
    throw toSharedTripError(error);
  }
  return unwrap(response, SHARED_TRIP_FAILED_MESSAGE);
}

async function readBlobText(blob) {
  if (typeof blob?.text === "function") return blob.text();
  // text() 가 없는 환경(구형 브라우저·jsdom 일부)
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });
}

// responseType 'blob' 이면 오류 응답(ApiResponse JSON)도 Blob 으로 온다. 읽어서 message 를 꺼낸다.
async function toExportError(error) {
  const data = error?.response?.data;
  let body = data;
  if (typeof Blob !== "undefined" && data instanceof Blob) {
    try {
      body = JSON.parse(await readBlobText(data));
    } catch {
      body = null;
    }
  }
  return new Error(messageOf(body, EXPORT_FAILED_MESSAGE));
}

// PLAN-003·004 엑셀·PDF 받기 → { blob, filename }. 저장(다운로드)은 호출 쪽(useExportDownload)이 한다.
export async function downloadExport(scheduleId, format) {
  if (!EXPORT_FORMATS.includes(format)) throw new Error(`지원하지 않는 형식: ${format}`);
  if (scheduleId === null || scheduleId === undefined || scheduleId === "") {
    throw new Error(EXPORT_FAILED_MESSAGE);
  }
  if (env.useMock) return downloadExportMock(scheduleId, format);

  let response;
  try {
    response = await apiClient.get(exportPath(scheduleId, format), {
      responseType: "blob",
      timeout: EXPORT_TIMEOUT_MS,
    });
  } catch (error) {
    throw await toExportError(error);
  }
  const blob = response?.data;
  if (!(blob instanceof Blob) || blob.size === 0) throw new Error(EXPORT_FAILED_MESSAGE);
  const header = response.headers?.["content-disposition"];
  return { blob, filename: filenameFromContentDisposition(header, defaultExportFilename(format)) };
}
