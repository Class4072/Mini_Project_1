import { apiClient } from "../../api/client";
import { env } from "../../config/env";
import { SAVE_FAILED_MESSAGE, SCHEDULE_PATH, saveSchedule } from "./scheduleApi";
import {
  buildSaveScheduleMockResponse,
  distanceMeters,
  estimateCarMove,
  resetSaveScheduleMock,
  stayMinutes,
} from "./scheduleApi.mock";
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

  beforeEach(() => {
    jest.clearAllMocks();
    resetSaveScheduleMock();
  });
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
      expect(day.places[0].moveToNext).toMatchObject({ durationMinutes: 4, distanceMeters: 1852 });
      expect(day.places[1].moveToNext).toBeNull();
      expect(day.routeDescription).toBeNull(); // 순서가 바뀌었으므로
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

// mock 이 BE(PR #37) 규칙을 흉내 내는지
describe("scheduleApi.mock (BE 규칙 흉내)", () => {
  const day1 = MOCK_TRIP.dailySchedules[0];
  const sendAll = (ids, extra = () => ({})) => ({
    scheduleId: 101,
    places: ids.map((placeId) => ({ placeId, reason: null, memo: null, ...extra(placeId) })),
  });

  beforeEach(() => resetSaveScheduleMock());

  it("stayMinutes: 시작·끝이 있고 끝이 앞이 아니면 차이(분), 아니면 null", () => {
    expect(stayMinutes("10:00", "10:40")).toBe(40);
    expect(stayMinutes("10:00:00", "11:30:00")).toBe(90);
    expect(stayMinutes("10:00", "10:00")).toBe(0);
    expect(stayMinutes("11:00", "10:00")).toBeNull();
    expect(stayMinutes(null, "10:00")).toBeNull();
  });

  it("estimateCarMove: 하버사인 × 1.3, 30km/h, 분 올림, ESTIMATE", () => {
    const a = { latitude: 33.5, longitude: 126.5 };
    const b = { latitude: 33.5, longitude: 126.6 }; // 경도 0.1° ≈ 9.27km
    const straight = distanceMeters(a, b);
    expect(straight).toBeGreaterThan(9200);
    expect(straight).toBeLessThan(9300);
    const move = estimateCarMove(a, b);
    expect(move.distanceMeters).toBe(Math.round(straight * 1.3));
    expect(move.durationMinutes).toBe(
      Math.ceil(Math.round(move.distanceMeters / (30000 / 3600)) / 60),
    );
    expect(move.source).toBe("ESTIMATE");
    expect(estimateCarMove(a, a)).toEqual({
      durationMinutes: 0,
      distanceMeters: 0,
      source: "ESTIMATE",
    });
  });

  it("시각이 있으면 체류 시간, 구간 이동·일자 합계는 모든 구간이 있을 때", () => {
    const ids = day1.places.map((p) => p.placeId);
    const times = Object.fromEntries(day1.places.map((p) => [p.placeId, p]));
    const response = buildSaveScheduleMockResponse(
      sendAll(ids, (id) => ({ startTime: times[id].startTime, endTime: times[id].endTime })),
    );
    expect(response.places.map((p) => p.stayTimeMinutes)).toEqual([40, 90, 120, 70]);
    expect(response.places.at(-1).moveToNext).toBeNull();
    const moves = response.places.slice(0, -1).map((p) => p.moveToNext);
    expect(response.totalMoveMinutes).toBe(moves.reduce((s, m) => s + m.durationMinutes, 0));
    expect(response.totalDistanceMeters).toBe(moves.reduce((s, m) => s + m.distanceMeters, 0));

    const single = buildSaveScheduleMockResponse(sendAll([1001]));
    expect(single.places[0]).toMatchObject({ stayTimeMinutes: null, moveToNext: null });
    expect(single.totalMoveMinutes).toBeNull();
  });

  it("routeDescription: 장소·순서가 저장 전과 같으면 유지, 다르면 null (이후 저장 전 = 마지막 저장)", () => {
    const ids = day1.places.map((p) => p.placeId);
    expect(buildSaveScheduleMockResponse(sendAll(ids)).routeDescription).toBe(
      day1.routeDescription,
    );
    const reversed = [...ids].reverse();
    expect(buildSaveScheduleMockResponse(sendAll(reversed)).routeDescription).toBeNull();
    expect(buildSaveScheduleMockResponse(sendAll(reversed)).routeDescription).toBeNull();
    expect(buildSaveScheduleMockResponse(sendAll(ids)).routeDescription).toBeNull(); // 이미 지워짐
  });
});
