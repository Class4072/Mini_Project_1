import { AUTH_CALLBACK_PATH, RETURN_TO_KEY } from "./authPaths";

// 앱 안 경로만 받는다 ("/..." 이고 "//" 나 "/\" 로 시작하지 않음). 바깥 주소로 보내는 open redirect 방지.
export function isSafeReturnTo(path) {
  return typeof path === "string" && /^\/(?![/\\])/.test(path);
}

// sessionStorage 를 못 쓰는 환경(사생활 보호 모드 등)에서는 조용히 넘어간다.
export function saveReturnTo(path) {
  if (!isSafeReturnTo(path) || path.startsWith(AUTH_CALLBACK_PATH)) return;
  try {
    window.sessionStorage.setItem(RETURN_TO_KEY, path);
  } catch {
    // 저장 못 하면 콜백 뒤 홈으로 간다.
  }
}

// 꺼내면서 지운다. 없거나 안전하지 않으면 "/".
export function takeReturnTo() {
  let path = null;
  try {
    path = window.sessionStorage.getItem(RETURN_TO_KEY);
    window.sessionStorage.removeItem(RETURN_TO_KEY);
  } catch {
    return "/";
  }
  return isSafeReturnTo(path) ? path : "/";
}
