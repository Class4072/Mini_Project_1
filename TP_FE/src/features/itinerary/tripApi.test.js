import { apiClient } from "../../api/client";
import { env } from "../../config/env";
import { getTrip, tripPath } from "./tripApi";
import { MOCK_DELAY_MS, MOCK_TRIP } from "./tripApi.mock";
import { TripForbiddenError, TripNotFoundError } from "./tripErrors";

jest.mock("../../api/client", () => ({ apiClient: { get: jest.fn() } }));

describe("getTrip", () => {
  const original = { ...env };

  beforeEach(() => jest.clearAllMocks());
  afterEach(() => Object.assign(env, original));

  describe("실제 요청 (useMock=false)", () => {
    beforeEach(() => {
      env.useMock = false;
    });

    it("GET /api/v1/trips/{id} 의 data.data 를 화면용으로 바꿔 돌려준다", async () => {
      apiClient.get.mockResolvedValue({ data: { success: true, data: MOCK_TRIP } });
      const trip = await getTrip("1");
      expect(apiClient.get).toHaveBeenCalledWith("/api/v1/trips/1");
      expect(tripPath(12)).toBe("/api/v1/trips/12");
      expect(trip.title).toBe("제주 2박 3일");
      expect(trip.days).toHaveLength(3);
    });

    it("404 / TRIP_NOT_FOUND 는 TripNotFoundError 로 바꾼다", async () => {
      apiClient.get.mockRejectedValue({
        response: { status: 404, data: { code: "TRIP_NOT_FOUND" } },
      });
      await expect(getTrip("99")).rejects.toBeInstanceOf(TripNotFoundError);
    });

    it("403 / FORBIDDEN 은 TripForbiddenError 로 바꾼다 (남의 일정, 다른 브라우저의 비회원 일정)", async () => {
      apiClient.get.mockRejectedValue({
        response: { status: 403, data: { code: "FORBIDDEN" } },
      });
      await expect(getTrip("7")).rejects.toBeInstanceOf(TripForbiddenError);
    });

    it("500 은 바꾸지 않고 그대로 던진다", async () => {
      const error = { response: { status: 500, data: { code: "INTERNAL_ERROR" } } };
      apiClient.get.mockRejectedValue(error);
      await expect(getTrip("1")).rejects.toBe(error);
    });

    it("숫자가 아닌 id 는 요청 없이 TripNotFoundError", async () => {
      await expect(getTrip("mock-123")).rejects.toBeInstanceOf(TripNotFoundError);
      expect(apiClient.get).not.toHaveBeenCalled();
    });

    it("그 밖의 오류는 그대로 던진다", async () => {
      const error = Object.assign(new Error("Network Error"), { code: "ERR_NETWORK" });
      apiClient.get.mockRejectedValue(error);
      await expect(getTrip("1")).rejects.toBe(error);
    });
  });

  describe("mock (useMock=true)", () => {
    beforeEach(() => {
      env.useMock = true;
      jest.useFakeTimers();
    });
    afterEach(() => jest.useRealTimers());

    async function run(id) {
      const promise = getTrip(id);
      promise.catch(() => {});
      await jest.advanceTimersByTimeAsync(MOCK_DELAY_MS);
      return promise;
    }

    it("요청 없이 제주 2박 3일 가짜 일정을 돌려준다", async () => {
      const trip = await run("mock-123");
      expect(trip.title).toBe("제주 2박 3일");
      expect(trip.days.map((d) => d.places.length)).toEqual([4, 5, 3]);
      expect(apiClient.get).not.toHaveBeenCalled();
    });

    it("화면 확인용 특수 id 를 지원한다", async () => {
      await expect(run("mock-404")).rejects.toBeInstanceOf(TripNotFoundError);
      expect((await run("mock-failed")).status).toBe("FAILED");
      expect((await run("mock-empty")).days[2].places).toEqual([]);
    });
  });
});
