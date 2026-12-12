import { AUTH_CALLBACK_PATH, isAuthProvider } from "./authPaths";

// 개발용 인증 mock (authBackend.js 가 dev + VITE_AUTH_ENABLED + VITE_AUTH_MOCK 일 때만 불러온다).
// authApi.js 와 같은 함수를 같은 모양으로 낸다. BE 없이 로그인·콜백·내 일정·탈퇴 흐름을 볼 때 쓴다.
// 세션은 sessionStorage 에만 둔다 (탭을 닫으면 사라짐). 진짜 토큰·쿠키는 없다.
export const MOCK_SESSION_KEY = "tp.auth.mockSession";
export const MOCK_NICKNAME = "테스트 사용자";

// 테스트에서 이동을 가로챌 수 있게 한 곳에 둔다.
export const mockNavigation = {
  go: (url) => window.location.assign(url),
};

function readSession() {
  try {
    const raw = window.sessionStorage.getItem(MOCK_SESSION_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function clearSession() {
  window.sessionStorage.removeItem(MOCK_SESSION_KEY);
}

// 실제 apiClient 의 401 오류와 같은 모양 (AuthProvider 는 response.status 로 판단)
function unauthorized() {
  return Object.assign(new Error("401 (auth mock: 세션 없음)"), {
    response: { status: 401, data: { code: "UNAUTHORIZED" } },
  });
}

export async function fetchMe() {
  const session = readSession();
  if (!session) throw unauthorized();
  return { userId: session.userId, nickname: MOCK_NICKNAME, provider: session.provider };
}

export async function refreshSession() {
  if (!readSession()) throw unauthorized();
}

export async function logout() {
  clearSession();
}

export async function withdraw() {
  clearSession();
}

// 외부(제공자)로 가지 않고 세션을 만든 뒤 바로 콜백 화면으로 간다 → 콜백 흐름도 같이 확인된다.
export function startLogin(provider) {
  if (!isAuthProvider(provider)) throw new Error(`지원하지 않는 로그인 제공자: ${provider}`);
  window.sessionStorage.setItem(MOCK_SESSION_KEY, JSON.stringify({ userId: 1, provider }));
  mockNavigation.go(AUTH_CALLBACK_PATH);
}
