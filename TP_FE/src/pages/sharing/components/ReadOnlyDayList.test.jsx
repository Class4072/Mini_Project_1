import { fireEvent, render, screen, within } from "@testing-library/react";
import { MOCK_TRIP } from "../../../features/itinerary/tripApi.mock";
import { toTripView } from "../../../features/itinerary/toTripView";
import ReadOnlyDayList from "./ReadOnlyDayList";

const DAYS = toTripView(MOCK_TRIP).days;

describe("ReadOnlyDayList", () => {
  it("일차별로 장소를 순서대로 보여주고 시간이 있으면 시간도 보인다", () => {
    render(<ReadOnlyDayList days={DAYS} selectedDayIndex={0} onSelectDay={() => {}} />);
    const first = screen.getByRole("region", { name: new RegExp(`^${DAYS[0].dayNumber}일차`) });
    const items = within(first).getAllByRole("listitem");
    expect(items).toHaveLength(DAYS[0].places.length);
    DAYS[0].places.forEach((place, index) => {
      expect(items[index]).toHaveTextContent(place.placeName);
      expect(items[index]).toHaveTextContent(String(index + 1));
      if (place.timeRangeLabel) expect(items[index]).toHaveTextContent(place.timeRangeLabel);
    });
  });

  it("드래그 손잡이·편집 버튼이 없다 (버튼은 '지도에서 보기' 뿐)", () => {
    const { container } = render(
      <ReadOnlyDayList days={DAYS} selectedDayIndex={0} onSelectDay={() => {}} />,
    );
    expect(screen.queryByRole("button", { name: /순서 변경|삭제|대체|편집|추가/ })).toBeNull();
    expect(
      container.querySelector('[draggable="true"], [aria-roledescription="sortable"]'),
    ).toBeNull();
    expect(container.querySelector("input, textarea, select")).toBeNull();
    const buttons = screen.getAllByRole("button");
    expect(buttons).toHaveLength(DAYS.length);
    buttons.forEach((button) => expect(button).toHaveTextContent(/지도에(서 보기| 표시 중)/));
  });

  it("지도에서 보기를 누르면 그 일차를 고른다", () => {
    const onSelectDay = jest.fn();
    render(<ReadOnlyDayList days={DAYS} selectedDayIndex={0} onSelectDay={onSelectDay} />);
    const second = screen.getByRole("region", { name: new RegExp(`^${DAYS[1].dayNumber}일차`) });
    fireEvent.click(within(second).getByRole("button", { name: "지도에서 보기" }));
    expect(onSelectDay).toHaveBeenCalledWith(1);
  });

  it("장소가 없는 일차·일정은 안내 문구", () => {
    const { rerender } = render(
      <ReadOnlyDayList days={[{ ...DAYS[0], places: [] }]} selectedDayIndex={0} />,
    );
    expect(screen.getByText("이날은 방문할 장소가 없어요.")).toBeInTheDocument();
    rerender(<ReadOnlyDayList days={[]} selectedDayIndex={0} />);
    expect(screen.getByText("공유된 일정에 장소가 없어요.")).toBeInTheDocument();
  });
});
