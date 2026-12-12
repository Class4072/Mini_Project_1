// import.meta.env 접근은 이 파일에서만 한다. (Jest 에서는 이 모듈을 mock 한다)
export const env = {
  apiBaseUrl: import.meta.env.VITE_API_BASE_URL ?? "",
  kakaoMapKey: import.meta.env.VITE_KAKAO_MAP_API_KEY ?? "",
  useMock: import.meta.env.VITE_USE_MOCK === "true",
  // 로그인 UI·인증 호출 켜기 (BE #70 전까지 기본 false, 결정 0029)
  authEnabled: import.meta.env.VITE_AUTH_ENABLED === "true",
  // 개발용 인증 mock (dev 서버 + authEnabled 일 때만 동작, features/auth/authBackend.js)
  authMock: import.meta.env.VITE_AUTH_MOCK === "true",
  isDev: import.meta.env.DEV,
};

// 개발용 인증 mock 모듈 로더 (features/auth/authBackend.js 가 쓴다).
// import.meta.env.DEV 를 이 자리에서 바로 조건으로 써야 배포 빌드에서 false 로 접혀 mock 청크가 dist 에 생기지 않는다.
// (다른 모듈로 상수를 넘겨 막으면 호출은 지워져도 청크 파일은 남는다. 2026-12-12 vite 8 빌드로 확인)
export const loadAuthMockModule = import.meta.env.DEV
  ? () => import("../features/auth/authApi.mock")
  : null;
