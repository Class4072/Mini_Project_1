import {
  FORECAST_PENDING_DESCRIPTION,
  FORECAST_PENDING_LABEL,
  formatMaxTemperature,
  formatPrecipitation,
  hasAnyForecast,
  isForecastDay,
  isPastDate,
  toDayWeather,
  toRouteCardWeatherLabel,
} from "./dayWeather";
import { WEATHER_TRIP, WEATHER_TRIP_NOW } from "./__fixtures__/tripDetail.weather";

const [cloudy, rain, snow, pending, noCondition] = WEATHER_TRIP.dailySchedules;

describe("isForecastDay", () => {
  it("기온 또는 강수확률이 있으면 예보다", () => {
    expect(isForecastDay(cloudy)).toBe(true);
    expect(isForecastDay({ temperature: 12, precipitationProbability: null })).toBe(true);
    expect(isForecastDay({ temperature: null, precipitationProbability: 0 })).toBe(true);
    expect(isForecastDay({ temperature: 0, precipitationProbability: null })).toBe(true);
  });

  it("둘 다 없거나 숫자가 아니면 예보가 아니다", () => {
    expect(isForecastDay(pending)).toBe(false);
    expect(isForecastDay({})).toBe(false);
    expect(isForecastDay({ temperature: "19", precipitationProbability: NaN })).toBe(false);
    expect(isForecastDay(null)).toBe(false);
  });
});

describe("formatMaxTemperature", () => {
  it("반올림해서 '최고 N°' 로 쓴다", () => {
    expect(formatMaxTemperature(19.4)).toBe("최고 19°");
    expect(formatMaxTemperature(19.5)).toBe("최고 20°");
    expect(formatMaxTemperature(-3.6)).toBe("최고 -4°");
  });

  it("-0 으로 반올림되면 '최고 0°' 다", () => {
    expect(formatMaxTemperature(-0.4)).toBe("최고 0°");
    expect(formatMaxTemperature(-0)).toBe("최고 0°");
  });

  it("값이 없으면 null", () => {
    expect(formatMaxTemperature(null)).toBeNull();
    expect(formatMaxTemperature(undefined)).toBeNull();
  });
});

describe("formatPrecipitation", () => {
  it("30% 이상만 보인다 (경계 20/30)", () => {
    expect(formatPrecipitation(20)).toBeNull();
    expect(formatPrecipitation(29)).toBeNull();
    expect(formatPrecipitation(30)).toBe("강수 30%");
    expect(formatPrecipitation(40)).toBe("강수 40%");
  });

  it("값이 없으면 null", () => {
    expect(formatPrecipitation(null)).toBeNull();
  });
});

describe("toDayWeather", () => {
  it("예보: 상태·최고기온·강수확률", () => {
    expect(toDayWeather(cloudy)).toEqual({
      condition: "CLOUDY",
      isForecast: true,
      conditionLabel: "흐림",
      temperatureLabel: "최고 19°",
      precipitationLabel: "강수 40%",
      alertLabel: null,
      label: "흐림 최고 19°",
      description: "날씨 흐림, 최고 19°, 강수 40%",
    });
  });

  it("예보 비·눈이면 배지 문구가 붙는다", () => {
    expect(toDayWeather(rain)).toMatchObject({
      conditionLabel: "비",
      precipitationLabel: "강수 80%",
      alertLabel: "비 예보",
      description: "날씨 비, 최고 16°, 강수 80%, 비 예보",
    });
    expect(toDayWeather(snow)).toMatchObject({
      temperatureLabel: "최고 0°",
      alertLabel: "눈 예보",
    });
  });

  it("강수확률이 30% 미만이면 강수 문구가 없다", () => {
    const weather = toDayWeather({ ...cloudy, precipitationProbability: 20 });
    expect(weather.precipitationLabel).toBeNull();
    expect(weather.description).toBe("날씨 흐림, 최고 19°");
  });

  it("기온 없이 강수확률만 있어도 예보다", () => {
    expect(
      toDayWeather({ weatherCondition: "RAIN", temperature: null, precipitationProbability: 60 }),
    ).toMatchObject({
      isForecast: true,
      label: "비",
      temperatureLabel: null,
      alertLabel: "비 예보",
    });
  });

  it("예보 전: 상태·기온·배지 없이 '예보 전' 과 안내 문구", () => {
    expect(toDayWeather(pending, { now: WEATHER_TRIP_NOW })).toEqual({
      condition: "SUNNY",
      isForecast: false,
      conditionLabel: null,
      temperatureLabel: null,
      precipitationLabel: null,
      alertLabel: null,
      label: FORECAST_PENDING_LABEL,
      description: FORECAST_PENDING_DESCRIPTION,
    });
    expect(FORECAST_PENDING_LABEL).toBe("예보 전");
    expect(FORECAST_PENDING_DESCRIPTION).toBe("예보 범위 밖이라 날씨 정보가 아직 없어요");
  });

  it("예보 전 비(AI 가정)에는 비 예보 배지가 없다", () => {
    expect(
      toDayWeather({ ...pending, weatherCondition: "RAIN" }, { now: WEATHER_TRIP_NOW }).alertLabel,
    ).toBeNull();
  });

  it("상태가 없거나 4종 밖이면 null", () => {
    expect(toDayWeather(noCondition)).toBeNull();
    expect(toDayWeather({ ...cloudy, weatherCondition: "FOG" })).toBeNull();
    expect(toDayWeather({ ...cloudy, weatherCondition: "toString" })).toBeNull();
    expect(toDayWeather({ ...cloudy, weatherCondition: undefined })).toBeNull();
    expect(toDayWeather(null)).toBeNull();
  });
});

