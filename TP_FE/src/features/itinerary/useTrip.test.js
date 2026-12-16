import { act, renderHook, waitFor } from "@testing-library/react";
import { getTrip } from "./tripApi";
import { TripForbiddenError, TripNotFoundError } from "./tripErrors";
import { useTrip } from "./useTrip";

jest.mock("./tripApi");

const TRIP = { tripId: 1, title: "제주 2박 3일", days: [] };

describe("useTrip", () => {
  beforeEach(() => jest.clearAllMocks());

  it("불러오는 동안 loading, 끝나면 success 와 trip", async () => {
    getTrip.mockResolvedValue(TRIP);
    const { result } = renderHook(() => useTrip("1"));
    expect(result.current.status).toBe("loading");
    await waitFor(() => expect(result.current.status).toBe("success"));
    expect(result.current.trip).toBe(TRIP);
    expect(getTrip).toHaveBeenCalledWith("1");
  });

  it("없는 일정이면 notFound", async () => {
    getTrip.mockRejectedValue(new TripNotFoundError());
    const { result } = renderHook(() => useTrip("99"));
    await waitFor(() => expect(result.current.status).toBe("notFound"));
    expect(result.current.trip).toBeNull();
  });

  it("권한이 없는 일정이면 forbidden", async () => {
    getTrip.mockRejectedValue(new TripForbiddenError());
    const { result } = renderHook(() => useTrip("7"));
    await waitFor(() => expect(result.current.status).toBe("forbidden"));
    expect(result.current.trip).toBeNull();
  });

  it("그 밖의 오류는 error, retry 하면 다시 불러온다", async () => {
    const consoleError = jest.spyOn(console, "error").mockImplementation(() => {});
    getTrip.mockRejectedValueOnce(new Error("Network Error")).mockResolvedValueOnce(TRIP);
    const { result } = renderHook(() => useTrip("1"));
    await waitFor(() => expect(result.current.status).toBe("error"));
    expect(consoleError).toHaveBeenCalled();

    act(() => result.current.retry());
    expect(result.current.status).toBe("loading");
    await waitFor(() => expect(result.current.status).toBe("success"));
    expect(getTrip).toHaveBeenCalledTimes(2);
    consoleError.mockRestore();
  });

  it("tripId 가 바뀌면 이전 요청의 늦은 응답은 버린다", async () => {
    let resolveFirst;
    getTrip
      .mockImplementationOnce(() => new Promise((resolve) => (resolveFirst = resolve)))
      .mockResolvedValueOnce({ ...TRIP, tripId: 2 });
    const { result, rerender } = renderHook(({ id }) => useTrip(id), {
      initialProps: { id: "1" },
    });
    rerender({ id: "2" });
    await waitFor(() => expect(result.current.status).toBe("success"));
    await act(async () => resolveFirst(TRIP));
    expect(result.current.trip.tripId).toBe(2);
  });
});
