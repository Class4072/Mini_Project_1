// 일정 화면 표시용 순수 함수. 값이 없거나 잘못되면 null 을 돌려주고 화면은 그 부분을 숨긴다.
const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_PATTERN = /^(\d{2}):(\d{2})/;
const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];

function parseDate(dateString) {
  const match = DATE_PATTERN.exec(dateString ?? "");
  if (!match) return null;
  const [, y, m, d] = match.map(Number);
  return { y, m, d, weekday: WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()] };
}

// "2026-10-11" → "10.11"
export function formatShortDate(dateString) {
  const date = parseDate(dateString);
  if (!date) return null;
  return `${String(date.m).padStart(2, "0")}.${String(date.d).padStart(2, "0")}`;
}

// "2026-10-11" → "10월 11일 (일)"
export function formatLongDate(dateString) {
  const date = parseDate(dateString);
  if (!date) return null;
  return `${date.m}월 ${date.d}일 (${date.weekday})`;
}

// "10:30" 또는 "10:30:00" → "10:30"
export function formatTime(time) {
  const match = TIME_PATTERN.exec(time ?? "");
  return match ? `${match[1]}:${match[2]}` : null;
}

// 90 → "1시간 30분", 45 → "45분", 120 → "2시간"
export function formatDuration(minutes) {
  if (!Number.isFinite(minutes) || minutes < 0) return null;
  const rounded = Math.round(minutes);
  const h = Math.floor(rounded / 60);
  const m = rounded % 60;
  if (h === 0) return `${m}분`;
  return m === 0 ? `${h}시간` : `${h}시간 ${m}분`;
}

// 850 → "850m", 47900 → "47.9km", 27000 → "27km"
export function formatDistance(meters) {
  if (!Number.isFinite(meters) || meters < 0) return null;
  if (meters < 1000) return `${Math.round(meters)}m`;
  return `${Number((meters / 1000).toFixed(1))}km`;
}

// 차이 표시 부호: 늘면 "+", 줄면 "−"(U+2212 마이너스 기호), 같으면 "변화 없음"
export const MINUS_SIGN = "\u2212";
export const NO_CHANGE_LABEL = "변화 없음";

function formatDiff(value, formatAbs) {
  if (!Number.isFinite(value)) return null;
  const rounded = Math.round(value);
  if (rounded === 0) return NO_CHANGE_LABEL;
  return `${rounded > 0 ? "+" : MINUS_SIGN}${formatAbs(Math.abs(rounded))}`;
}

// 이동 시간 차이(분): -8 → "−8분", 75 → "+1시간 15분", 0 → "변화 없음"
export function formatDurationDiff(minutes) {
  return formatDiff(minutes, formatDuration);
}

// 이동 거리 차이(m): -5300 → "−5.3km", 400 → "+400m", 0 → "변화 없음"
export function formatDistanceDiff(meters) {
  return formatDiff(meters, formatDistance);
}

// 출발·도착일 → "2박 3일" / "당일치기"
export function formatNightsDays(startDate, endDate) {
  const start = parseDate(startDate);
  const end = parseDate(endDate);
  if (!start || !end) return null;
  const nights = Math.round(
    (Date.UTC(end.y, end.m - 1, end.d) - Date.UTC(start.y, start.m - 1, start.d)) / 86_400_000,
  );
  if (nights < 0) return null;
  return nights === 0 ? "당일치기" : `${nights}박 ${nights + 1}일`;
}
