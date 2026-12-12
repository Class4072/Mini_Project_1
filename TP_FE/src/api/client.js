import axios from "axios";
import { env } from "../config/env";

// apiBaseUrl 이 비어 있으면 상대경로(/api/...)로 요청 → 개발 시 Vite proxy 를 탄다.
export const apiClient = axios.create({
  baseURL: env.apiBaseUrl,
  timeout: 10000,
  headers: { "Content-Type": "application/json" },
});

// ── 401 → refresh 1회 → 원래 요청 재시도 (결정 0029) ──────────────────────────
// AuthProvider 가 인증을 켤 때(VITE_AUTH_ENABLED=true)만 handlers 를 등록한다.
// 등록이 없으면 interceptor 는 오류를 그대로 넘겨 기존 동작과 같다.
let authHandlers = null;
let refreshPromise = null;

export function setAuthRefreshHandlers(handlers) {
  authHandlers = handlers;
  refreshPromise = null;
}

// 동시에 여러 401 이 와도 refresh 는 한 번만 부르고 진행 중인 promise 를 함께 기다린다.
function refreshOnce(handlers) {
  if (!refreshPromise) {
    refreshPromise = Promise.resolve()
      .then(() => handlers.refresh())
      .catch((refreshError) => {
        handlers.onRefreshFailed?.(refreshError);
        throw refreshError;
      })
      .finally(() => {
        refreshPromise = null;
      });
  }
  return refreshPromise;
}

apiClient.interceptors.response.use(
  (response) => response,
  async (error) => {
    const config = error?.config;
    const handlers = authHandlers;
    const retryable =
      error?.response?.status === 401 &&
      config &&
      handlers &&
      !config.skipAuthRefresh && // refresh·me·logout 요청 자체 (features/auth/authApi.js)
      !config._authRetried; // 이미 한 번 재시도한 요청
    if (!retryable) throw error;

    try {
      await refreshOnce(handlers);
    } catch {
      throw error; // refresh 실패: 원래 요청의 오류를 그대로 던진다
    }
    return apiClient.request({ ...config, _authRetried: true });
  },
);
