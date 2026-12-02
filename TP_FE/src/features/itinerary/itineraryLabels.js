import { TRANSPORTS } from "../trip-request/tripRequestOptions";

// BE 코드값 → 화면 문구. 코드값은 BE enum(Category, WeatherCondition, TripStatus)과 같다.
export const CATEGORY_LABELS = {
  TOUR_SPOT: "관광지",
  CULTURE: "문화시설",
  FESTIVAL: "축제·공연",
  LEISURE: "레포츠",
  ACCOMMODATION: "숙박",
  SHOPPING: "쇼핑",
  RESTAURANT: "음식점",
  CAFE: "카페",
};

export const WEATHER_LABELS = {
  SUNNY: "맑음",
  CLOUDY: "흐림",
  RAIN: "비",
  SNOW: "눈",
};

export const TRIP_STATUS = {
  GENERATING: "GENERATING",
  COMPLETED: "COMPLETED",
  FAILED: "FAILED",
};

export const TRANSPORT_LABELS = Object.fromEntries(TRANSPORTS.map((t) => [t.value, t.label]));
