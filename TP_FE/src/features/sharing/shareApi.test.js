import { apiClient } from "../../api/client";
import { env } from "../../config/env";
import {
  createShareLink,
  downloadExport,
  EXPORT_FAILED_MESSAGE,
  getSharedTrip,
  SHARE_FAILED_MESSAGE,
} from "./shareApi";
import { ShareExpiredError, ShareNotFoundError } from "./shareErrors";
import { MOCK_EXPIRED_TOKEN, MOCK_MISSING_TOKEN } from "./shareApi.mock";

jest.mock("../../api/client", () => ({ apiClient: { get: jest.fn(), post: jest.fn() } }));

const TOKEN = "6HgJ-8elYBirwWLzChWY9cxy8w5_fALs1jYpXX9iLGA";
const ok = (data) => ({ data: { success: true, code: "SUCCESS", message: "", data } });
const fail = (status, code, message) => ({
  response: { status, data: { success: false, code, message, data: null } },
});
const jsonBlob = (body) => new Blob([JSON.stringify(body)], { type: "application/json" });

describe("shareApi (실제 요청)", () => {
  const original = { ...env };
  beforeEach(() => {
    jest.clearAllMocks();
    env.useMock = false;
  });
  afterEach(() => Object.assign(env, original));

  describe("createShareLink", () => {
    it("POST /api/v1/schedules/share 에 scheduleId 를 보내고 data 를 꺼낸다", async () => {
      apiClient.post.mockResolvedValue(
        ok({ shareUrl: `https://tp.ricebug.dev/s/${TOKEN}`, token: TOKEN }),
      );
      await expect(createShareLink(5)).resolves.toEqual({
        shareUrl: `https://tp.ricebug.dev/s/${TOKEN}`,
        token: TOKEN,
      });
      expect(apiClient.post).toHaveBeenCalledWith("/api/v1/schedules/share", { scheduleId: 5 });
    });

    it("BE 오류는 message 로, message 가 없으면 기본 문구로", async () => {
      apiClient.post.mockRejectedValueOnce(
        fail(404, "SCHEDULE_NOT_FOUND", "일정을 찾을 수 없습니다."),
      );
      await expect(createShareLink(9)).rejects.toThrow("일정을 찾을 수 없습니다.");
      apiClient.post.mockRejectedValueOnce(new Error("Network Error"));
      await expect(createShareLink(9)).rejects.toThrow(SHARE_FAILED_MESSAGE);
    });

    it("success:false 나 빈 data 도 실패", async () => {
      apiClient.post.mockResolvedValue({ data: { success: false, message: "" } });
      await expect(createShareLink(5)).rejects.toThrow(SHARE_FAILED_MESSAGE);
    });

    it("scheduleId 가 없으면 요청하지 않는다", async () => {
      await expect(createShareLink(undefined)).rejects.toThrow(SHARE_FAILED_MESSAGE);
      expect(apiClient.post).not.toHaveBeenCalled();
    });
  });

  describe("getSharedTrip", () => {
    it("GET /api/v1/shares/{token} 의 data 를 그대로 돌려준다", async () => {
      const detail = { tripId: 5, dailySchedules: [] };
      apiClient.get.mockResolvedValue(ok(detail));
      await expect(getSharedTrip(TOKEN)).resolves.toBe(detail);
      expect(apiClient.get).toHaveBeenCalledWith(`/api/v1/shares/${TOKEN}`);
    });

    it("404·SHARE_NOT_FOUND 는 ShareNotFoundError", async () => {
      apiClient.get.mockRejectedValue(
        fail(404, "SHARE_NOT_FOUND", "공유 링크를 찾을 수 없습니다."),
      );
      await expect(getSharedTrip("nope")).rejects.toBeInstanceOf(ShareNotFoundError);
    });

    it("410·SHARE_EXPIRED 는 ShareExpiredError", async () => {
      apiClient.get.mockRejectedValue(fail(410, "SHARE_EXPIRED", "만료된 공유 링크입니다."));
      await expect(getSharedTrip(TOKEN)).rejects.toBeInstanceOf(ShareExpiredError);
    });

    it("64자 초과·빈 토큰은 요청 없이 ShareNotFoundError", async () => {
      await expect(getSharedTrip("a".repeat(65))).rejects.toBeInstanceOf(ShareNotFoundError);
      await expect(getSharedTrip("")).rejects.toBeInstanceOf(ShareNotFoundError);
      expect(apiClient.get).not.toHaveBeenCalled();
    });

    it("그 밖의 오류는 그대로 던진다", async () => {
      const network = new Error("Network Error");
      apiClient.get.mockRejectedValue(network);
      await expect(getSharedTrip(TOKEN)).rejects.toBe(network);
    });

    it("토큰은 경로에 인코딩해서 넣는다", async () => {
      apiClient.get.mockResolvedValue(ok({ tripId: 1 }));
      await getSharedTrip("a/b");
      expect(apiClient.get).toHaveBeenCalledWith("/api/v1/shares/a%2Fb");
    });
  });

  describe("downloadExport", () => {
    it("blob 으로 받고 Content-Disposition 에서 파일 이름을 꺼낸다", async () => {
      const blob = new Blob(["xlsx"]);
      apiClient.get.mockResolvedValue({
        data: blob,
        headers: { "content-disposition": "attachment; filename*=UTF-8''%EC%A0%9C%EC%A3%BC.xlsx" },
      });
      await expect(downloadExport(5, "excel")).resolves.toEqual({ blob, filename: "제주.xlsx" });
      expect(apiClient.get).toHaveBeenCalledWith(
        "/api/v1/schedules/5/export/excel",
        expect.objectContaining({ responseType: "blob" }),
      );
    });

    it("헤더가 없으면 형식별 기본 이름", async () => {
      apiClient.get.mockResolvedValue({ data: new Blob(["pdf"]), headers: {} });
      const { filename } = await downloadExport(5, "pdf");
      expect(filename).toBe("TP-일정.pdf");
      expect(apiClient.get.mock.calls[0][0]).toBe("/api/v1/schedules/5/export/pdf");
    });

    it("오류 응답 blob 의 JSON 을 읽어 message 로 바꾼다", async () => {
      apiClient.get.mockRejectedValue({
        response: {
          status: 404,
          data: jsonBlob({
            success: false,
            code: "SCHEDULE_NOT_FOUND",
            message: "일정을 찾을 수 없습니다.",
          }),
        },
      });
      await expect(downloadExport(99, "pdf")).rejects.toThrow("일정을 찾을 수 없습니다.");
    });

    it("JSON 이 아닌 오류 blob·네트워크 오류는 기본 문구", async () => {
      apiClient.get.mockRejectedValueOnce({
        response: { status: 502, data: new Blob(["<html>"]) },
      });
      await expect(downloadExport(5, "pdf")).rejects.toThrow(EXPORT_FAILED_MESSAGE);
      apiClient.get.mockRejectedValueOnce(new Error("timeout"));
      await expect(downloadExport(5, "excel")).rejects.toThrow(EXPORT_FAILED_MESSAGE);
    });

    it("빈 파일은 실패, 모르는 형식은 요청하지 않는다", async () => {
      apiClient.get.mockResolvedValue({ data: new Blob([]), headers: {} });
      await expect(downloadExport(5, "pdf")).rejects.toThrow(EXPORT_FAILED_MESSAGE);
      apiClient.get.mockClear();
      await expect(downloadExport(5, "png")).rejects.toThrow();
      expect(apiClient.get).not.toHaveBeenCalled();
    });
  });
});

describe("shareApi (mock)", () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  const settle = async (promise) => {
    jest.runAllTimers();
    return promise;
  };

  it("mock 토큰으로 404·410 을 볼 수 있고, 정상 응답은 memo 가 빠져 있다", async () => {
    const missing = getSharedTrip(MOCK_MISSING_TOKEN);
    jest.runAllTimers();
    await expect(missing).rejects.toBeInstanceOf(ShareNotFoundError);
    const expired = getSharedTrip(MOCK_EXPIRED_TOKEN);
    jest.runAllTimers();
    await expect(expired).rejects.toBeInstanceOf(ShareExpiredError);
    const trip = await settle(getSharedTrip("mock-share-1"));
    expect(trip.memo).toBeNull();
    expect(trip.dailySchedules.flatMap((d) => d.places).every((p) => p.memo === null)).toBe(true);
    expect(apiClient.get).not.toHaveBeenCalled();
  });
});
