import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { getTrip } from "../../features/itinerary/tripApi";
import { MOCK_TRIP } from "../../features/itinerary/tripApi.mock";
import { toTripView } from "../../features/itinerary/toTripView";
import { createMap, loadMapSdk } from "../../features/map/mapProvider";
import ItineraryPage from "./ItineraryPage";

jest.mock("../../features/map/mapProvider");
jest.mock("../../features/itinerary/tripApi");

// dnd-kit 의 실제 드래그(포인터 좌표 계산)는 jsdom 에서 재현하기 어려워서,
// DndContext 는 그대로 쓰되 받은 props(onDragStart/End/Cancel)를 꺼내 직접 호출한다.
let mockDndProps = null;
jest.mock("@dnd-kit/core", () => {
  const actual = jest.requireActual("@dnd-kit/core");
  const React = jest.requireActual("react");
  return {
    ...actual,
    DndContext: (props) => {
      mockDndProps = props;
      return React.createElement(actual.DndContext, props);
    },
  };
});

const clone = (value) => JSON.parse(JSON.stringify(value));
const handle = () => createMap.mock.results[0].value;
const lastRoute = () => handle().setRoute.mock.calls.at(-1)[0];

async function renderReady(raw = MOCK_TRIP) {
  getTrip.mockResolvedValue(toTripView(raw));
  render(
    <MemoryRouter initialEntries={["/itinerary/1"]}>
      <Routes>
        <Route path="/itinerary/:itineraryId" element={<ItineraryPage />} />
      </Routes>
    </MemoryRouter>,
  );
  await screen.findByRole("heading", { level: 1, name: toTripView(raw).title });
  await waitFor(() => expect(handle().setRoute).toHaveBeenCalled());
}

// 1일차: 101-1 용두암, 101-2 동문재래시장, 101-3 함덕해수욕장, 101-4 서우봉 카페거리
function drag(activeUid, overUid) {
  act(() => mockDndProps.onDragStart({ active: { id: activeUid } }));
  act(() =>
    mockDndProps.onDragEnd({ active: { id: activeUid }, over: overUid ? { id: overUid } : null }),
  );
}

const cardNames = () =>
  screen.getAllByRole("button", { name: /^\d번 / }).map((b) => b.getAttribute("aria-label"));
const timeline = () => screen.getByRole("region", { name: /일차 타임라인$/ });
const moveInfos = () => screen.queryAllByLabelText(/^다음 장소까지 이동/);
const notice = () => screen.queryByRole("region", { name: "동선이 바뀌었어요" });
const HINT = "카드를 끌어서 순서를 바꿀 수 있어요";
const DIRTY_BADGE = "순서 변경됨 · 저장 전";

