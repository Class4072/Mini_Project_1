import { act, renderHook } from "@testing-library/react";
import { PREVIEW_FAILED_MESSAGE, previewSchedule } from "./scheduleApi";
import { PREVIEW_DEBOUNCE_MS, PREVIEW_STATUS, useSchedulePreview } from "./useSchedulePreview";

jest.mock("./scheduleApi", () => {
  const actual = jest.requireActual("./scheduleApi");
  return { ...actual, previewSchedule: jest.fn() };
});

const place = (uid, placeId) => ({ uid, placeId, reason: null, memo: null });
const day = (uids, extra = {}) => ({
  scheduleId: 101,
  dirty: true,
  restoresInitial: false,
  places: uids.map((uid) => place(uid, Number(uid.split("-")[1]))),
  ...extra,
});
const clean = day(["101-1", "101-2"], { dirty: false });

// 응답을 직접 풀고, signal 로 취소되면 AbortError 로 끝나는 가짜 요청
function deferredPreview() {
  const calls = [];
  previewSchedule.mockImplementation(
    (request, { signal }) =>
      new Promise((resolve, reject) => {
        const call = { request, signal, resolve, reject };
        signal.addEventListener("abort", () =>
          reject(Object.assign(new Error("aborted"), { name: "AbortError" })),
        );
        calls.push(call);
      }),
  );
  return calls;
}

function setup(initialDays) {
  const onPreviewed = jest.fn();
  const hook = renderHook(({ days }) => useSchedulePreview({ days, onPreviewed }), {
    initialProps: { days: initialDays },
  });
  return { ...hook, onPreviewed };
}

