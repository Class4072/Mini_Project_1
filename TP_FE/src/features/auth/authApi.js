import { apiClient } from "../../api/client";
import { env } from "../../config/env";
import { AUTH_PATHS, isAuthProvider } from "./authPaths";

// 인증 요청은 401 이 와도 refresh 재시도를 하지 않는다 (api/client.js interceptor, 무한 루프 방지).
const NO_REFRESH = { skipAuthRefresh: true };

// 다른 BE API 처럼 ApiResponse<T> 로 감싸 오면 data 를, 감싸지 않으면 본문을 그대로 쓴다.
function unwrap(body) {
  return body && typeof body === "object" && "success" in body ? body.data : body;
}

// 로그인 사용자. 비로그인(401)·BE 없음(404)·통신 오류는 그대로 던진다 → AuthProvider 가 anonymous 로 처리.
export async function fetchMe() {
  const { data } = await apiClient.get(AUTH_PATHS.me, NO_REFRESH);
  const user = unwrap(data);
  if (!user || user.userId == null) return null;
  return { userId: user.userId, nickname: user.nickname ?? "", provider: user.provider ?? null };
}

// 토큰은 BE 가 HttpOnly 쿠키로 다룬다. FE 는 토큰을 읽거나 저장하지 않는다.
export async function refreshSession() {
  await apiClient.post(AUTH_PATHS.refresh, null, NO_REFRESH);
}

export async function logout() {
  await apiClient.post(AUTH_PATHS.logout, null, NO_REFRESH);
}

// 탈퇴 (화면은 다음 PR)
export async function withdraw() {
  await apiClient.delete(AUTH_PATHS.withdraw, NO_REFRESH);
}

export function loginUrl(provider) {
  return `${env.apiBaseUrl}${AUTH_PATHS.oauth2Start(provider)}`;
}

// 로그인 시작은 XHR 이 아니라 브라우저 이동이다 (BE 가 제공자 로그인 화면으로 redirect).
export function startLogin(provider) {
  if (!isAuthProvider(provider)) throw new Error(`지원하지 않는 로그인 제공자: ${provider}`);
  window.location.assign(loginUrl(provider));
}
