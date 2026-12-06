import { apiClient } from "../../api/client";
import { env } from "../../config/env";
import { SAVE_FAILED_MESSAGE, SCHEDULE_PATH, saveSchedule } from "./scheduleApi";
import { buildSaveScheduleMockResponse } from "./scheduleApi.mock";
import { MOCK_TRIP } from "./tripApi.mock";

jest.mock("../../api/client", () => ({ apiClient: { post: jest.fn() } }));

const request = {
  scheduleId: 101,
  places: [
    { placeId: 1002, reason: "이유", memo: "메모" },
    { placeId: 1001, reason: null, memo: null },
  ],
};

describe("saveSchedule", () => {
  const original = { ...env };

  beforeEach(() => jest.clearAllMocks());
  afterEach(() => Object.assign(env, original));

  describe("실제 요청 (useMock=false)", () => {
    beforeEach(() => {
      env.useMock = false;
    });

    it("POST /api/v1/schedules 로 보내고 응답 data 를 화면용 일차로 바꾼다", async () => {
      const response = buildSaveScheduleMockResponse(request);
      apiClient.post.mockResolvedValue({ data: { success: true, data: response } });
      const day = await saveSchedule(request);
      expect(apiClient.post).toHaveBeenCalledWith(SCHEDULE_PATH, request);
      expect(SCHEDULE_PATH).toBe("/api/v1/schedules");
      expect(day.scheduleId).toBe(101);
      expect(day.places.map((p) => [p.uid, p.placeName])).toEqual([
        ["101-1002", "동문재래시장"],
        ["101-1001", "용두암"],
      ]);
      expect(day.places[0].moveToNext).toBeNull();
      expect(day.routeDescription).toBeNull();
    });

    it("실패하면 BE ApiResponse.message 를, 없으면 기본 문구를 던진다", async () => {
      apiClient.post.mockRejectedValue({
        response: { status: 400, data: { success: false, message: "일정을 찾을 수 없습니다." } },
      });
      await expect(saveSchedule(request)).rejects.toThrow("일정을 찾을 수 없습니다.");

      apiClient.post.mockRejectedValue(new Error("Network Error"));
      await expect(saveSchedule(request)).rejects.toThrow(SAVE_FAILED_MESSAGE);

      apiClient.post.mockResolvedValue({ data: { success: false, message: "  " } });
      await expect(saveSchedule(request)).rejects.toThrow(SAVE_FAILED_MESSAGE);
    });

    it("다른 일차 응답이 오면 실패로 본다", async () => {
      const response = { ...buildSaveScheduleMockResponse(request), scheduleId: 999 };
      apiClient.post.mockResolvedValue({ data: { success: true, data: response } });
      await expect(saveSchedule(request)).rejects.toThrow(SAVE_FAILED_MESSAGE);
    });
  });

  describe("mock (useMock=true)", () => {
    beforeEach(() => {
      env.useMock = true;
      jest.useFakeTimers();
    });
    afterEach(() => jest.useRealTimers());

    it("요청 없이 보낸 순서대로 돌려준다 (시각은 보낸 값, 이동 정보 없음)", async () => {
      const promise = saveSchedule({
        scheduleId: 102,
        places: [{ placeId: 1001, reason: null, memo: "m", startTime: "09:00", endTime: null }],
      });
      jest.runAllTimers();
      const day = await promise;
      expect(apiClient.post).not.toHaveBeenCalled();
      expect(day.dayNumber).toBe(2);
      expect(day.places).toHaveLength(1);
      expect(day.places[0]).toMatchObject({ placeName: "용두암", startTime: "09:00", memo: "m" });
      expect(day.totalMoveMinutes).toBeNull();
    });

    it("없는 일차면 실패", async () => {
      const promise = saveSchedule({ scheduleId: 1, places: [] });
      jest.runAllTimers();
      await expect(promise).rejects.toThrow();
      expect(MOCK_TRIP.dailySchedules.some((d) => d.scheduleId === 1)).toBe(false);
    });
  });
});