describe("useSchedulePreview", () => {
  beforeEach(() => {
    jest.useFakeTimers();
    previewSchedule.mockReset();
  });
  afterEach(() => jest.useRealTimers());

  it("순서가 바뀐 일차만, 400ms 가 지나야 부른다", () => {
    const calls = deferredPreview();
    const { result } = setup([day(["101-2", "101-1"]), clean]);
    expect(PREVIEW_DEBOUNCE_MS).toBe(400);
    expect(result.current.status).toEqual({ 0: PREVIEW_STATUS.LOADING, 1: PREVIEW_STATUS.IDLE });

    act(() => jest.advanceTimersByTime(PREVIEW_DEBOUNCE_MS - 1));
    expect(previewSchedule).not.toHaveBeenCalled();
    act(() => jest.advanceTimersByTime(1));
    expect(previewSchedule).toHaveBeenCalledTimes(1);
    // 요청 본문은 저장과 같다 (바뀐 일차라 시각 없음)
    expect(calls[0].request).toEqual({
      scheduleId: 101,
      places: [
        { placeId: 2, reason: null, memo: null },
        { placeId: 1, reason: null, memo: null },
      ],
    });
  });

  it("연속으로 바꾸면 마지막 순서로 1번만 부르고, 성공하면 onPreviewed(dayIndex, order, day)", async () => {
    const calls = deferredPreview();
    const { rerender, result, onPreviewed } = setup([day(["101-2", "101-1", "101-3"])]);
    act(() => jest.advanceTimersByTime(200));
    rerender({ days: [day(["101-2", "101-3", "101-1"])] });
    act(() => jest.advanceTimersByTime(200));
    rerender({ days: [day(["101-3", "101-2", "101-1"])] });
    act(() => jest.advanceTimersByTime(PREVIEW_DEBOUNCE_MS));
    expect(previewSchedule).toHaveBeenCalledTimes(1);
    expect(calls[0].request.places.map((p) => p.placeId)).toEqual([3, 2, 1]);

    const previewDay = { scheduleId: 101, places: [] };
    await act(async () => calls[0].resolve(previewDay));
    expect(onPreviewed).toHaveBeenCalledWith(0, ["101-3", "101-2", "101-1"], previewDay);
    expect(result.current.status[0]).toBe(PREVIEW_STATUS.IDLE);

    // 미리보기가 반영돼 days 가 새로 와도 순서가 같으면 다시 부르지 않는다
    rerender({ days: [day(["101-3", "101-2", "101-1"], { previewed: true })] });
    act(() => jest.advanceTimersByTime(PREVIEW_DEBOUNCE_MS));
    expect(previewSchedule).toHaveBeenCalledTimes(1);
  });

  it("순서가 또 바뀌면 진행 중인 이전 요청을 취소하고, 취소는 error 가 아니다", async () => {
    const calls = deferredPreview();
    const { rerender, result, onPreviewed } = setup([day(["101-2", "101-1"])]);
    act(() => jest.advanceTimersByTime(PREVIEW_DEBOUNCE_MS));
    expect(calls).toHaveLength(1);

    rerender({ days: [day(["101-2", "101-3", "101-1"])] });
    expect(calls[0].signal.aborted).toBe(true);
    await act(async () => {});
    expect(result.current.status[0]).toBe(PREVIEW_STATUS.LOADING);

    act(() => jest.advanceTimersByTime(PREVIEW_DEBOUNCE_MS));
    expect(calls).toHaveLength(2);
    expect(onPreviewed).not.toHaveBeenCalled();
  });

  it("안 바뀐 일차로 돌아오거나 처음 일정 그대로면 취소하고 부르지 않는다", () => {
    const calls = deferredPreview();
    const { rerender, result } = setup([day(["101-2", "101-1"])]);
    act(() => jest.advanceTimersByTime(PREVIEW_DEBOUNCE_MS));
    rerender({ days: [clean] });
    expect(calls[0].signal.aborted).toBe(true);
    expect(result.current.status[0]).toBe(PREVIEW_STATUS.IDLE);

    rerender({ days: [day(["101-1", "101-2"], { restoresInitial: true })] });
    act(() => jest.advanceTimersByTime(PREVIEW_DEBOUNCE_MS));
    expect(previewSchedule).toHaveBeenCalledTimes(1);
  });

  it("실패하면 그 일차가 error", async () => {
    previewSchedule.mockRejectedValue(new Error(PREVIEW_FAILED_MESSAGE));
    const { result, onPreviewed } = setup([clean, day(["101-2", "101-1"])]);
    await act(async () => jest.advanceTimersByTime(PREVIEW_DEBOUNCE_MS));
    expect(result.current.status).toEqual({ 0: PREVIEW_STATUS.IDLE, 1: PREVIEW_STATUS.ERROR });
    expect(onPreviewed).not.toHaveBeenCalled();
  });

  it("retry: error 인 일차를 같은 순서로 바로 다시 부른다 (error 가 아니면 무시)", async () => {
    previewSchedule.mockRejectedValueOnce(new Error(PREVIEW_FAILED_MESSAGE));
    const { result, onPreviewed } = setup([day(["101-2", "101-1"]), clean]);
    await act(async () => jest.advanceTimersByTime(PREVIEW_DEBOUNCE_MS));
    expect(result.current.status[0]).toBe(PREVIEW_STATUS.ERROR);

    act(() => result.current.retry(1)); // error 아님 → 무시
    expect(previewSchedule).toHaveBeenCalledTimes(1);

    const previewDay = { scheduleId: 101, places: [] };
    previewSchedule.mockResolvedValueOnce(previewDay);
    await act(async () => result.current.retry(0)); // 디바운스 없이 바로
    expect(previewSchedule).toHaveBeenCalledTimes(2);
    expect(previewSchedule.mock.calls[1][0]).toEqual(previewSchedule.mock.calls[0][0]);
    expect(onPreviewed).toHaveBeenCalledWith(0, ["101-2", "101-1"], previewDay);
    expect(result.current.status[0]).toBe(PREVIEW_STATUS.IDLE);
  });

  it("언마운트하면 대기·진행 중인 요청을 모두 취소한다", () => {
    const calls = deferredPreview();
    const { unmount } = setup([day(["101-2", "101-1"]), day(["101-3", "101-1"])]);
    act(() => jest.advanceTimersByTime(PREVIEW_DEBOUNCE_MS));
    expect(calls).toHaveLength(2);
    unmount();
    expect(calls.every((call) => call.signal.aborted)).toBe(true);
  });
});
