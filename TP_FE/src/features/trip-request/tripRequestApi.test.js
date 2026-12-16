import { apiClient } from "../../api/client";
import { env } from "../../config/env";
import {
  GENERATE_ITINERARY_PATH,
  GENERATE_ITINERARY_TIMEOUT_MS,
  generateItinerary,
} from "./tripRequestApi";
import {
  generateItineraryMock,
  getMockDelayMs,
  MOCK_DELAY_MS,
  MOCK_DELAY_STORAGE_KEY,
} from "./tripRequestApi.mock";

jest.mock("../../api/client", () => ({ apiClient: { post: jest.fn() } }));

const REQUEST_BODY = { regionCodes: ["6"], startDate: "2026-11-01", endDate: "2026-11-03" };

describe("generateItineraryMock", () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it(`MOCK_DELAY_MS 뒤에 'mock-' 으로 시작하는 id 를 돌려준다`, async () => {
    const onResolved = jest.fn();
    const promise = generateItineraryMock(REQUEST_BODY).then(onResolved);

    await jest.advanceTimersByTimeAsync(MOCK_DELAY_MS - 1);
    expect(onResolved).not.toHaveBeenCalled();

    await jest.advanceTimersByTimeAsync(1);
    await promise;
    expect(onResolved).toHaveBeenCalledWith({ itineraryId: expect.stringMatching(/^mock-\d+$/) });
  });

  it("signal 로 중단하면 취소 오류로 끝나고 응답을 주지 않는다", async () => {
    const controller = new AbortController();
    const onResolved = jest.fn();
    const promise = generateItineraryMock(REQUEST_BODY, { signal: controller.signal });
    promise.then(onResolved, () => {});

    await jest.advanceTimersByTimeAsync(1000);
    controller.abort();
    await expect(promise).rejects.toMatchObject({ code: "ERR_CANCELED" });

    await jest.advanceTimersByTimeAsync(MOCK_DELAY_MS);
    expect(onResolved).not.toHaveBeenCalled();
  });

  it("이미 중단된 signal 이면 바로 취소 오류로 끝난다", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(
      generateItineraryMock(REQUEST_BODY, { signal: controller.signal }),
    ).rejects.toMatchObject({ code: "ERR_CANCELED" });
  });

  it(`localStorage ${MOCK_DELAY_STORAGE_KEY} 로 지연을 바꿀 수 있고, 잘못된 값이면 기본값이다`, async () => {
    try {
      window.localStorage.setItem(MOCK_DELAY_STORAGE_KEY, "40000");
      expect(getMockDelayMs()).toBe(40000);

      const onResolved = jest.fn();
      generateItineraryMock(REQUEST_BODY).then(onResolved);
      await jest.advanceTimersByTimeAsync(39999);
      expect(onResolved).not.toHaveBeenCalled();
      await jest.advanceTimersByTimeAsync(1);
      expect(onResolved).toHaveBeenCalled();

      window.localStorage.setItem(MOCK_DELAY_STORAGE_KEY, "abc");
      expect(getMockDelayMs()).toBe(MOCK_DELAY_MS);
    } finally {
      window.localStorage.removeItem(MOCK_DELAY_STORAGE_KEY);
    }
    expect(getMockDelayMs()).toBe(MOCK_DELAY_MS);
  });
});

describe("generateItinerary", () => {
  const original = { ...env };

  beforeEach(() => jest.clearAllMocks());
  afterEach(() => Object.assign(env, original));

  it("useMock 이 false 면 정해진 주소로 요청 본문을 POST 하고, 타임아웃은 120초다", async () => {
    env.useMock = false;
    apiClient.post.mockResolvedValue({ data: { success: true, data: { tripId: 12 } } });

    await expect(generateItinerary(REQUEST_BODY)).resolves.toEqual({ itineraryId: 12 });
    expect(GENERATE_ITINERARY_PATH).toBe("/api/v1/trips");
    expect(apiClient.post).toHaveBeenCalledWith(GENERATE_ITINERARY_PATH, REQUEST_BODY, {
      timeout: GENERATE_ITINERARY_TIMEOUT_MS,
    });
    expect(GENERATE_ITINERARY_TIMEOUT_MS).toBe(120000);
  });

  it("signal 을 넘기면 요청 설정에 그대로 넣는다", async () => {
    env.useMock = false;
    apiClient.post.mockResolvedValue({ data: { success: true, data: { tripId: 12 } } });
    const controller = new AbortController();

    await generateItinerary(REQUEST_BODY, { signal: controller.signal });
    expect(apiClient.post).toHaveBeenCalledWith(GENERATE_ITINERARY_PATH, REQUEST_BODY, {
      timeout: GENERATE_ITINERARY_TIMEOUT_MS,
      signal: controller.signal,
    });
  });

  it("useMock 이면 signal 을 mock 에도 넘겨 중단할 수 있다", async () => {
    jest.useFakeTimers();
    env.useMock = true;
    const controller = new AbortController();
    const promise = generateItinerary(REQUEST_BODY, { signal: controller.signal });
    controller.abort();
    await expect(promise).rejects.toMatchObject({ code: "ERR_CANCELED" });
    jest.useRealTimers();
  });

  it("요청이 실패하면 그 오류를 그대로 던진다", async () => {
    env.useMock = false;
    const error = Object.assign(new Error("timeout"), { code: "ECONNABORTED" });
    apiClient.post.mockRejectedValue(error);
    await expect(generateItinerary(REQUEST_BODY)).rejects.toBe(error);
  });

  it("useMock 이 true 면 실제 요청 없이 가짜 응답을 돌려준다", async () => {
    jest.useFakeTimers();
    env.useMock = true;
    const promise = generateItinerary(REQUEST_BODY);
    await jest.advanceTimersByTimeAsync(MOCK_DELAY_MS);

    await expect(promise).resolves.toEqual({ itineraryId: expect.stringMatching(/^mock-/) });
    expect(apiClient.post).not.toHaveBeenCalled();
    jest.useRealTimers();
  });

  it("개발 모드에서만 걸린 시간을 logger.debug 로 남긴다", async () => {
    const debug = jest.spyOn(console, "debug").mockImplementation(() => {});
    env.useMock = false;
    apiClient.post.mockResolvedValue({ data: { success: true, data: { tripId: 12 } } });

    env.isDev = false;
    await generateItinerary(REQUEST_BODY);
    expect(debug).not.toHaveBeenCalled();

    env.isDev = true;
    await generateItinerary(REQUEST_BODY);
    expect(debug).toHaveBeenCalledWith(expect.stringMatching(/^\[DEBUG\] \[일정 생성\] \d+ms$/));
    debug.mockRestore();
  });
});
