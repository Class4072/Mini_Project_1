import {
  formatDistance,
  formatDuration,
  formatLongDate,
  formatNightsDays,
  formatShortDate,
  formatTime,
} from "./format";
import { CATEGORY_LABELS, TRANSPORT_LABELS, TRIP_STATUS, WEATHER_LABELS } from "./itineraryLabels";
import { hasAnyForecast, toDayWeather } from "./dayWeather";

/*
 * TR-002 응답(TripDetailResponse) → 일정 화면용 객체.
 * 응답 필드 이름은 camelCase 그대로 두고, 화면 표시용 값(…Label)만 덧붙인다.
 *
 * ── 일정 보강 필드 (TR-002·PLAN-001 응답, TP_DOCS/api/README.md) ─────────
 * 값이 없으면(null) 화면은 그 영역만 숨긴다. 가짜 값을 만들지 않는다.
 *   - dailySchedules[].places[].moveToNext: { durationMinutes, distanceMeters, source } | null (PR #37)
 *       source: "KAKAO"(카카오 길찾기) / "ESTIMATE"(직선거리 추정). 마지막 장소는 null
 *       → 타임라인 카드 사이 이동 정보, 지도 구간 칩. ESTIMATE 는 라벨 앞에 "약 " (결정 0021)
 *       moveToNext.backtrack: 되돌아가는 구간 (미리보기 응답). backtrack 은 PR #51 머지 전 가정 필드
 *       (결정 0015). 없으면 false
 *   - dailySchedules[].totalMoveMinutes, totalDistanceMeters
 *       → 동선 설명 카드의 이동 시간·거리. 그날 ESTIMATE 구간이 하나라도 있으면 "약 "
 *   - dailySchedules[].routeDescription → 동선 설명 카드의 AI 동선 설명 문단
 *   - dailySchedules[].places[].memo → 타임라인 카드 메모
 *
 * ── 날씨 (dayWeather.js) ─────────────────────────────────────────
 *   - dailySchedules[].weather: toDayWeather 결과 (예보 / 예보 전 / null). 타임라인 일차 머리 칩
 *   - weatherSummary: 예보가 붙은 일차가 하나도 없으면 null (AI 가 예보 없이도 "예보 반영" 문구를 쓴다)
 * ──────────────────────────────────────────────────────────────────
 */

