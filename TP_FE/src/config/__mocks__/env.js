// Jest 용 env mock. jest.setup.js 에서 jest.mock('./src/config/env') 로 자동 적용된다.
export const env = {
  apiBaseUrl: "",
  kakaoMapKey: "test-kakao-key",
  useMock: true,
  authEnabled: false,
  authMock: false,
  isDev: false,
};

// 테스트는 dev 와 같이 mock 로더가 있는 상태. 실제 사용 여부는 env.isDev·authEnabled·authMock 로 정한다.
export const loadAuthMockModule = () => import("../../features/auth/authApi.mock");
