import { act, renderHook } from "@testing-library/react";
import { getTrip } from "./tripApi";
import { MOCK_TRIP } from "./tripApi.mock";
import { TripForbiddenError } from "./tripErrors";
import { toTripView } from "./toTripView";
import {
  needsDescriptionRefresh,
  REFRESH_POLL_DELAYS_MS,
  REFRESH_STATUS,
  useDescriptionRefresh,
} from "./useDescriptionRefresh";

jest.mock("./tripApi");

const days = toTripView(MOCK_TRIP).days;
// 순서를 바꿔 저장한 1일차: 응답에는 설명이 없고 이유는 옛 값
const savedDay = { ...days[0], routeDescription: null };
const filledDay = {
  ...savedDay,
  routeDescription: "새 동선 설명",
  places: savedDay.places.map((p) => ({ ...p, reason: `새 이유 ${p.placeId}` })),
};
const tripWith = (day0) => ({ ...toTripView(MOCK_TRIP), days: [day0, ...days.slice(1)] });
const baseDays = [savedDay, ...days.slice(1)];

function setup({ saving = false } = {}) {
  const applyRefreshed = jest.fn();
  const hook = renderHook((props) => useDescriptionRefresh(props), {
    initialProps: { tripId: MOCK_TRIP.tripId, baseDays, saving, applyRefreshed },
  });
  return { ...hook, applyRefreshed };
}

// 다음 재조회 시점까지 시간을 보내고 응답(promise)까지 처리한다
async function advanceToPoll(step) {
  await act(() => jest.advanceTimersByTimeAsync(REFRESH_POLL_DELAYS_MS[step]));
}

function setHidden(hidden) {
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => (hidden ? "hidden" : "visible"),
  });
  document.dispatchEvent(new Event("visibilitychange"));
}

