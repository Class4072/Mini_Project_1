import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import AppLayout from "../../components/layout/AppLayout";
import { env } from "../../config/env";
import AuthCallbackPage from "../../pages/auth/AuthCallbackPage";
import MyTripsPage from "../../pages/my-trips/MyTripsPage";
import * as realAuthApi from "./authApi";
import { MOCK_NICKNAME, MOCK_SESSION_KEY, mockNavigation } from "./authApi.mock";
import { isAuthMock, loadAuthApi } from "./authBackend";
import AuthProvider from "./AuthProvider";

const ALL_ON = { isDev: true, authEnabled: true, authMock: true };

describe("isAuthMock", () => {
  it.each([
    [ALL_ON, true],
    [{ ...ALL_ON, isDev: false }, false], // 배포 빌드
    [{ ...ALL_ON, authEnabled: false }, false], // 인증 꺼짐
    [{ ...ALL_ON, authMock: false }, false], // mock 꺼짐
    [{ isDev: true, authEnabled: false, authMock: false }, false],
  ])("%o → %s", (config, expected) => {
    expect(isAuthMock(config)).toBe(expected);
  });
});

describe("개발용 인증 mock", () => {
  const original = { ...env };
  const go = mockNavigation.go;

  beforeEach(() => {
    mockNavigation.go = jest.fn();
    window.sessionStorage.clear();
  });
  afterEach(() => {
    Object.assign(env, original);
    mockNavigation.go = go;
    window.sessionStorage.clear();
    window.history.pushState({}, "", "/");
  });

  it("조건이 하나라도 거짓이면 실제 authApi, 모두 참이면 mock 을 고른다", async () => {
    Object.assign(env, { ...ALL_ON, authMock: false });
    expect(await loadAuthApi()).toBe(realAuthApi);

    Object.assign(env, ALL_ON);
    const api = await loadAuthApi();
    expect(api).not.toBe(realAuthApi);
    await expect(api.fetchMe()).rejects.toMatchObject({ response: { status: 401 } });
  });

  function renderAt(url) {
    return render(
      <AuthProvider enabled>
        <MemoryRouter initialEntries={[url]}>
          <Routes>
            <Route element={<AppLayout />}>
              <Route path="/" element={<p>홈 화면</p>} />
              <Route path="/auth/callback" element={<AuthCallbackPage />} />
              <Route path="/my/trips" element={<MyTripsPage />} />
            </Route>
          </Routes>
        </MemoryRouter>
      </AuthProvider>,
    );
  }

  it("mock 로그인 → 콜백 → authenticated(내 일정 mock 목록) → 로그아웃 → anonymous", async () => {
    Object.assign(env, { ...ALL_ON, useMock: false }); // 목록도 인증 mock 이라 mock 데이터
    window.history.pushState({}, "", "/my/trips"); // returnTo 로 저장될 경로

    // 1) 비회원으로 내 일정 → [로그인] → 카카오
    const first = renderAt("/my/trips");
    await screen.findByRole("heading", { name: "로그인하면 내 일정을 볼 수 있어요" });
    const main = screen.getByRole("main");
    fireEvent.click(within(main).getByRole("button", { name: "로그인" }));
    fireEvent.click(screen.getByRole("button", { name: "카카오로 로그인" }));
    await screen.findByRole("heading", { name: "로그인하면 내 일정을 볼 수 있어요" });
    expect(mockNavigation.go).toHaveBeenCalledWith("/auth/callback");
    expect(JSON.parse(window.sessionStorage.getItem(MOCK_SESSION_KEY))).toMatchObject({
      provider: "kakao",
    });
    first.unmount();

    // 2) 콜백 화면으로 새로 들어온 것처럼 → 로그인 상태로 returnTo(/my/trips) 이동
    renderAt("/auth/callback");
    expect(await screen.findByRole("link", { name: /제주 2박 3일/ })).toBeInTheDocument();
    const header = screen.getByRole("banner");
    expect(within(header).getByText(`${MOCK_NICKNAME}님`)).toBeInTheDocument();

    // 3) 로그아웃 → 세션 삭제, anonymous
    fireEvent.click(within(header).getByRole("button", { name: "로그아웃" }));
    expect(await within(header).findByRole("button", { name: "로그인" })).toBeInTheDocument();
    expect(window.sessionStorage.getItem(MOCK_SESSION_KEY)).toBeNull();
  });

  it("mock 탈퇴는 세션을 지운다", async () => {
    Object.assign(env, ALL_ON);
    const api = await loadAuthApi();
    api.startLogin("google");
    expect(await api.fetchMe()).toEqual({ userId: 1, nickname: MOCK_NICKNAME, provider: "google" });
    await api.withdraw();
    await expect(api.fetchMe()).rejects.toMatchObject({ response: { status: 401 } });
  });
});
