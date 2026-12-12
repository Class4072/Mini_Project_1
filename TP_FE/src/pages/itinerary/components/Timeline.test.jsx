import { render, screen } from "@testing-library/react";
import Timeline from "./Timeline";
import { toTripView } from "../../../features/itinerary/toTripView";
import {
  WEATHER_TRIP,
  WEATHER_TRIP_NOW,
} from "../../../features/itinerary/__fixtures__/tripDetail.weather";

const trip = toTripView(WEATHER_TRIP, { now: WEATHER_TRIP_NOW });
const renderTimeline = (dayIndex, props = {}) =>
  render(<Timeline day={trip.days[dayIndex]} transport="CAR" onSelect={() => {}} {...props} />);
const titleRow = () => screen.getByRole("heading", { level: 2 }).parentElement;

describe("Timeline 날씨", () => {
  it("예보 일차: 제목 옆에 날씨 칩", () => {
    renderTimeline(0);
    expect(titleRow()).toContainElement(
      screen.getByRole("group", { name: "날씨 흐림, 최고 19°, 강수 40%" }),
    );
  });

  it("비 예보 일차: 배지", () => {
    renderTimeline(1);
    expect(screen.getByText("비 예보")).toBeInTheDocument();
  });

  it("예보 전 일차: '예보 전' 과 안내 문구", () => {
    renderTimeline(3);
    expect(
      screen.getByRole("img", { name: "예보 범위 밖이라 날씨 정보가 아직 없어요" }),
    ).toHaveTextContent("예보 전");
  });

  it("상태 없는 일차: 날씨 칩 없음", () => {
    renderTimeline(4);
    expect(screen.queryByRole("group")).not.toBeInTheDocument();
    expect(screen.queryByText("예보 전")).not.toBeInTheDocument();
  });

  it("weatherSummary 를 넘기면 제목 줄에 보이고 전체 문장은 title", () => {
    renderTimeline(0, { weatherSummary: trip.weatherSummary });
    const summary = screen.getByText(trip.weatherSummary);
    expect(titleRow()).toContainElement(summary);
    expect(summary).toHaveAttribute("title", trip.weatherSummary);
  });

  it("weatherSummary 가 없으면 요약 줄이 없다", () => {
    renderTimeline(0);
    expect(screen.queryByText(trip.weatherSummary)).not.toBeInTheDocument();
  });
});