describe("useDescriptionRefresh", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
    setHidden(false);
  });
  afterEach(() => jest.useRealTimers());

  it("시점은 약 2분(AI 타임아웃 100초 + 여유) 안이고 횟수는 배열 길이다", () => {
    const total = REFRESH_POLL_DELAYS_MS.reduce((sum, ms) => sum + ms, 0);
    expect(total).toBeGreaterThan(100_000);
    expect(total).toBeLessThanOrEqual(120_000);
    expect(REFRESH_POLL_DELAYS_MS).toHaveLength(9);
  });

  it("저장 응답의 routeDescription 이 null 이고 장소가 있을 때만 대기한다", () => {
    expect(needsDescriptionRefresh(savedDay)).toBe(true);
    expect(needsDescriptionRefresh(days[0])).toBe(false);
    expect(needsDescriptionRefresh({ ...savedDay, places: [] })).toBe(false);

    const { result } = setup();
    act(() => result.current.track(0, days[0]));
    expect(result.current.status).toEqual({});
    act(() => jest.advanceTimersByTime(130_000));
    expect(getTrip).not.toHaveBeenCalled();
  });

  it("끝남: 재조회에서 그 일차 routeDescription 이 값으로 바뀌면 합치고 멈춘다", async () => {
    getTrip.mockResolvedValueOnce(tripWith(savedDay)).mockResolvedValueOnce(tripWith(filledDay));
    const { result, applyRefreshed } = setup();
    act(() => result.current.track(0, savedDay));
    expect(result.current.status).toEqual({ 0: REFRESH_STATUS.PENDING });

    await advanceToPoll(0);
    expect(getTrip).toHaveBeenCalledTimes(1);
    expect(getTrip).toHaveBeenCalledWith(MOCK_TRIP.tripId);
    expect(applyRefreshed).not.toHaveBeenCalled(); // 아직 설명 없음
    expect(result.current.status).toEqual({ 0: REFRESH_STATUS.PENDING });

    await advanceToPoll(1);
    expect(applyRefreshed).toHaveBeenCalledWith(0, filledDay);
    expect(result.current.status).toEqual({});

    await act(() => jest.advanceTimersByTimeAsync(130_000));
    expect(getTrip).toHaveBeenCalledTimes(2);
  });

  it("시간 초과: 시점을 다 써도 설명이 없으면 timeout 으로 두고 더 부르지 않는다", async () => {
    getTrip.mockResolvedValue(tripWith(savedDay));
    const { result, applyRefreshed } = setup();
    act(() => result.current.track(0, savedDay));

    for (let step = 0; step < REFRESH_POLL_DELAYS_MS.length; step += 1) {
      await advanceToPoll(step);
    }
    expect(getTrip).toHaveBeenCalledTimes(REFRESH_POLL_DELAYS_MS.length);
    expect(result.current.status).toEqual({ 0: REFRESH_STATUS.TIMEOUT });
    expect(applyRefreshed).not.toHaveBeenCalled();

    await act(() => jest.advanceTimersByTimeAsync(300_000));
    expect(getTrip).toHaveBeenCalledTimes(REFRESH_POLL_DELAYS_MS.length);
  });

  it("다시 저장: 그 전에 보낸 재조회 결과는 버리고 시점을 처음부터 다시 센다", async () => {
    let resolveFirst;
    getTrip.mockImplementationOnce(() => new Promise((resolve) => (resolveFirst = resolve)));
    getTrip.mockResolvedValue(tripWith(savedDay));
    const { result, applyRefreshed } = setup();
    act(() => result.current.track(0, savedDay));
    await act(() => jest.advanceTimersByTimeAsync(REFRESH_POLL_DELAYS_MS[0])); // 첫 재조회 보냄

    act(() => result.current.track(0, savedDay)); // 응답 전에 다시 저장
    await act(async () => resolveFirst(tripWith(filledDay))); // 옛 저장 기준 응답
    expect(applyRefreshed).not.toHaveBeenCalled();
    expect(result.current.status).toEqual({ 0: REFRESH_STATUS.PENDING });

    // 새 저장 기준으로 3초 뒤 다시 부른다
    await advanceToPoll(0);
    expect(getTrip).toHaveBeenCalledTimes(2);
  });

  it("다시 저장했는데 대기할 필요가 없으면(원본 순서 등) 그 일차 상태를 지운다", async () => {
    getTrip.mockResolvedValue(tripWith(savedDay));
    const { result } = setup();
    act(() => result.current.track(0, savedDay));
    act(() => result.current.track(0, days[0]));
    expect(result.current.status).toEqual({});
    await act(() => jest.advanceTimersByTimeAsync(130_000));
    expect(getTrip).not.toHaveBeenCalled();
  });

  it("저장 중에 온 응답은 버리고 다음 차례에 다시 본다", async () => {
    getTrip.mockResolvedValue(tripWith(filledDay));
    const { result, applyRefreshed, rerender } = setup();
    act(() => result.current.track(0, savedDay));
    rerender({ tripId: MOCK_TRIP.tripId, baseDays, saving: true, applyRefreshed });

    await advanceToPoll(0);
    expect(applyRefreshed).not.toHaveBeenCalled();

    rerender({ tripId: MOCK_TRIP.tripId, baseDays, saving: false, applyRefreshed });
    await advanceToPoll(1);
    expect(applyRefreshed).toHaveBeenCalledWith(0, filledDay);
  });

  it("편집 중 덮어쓰기 없음: placeId 순서가 지금 baseDays 와 다르면 합치지 않는다", async () => {
    const reordered = { ...filledDay, places: [...filledDay.places].reverse() };
    getTrip.mockResolvedValue(tripWith(reordered));
    const { result, applyRefreshed } = setup();
    act(() => result.current.track(0, savedDay));
    await advanceToPoll(0);
    expect(applyRefreshed).not.toHaveBeenCalled();
    expect(result.current.status).toEqual({ 0: REFRESH_STATUS.PENDING });
  });

  it("403·404 면 멈추고 timeout 으로 둔다", async () => {
    getTrip.mockRejectedValue(new TripForbiddenError());
    const { result } = setup();
    act(() => result.current.track(0, savedDay));
    await advanceToPoll(0);
    expect(result.current.status).toEqual({ 0: REFRESH_STATUS.TIMEOUT });
    await act(() => jest.advanceTimersByTimeAsync(130_000));
    expect(getTrip).toHaveBeenCalledTimes(1);
  });

  it("네트워크 오류는 다음 차례에 다시 부른다", async () => {
    getTrip
      .mockRejectedValueOnce(new Error("Network Error"))
      .mockResolvedValue(tripWith(filledDay));
    const { result, applyRefreshed } = setup();
    act(() => result.current.track(0, savedDay));
    await advanceToPoll(0);
    await advanceToPoll(1);
    expect(applyRefreshed).toHaveBeenCalledTimes(1);
    expect(result.current.status).toEqual({});
  });

  it("탭이 숨겨지면 부르지 않고, 다시 보이면 이어서 부른다", async () => {
    getTrip.mockResolvedValue(tripWith(filledDay));
    const { result, applyRefreshed } = setup();
    act(() => result.current.track(0, savedDay));
    setHidden(true);
    await act(() => jest.advanceTimersByTimeAsync(300_000));
    expect(getTrip).not.toHaveBeenCalled();

    await act(async () => setHidden(false));
    expect(getTrip).toHaveBeenCalledTimes(1);
    expect(applyRefreshed).toHaveBeenCalledWith(0, filledDay);
  });

  it("화면을 떠나면 타이머를 멈추고 늦은 응답은 무시한다", async () => {
    let resolveLate;
    getTrip.mockImplementationOnce(() => new Promise((resolve) => (resolveLate = resolve)));
    const { result, applyRefreshed, unmount } = setup();
    act(() => result.current.track(0, savedDay));
    await act(() => jest.advanceTimersByTimeAsync(REFRESH_POLL_DELAYS_MS[0]));
    unmount();
    await act(async () => resolveLate(tripWith(filledDay)));
    expect(applyRefreshed).not.toHaveBeenCalled();
    await act(() => jest.advanceTimersByTimeAsync(300_000));
    expect(getTrip).toHaveBeenCalledTimes(1);
  });
});
