import { apiClient } from "../../api/client";
import { fetchMe, loginUrl, logout, refreshSession, startLogin, withdraw } from "./authApi";

jest.mock("../../api/client", () => ({
  apiClient: { get: jest.fn(), post: jest.fn(), delete: jest.fn() },
}));

describe("authApi", () => {
  beforeEach(() => jest.clearAllMocks());

  it("fetchMe: ApiResponse 로 감싼 응답의 data 를 꺼낸다", async () => {
    apiClient.get.mockResolvedValue({
      data: { success: true, data: { userId: 7, nickname: "여행자", provider: "kakao" } },
    });
    await expect(fetchMe()).resolves.toEqual({ userId: 7, nickname: "여행자", provider: "kakao" });
    expect(apiClient.get).toHaveBeenCalledWith("/api/v1/auth/me", { skipAuthRefresh: true });
  });

  it("fetchMe: 감싸지 않은 응답도 받는다. userId 가 없으면 null", async () => {
    apiClient.get.mockResolvedValueOnce({ data: { userId: 1, nickname: "a", provider: "google" } });
    await expect(fetchMe()).resolves.toMatchObject({ userId: 1 });
    apiClient.get.mockResolvedValueOnce({ data: "" });
    await expect(fetchMe()).resolves.toBeNull();
  });

  it("refresh·logout·탈퇴는 재시도 제외 표시를 붙여 부른다", async () => {
    apiClient.post.mockResolvedValue({});
    apiClient.delete.mockResolvedValue({});
    await refreshSession();
    await logout();
    await withdraw();
    expect(apiClient.post).toHaveBeenCalledWith("/api/v1/auth/refresh", null, {
      skipAuthRefresh: true,
    });
    expect(apiClient.post).toHaveBeenCalledWith("/api/v1/auth/logout", null, {
      skipAuthRefresh: true,
    });
    expect(apiClient.delete).toHaveBeenCalledWith("/api/v1/users/me", { skipAuthRefresh: true });
  });

  it("로그인 시작 주소와 지원하지 않는 제공자", () => {
    expect(loginUrl("kakao")).toBe("/api/v1/auth/oauth2/kakao");
    expect(() => startLogin("facebook")).toThrow();
  });
});
