import { getTodayKST, isValidDateString } from "../trip-request/date";
import { WEATHER_LABELS } from "./itineraryLabels";

/*
 * 일차 날씨(DailyScheduleResponse 의 weatherCondition·temperature·precipitationProbability) → 화면용 날씨.
 *
 * 예보/예상 구분 (BE 에 구분 필드가 없어서 값으로 판별한다):
 *   - BE 는 기상청 단기예보(weather_forecast)가 있는 날만 기온·강수확률을 채우고,
 *     없는 날은 AI 가 가정한 weatherCondition 만 넣는다 (TripCommandService).
 *   - 그래서 기온 또는 강수확률이 있으면 "예보", 둘 다 없으면 "예보 전"(예보 범위 밖)으로 본다.
 * temperature 는 그날 최고기온이다 (기상청 TMX, 없으면 09~21시 TMP 중 최댓값, BATCH.md 5장).
 * 상태가 없거나 4종(SUNNY·CLOUDY·RAIN·SNOW) 밖이면 null (화면은 그리지 않는다).
 * 예보 전인 일차가 이미 지난 날짜(KST 오늘 이전)면 null. 예보가 올 일이 없어서다. 예보가 붙은 일차는 지나도 보인다.
 * now: 오늘 판정 기준 시각 (기본 현재 시각, 테스트에서 주입)
 */

// 강수확률은 이 값(%) 이상일 때만 보인다 (기상청 값은 10% 단위)
export const PRECIPITATION_SHOW_MIN = 30;
export const FORECAST_PENDING_LABEL = "예보 전";
export const FORECAST_PENDING_DESCRIPTION = "예보 범위 밖이라 날씨 정보가 아직 없어요";
export const WEATHER_ALERT_LABELS = { RAIN: "비 예보", SNOW: "눈 예보" };

function finiteOrNull(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

// 기온·강수확률 중 하나라도 있으면 기상청 예보가 붙은 날이다
export function isForecastDay(raw) {
  return (
    finiteOrNull(raw?.temperature) !== null || finiteOrNull(raw?.precipitationProbability) !== null
  );
}

// "최고 19°". 반올림해서 -0 이 되면 0 으로 ("최고 -0°" 방지)
export function formatMaxTemperature(value) {
  const temp = finiteOrNull(value);
  if (temp === null) return null;
  const rounded = Math.round(temp) || 0;
  return `최고 ${rounded}°`;
}

export function formatPrecipitation(value) {
  const prob = finiteOrNull(value);
  if (prob === null || prob < PRECIPITATION_SHOW_MIN) return null;
  return `강수 ${Math.round(prob)}%`;
}

export function toDayWeather(raw, { now = new Date() } = {}) {
  const condition = raw?.weatherCondition;
  const conditionLabel = Object.hasOwn(WEATHER_LABELS, condition ?? "")
    ? WEATHER_LABELS[condition]
    : null;
  if (!conditionLabel) return null;

  if (!isForecastDay(raw)) {
    if (isPastDate(raw.date, now)) return null;
    return {
      condition,
      isForecast: false,
      conditionLabel: null,
      temperatureLabel: null,
      precipitationLabel: null,
      alertLabel: null,
      label: FORECAST_PENDING_LABEL,
      description: FORECAST_PENDING_DESCRIPTION,
    };
  }

  const temperatureLabel = formatMaxTemperature(raw.temperature);
  const precipitationLabel = formatPrecipitation(raw.precipitationProbability);
  const alertLabel = WEATHER_ALERT_LABELS[condition] ?? null;
  return {
    condition,
    isForecast: true,
    conditionLabel,
    temperatureLabel,
    precipitationLabel,
    alertLabel,
    label: [conditionLabel, temperatureLabel].filter(Boolean).join(" "),
    description: [`날씨 ${conditionLabel}`, temperatureLabel, precipitationLabel, alertLabel]
      .filter(Boolean)
      .join(", "),
  };
}

// 동선 설명 카드(RouteSummaryCard)의 날씨 글자. 예보인 일차만 칩과 같은 정보("흐림 최고 19° · 강수 40%")를 보이고,
// 예보 전·날씨 없음(weather null 포함)은 null 이다. 카드는 "예보 전" 문구 없이 "N일차"만 보인다.
// 비·눈 배지는 상태 이름(비·눈)과 겹쳐 넣지 않는다.
export function toRouteCardWeatherLabel(weather) {
  if (!weather?.isForecast) return null;
  return [weather.label, weather.precipitationLabel].filter(Boolean).join(" · ");
}

// 날짜(YYYY-MM-DD)가 KST 오늘보다 이전인지. 날짜가 없거나 잘못되면 false
export function isPastDate(date, now = new Date()) {
  return isValidDateString(date) && date < getTodayKST(now);
}

// 예보가 붙은 일차가 하나라도 있는지 (raw 일차 배열)
export function hasAnyForecast(rawDays) {
  return (rawDays ?? []).some(isForecastDay);
}
