import { AxiosError } from "axios";
import { apiClient, setAuthRefreshHandlers } from "./client";

// 실제 apiClient 에 가짜 adapter 를 끼워 interceptor 만 확인한다.
function respond(config, status, data = {}) {
  const response = { status, statusText: String(status), data, headers: {}, config };
  if (status >= 400) {
    return Promise.reject(
      new AxiosError(`HTTP ${status}`, "ERR_BAD_REQUEST", config, null, response),
    );
  }
  return Promise.resolve(response);
}

describe("apiClient 401 interceptor", () => {
  const originalAdapter = apiClient.defaults.adapter;
  let adapter;

  beforeEach(() => {
    adapter = jest.fn();
    apiClient.defaults.adapter = adapter;
  });

  afterEach(() => {
    apiClient.defaults.adapter = originalAdapter;
    setAuthRefreshHandlers(null);
  });

  it("인증이 꺼져 있으면(handlers 없음) 401 을 그대로 던진다", async () => {
    adapter.mockImplementation((config) => respond(config, 401));
    await expect(apiClient.get("/api/v1/trips/1")).rejects.toMatchObject({
      response: { status: 401 },
    });
    expect(adapter).toHaveBeenCalledTimes(1);
  });

  it("동시에 여러 401 이 와도 refresh 는 한 번만 부르고 원래 요청을 각각 재시도한다", async () => {
    const refresh = jest.fn(() => new Promise((resolve) => setTimeout(resolve, 10)));
    setAuthRefreshHandlers({ refresh, onRefreshFailed: jest.fn() });
    adapter.mockImplementation((config) =>
      config._authRetried ? respond(config, 200, { url: config.url }) : respond(config, 401),
    );

    const results = await Promise.all([
      apiClient.get("/api/v1/trips/1"),
      apiClient.get("/api/v1/trips/2"),
      apiClient.post("/api/v1/schedules", { a: 1 }),
    ]);

    expect(refresh).toHaveBeenCalledTimes(1);
    expect(results.map((r) => r.data.url)).toEqual([
      "/api/v1/trips/1",
      "/api/v1/trips/2",
      "/api/v1/schedules",
    ]);
    expect(adapter).toHaveBeenCalledTimes(6);
  });

  it("refresh 가 실패하면 onRefreshFailed 를 한 번 부르고 원래 오류를 그대로 던진다", async () => {
    const refreshError = new Error("refresh failed");
    const onRefreshFailed = jest.fn();
    setAuthRefreshHandlers({ refresh: jest.fn().mockRejectedValue(refreshError), onRefreshFailed });
    adapter.mockImplementation((config) => respond(config, 401, { url: config.url }));

    const outcomes = await Promise.allSettled([
      apiClient.get("/api/v1/trips/1"),
      apiClient.get("/api/v1/trips/2"),
    ]);

    expect(onRefreshFailed).toHaveBeenCalledTimes(1);
    outcomes.forEach((outcome, i) => {
      expect(outcome.status).toBe("rejected");
      expect(outcome.reason).not.toBe(refreshError);
      expect(outcome.reason.response.data.url).toBe(`/api/v1/trips/${i + 1}`);
    });
  });

  it("재시도한 요청이 또 401 이면 다시 refresh 하지 않는다", async () => {
    const refresh = jest.fn().mockResolvedValue();
    setAuthRefreshHandlers({ refresh });
    adapter.mockImplementation((config) => respond(config, 401));

    await expect(apiClient.get("/api/v1/trips/1")).rejects.toMatchObject({
      response: { status: 401 },
    });
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(adapter).toHaveBeenCalledTimes(2);
  });

  it("skipAuthRefresh 요청(me·refresh·logout)은 재시도 대상이 아니다", async () => {
    const refresh = jest.fn();
    setAuthRefreshHandlers({ refresh });
    adapter.mockImplementation((config) => respond(config, 401));

    await expect(apiClient.get("/api/v1/auth/me", { skipAuthRefresh: true })).rejects.toMatchObject(
      { response: { status: 401 } },
    );
    expect(refresh).not.toHaveBeenCalled();
  });

  it("401 이 아닌 오류는 손대지 않는다", async () => {
    const refresh = jest.fn();
    setAuthRefreshHandlers({ refresh });
    adapter.mockImplementation((config) => respond(config, 404));

    await expect(apiClient.get("/api/v1/trips/1")).rejects.toMatchObject({
      response: { status: 404 },
    });
    expect(refresh).not.toHaveBeenCalled();
  });
});
