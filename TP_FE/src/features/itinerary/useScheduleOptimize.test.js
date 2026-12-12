import { act, renderHook } from "@testing-library/react";
import { OPTIMIZE_FAILED_MESSAGE, optimizeSchedule } from "./scheduleApi";
import { useItineraryDraft } from "./useItineraryDraft";
import {
  canOptimize,
  OPTIMIZE_MIN_PLACES,
  OPTIMIZE_STATUS,
  useScheduleOptimize,
} from "./useScheduleOptimize";

jest.mock("./scheduleApi", () => {
  const actual = jest.requireActual("./scheduleApi");
  return { ...actual, optimizeSchedule: jest.fn() };
});

const SUGGESTION = "장소3은(는) 장소1 바로 다음 순서가 12분 더 짧아요";
const place = (uid, placeId) => ({ uid, placeId, placeName: `장소${placeId}` });
const day = (entries, scheduleId = 101) => ({
  scheduleId,
  places: entries.map(([uid, placeId]) => place(uid, placeId)),
});
const four = day([
  ["101-1", 1],
  ["101-2", 2],
  ["101-3", 3],
  ["101-4", 4],
]);
const response = (placeIds, extra = {}) => ({
  scheduleId: 101,
  places: placeIds.map((placeId, i) => ({ step: i + 1, placeId, placeName: `장소${placeId}` })),
  beforeTotalMoveMinutes: 53,
  beforeTotalDistanceMeters: 18850,
  afterTotalMoveMinutes: 41,
  afterTotalDistanceMeters: 12390,
  suggestion: SUGGESTION,
  ...extra,
});

// 응답을 직접 풀고, signal 로 취소되면 AbortError 로 끝나는 가짜 요청
function deferredOptimize({ honorAbort = true } = {}) {
  const calls = [];
  optimizeSchedule.mockImplementation(
    (scheduleId, request, { signal }) =>
      new Promise((resolve, reject) => {
        if (honorAbort) {
          signal.addEventListener("abort", () =>
            reject(Object.assign(new Error("aborted"), { name: "AbortError" })),
          );
        }
        calls.push({ scheduleId, request, signal, resolve, reject });
      }),
  );
  return calls;
}

function setup(initialDays) {
  const onOptimized = jest.fn();
  const hook = renderHook(({ days }) => useScheduleOptimize({ days, onOptimized }), {
    initialProps: { days: initialDays },
  });
  return { ...hook, onOptimized };
}

