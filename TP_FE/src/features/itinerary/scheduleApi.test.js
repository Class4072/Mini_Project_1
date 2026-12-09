import { apiClient } from "../../api/client";
import { env } from "../../config/env";
import {
  isAbortError,
  PREVIEW_FAILED_MESSAGE,
  previewSchedule,
  SAVE_FAILED_MESSAGE,
  SCHEDULE_PATH,
  SCHEDULE_PREVIEW_PATH,
  saveSchedule,
} from "./scheduleApi";
import {
  buildPreviewScheduleMockResponse,
  buildSaveScheduleMockResponse,
  DEFAULT_STAY_MINUTES,
  distanceMeters,
  estimateCarMove,
  isBacktrack,
  resetSaveScheduleMock,
  stayMinutes,
} from "./scheduleApi.mock";
import { MOCK_TRIP } from "./tripApi.mock";
import { applyDraftToDay, toScheduleSaveRequest } from "./itineraryDraft";
import { toDayView } from "./toTripView";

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

describe("previewSchedule", () => {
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

    it("POST /api/v1/schedules/preview 로 저장과 같은 본문·signal 을 보내고 화면용 일차로 바꾼다", async () => {
      const response = buildPreviewScheduleMockResponse(request);
      apiClient.post.mockResolvedValue({ data: { success: true, data: response } });
      const controller = new AbortController();
      const day = await previewSchedule(request, { signal: controller.signal });
      expect(SCHEDULE_PREVIEW_PATH).toBe("/api/v1/schedules/preview");
      expect(apiClient.post).toHaveBeenCalledWith(SCHEDULE_PREVIEW_PATH, request, {
        signal: controller.signal,
      });
      expect(day.scheduleId).toBe(101);
      expect(day.places.map((p) => p.uid)).toEqual(["101-1002", "101-1001"]);
      expect(day.places[0].timeRangeLabel).toBe("10:00 – 11:30");
    });

    it("실패하면 BE message 를, 없으면 PREVIEW_FAILED_MESSAGE 를 던진다", async () => {
      expect(PREVIEW_FAILED_MESSAGE).toBe("이동 시간을 미리 계산하지 못했어요");
      apiClient.post.mockRejectedValue({
        response: { status: 400, data: { success: false, message: "장소를 찾을 수 없습니다." } },
      });
      await expect(previewSchedule(request)).rejects.toThrow("장소를 찾을 수 없습니다.");

      apiClient.post.mockRejectedValue(new Error("Network Error"));
      await expect(previewSchedule(request)).rejects.toThrow(PREVIEW_FAILED_MESSAGE);

      apiClient.post.mockResolvedValue({ data: { success: false } });
      await expect(previewSchedule(request)).rejects.toThrow(PREVIEW_FAILED_MESSAGE);

      const response = { ...buildPreviewScheduleMockResponse(request), scheduleId: 999 };
      apiClient.post.mockResolvedValue({ data: { success: true, data: response } });
      await expect(previewSchedule(request)).rejects.toThrow(PREVIEW_FAILED_MESSAGE);
    });

    it("취소(axios CanceledError)는 문구로 바꾸지 않고 그대로 던진다", async () => {
      const canceled = Object.assign(new Error("canceled"), {
        name: "CanceledError",
        code: "ERR_CANCELED",
      });
      apiClient.post.mockRejectedValue(canceled);
      await expect(previewSchedule(request)).rejects.toBe(canceled);
      expect(isAbortError(canceled)).toBe(true);
      expect(isAbortError(new Error(PREVIEW_FAILED_MESSAGE))).toBe(false);
    });
  });

  describe("mock (useMock=true)", () => {
    beforeEach(() => {
      env.useMock = true;
      jest.useFakeTimers();
    });
    afterEach(() => jest.useRealTimers());

    it("지연 뒤 미리보기 응답을 화면용 일차로 돌려준다", async () => {
      const promise = previewSchedule(request);
      jest.runAllTimers();
      const day = await promise;
      expect(apiClient.post).not.toHaveBeenCalled();
      expect(day.places.map((p) => p.timeRangeLabel)).toEqual(["10:00 – 11:30", "11:34 – 12:14"]);
    });

    it("signal 로 취소하면 AbortError 를 던진다", async () => {
      const controller = new AbortController();
      const promise = previewSchedule(request, { signal: controller.signal });
      controller.abort();
      const error = await promise.catch((e) => e);
      expect(isAbortError(error)).toBe(true);
    });
  });
});

