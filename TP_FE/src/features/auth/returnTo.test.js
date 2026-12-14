import { RETURN_TO_KEY } from "./authPaths";
import { isSafeReturnTo, saveReturnTo, takeReturnTo } from "./returnTo";

describe("returnTo", () => {
  afterEach(() => window.sessionStorage.clear());

  it("앱 안 경로만 안전하다고 본다", () => {
    expect(isSafeReturnTo("/itinerary/1?day=2")).toBe(true);
    expect(isSafeReturnTo("//evil.com")).toBe(false);
    expect(isSafeReturnTo("/\\evil.com")).toBe(false);
    expect(isSafeReturnTo("https://evil.com")).toBe(false);
    expect(isSafeReturnTo(null)).toBe(false);
  });

  it("저장한 경로를 꺼내면서 지운다", () => {
    saveReturnTo("/itinerary/3");
    expect(takeReturnTo()).toBe("/itinerary/3");
    expect(window.sessionStorage.getItem(RETURN_TO_KEY)).toBeNull();
    expect(takeReturnTo()).toBe("/");
  });

  it("콜백 경로나 바깥 주소는 저장하지 않고, 이상한 값은 / 로 바꾼다", () => {
    saveReturnTo("/auth/callback?error=x");
    expect(window.sessionStorage.getItem(RETURN_TO_KEY)).toBeNull();
    window.sessionStorage.setItem(RETURN_TO_KEY, "//evil.com");
    expect(takeReturnTo()).toBe("/");
  });
});
