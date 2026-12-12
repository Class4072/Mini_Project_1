import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { setAuthRefreshHandlers } from "../../api/client";
import { env } from "../../config/env";
import { logger } from "../../utils/logger";
import { AuthContext } from "./authContext";
import { loadAuthApi } from "./authBackend";
import { saveReturnTo } from "./returnTo";

const ANONYMOUS = { status: "anonymous", user: null };

// 401(비로그인)·404(BE 미구현)·네트워크 오류는 모두 비로그인으로 본다. 던지지 않는다.
async function loadAuthState() {
  try {
    const authApi = await loadAuthApi();
    const user = await authApi.fetchMe();
    return user ? { status: "authenticated", user } : ANONYMOUS;
  } catch (error) {
    const status = error?.response?.status;
    if (status !== 401 && status !== 404) logger.warn("로그인 상태 확인 실패", error);
    return ANONYMOUS;
  }
}

// 로그인 상태를 앱 전체에 둔다 (결정 0029). 토큰은 BE HttpOnly 쿠키라 FE 는 me 결과만 들고 있다.
// enabled=false(VITE_AUTH_ENABLED 기본값)면 me 를 부르지 않고 항상 anonymous.
export default function AuthProvider({ enabled = env.authEnabled, children }) {
  const [state, setState] = useState(() =>
    enabled ? { status: "loading", user: null } : ANONYMOUS,
  );
  // 늦게 도착한 이전 me 응답이 최신 결과를 덮지 않게 한다.
  const requestSeq = useRef(0);

  const reload = useCallback(async () => {
    const seq = ++requestSeq.current;
    const next = enabled ? await loadAuthState() : ANONYMOUS;
    if (seq === requestSeq.current) setState(next);
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return undefined;
    reload();
    setAuthRefreshHandlers({
      refresh: async () => (await loadAuthApi()).refreshSession(),
      onRefreshFailed: () => {
        requestSeq.current += 1;
        setState(ANONYMOUS);
      },
    });
    return () => setAuthRefreshHandlers(null);
  }, [enabled, reload]);

  const login = useCallback(
    async (provider) => {
      if (!enabled) return;
      const { pathname, search, hash } = window.location;
      saveReturnTo(`${pathname}${search}${hash}`);
      (await loadAuthApi()).startLogin(provider);
    },
    [enabled],
  );

  const logout = useCallback(async () => {
    try {
      if (enabled) await (await loadAuthApi()).logout();
    } catch (error) {
      logger.warn("로그아웃 요청 실패 (화면은 비로그인으로 바꿈)", error);
    } finally {
      requestSeq.current += 1;
      setState(ANONYMOUS);
    }
  }, [enabled]);

  // 탈퇴: 실패하면 오류를 그대로 던진다 (화면이 오류·다시 시도를 보인다). 성공하면 anonymous.
  const withdraw = useCallback(async () => {
    if (!enabled) return;
    await (await loadAuthApi()).withdraw();
    requestSeq.current += 1;
    setState(ANONYMOUS);
  }, [enabled]);

  const value = useMemo(
    () => ({ enabled, status: state.status, user: state.user, login, logout, withdraw, reload }),
    [enabled, state, login, logout, withdraw, reload],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