function finiteOrNull(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function textOrNull(value) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

const MOVE_SOURCE_ESTIMATE = "ESTIMATE";
// "약" 뒤는 줄바꿈 없는 공백(U+00A0): "약" 과 값이 다른 줄로 갈라지지 않게
export const ESTIMATE_PREFIX = "약\u00A0";

// 추정값이면 라벨 앞에 "약 " (결정 0021). 라벨이 없으면 그대로 null
function withEstimatePrefix(label, isEstimate) {
  return isEstimate && label ? `${ESTIMATE_PREFIX}${label}` : label;
}

// moveToNext: { durationMinutes, distanceMeters, source }
function toMove(raw) {
  if (!raw || typeof raw !== "object") return null;
  const durationMinutes = finiteOrNull(raw.durationMinutes);
  const distanceMeters = finiteOrNull(raw.distanceMeters);
  if (durationMinutes === null && distanceMeters === null) return null;
  const source = textOrNull(raw.source);
  const isEstimate = source === MOVE_SOURCE_ESTIMATE;
  return {
    durationMinutes,
    distanceMeters,
    source,
    isEstimate,
    backtrack: raw.backtrack === true, // 가정 필드 (PR #51 머지 전)
    durationLabel: withEstimatePrefix(formatDuration(durationMinutes), isEstimate),
    distanceLabel: withEstimatePrefix(formatDistance(distanceMeters), isEstimate),
  };
}

// uid: 편집·저장해도 바뀌지 않는 장소 식별자 `${scheduleId}-${placeId}`. 선택·지도 마커·드래그 항목의 key.
// 같은 일차에 같은 장소가 또 나오면 등장 순서대로 `-2`, `-3` 을 붙인다.
export function toPlaceUids(scheduleId, places) {
  const seen = new Map();
  return places.map((place) => {
    const count = (seen.get(place.placeId) ?? 0) + 1;
    seen.set(place.placeId, count);
    const base = `${scheduleId}-${place.placeId}`;
    return count === 1 ? base : `${base}-${count}`;
  });
}

function toPlace(raw, isLast, uid) {
  const startTime = formatTime(raw.startTime);
  const endTime = formatTime(raw.endTime);
  const stayTimeMinutes = finiteOrNull(raw.stayTimeMinutes);
  return {
    uid,
    step: raw.step,
    placeId: raw.placeId,
    placeName: raw.placeName,
    category: raw.category,
    categoryLabel: CATEGORY_LABELS[raw.category] ?? null,
    isIndoor: raw.isIndoor ?? null,
    address: textOrNull(raw.address),
    imageUrl: textOrNull(raw.imageUrl),
    latitude: raw.latitude,
    longitude: raw.longitude,
    startTime,
    endTime,
    timeRangeLabel: startTime && endTime ? `${startTime} – ${endTime}` : startTime,
    stayTimeMinutes,
    stayLabel: formatDuration(stayTimeMinutes),
    reason: textOrNull(raw.reason),
    memo: textOrNull(raw.memo),
    moveToNext: isLast ? null : toMove(raw.moveToNext), // 마지막 장소는 다음 구간이 없다
  };
}

function toWeatherLabel(condition, temperature) {
  const label = WEATHER_LABELS[condition];
  const temp = finiteOrNull(temperature);
  if (!label && temp === null) return null;
  return [label, temp === null ? null : `${Math.round(temp)}°`].filter(Boolean).join(" ");
}

// 일차 하나(DailyScheduleResponse, PLAN-001 응답 ScheduleResponse 도 같은 모양) → 화면용 일차
// options.now: 날씨 "예보 전" 의 지난 날짜 판정 기준 시각 (기본 현재 시각, dayWeather.js)
export function toDayView(raw, { now } = {}) {
  const sorted = [...(raw.places ?? [])].sort((a, b) => a.step - b.step);
  const uids = toPlaceUids(raw.scheduleId ?? raw.dayNumber, sorted);
  const places = sorted.map((place, index) =>
    toPlace(place, index === sorted.length - 1, uids[index]),
  );
  const totalMoveMinutes = finiteOrNull(raw.totalMoveMinutes);
  const totalDistanceMeters = finiteOrNull(raw.totalDistanceMeters);
  // 그날 추정 구간이 하나라도 있으면 합계도 추정값이다
  const isTotalEstimate = places.some((place) => place.moveToNext?.isEstimate === true);
  return {
    scheduleId: raw.scheduleId,
    dayNumber: raw.dayNumber,
    date: raw.date,
    shortDateLabel: formatShortDate(raw.date),
    longDateLabel: formatLongDate(raw.date),
    weatherCondition: raw.weatherCondition ?? null,
    temperature: finiteOrNull(raw.temperature),
    precipitationProbability: finiteOrNull(raw.precipitationProbability),
    weatherLabel: toWeatherLabel(raw.weatherCondition, raw.temperature),
    weather: toDayWeather(raw, { now }),
    places,
    totalMoveMinutes,
    totalDistanceMeters,
    isTotalEstimate,
    totalMoveLabel: withEstimatePrefix(formatDuration(totalMoveMinutes), isTotalEstimate),
    totalDistanceLabel: withEstimatePrefix(formatDistance(totalDistanceMeters), isTotalEstimate),
    routeDescription: textOrNull(raw.routeDescription),
  };
}

function toTitle(raw) {
  const title = textOrNull(raw.title);
  if (title) return title;
  const region = textOrNull(raw.regionName) ?? "여행";
  const length = formatNightsDays(raw.startDate, raw.endDate);
  return length ? `${region} ${length}` : region;
}

function toDateRangeLabel(startDate, endDate) {
  const start = formatShortDate(startDate);
  const end = formatShortDate(endDate);
  if (!start) return null;
  return !end || start === end ? start : `${start} – ${end}`;
}

export function toTripView(raw, { now } = {}) {
  const rawDays = raw.dailySchedules ?? [];
  const days = [...rawDays]
    .sort((a, b) => a.dayNumber - b.dayNumber)
    .map((day) => toDayView(day, { now }));
  return {
    tripId: raw.tripId,
    status: raw.status,
    isCompleted: raw.status === TRIP_STATUS.COMPLETED,
    title: toTitle(raw),
    regionCode: raw.regionCode,
    regionName: textOrNull(raw.regionName),
    startDate: raw.startDate,
    endDate: raw.endDate,
    dateRangeLabel: toDateRangeLabel(raw.startDate, raw.endDate),
    travelerCount: raw.travelerCount,
    travelerLabel: Number.isFinite(raw.travelerCount) ? `${raw.travelerCount}명` : null,
    transport: raw.transport,
    transportLabel: TRANSPORT_LABELS[raw.transport] ?? null,
    weatherSummary: hasAnyForecast(rawDays) ? textOrNull(raw.weatherSummary) : null,
    days,
  };
}
