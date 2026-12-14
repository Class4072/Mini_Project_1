// 인증 가정 API 계약 (이슈 #70, 결정 0028·0029). BE 경로가 확정되면 이 파일만 고친다.

export const AUTH_PROVIDERS = [
  // TODO: 각 사 공식 로고·버튼 가이드(카카오·네이버·구글)를 확인한 뒤 이미지로 바꾼다. 지금은 텍스트만.
  { id: "kakao", label: "카카오" },
  { id: "naver", label: "네이버" },
  { id: "google", label: "구글" },
];

export const AUTH_PATHS = {
  // 브라우저 이동으로 시작한다 (apiClient 호출 아님)
  oauth2Start: (provider) => `/api/v1/auth/oauth2/${encodeURIComponent(provider)}`,
  me: "/api/v1/auth/me",
  refresh: "/api/v1/auth/refresh",
  logout: "/api/v1/auth/logout",
  withdraw: "/api/v1/users/me",
};

// BE 가 로그인을 마치고 돌려보내는 FE 경로. 실패하면 ?error=<코드>
export const AUTH_CALLBACK_PATH = "/auth/callback";

// 헤더 "내 일정" 메뉴가 가는 화면 (결정 0031). 비회원이면 그 화면에서 로그인을 안내한다.
export const MY_TRIPS_PATH = "/my/trips";
// 회원 탈퇴 화면 (내 일정 화면 아래 링크로 들어간다)
export const MY_WITHDRAW_PATH = "/my/withdraw";

// 로그인 시작 전 경로를 콜백 뒤에 돌아가려고 sessionStorage 에 둔다.
export const RETURN_TO_KEY = "tp.auth.returnTo";

export function isAuthProvider(provider) {
  return AUTH_PROVIDERS.some(({ id }) => id === provider);
}
