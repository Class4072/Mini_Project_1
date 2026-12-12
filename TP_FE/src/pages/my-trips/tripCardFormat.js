import { formatNightsDays, formatShortDate } from "../../features/itinerary/format";
import { getTodayKST } from "../../features/trip-request/date";

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

// "2026-10-11" → "2026.10.11"
export function formatFullDate(dateString) {
  const match = DATE_PATTERN.exec(dateString ?? "");
  return match ? `${match[1]}.${match[2]}.${match[3]}` : null;
}

// 시각(ISO, 예: "2026-12-10T21:30:00+09:00" 또는 UTC "…Z") → KST 기준 날짜 "2026-12-10"
export function toKstDateString(timestamp) {
  if (!timestamp) return null;
  const date = new Date(timestamp);
  return Number.isNaN(date.getTime()) ? null : getTodayKST(date);
}

// 기간: "2026.10.11 – 10.13 · 3일", 같은 날 "2026.11.02 · 1일", 해가 바뀌면 두 날짜 모두 연도
export function formatPeriod(startDate, endDate, dayCount) {
  const start = formatFullDate(startDate);
  if (!start) return null;
  let range = start;
  if (endDate && endDate !== startDate) {
    const sameYear = startDate.slice(0, 4) === endDate.slice(0, 4);
    const end = sameYear ? formatShortDate(endDate) : formatFullDate(endDate);
    if (end) range = `${start} – ${end}`;
  }
  return dayCount ? `${range} · ${dayCount}일` : range;
}

// 제목이 없으면(생성 중 등) 일정 화면과 같은 규칙으로 "지역 N박 M일"
export function toCardTitle(trip) {
  if (trip.title) return trip.title;
  const region = trip.regionNames[0] ?? "여행";
  const length = formatNightsDays(trip.startDate, trip.endDate);
  return length ? `${region} ${length}` : region;
}

// 화면용 카드 값
export function toTripCardView(trip) {
  const updated = formatFullDate(toKstDateString(trip.updatedAt ?? trip.createdAt));
  return {
    tripId: trip.tripId,
    title: toCardTitle(trip),
    regionLabel: trip.regionNames.length > 0 ? trip.regionNames.join(" · ") : null,
    periodLabel: formatPeriod(trip.startDate, trip.endDate, trip.dayCount),
    updatedLabel: updated ? `${updated} 수정` : null,
  };
}