describe("지난 날짜 (KST 기준)", () => {
  // KST 2026-12-12 정오
  const now = new Date("2026-12-12T03:00:00Z");
  const expected = (date) => ({ ...pending, date });
  const forecast = (date) => ({ ...cloudy, date });

  it("어제 예보 전 → null (칩 없음)", () => {
    expect(toDayWeather(expected("2026-12-11"), { now })).toBeNull();
  });

  it("오늘 예보 전 → '예보 전'", () => {
    expect(toDayWeather(expected("2026-12-12"), { now })).toMatchObject({
      isForecast: false,
      label: "예보 전",
    });
  });

  it("어제 예보 → 그대로 표시", () => {
    expect(toDayWeather(forecast("2026-12-11"), { now })).toMatchObject({
      isForecast: true,
      label: "흐림 최고 19°",
    });
  });

  it("KST 자정 경계: UTC 전날 15:00 은 KST 다음 날 0시다", () => {
    const kstMidnight = new Date("2026-12-11T15:00:00Z"); // KST 12/12 00:00
    const justBefore = new Date("2026-12-11T14:59:59Z"); // KST 12/11 23:59:59
    expect(toDayWeather(expected("2026-12-11"), { now: kstMidnight })).toBeNull();
    expect(toDayWeather(expected("2026-12-11"), { now: justBefore })).toMatchObject({
      label: "예보 전",
    });
    expect(isPastDate("2026-12-11", kstMidnight)).toBe(true);
    expect(isPastDate("2026-12-11", justBefore)).toBe(false);
  });

  it("날짜가 없거나 잘못되면 지난 날짜로 보지 않는다", () => {
    expect(isPastDate(undefined, now)).toBe(false);
    expect(isPastDate("2026-02-30", now)).toBe(false);
    expect(toDayWeather(expected(null), { now })).toMatchObject({ label: "예보 전" });
  });
});

describe("hasAnyForecast", () => {
  it("예보 일차가 하나라도 있으면 true", () => {
    expect(hasAnyForecast(WEATHER_TRIP.dailySchedules)).toBe(true);
  });

  it("모두 예보 전·상태 없음이면 false", () => {
    expect(hasAnyForecast([pending, noCondition])).toBe(false);
    expect(hasAnyForecast([])).toBe(false);
    expect(hasAnyForecast(undefined)).toBe(false);
  });
});

describe("toRouteCardWeatherLabel (동선 설명 카드)", () => {
  const now = new Date("2026-12-12T12:00:00+09:00");
  it("예보면 칩과 같은 상태·최고기온에 강수확률(30% 이상)을 붙인다", () => {
    const weather = toDayWeather(
      {
        date: "2026-12-15",
        weatherCondition: "CLOUDY",
        temperature: 19.4,
        precipitationProbability: 40,
      },
      { now },
    );
    expect(toRouteCardWeatherLabel(weather)).toBe("흐림 최고 19° · 강수 40%");
  });

  it("강수확률이 30% 미만이면 상태·최고기온만", () => {
    const weather = toDayWeather(
      {
        date: "2026-12-15",
        weatherCondition: "SUNNY",
        temperature: 21.2,
        precipitationProbability: 0,
      },
      { now },
    );
    expect(toRouteCardWeatherLabel(weather)).toBe("맑음 최고 21°");
  });

  it("AI 상태만 있는 예보 전 일차·날씨 없음·null 이면 null", () => {
    const pending = toDayWeather(
      {
        date: "2026-12-15",
        weatherCondition: "SUNNY",
        temperature: null,
        precipitationProbability: null,
      },
      { now },
    );
    expect(pending.isForecast).toBe(false);
    expect(toRouteCardWeatherLabel(pending)).toBeNull();
    expect(toRouteCardWeatherLabel(null)).toBeNull();
    expect(toRouteCardWeatherLabel(undefined)).toBeNull();
  });
});
