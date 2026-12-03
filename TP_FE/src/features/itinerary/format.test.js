import {
  formatDistance,
  formatDuration,
  formatLongDate,
  formatNightsDays,
  formatShortDate,
  formatTime,
} from "./format";

describe("format", () => {
  it("날짜", () => {
    expect(formatShortDate("2026-10-11")).toBe("10.11");
    expect(formatLongDate("2026-10-11")).toBe("10월 11일 (일)");
    expect(formatShortDate("bad")).toBeNull();
  });

  it("시각", () => {
    expect(formatTime("09:05")).toBe("09:05");
    expect(formatTime("09:05:00")).toBe("09:05");
    expect(formatTime(null)).toBeNull();
  });

  it("시간·거리", () => {
    expect(formatDuration(45)).toBe("45분");
    expect(formatDuration(90)).toBe("1시간 30분");
    expect(formatDuration(120)).toBe("2시간");
    expect(formatDuration(null)).toBeNull();
    expect(formatDistance(850)).toBe("850m");
    expect(formatDistance(47900)).toBe("47.9km");
    expect(formatDistance(27000)).toBe("27km");
    expect(formatDistance(undefined)).toBeNull();
  });

  it("n박 m일", () => {
    expect(formatNightsDays("2026-10-10", "2026-10-12")).toBe("2박 3일");
    expect(formatNightsDays("2026-10-10", "2026-10-10")).toBe("당일치기");
    expect(formatNightsDays("2026-10-12", "2026-10-10")).toBeNull();
  });
});
