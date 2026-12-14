import { act, render, screen, waitFor } from "@testing-library/react";
import { useEffect } from "react";
import { AxiosError } from "axios";
import { apiClient } from "../../api/client";
import * as authApi from "./authApi";
import { RETURN_TO_KEY } from "./authPaths";
import AuthProvider from "./AuthProvider";
import { useAuth } from "./useAuth";

jest.mock("./authApi", () => ({
  fetchMe: jest.fn(),
  refreshSession: jest.fn(),
  logout: jest.fn(),
  startLogin: jest.fn(),
}));

// 테스트에서 useAuth 값을 꺼내 보려고 렌더 뒤(effect)에 넣어 둔다.
let auth;
function setLatest(value) {
  auth = value;
}
function Probe() {
  const value = useAuth();
  useEffect(() => setLatest(value));
  return <p data-testid="status">{value.status}</p>;
}

function renderProvider(enabled = true) {
  return render(
    <AuthProvider enabled={enabled}>
      <Probe />
    </AuthProvider>,
  );
}

const status = () => screen.getByTestId("status").textContent;
const httpError = (code) =>
  Object.assign(new Error(`HTTP ${code}`), { response: { status: code } });
const USER = { userId: 7, nickname: "여행자", provider: "kakao" };

describe("AuthProvider", () => {
  beforeEach(() => jest.clearAllMocks());

  it("me 200 이면 authenticated 와 사용자 정보", async () => {
    authApi.fetchMe.mockResolvedValue(USER);
    renderProvider();
    expect(status()).toBe("loading");
    await waitFor(() => expect(status()).toBe("authenticated"));
    expect(auth.user).toEqual(USER);
  });

  it.each([
    ["401", httpError(401)],
    ["404 (BE 미구현)", httpError(404)],
    ["네트워크 오류", Object.assign(new Error("Network Error"), { code: "ERR_NETWORK" })],
  ])("me %s 이면 anonymous", async (_label, error) => {
    jest.spyOn(console, "warn").mockImplementation(() => {});
    authApi.fetchMe.mockRejectedValue(error);
    renderProvider();
    await waitFor(() => expect(status()).toBe("anonymous"));
    expect(auth.user).toBeNull();
    console.warn.mockRestore();
  });

  it("플래그가 꺼져 있으면 me 를 부르지 않고 anonymous", async () => {
    renderProvider(false);
    expect(status()).toBe("anonymous");
    await act(async () => {});
    expect(authApi.fetchMe).not.toHaveBeenCalled();
    expect(auth.enabled).toBe(false);
  });

  it("다른 API 의 401 → refresh 실패면 anonymous 로 바뀌고 원래 오류를 던진다", async () => {
    authApi.fetchMe.mockResolvedValue(USER);
    authApi.refreshSession.mockRejectedValue(httpError(401));
    renderProvider();
    await waitFor(() => expect(status()).toBe("authenticated"));

    const originalAdapter = apiClient.defaults.adapter;
    apiClient.defaults.adapter = (config) =>
      Promise.reject(
        new AxiosError("HTTP 401", "ERR_BAD_REQUEST", config, null, {
          status: 401,
          data: { code: "UNAUTHORIZED" },
          headers: {},
          config,
        }),
      );
    try {
      await act(async () => {
        await expect(apiClient.get("/api/v1/trips/1")).rejects.toMatchObject({
          response: { data: { code: "UNAUTHORIZED" } },
        });
      });
    } finally {
      apiClient.defaults.adapter = originalAdapter;
    }

    expect(authApi.refreshSession).toHaveBeenCalledTimes(1);
    expect(status()).toBe("anonymous");
  });

  it("login 은 지금 경로를 returnTo 로 저장하고 로그인 시작으로 보낸다", async () => {
    authApi.fetchMe.mockRejectedValue(httpError(401));
    window.history.pushState({}, "", "/itinerary/5?day=2");
    renderProvider();
    await waitFor(() => expect(status()).toBe("anonymous"));

    await act(() => auth.login("naver"));
    expect(window.sessionStorage.getItem(RETURN_TO_KEY)).toBe("/itinerary/5?day=2");
    expect(authApi.startLogin).toHaveBeenCalledWith("naver");
    window.sessionStorage.clear();
    window.history.pushState({}, "", "/");
  });

  it("logout 은 요청이 실패해도 anonymous 로 바꾼다", async () => {
    jest.spyOn(console, "warn").mockImplementation(() => {});
    authApi.fetchMe.mockResolvedValue(USER);
    authApi.logout.mockRejectedValue(httpError(500));
    renderProvider();
    await waitFor(() => expect(status()).toBe("authenticated"));

    await act(() => auth.logout());
    expect(authApi.logout).toHaveBeenCalled();
    expect(status()).toBe("anonymous");
    console.warn.mockRestore();
  });
});
