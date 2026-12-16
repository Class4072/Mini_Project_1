import { act, renderHook } from "@testing-library/react";
import { createShareLink } from "./shareApi";
import { COPIED_RESET_MS, useShareLink } from "./useShareLink";

jest.mock("./shareApi");

const URL_5 = "https://tp.ricebug.dev/s/abc";

function mockClipboard(writeText) {
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: writeText ? { writeText } : undefined,
  });
}

describe("useShareLink", () => {
  let consoleError;
  let consoleWarn;
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
    consoleError = jest.spyOn(console, "error").mockImplementation(() => {});
    consoleWarn = jest.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    jest.useRealTimers();
    consoleError.mockRestore();
    consoleWarn.mockRestore();
    mockClipboard(undefined);
  });

  it("링크를 만들어 복사하면 done, 2초 뒤 idle", async () => {
    const writeText = jest.fn().mockResolvedValue();
    mockClipboard(writeText);
    createShareLink.mockResolvedValue({ shareUrl: URL_5, token: "abc" });
    const { result } = renderHook(() => useShareLink(5));
    expect(result.current.status).toBe("idle");
    expect(result.current.canShare).toBe(true);

    await act(() => result.current.share());
    expect(createShareLink).toHaveBeenCalledWith(5);
    expect(writeText).toHaveBeenCalledWith(URL_5);
    expect(result.current.status).toBe("done");
    expect(result.current.shareUrl).toBe(URL_5);

    act(() => jest.advanceTimersByTime(COPIED_RESET_MS - 1));
    expect(result.current.status).toBe("done");
    act(() => jest.advanceTimersByTime(1));
    expect(result.current.status).toBe("idle");
  });

  it("요청 중에는 loading", async () => {
    mockClipboard(jest.fn().mockResolvedValue());
    let resolve;
    createShareLink.mockReturnValue(new Promise((r) => (resolve = r)));
    const { result } = renderHook(() => useShareLink(5));
    let pending;
    act(() => {
      pending = result.current.share();
    });
    expect(result.current.status).toBe("loading");
    await act(async () => {
      resolve({ shareUrl: URL_5, token: "abc" });
      await pending;
    });
    expect(result.current.status).toBe("done");
  });

  it("같은 일정은 두 번째부터 다시 요청하지 않고 복사만 한다", async () => {
    const writeText = jest.fn().mockResolvedValue();
    mockClipboard(writeText);
    createShareLink.mockResolvedValue({ shareUrl: URL_5, token: "abc" });
    const { result } = renderHook(() => useShareLink(5));
    await act(() => result.current.share());
    await act(() => result.current.share());
    expect(createShareLink).toHaveBeenCalledTimes(1);
    expect(writeText).toHaveBeenCalledTimes(2);
  });

  it("클립보드 복사가 실패하면 fallback 과 shareUrl", async () => {
    mockClipboard(jest.fn().mockRejectedValue(new Error("NotAllowedError")));
    createShareLink.mockResolvedValue({ shareUrl: URL_5, token: "abc" });
    const { result } = renderHook(() => useShareLink(5));
    await act(() => result.current.share());
    expect(result.current.status).toBe("fallback");
    expect(result.current.shareUrl).toBe(URL_5);
    act(() => jest.advanceTimersByTime(COPIED_RESET_MS * 2));
    expect(result.current.status).toBe("fallback");
  });

  it("navigator.clipboard 가 없어도 fallback", async () => {
    mockClipboard(undefined);
    createShareLink.mockResolvedValue({ shareUrl: URL_5, token: "abc" });
    const { result } = renderHook(() => useShareLink(5));
    await act(() => result.current.share());
    expect(result.current.status).toBe("fallback");
  });

  it("링크 요청이 실패하면 error, reset 하면 idle", async () => {
    mockClipboard(jest.fn().mockResolvedValue());
    const failure = new Error("공유 링크를 만들지 못했어요.");
    createShareLink.mockRejectedValue(failure);
    const { result } = renderHook(() => useShareLink(5));
    await act(() => result.current.share());
    expect(result.current.status).toBe("error");
    expect(result.current.error).toBe(failure);
    act(() => result.current.reset());
    expect(result.current.status).toBe("idle");
  });

  it("scheduleId 가 없으면 요청하지 않는다", async () => {
    const { result } = renderHook(() => useShareLink(undefined));
    expect(result.current.canShare).toBe(false);
    await act(() => result.current.share());
    expect(createShareLink).not.toHaveBeenCalled();
    expect(result.current.status).toBe("idle");
  });

  it("다른 일정으로 바뀌면 이전 결과를 보이지 않는다", async () => {
    mockClipboard(jest.fn().mockResolvedValue());
    createShareLink.mockResolvedValue({ shareUrl: URL_5, token: "abc" });
    const { result, rerender } = renderHook(({ id }) => useShareLink(id), {
      initialProps: { id: 5 },
    });
    await act(() => result.current.share());
    expect(result.current.status).toBe("done");
    rerender({ id: 8 });
    expect(result.current.status).toBe("idle");
    expect(result.current.shareUrl).toBeNull();
  });
});
