import { act, renderHook, waitFor } from "@testing-library/react";
import { MOCK_TRIP } from "../itinerary/tripApi.mock";
import { getSharedTrip } from "./shareApi";
import { ShareExpiredError, ShareNotFoundError } from "./shareErrors";
import { useSharedTrip } from "./useSharedTrip";

jest.mock("./shareApi");

describe("useSharedTrip", () => {
  beforeEach(() => jest.clearAllMocks());

  it("불러오는 동안 loading, 끝나면 ok 와 toTripView 결과", async () => {
    getSharedTrip.mockResolvedValue(MOCK_TRIP);
    const { result } = renderHook(() => useSharedTrip("tok"));
    expect(result.current.status).toBe("loading");
    await waitFor(() => expect(result.current.status).toBe("ok"));
    expect(getSharedTrip).toHaveBeenCalledWith("tok");
    expect(result.current.trip.tripId).toBe(MOCK_TRIP.tripId);
    expect(result.current.trip.days).toHaveLength(MOCK_TRIP.dailySchedules.length);
  });

  it("없는 링크면 notFound", async () => {
    getSharedTrip.mockRejectedValue(new ShareNotFoundError());
    const { result } = renderHook(() => useSharedTrip("nope"));
    await waitFor(() => expect(result.current.status).toBe("notFound"));
    expect(result.current.trip).toBeNull();
  });

  it("만료된 링크면 expired", async () => {
    getSharedTrip.mockRejectedValue(new ShareExpiredError());
    const { result } = renderHook(() => useSharedTrip("old"));
    await waitFor(() => expect(result.current.status).toBe("expired"));
  });

  it("그 밖의 오류는 error, retry 하면 다시 불러온다", async () => {
    const consoleError = jest.spyOn(console, "error").mockImplementation(() => {});
    getSharedTrip
      .mockRejectedValueOnce(new Error("Network Error"))
      .mockResolvedValueOnce(MOCK_TRIP);
    const { result } = renderHook(() => useSharedTrip("tok"));
    await waitFor(() => expect(result.current.status).toBe("error"));
    expect(result.current.error.message).toBe("Network Error");
    act(() => result.current.retry());
    expect(result.current.status).toBe("loading");
    await waitFor(() => expect(result.current.status).toBe("ok"));
    expect(getSharedTrip).toHaveBeenCalledTimes(2);
    consoleError.mockRestore();
  });

  it("토큰이 바뀌면 늦게 온 이전 응답은 버린다", async () => {
    let resolveFirst;
    getSharedTrip
      .mockReturnValueOnce(new Promise((r) => (resolveFirst = r)))
      .mockRejectedValueOnce(new ShareNotFoundError());
    const { result, rerender } = renderHook(({ token }) => useSharedTrip(token), {
      initialProps: { token: "a" },
    });
    rerender({ token: "b" });
    await waitFor(() => expect(result.current.status).toBe("notFound"));
    await act(async () => resolveFirst(MOCK_TRIP));
    expect(result.current.status).toBe("notFound");
  });
});