describe("ItineraryPage 순서 편집 (1단계)", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockDndProps = null;
    loadMapSdk.mockResolvedValue();
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1440 });
  });

  it("처음에는 카드마다 '순서 변경' 손잡이와 안내문, 변경 표시는 없다", async () => {
    await renderReady();
    expect(screen.getAllByRole("button", { name: "순서 변경" })).toHaveLength(4);
    expect(screen.getByText(HINT)).toBeInTheDocument();
    expect(screen.queryByText(DIRTY_BADGE)).not.toBeInTheDocument();
    expect(screen.queryByText(/^순서 변경 · 기존/)).not.toBeInTheDocument();
    expect(notice()).not.toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "1일차 · 10.10" })).toBeInTheDocument();
  });

  it("장소가 1곳 이하인 일차는 손잡이와 안내문을 숨긴다", async () => {
    const raw = clone(MOCK_TRIP);
    raw.dailySchedules[0].places = raw.dailySchedules[0].places.slice(0, 1);
    await renderReady(raw);
    expect(screen.queryByRole("button", { name: "순서 변경" })).not.toBeInTheDocument();
    expect(screen.queryByText(HINT)).not.toBeInTheDocument();
  });

  it("순서를 바꾸면 번호를 새로 매기고 배지·이동 정보 숨김·시간 미정·비교 패널을 보인다", async () => {
    await renderReady();
    const fits = handle().fitRoute.mock.calls.length;
    drag("101-1", "101-3");

    expect(cardNames()).toEqual([
      "1번 동문재래시장",
      "2번 함덕해수욕장",
      "3번 용두암",
      "4번 서우봉 카페거리",
    ]);
    const t = within(timeline());
    expect(t.getByText(DIRTY_BADGE)).toBeInTheDocument();
    expect(t.queryByText(HINT)).not.toBeInTheDocument();
    expect(t.getByText("순서 변경 · 기존 1번째")).toBeInTheDocument();
    expect(t.getByText("순서 변경 · 기존 2번째")).toBeInTheDocument();
    expect(t.getByText("순서 변경 · 기존 3번째")).toBeInTheDocument();
    expect(t.queryByText("순서 변경 · 기존 4번째")).not.toBeInTheDocument(); // 제자리
    expect(t.getAllByText("시간 미정")).toHaveLength(4);
    expect(moveInfos()).toHaveLength(0);

    // 헤더 탭·동선 카드·비교 패널
    expect(screen.getByRole("tab", { name: "1일차 · 10.10, 변경됨" })).toBeInTheDocument();
    const summary = within(screen.getByRole("region", { name: "동선 설명" }));
    expect(summary.getByText("순서가 바뀌어 저장 후 다시 계산돼요")).toBeInTheDocument();
    expect(summary.queryByText("AI 동선 설명")).not.toBeInTheDocument();
    expect(summary.queryByText("이동 시간")).not.toBeInTheDocument();
    expect(notice()).toHaveTextContent("저장하면 이동 시간과 거리를 다시 계산해요");
    expect(screen.getByRole("button", { name: "저장" })).toBeDisabled();

    // 지도: 새 순서·번호로 다시 그리고 구간 칩 없음. 범위는 다시 맞추지 않는다 (결정 0017)
    const route = lastRoute();
    expect(route.stops.map((s) => [s.step, s.name])).toEqual([
      [1, "동문재래시장"],
      [2, "함덕해수욕장"],
      [3, "용두암"],
      [4, "서우봉 카페거리"],
    ]);
    expect(route.stops.every((s) => s.nextMoveLabel === null)).toBe(true);
    expect(handle().fitRoute).toHaveBeenCalledTimes(fits);
  });

  it("순서를 바꿔도 선택한 장소는 그대로 선택돼 있고, 지도를 옮기지 않는다", async () => {
    await renderReady();
    fireEvent.click(screen.getByRole("button", { name: "2번 동문재래시장" }));
    const pans = handle().panIntoView.mock.calls.length;

    drag("101-2", "101-1");

    expect(screen.getByRole("button", { name: "1번 동문재래시장" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(lastRoute().selectedStep).toBe(1); // 마커 번호는 새 순서
    expect(screen.getByRole("region", { name: "동문재래시장 장소 정보" })).toHaveTextContent(
      "시간 미정",
    );
    expect(handle().panIntoView).toHaveBeenCalledTimes(pans);
  });

  it("[기존 순서로 되돌리기] 를 누르면 원래 순서·이동 정보로 돌아간다", async () => {
    await renderReady();
    drag("101-1", "101-4");
    fireEvent.click(screen.getByRole("button", { name: "기존 순서로 되돌리기" }));

    expect(cardNames()).toEqual([
      "1번 용두암",
      "2번 동문재래시장",
      "3번 함덕해수욕장",
      "4번 서우봉 카페거리",
    ]);
    expect(moveInfos()).toHaveLength(3);
    expect(notice()).not.toBeInTheDocument();
    expect(screen.queryByText(DIRTY_BADGE)).not.toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "1일차 · 10.10" })).toBeInTheDocument();
    expect(lastRoute().stops[0].nextMoveLabel).toBe("8분");
  });

  it("직접 원래 순서로 옮겨 놓아도 변경 표시가 풀린다", async () => {
    await renderReady();
    drag("101-1", "101-2");
    expect(screen.getByText(DIRTY_BADGE)).toBeInTheDocument();
    drag("101-1", "101-2"); // 지금 2번째인 용두암을 다시 1번째 자리(동문재래시장)로
    expect(screen.queryByText(DIRTY_BADGE)).not.toBeInTheDocument();
    expect(screen.getByText(HINT)).toBeInTheDocument();
    expect(moveInfos()).toHaveLength(3);
  });

  it("[이대로 적용] 은 패널만 접고 순서는 유지, 다시 옮기면 패널이 다시 보인다", async () => {
    await renderReady();
    drag("101-1", "101-2");
    fireEvent.click(screen.getByRole("button", { name: "이대로 적용" }));
    expect(notice()).not.toBeInTheDocument();
    expect(cardNames()[0]).toBe("1번 동문재래시장");
    expect(screen.getByText(DIRTY_BADGE)).toBeInTheDocument();

    drag("101-4", "101-3");
    expect(notice()).toBeInTheDocument();
  });

  it("일차별로 따로 기억한다: 다른 일차로 갔다 와도 바꾼 순서가 남는다", async () => {
    await renderReady();
    drag("101-1", "101-2");
    fireEvent.click(screen.getByRole("tab", { name: "2일차 · 10.11" }));
    expect(screen.queryByText(DIRTY_BADGE)).not.toBeInTheDocument();
    expect(notice()).not.toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "1일차 · 10.10, 변경됨" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: "1일차 · 10.10, 변경됨" }));
    expect(cardNames()[0]).toBe("1번 동문재래시장");
    expect(screen.getByText(DIRTY_BADGE)).toBeInTheDocument();
  });

  it("드래그 중에는 카드 사이 이동 정보를 숨기고, 취소하거나 제자리에 놓으면 그대로", async () => {
    await renderReady();
    act(() => mockDndProps.onDragStart({ active: { id: "101-2" } }));
    expect(moveInfos()).toHaveLength(0);
    act(() => mockDndProps.onDragCancel({ active: { id: "101-2" } }));
    expect(moveInfos()).toHaveLength(3);

    drag("101-2", null); // 목록 밖에 놓음
    drag("101-2", "101-2"); // 제자리
    expect(screen.queryByText(DIRTY_BADGE)).not.toBeInTheDocument();
    expect(moveInfos()).toHaveLength(3);
  });

  it("스크린리더 안내문은 한국어", async () => {
    await renderReady();
    const { announcements, screenReaderInstructions } = mockDndProps.accessibility;
    expect(screenReaderInstructions.draggable).toMatch(/스페이스바나 엔터/);
    expect(announcements.onDragStart({ active: { id: "101-1" } })).toBe(
      "용두암을(를) 집었어요. 지금 1번째예요.",
    );
    expect(announcements.onDragEnd({ active: { id: "101-1" }, over: { id: "101-3" } })).toBe(
      "용두암을(를) 3번째에 놓았어요.",
    );
  });
});
