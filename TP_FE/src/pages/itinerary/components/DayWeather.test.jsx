import { render, screen } from "@testing-library/react";
import DayWeather from "./DayWeather";
import { toDayWeather } from "../../../features/itinerary/dayWeather";
import {
  WEATHER_TRIP,
  WEATHER_TRIP_NOW,
} from "../../../features/itinerary/__fixtures__/tripDetail.weather";

const [cloudy, rain, snow, pending, noCondition] = WEATHER_TRIP.dailySchedules;
const renderDay = (raw) =>
  render(<DayWeather weather={toDayWeather(raw, { now: WEATHER_TRIP_NOW })} />);

describe("DayWeather", () => {
  it("예보: 아이콘·상태·최고기온·강수확률을 보이고 aria-label 로 한 줄 요약한다", () => {
    const { container } = renderDay(cloudy);
    const chip = screen.getByRole("group", { name: "날씨 흐림, 최고 19°, 강수 40%" });
    expect(chip).toHaveTextContent("흐림최고 19°강수 40%");
    expect(chip).toHaveAttribute("title", "날씨 흐림, 최고 19°, 강수 40%");
    expect(container.querySelector("svg")).toBeInTheDocument();
    expect(screen.queryByText("비 예보")).not.toBeInTheDocument();
  });

  it("예보 비·눈이면 배지를 붙인다", () => {
    renderDay(rain);
    expect(screen.getByText("비 예보")).toBeInTheDocument();
    expect(screen.getByRole("group")).toHaveAccessibleName("날씨 비, 최고 16°, 강수 80%, 비 예보");
  });

  it("영하 0.4도는 '최고 0°' 로 보인다", () => {
    renderDay(snow);
    expect(screen.getByText("최고 0°")).toBeInTheDocument();
    expect(screen.getByText("눈 예보")).toBeInTheDocument();
    expect(screen.queryByText(/-0°/)).not.toBeInTheDocument();
  });

  it("강수확률이 30% 미만이면 강수 문구가 없다", () => {
    renderDay({ ...cloudy, precipitationProbability: 20 });
    expect(screen.queryByText(/강수/)).not.toBeInTheDocument();
  });

  it("예보 전: 상태·아이콘 없이 '예보 전' 과 안내 문구", () => {
    const { container } = renderDay(pending);
    const chip = screen.getByRole("img", { name: "예보 범위 밖이라 날씨 정보가 아직 없어요" });
    expect(chip).toHaveTextContent(/^예보 전$/);
    expect(chip).toHaveAttribute("title", "예보 범위 밖이라 날씨 정보가 아직 없어요");
    expect(container.querySelector("svg")).not.toBeInTheDocument();
    expect(screen.queryByText("맑음")).not.toBeInTheDocument();
  });

  it("상태가 없거나 모르는 값이면 그리지 않는다", () => {
    expect(renderDay(noCondition).container).toBeEmptyDOMElement();
    expect(renderDay({ ...cloudy, weatherCondition: "FOG" }).container).toBeEmptyDOMElement();
  });
});