describe("useScheduleOptimize", () => {
  beforeEach(() => optimizeSchedule.mockReset());

  it("canOptimize: 3곳부터 (2곳 이하만 막는다)", () => {
    expect(OPTIMIZE_MIN_PLACES).toBe(3);
    expect(
      canOptimize(
        day([
          ["a", 1],
          ["b", 2],
        ]),
      ),
    ).toBe(false);
    expect(
      canOptimize(
        day([
          ["a", 1],
          ["b", 2],
          ["c", 3],
        ]),
      ),
    ).toBe(true);
    expect(canOptimize(undefined)).toBe(false);
  });

  it("지금 순서로 요청하고, 결과 순서를 onOptimized 로 넘기고 previousOrder·suggestion 원문을 남긴다", async () => {
    const calls = deferredOptimize();
    const { result, onOptimized } = setup([four]);
    expect(result.current.status).toEqual({ 0: OPTIMIZE_STATUS.IDLE });

    act(() => {
      result.current.run(0, ["101-1"]);
    });
    expect(result.current.status[0]).toBe(OPTIMIZE_STATUS.LOADING);
    expect(calls).toHaveLength(1);
    expect(calls[0].scheduleId).toBe(101);
    expect(calls[0].request).toEqual({
      pinFirst: false,
      places: [
        { placeId: 1, fixed: true },
        { placeId: 2, fixed: false },
        { placeId: 3, fixed: false },
        { placeId: 4, fixed: false },
      ],
    });

    await act(async () => calls[0].resolve(response([1, 3, 2, 4])));
    const order = ["101-1", "101-3", "101-2", "101-4"];
    expect(onOptimized).toHaveBeenCalledWith(0, order);
    expect(result.current.status[0]).toBe(OPTIMIZE_STATUS.IDLE);
    // 화면 순서가 아직 그대로라(onOptimized 를 반영하지 않음) 결과는 보이지 않는다
    expect(result.current.results).toEqual({});
  });

  it("useItineraryDraft 와 함께: 바로 draft 에 적용되고, 결과는 그 순서인 동안만 보인다", async () => {
    const calls = deferredOptimize();
    const { result } = renderHook(() => {
      const draft = useItineraryDraft([four, day([["102-9", 9]], 102)]);
      const optimize = useScheduleOptimize({ days: draft.days, onOptimized: draft.applyOrder });
      return { draft, optimize };
    });

    act(() => {
      result.current.optimize.run(0);
    });
    await act(async () => calls[0].resolve(response([1, 3, 2, 4])));

    const { draft, optimize } = result.current;
    expect(draft.days[0].dirty).toBe(true);
    expect(draft.days[0].places.map((p) => p.uid)).toEqual(["101-1", "101-3", "101-2", "101-4"]);
    expect(optimize.results[0]).toEqual({
      order: ["101-1", "101-3", "101-2", "101-4"],
      previousOrder: ["101-1", "101-2", "101-3", "101-4"],
      changed: true,
      suggestion: SUGGESTION,
      beforeTotalMoveMinutes: 53,
      beforeTotalDistanceMeters: 18850,
      afterTotalMoveMinutes: 41,
      afterTotalDistanceMeters: 12390,
    });

    // 최적화 전으로 → 결과는 사라지고(순서가 다름) draft 도 풀린다
    act(() => result.current.draft.applyOrder(0, optimize.results[0].previousOrder));
    expect(result.current.draft.days[0].dirty).toBe(false);
    expect(result.current.optimize.results).toEqual({});

    // 다시 같은 순서로 끌어오면 그 순서의 결과라 다시 보인다
    act(() => result.current.draft.applyOrder(0, ["101-1", "101-3", "101-2", "101-4"]));
    expect(result.current.optimize.results[0].suggestion).toBe(SUGGESTION);

    act(() => result.current.optimize.clearResult(0));
    expect(result.current.optimize.results).toEqual({});
  });

  it("이미 최적(같은 순서)이면 draft 는 그대로 두고 changed: false 결과만 남긴다", async () => {
    const calls = deferredOptimize();
    const { result, onOptimized } = setup([four]);
    act(() => {
      result.current.run(0);
    });
    await act(async () => calls[0].resolve(response([1, 2, 3, 4], { suggestion: null })));
    expect(onOptimized).not.toHaveBeenCalled();
    expect(result.current.results[0]).toMatchObject({
      changed: false,
      suggestion: null,
      order: ["101-1", "101-2", "101-3", "101-4"],
      previousOrder: ["101-1", "101-2", "101-3", "101-4"],
    });
  });

  it("같은 장소가 두 번 있으면 결과는 적용하되 suggestion 은 null", async () => {
    const calls = deferredOptimize();
    const repeated = day([
      ["101-1", 1],
      ["101-2", 2],
      ["101-1-2", 1],
      ["101-3", 3],
    ]);
    const { result, onOptimized, rerender } = setup([repeated]);
    act(() => {
      result.current.run(0);
    });
    await act(async () => calls[0].resolve(response([1, 1, 3, 2])));
    const order = ["101-1", "101-1-2", "101-3", "101-2"];
    expect(onOptimized).toHaveBeenCalledWith(0, order);

    rerender({
      days: [
        day([
          ["101-1", 1],
          ["101-1-2", 1],
          ["101-3", 3],
          ["101-2", 2],
        ]),
      ],
    });
    expect(result.current.results[0]).toMatchObject({ order, suggestion: null, changed: true });
  });

  it("2곳 이하인 일차는 부르지 않는다", () => {
    deferredOptimize();
    const { result } = setup([
      day([
        ["101-1", 1],
        ["101-2", 2],
      ]),
    ]);
    act(() => {
      result.current.run(0);
    });
    act(() => {
      result.current.run(5); // 없는 일차
    });
    expect(optimizeSchedule).not.toHaveBeenCalled();
    expect(result.current.status[0]).toBe(OPTIMIZE_STATUS.IDLE);
  });

  it("기다리는 동안 그 일차 순서가 바뀌면 취소하고 결과를 쓰지 않는다", async () => {
    const calls = deferredOptimize();
    const { result, rerender, onOptimized } = setup([four]);
    act(() => {
      result.current.run(0);
    });
    rerender({
      days: [
        day([
          ["101-2", 2],
          ["101-1", 1],
          ["101-3", 3],
          ["101-4", 4],
        ]),
      ],
    });
    expect(calls[0].signal.aborted).toBe(true);
    expect(result.current.status[0]).toBe(OPTIMIZE_STATUS.IDLE);
    await act(async () => {});
    expect(onOptimized).not.toHaveBeenCalled();
  });

  it("취소를 따르지 않는 응답이 늦게 와도 버린다 (지난 결과 무시)", async () => {
    const calls = deferredOptimize({ honorAbort: false });
    const { result, rerender, onOptimized } = setup([four]);
    act(() => {
      result.current.run(0);
    });
    rerender({
      days: [
        day([
          ["101-4", 4],
          ["101-1", 1],
          ["101-2", 2],
          ["101-3", 3],
        ]),
      ],
    });
    await act(async () => calls[0].resolve(response([1, 3, 2, 4])));
    expect(onOptimized).not.toHaveBeenCalled();
    expect(result.current.results).toEqual({});
    expect(result.current.status[0]).toBe(OPTIMIZE_STATUS.IDLE);
  });

  it("다시 run 하면 이전 요청을 취소하고 마지막 응답만 쓴다", async () => {
    const calls = deferredOptimize({ honorAbort: false });
    const { result, onOptimized } = setup([four]);
    act(() => {
      result.current.run(0);
    });
    act(() => {
      result.current.run(0, ["101-1"]);
    });
    expect(calls[0].signal.aborted).toBe(true);
    await act(async () => calls[0].resolve(response([4, 3, 2, 1])));
    expect(onOptimized).not.toHaveBeenCalled();
    expect(result.current.status[0]).toBe(OPTIMIZE_STATUS.LOADING);
    await act(async () => calls[1].resolve(response([1, 3, 2, 4])));
    expect(onOptimized).toHaveBeenCalledTimes(1);
    expect(onOptimized).toHaveBeenCalledWith(0, ["101-1", "101-3", "101-2", "101-4"]);
  });

  it("실패하면 error 와 문구, 다시 run 하면 문구가 지워진다", async () => {
    const calls = deferredOptimize();
    const { result } = setup([four]);
    act(() => {
      result.current.run(0);
    });
    await act(async () => calls[0].reject(new Error("일정을 찾을 수 없습니다.")));
    expect(result.current.status[0]).toBe(OPTIMIZE_STATUS.ERROR);
    expect(result.current.errors).toEqual({ 0: "일정을 찾을 수 없습니다." });

    act(() => {
      result.current.run(0);
    });
    expect(result.current.status[0]).toBe(OPTIMIZE_STATUS.LOADING);
    expect(result.current.errors).toEqual({});
    await act(async () => calls[1].reject(new Error("")));
    expect(result.current.errors[0]).toBe(OPTIMIZE_FAILED_MESSAGE);
  });

  it("응답 장소 구성이 지금 일차와 다르면 실패로 본다", async () => {
    const calls = deferredOptimize();
    const { result, onOptimized } = setup([four]);
    act(() => {
      result.current.run(0);
    });
    await act(async () => calls[0].resolve(response([1, 2, 3])));
    expect(onOptimized).not.toHaveBeenCalled();
    expect(result.current.status[0]).toBe(OPTIMIZE_STATUS.ERROR);
    expect(result.current.errors[0]).toBe(OPTIMIZE_FAILED_MESSAGE);
  });

  it("cancel 하면 요청을 취소하고 idle (오류 아님)", async () => {
    const calls = deferredOptimize();
    const { result, onOptimized } = setup([four]);
    act(() => {
      result.current.run(0);
    });
    act(() => result.current.cancel(0));
    expect(calls[0].signal.aborted).toBe(true);
    await act(async () => {});
    expect(result.current.status[0]).toBe(OPTIMIZE_STATUS.IDLE);
    expect(result.current.errors).toEqual({});
    expect(onOptimized).not.toHaveBeenCalled();
  });

  it("일차가 사라지거나 언마운트되면 취소한다", () => {
    const calls = deferredOptimize();
    const second = day(
      [
        ["102-1", 1],
        ["102-2", 2],
        ["102-3", 3],
      ],
      102,
    );
    const { result, rerender, unmount } = setup([four, second]);
    act(() => {
      result.current.run(0);
      result.current.run(1);
    });
    rerender({ days: [four] });
    expect(calls[1].signal.aborted).toBe(true);
    expect(calls[0].signal.aborted).toBe(false);
    unmount();
    expect(calls[0].signal.aborted).toBe(true);
  });
});
