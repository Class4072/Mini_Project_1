// import.meta.env 접근은 이 파일에서만 한다. (Jest 에서는 이 모듈을 mock 한다)
export const env = {
  apiBaseUrl: import.meta.env.VITE_API_BASE_URL ?? "",
  kakaoMapKey: import.meta.env.VITE_KAKAO_MAP_API_KEY ?? "",
  useMock: import.meta.env.VITE_USE_MOCK === "true",
  // 로그인 UI·인증 호출 켜기 (BE #70 전까지 기본 false, 결정 0029)
  authEnabled: import.meta.env.VITE_AUTH_ENABLED === "true",
  isDev: import.meta.env.DEV,
};