describe("scheduleApi.mock 미리보기 (schedule-edit-rules 2장)", () => {
  beforeEach(() => resetSaveScheduleMock());

  const preview = (places, scheduleId = 101) =>
    buildPreviewScheduleMockResponse({ scheduleId, places });
  const times = (response) => response.places.map((p) => [p.startTime, p.endTime]);

  it("첫 시작 시각: 요청 값 → 저장 상태의 첫 장소 시각 → 10:00", () => {
    // 1) 요청 places[0].startTime
    expect(
      preview([{ placeId: 1002, startTime: "08:30", endTime: "09:00" }, { placeId: 1001 }])
        .places[0].startTime,
    ).toBe("08:30");
    // 2) 요청에 없으면 저장 상태(MOCK_TRIP 101일차) 첫 장소 10:00 … 102일차는 09:00
    expect(preview([{ placeId: 2003 }, { placeId: 2001 }], 102).places[0].startTime).toBe("09:00");
    // 3) 저장 상태도 시각이 없으면 10:00
    buildSaveScheduleMockResponse({ scheduleId: 102, places: [{ placeId: 2002 }] });
    expect(preview([{ placeId: 2003 }, { placeId: 2001 }], 102).places[0].startTime).toBe("10:00");
  });

  it("체류: 요청 시각 차이 → 저장 상태의 같은 장소 → 60분, 다음 시작 = 직전 끝 + 이동분", () => {
    const response = preview([
      { placeId: 1003, startTime: "10:00", endTime: "10:15" }, // 요청 차이 15분
      { placeId: 1001 }, // 저장 상태 40분
      { placeId: 2001 }, // 다른 일차 장소 → 저장 상태에 없음 → 60분
    ]);
    expect(response.places.map((p) => p.stayTimeMinutes)).toEqual([15, 40, DEFAULT_STAY_MINUTES]);
    const [first, second, third] = response.places;
    const toMin = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
    expect(toMin(second.startTime)).toBe(toMin(first.endTime) + first.moveToNext.durationMinutes);
    expect(toMin(third.startTime)).toBe(toMin(second.endTime) + second.moveToNext.durationMinutes);
    expect(response.routeDescription).toBeNull();
    expect(response.totalMoveMinutes).toBe(
      first.moveToNext.durationMinutes + second.moveToNext.durationMinutes,
    );
    expect(first.moveToNext.source).toBe("ESTIMATE");
    expect(third.moveToNext).toBeNull();
  });

  it("시각은 23:59 를 넘지 않는다", () => {
    const response = preview([
      { placeId: 1001, startTime: "23:00", endTime: "23:50" },
      { placeId: 1003 },
      { placeId: 1004 },
    ]);
    expect(times(response)).toEqual([
      ["23:00", "23:50"],
      ["23:59", "23:59"],
      ["23:59", "23:59"],
    ]);
    expect(response.places[1].stayTimeMinutes).toBe(0);
  });

  it("backtrack: 꺾여 되돌아가는 가운데 장소 구간만 true", () => {
    const ids = (list) => list.map((placeId) => ({ placeId }));
    const straight = preview(ids([3001, 3002, 3003]), 103);
    expect(straight.places.map((p) => p.moveToNext?.backtrack ?? null)).toEqual([
      false,
      false,
      null,
    ]);
    const back = preview(ids([3001, 3003, 3002]), 103);
    expect(back.places.map((p) => p.moveToNext?.backtrack ?? null)).toEqual([false, true, null]);

    const a = { latitude: 33.5, longitude: 126.5 };
    const b = { latitude: 33.5, longitude: 126.52 };
    expect(isBacktrack(a, b, { latitude: 33.5, longitude: 126.505 })).toBe(true); // 되돌아감
    expect(isBacktrack(a, b, { latitude: 33.5, longitude: 126.54 })).toBe(false); // 직진
    expect(isBacktrack(a, b, { latitude: 33.5, longitude: 126.5195 })).toBe(false); // 200m 미만
  });

  it("저장 상태를 바꾸지 않는다 (이후 저장의 routeDescription 판단이 그대로)", () => {
    preview([{ placeId: 1002 }, { placeId: 1001 }]);
    const saved = buildSaveScheduleMockResponse({
      scheduleId: 101,
      places: MOCK_TRIP.dailySchedules[0].places.map((p) => ({ placeId: p.placeId })),
    });
    expect(saved.routeDescription).toBe(MOCK_TRIP.dailySchedules[0].routeDescription);
    expect(preview([{ placeId: 2001 }], 999)).toBeNull();
  });
});

describe("미리보기 → 저장 (mock)", () => {
  beforeEach(() => resetSaveScheduleMock());

  it("미리보기 시각을 보내 저장하면 다시 받은 일차의 체류 시간이 유지된다", () => {
    const saved = toDayView({ ...MOCK_TRIP.dailySchedules[2], tripId: MOCK_TRIP.tripId });
    const order = [saved.places[0].uid, saved.places[2].uid, saved.places[1].uid];
    const draftView = applyDraftToDay(saved, order, saved);
    expect(draftView.places.every((p) => p.timePending)).toBe(true);

    const previewDay = toDayView(
      buildPreviewScheduleMockResponse(toScheduleSaveRequest(draftView)),
    );
    const previewedView = applyDraftToDay(saved, order, saved, { order, day: previewDay });
    expect(previewedView.previewed).toBe(true);
    const stays = previewedView.places.map((p) => p.stayTimeMinutes);
    expect(stays).toEqual([90, 90, 70]); // 순서가 바뀌어도 장소별 체류 시간 그대로

    const request = toScheduleSaveRequest(previewedView);
    const after = toDayView(buildSaveScheduleMockResponse(request));
    expect(after.places.map((p) => p.stayTimeMinutes)).toEqual(stays);
    expect(after.places.map((p) => p.timeRangeLabel)).toEqual(
      previewedView.places.map((p) => p.timeRangeLabel),
    );

    // 미리보기 없이 저장하면 시각이 없어 체류 시간도 사라진다 (기존 제한)
    resetSaveScheduleMock();
    const blind = toDayView(buildSaveScheduleMockResponse(toScheduleSaveRequest(draftView)));
    expect(blind.places.every((p) => p.stayTimeMinutes === null)).toBe(true);
  });
});
