import { formatPeriod, toKstDateString, toTripCardView } from "./tripCardFormat";

describe("tripCardFormat", () => {
  it("수정 시각은 KST 날짜로 바꾼다 (UTC 15시 이후는 다음 날)", () => {
    expect(toKstDateString("2026-12-10T14:59:00Z")).toBe("2026-12-10");
    expect(toKstDateString("2026-12-10T15:00:00Z")).toBe("2026-12-11");
    expect(toKstDateString("2026-12-11T00:10:00+09:00")).toBe("2026-12-11");
    expect(toKstDateString("not-a-date")).toBeNull();
    expect(toKstDateString(null)).toBeNull();
  });

  it("기간: 같은 해 / 같은 날 / 해가 바뀜", () => {
    expect(formatPeriod("2026-10-11", "2026-10-13", 3)).toBe("2026.10.11 – 10.13 · 3일");
    expect(formatPeriod("2026-11-02", "2026-11-02", 1)).toBe("2026.11.02 · 1일");
    expect(formatPeriod("2026-12-31", "2027-01-01", 2)).toBe("2026.12.31 – 2027.01.01 · 2일");
    expect(formatPeriod(null, null, null)).toBeNull();
  });

  it("카드 값: 제목이 없으면 지역·기간으로 만들고, 수정일이 없으면 생성일", () => {
    const card = toTripCardView({
      tripId: "2",
      title: null,
      regionNames: ["부산", "경남"],
      startDate: "2026-11-02",
      endDate: "2026-11-03",
      dayCount: 2,
      createdAt: "2026-11-20T16:00:00Z",
      updatedAt: null,
    });
    expect(card).toEqual({
      tripId: "2",
      title: "부산 1박 2일",
      regionLabel: "부산 · 경남",
      periodLabel: "2026.11.02 – 11.03 · 2일",
      updatedLabel: "2026.11.21 수정",
    });
  });
});
