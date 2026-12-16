import { act, renderHook } from "@testing-library/react";
import { downloadExport } from "./shareApi";
import { saveBlob } from "./saveBlob";
import { useExportDownload } from "./useExportDownload";

jest.mock("./shareApi");
jest.mock("./saveBlob");

describe("useExportDownload", () => {
  beforeEach(() => jest.clearAllMocks());

  it("형식별로 loading → 저장 → idle", async () => {
    const blob = new Blob(["x"]);
    let resolve;
    downloadExport.mockReturnValue(new Promise((r) => (resolve = r)));
    const { result } = renderHook(() => useExportDownload(5));
    let pending;
    act(() => {
      pending = result.current.download("excel");
    });
    expect(result.current.excel.status).toBe("loading");
    expect(result.current.pdf.status).toBe("idle");
    await act(async () => {
      resolve({ blob, filename: "제주.xlsx" });
      await pending;
    });
    expect(downloadExport).toHaveBeenCalledWith(5, "excel");
    expect(saveBlob).toHaveBeenCalledWith(blob, "제주.xlsx");
    expect(result.current.excel.status).toBe("idle");
  });

  it("받는 중 같은 형식을 다시 누르면 무시한다", async () => {
    let resolve;
    downloadExport.mockReturnValue(new Promise((r) => (resolve = r)));
    const { result } = renderHook(() => useExportDownload(5));
    let first;
    act(() => {
      first = result.current.download("pdf");
    });
    await act(() => result.current.download("pdf"));
    expect(downloadExport).toHaveBeenCalledTimes(1);
    await act(async () => {
      resolve({ blob: new Blob(["p"]), filename: "a.pdf" });
      await first;
    });
  });

  it("실패하면 그 형식만 error, clearError 로 idle", async () => {
    const consoleError = jest.spyOn(console, "error").mockImplementation(() => {});
    downloadExport.mockRejectedValue(new Error("파일을 만들지 못했어요."));
    const { result } = renderHook(() => useExportDownload(5));
    await act(() => result.current.download("pdf"));
    expect(result.current.pdf).toEqual({ status: "error", error: expect.any(Error) });
    expect(result.current.excel.status).toBe("idle");
    expect(saveBlob).not.toHaveBeenCalled();
    act(() => result.current.clearError("pdf"));
    expect(result.current.pdf.status).toBe("idle");
    consoleError.mockRestore();
  });

  it("scheduleId 가 없으면 요청하지 않는다", async () => {
    const { result } = renderHook(() => useExportDownload(null));
    await act(() => result.current.download("excel"));
    expect(downloadExport).not.toHaveBeenCalled();
  });
});
