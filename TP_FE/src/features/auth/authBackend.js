import { env, loadAuthMockModule } from "../../config/env";
import * as realAuthApi from "./authApi";

// 인증 API 구현을 고르는 유일한 곳. 컴포넌트·훅은 loadAuthApi() 로 받은 구현만 쓴다.
//
// 개발용 mock 은 아래 세 조건이 모두 참일 때만 쓴다:
//   1) dev 서버(import.meta.env.DEV)  2) VITE_AUTH_ENABLED=true  3) VITE_AUTH_MOCK=true
// mock 모듈 로더(loadAuthMockModule)는 config/env.js 에서 import.meta.env.DEV 로 막혀 배포 빌드에서는 null 이고,
// mock 코드는 dist 에 들어가지 않는다.
export function isAuthMock(config = env) {
  return Boolean(config.isDev && config.authEnabled && config.authMock);
}

let mockModule = null;

// 구현: { fetchMe, refreshSession, logout, withdraw, startLogin }
export function loadAuthApi() {
  if (loadAuthMockModule && isAuthMock()) {
    mockModule ??= loadAuthMockModule();
    return mockModule;
  }
  return Promise.resolve(realAuthApi);
}
