import {
  formatDistance,
  formatDuration,
  formatLongDate,
  formatNightsDays,
  formatShortDate,
  formatTime,
} from "./format";
import { CATEGORY_LABELS, TRANSPORT_LABELS, TRIP_STATUS, WEATHER_LABELS } from "./itineraryLabels";

/*
 * TR-002 응답(TripDetailResponse) → 일정 화면용 객체.
 * 응답 필드 이름은 camelCase 그대로 두고, 화면 표시용 값(…Label)만 덧붙인다.
 *
 * ── BE 이슈 반영 전 가정 필드 ─────────────────────────────────────
 * 아래 필드는 아직 BE 응답에 없다. BE 에 이슈로 요청할 예정이며, 지금은 mock 데이터에만 값이 있다.
 * 실제 응답에 없으면 null 로 두고 화면은 그 영역만 숨긴다. 가짜 값을 만들지 않는다.
 *   - dailySchedules[].places[].moveToNext: { durationMinutes, distanceMeters } | null
 *       → 타임라인 카드 사이 이동 정보, 지도 구간 칩
 *   - dailySchedules[].totalMoveMinutes, totalDistanceMeters
 *       → 동선 설명 카드의 이동 시간·거리
 *   - dailySchedules[].routeDescription → 동선 설명 카드의 AI 동선 설명 문단
 *   - dailySchedules[].places[].memo → 타임라인 카드 메모
 * ──────────────────────────────────────────────────────────────────
 */

function finiteOrNull(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function textOrNull(value) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

// 가정 필드: moveToNext
function toMove(raw) {
  if (!raw || typeof raw !== "object") return null;
  const durationMinutes = finiteOrNull(raw.durationMinutes);
  const distanceMeters = finiteOrNull(raw.distanceMeters);
  if (durationMinutes === null && distanceMeters === null) return null;
  return {
    durationMinutes,
    distanceMeters,
    durationLabel: formatDuration(durationMinutes),
    distanceLabel: formatDistance(distanceMeters),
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
    memo: textOrNull(raw.memo), // 가정 필드
    moveToNext: isLast ? null : toMove(raw.moveToNext), // 가정 필드. 마지막 장소는 다음 구간이 없다
  };
}

function toWeatherLabel(condition, temperature) {
  const label = WEATHER_LABELS[condition];
  const temp = finiteOrNull(temperature);
  if (!label && temp === null) return null;
  return [label, temp === null ? null : `${Math.round(temp)}°`].filter(Boolean).join(" ");
}

// 일차 하나(DailyScheduleResponse, PLAN-001 응답 ScheduleResponse 도 같은 모양) → 화면용 일차
export function toDayView(raw) {
  const sorted = [...(raw.places ?? [])].sort((a, b) => a.step - b.step);
  const uids = toPlaceUids(raw.scheduleId ?? raw.dayNumber, sorted);
  const totalMoveMinutes = finiteOrNull(raw.totalMoveMinutes); // 가정 필드
  const totalDistanceMeters = finiteOrNull(raw.totalDistanceMeters); // 가정 필드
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
    places: sorted.map((place, index) => toPlace(place, index === sorted.length - 1, uids[index])),
    totalMoveMinutes,
    totalDistanceMeters,
    totalMoveLabel: formatDuration(totalMoveMinutes),
    totalDistanceLabel: formatDistance(totalDistanceMeters),
    routeDescription: textOrNull(raw.routeDescription), // 가정 필드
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

export function toTripView(raw) {
  const days = [...(raw.dailySchedules ?? [])]
    .sort((a, b) => a.dayNumber - b.dayNumber)
    .map(toDayView);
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
    days,
  };
}
