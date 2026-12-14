// 백엔드가 준비되기 전까지 쓰는 가짜 일정 생성. env.useMock 이 true 일 때 tripRequestApi 가 사용한다.
export const MOCK_DELAY_MS = 3000;

// 생성 중 화면을 오래 보고 싶을 때 브라우저 콘솔에서 지연(ms)을 바꾼다. 지우면 MOCK_DELAY_MS.
//   localStorage.setItem("tp.mock.generateDelayMs", "40000")
//   localStorage.removeItem("tp.mock.generateDelayMs")
export const MOCK_DELAY_STORAGE_KEY = "tp.mock.generateDelayMs";

export function getMockDelayMs() {
  try {
    const value = Number(window.localStorage.getItem(MOCK_DELAY_STORAGE_KEY));
    return Number.isFinite(value) && value > 0 ? value : MOCK_DELAY_MS;
  } catch {
    return MOCK_DELAY_MS;
  }
}

// axios 가 취소될 때 던지는 오류와 같은 모양
function canceledError() {
  return Object.assign(new Error("canceled"), { name: "CanceledError", code: "ERR_CANCELED" });
}

export function generateItineraryMock(_requestBody, { signal } = {}) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(canceledError());
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", handleAbort);
      resolve({ itineraryId: `mock-${Date.now()}` });
    }, getMockDelayMs());
    function handleAbort() {
      clearTimeout(timer);
      reject(canceledError());
    }
    signal?.addEventListener("abort", handleAbort, { once: true });
  });
}
