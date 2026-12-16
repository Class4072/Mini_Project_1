import WeatherIcon from "../../../components/icons/WeatherIcon";
import styles from "./DayWeather.module.css";

// 일차 날씨 칩. weather 는 toDayWeather(features/itinerary/dayWeather.js) 결과.
// - 예보: 아이콘 + 상태 + "최고 N°" (+ 강수 30% 이상이면 "강수 N%", 비·눈이면 "비 예보"·"눈 예보" 배지)
// - 예보 전(기온·강수확률 없음): 상태·아이콘 없이 흐린 글씨 "예보 전". 안내 문구는 title·aria-label
// - weather 가 null(상태 없음·모르는 값)이면 그리지 않는다
export default function DayWeather({ weather, className }) {
  if (!weather) return null;
  const rootClass = (extra) => [styles.weather, extra, className].filter(Boolean).join(" ");

  if (!weather.isForecast) {
    return (
      <span
        className={rootClass(styles.pending)}
        role="img"
        aria-label={weather.description}
        title={weather.description}
      >
        {weather.label}
      </span>
    );
  }

  return (
    <span
      className={rootClass()}
      role="group"
      aria-label={weather.description}
      title={weather.description}
    >
      <span className={styles.main} aria-hidden="true">
        <WeatherIcon condition={weather.condition} className={styles.icon} />
        <span>{weather.conditionLabel}</span>
        {weather.temperatureLabel && <span>{weather.temperatureLabel}</span>}
      </span>
      {weather.precipitationLabel && (
        <span className={styles.precipitation} aria-hidden="true">
          {weather.precipitationLabel}
        </span>
      )}
      {weather.alertLabel && (
        <span className={styles.alert} aria-hidden="true">
          {weather.alertLabel}
        </span>
      )}
    </span>
  );
}
