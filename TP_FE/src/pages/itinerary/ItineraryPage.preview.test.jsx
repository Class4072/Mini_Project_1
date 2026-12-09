import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import * as scheduleMock from "../../features/itinerary/scheduleApi.mock";
import { getTrip } from "../../features/itinerary/tripApi";
import { MOCK_DELAY_MS, MOCK_TRIP } from "../../features/itinerary/tripApi.mock";
import { ESTIMATE_PREFIX, toTripView } from "../../features/itinerary/toTripView";
import { PREVIEW_DEBOUNCE_MS } from "../../features/itinerary/useSchedulePreview";
import { createMap, loadMapSdk } from "../../features/map/mapProvider";
import ItineraryPage from "./ItineraryPage";

// 미리보기(#41) 화면 흐름. scheduleApi 는 실제 코드 + mock 응답(env.useMock = true)을 쓴다.
jest.mock("../../features/map/mapProvider");
jest.mock("../../features/itinerary/tripApi");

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

const 약 = ESTIMATE_PREFIX;
const handle = () => createMap.mock.results[0].value;
const lastRoute = () => handle().setRoute.mock.calls.at(-1)[0];
const timeline = () => screen.getByRole("region", { name: /일차 타임라인$/ });
const notice = () => screen.queryByRole("region", { name: "동선이 바뀌었어요" });
const summaryCard = () => screen.getByRole("region", { name: "동선 설명" });
// 비교 패널 상태 줄(<p>)의 글자. toHaveTextContent 는 공백을 정규화해 "약\u00A0" 비교에 쓰지 않는다
const noticeLines = () =>
  [...notice().querySelectorAll('[aria-live="polite"] p')].map((p) => p.textContent);
const cardNames = () =>
  screen.getAllByRole("button", { name: /^\d번 / }).map((b) => b.getAttribute("aria-label"));

async function renderReady() {
  getTrip.mockResolvedValue(toTripView(MOCK_TRIP));
  render(
    <MemoryRouter initialEntries={["/itinerary/1"]}>
      <Routes>
        <Route path="/itinerary/:itineraryId" element={<ItineraryPage />} />
      </Routes>
    </MemoryRouter>,
  );
  await screen.findByRole("heading", { level: 1, name: toTripView(MOCK_TRIP).title });
  await act(async () => {}); // 지도 로드
}

function drag(activeUid, overUid) {
  act(() => mockDndProps.onDragStart({ active: { id: activeUid } }));
  act(() => mockDndProps.onDragEnd({ active: { id: activeUid }, over: { id: overUid } }));
}

async function advance(ms) {
  await act(async () => {
    jest.advanceTimersByTime(ms);
  });
}

// 3일차: 3001 한림공원 → 3002 오설록 → 3003 항공우주박물관.
// 3003 을 2번째로 옮기면 서쪽(한림)→동쪽(박물관)→서쪽(오설록)으로 되돌아간다.
async function openDay3AndReorder() {
  await renderReady();
  fireEvent.click(screen.getByRole("tab", { name: "3일차 · 10.12" }));
  drag("103-3003", "103-3002");
  expect(cardNames()).toEqual(["1번 한림공원", "2번 제주항공우주박물관", "3번 오설록 티뮤지엄"]);
}

describe("ItineraryPage 미리보기 (#41)", () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.restoreAllMocks();
    jest.clearAllMocks();
    mockDndProps = null;
    scheduleMock.resetSaveScheduleMock();
    loadMapSdk.mockResolvedValue();
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1440 });
  });
  afterEach(() => jest.useRealTimers());

  it("순서 변경 → 계산 중 → 비교 문구·다시 계산된 시각·되돌아감 → 되돌리기 후 원래 값", async () => {
    await openDay3AndReorder();
    expect(notice()).toHaveTextContent("이동 시간을 다시 계산하고 있어요…");
    expect(within(timeline()).getAllByText("시간 미정")).toHaveLength(3);

    await advance(PREVIEW_DEBOUNCE_MS);
    expect(notice()).toHaveTextContent("이동 시간을 다시 계산하고 있어요…"); // mock 응답 대기
    await advance(MOCK_DELAY_MS);

    // 비교 패널: 저장된 값(약 41분, 섞인 일자) 대비
    const lines = noticeLines();
    expect(lines[0]).toBe(`이동 ${약}41분 → ${약}1시간 9분 (+28분)`);
    expect(lines[1]).toMatch(new RegExp(`^거리 ${약}29.4km → ${약}[\\d.]+km \\(\\+[\\d.]+km\\)$`));
    expect(lines).toContain("되돌아가는 구간이 1곳 있어요");
    expect(lines).toContain("저장하면 AI 동선 설명을 다시 만들어요");

    // 타임라인: 다시 계산된 시각, 이동 정보, 되돌아감
    const t = within(timeline());
    expect(t.queryByText("시간 미정")).not.toBeInTheDocument();
    expect(t.getByText("10:00")).toBeInTheDocument();
    expect(t.getByText("12:14")).toBeInTheDocument();
    expect(t.getByText("14:09")).toBeInTheDocument();
    expect(t.getByText("되돌아감")).toBeInTheDocument();
    expect(t.getByLabelText(/되돌아가는 구간$/)).toBeInTheDocument();

    // 동선 카드: 미리보기 합계, "저장 후 다시 계산" 숨김
    const card = within(summaryCard());
    expect(card.queryByText("순서가 바뀌어 저장 후 다시 계산돼요")).not.toBeInTheDocument();
    expect(card.getByText("1시간 9분")).toBeInTheDocument();

    // 지도 구간 칩: 2번째 구간만 되돌아감
    expect(lastRoute().stops.map((s) => s.nextMoveBacktrack)).toEqual([false, true, false]);
    expect(lastRoute().stops[1].nextMoveLabel).toBe(`${약}25분`);

    fireEvent.click(screen.getByRole("button", { name: "기존 순서로 되돌리기" }));
    expect(cardNames()).toEqual(["1번 한림공원", "2번 오설록 티뮤지엄", "3번 제주항공우주박물관"]);
    expect(notice()).not.toBeInTheDocument();
    expect(t.queryByText("되돌아감")).not.toBeInTheDocument();
    expect(t.getByText("11:50")).toBeInTheDocument();
    expect(card.getByText("41분")).toBeInTheDocument();
    expect(lastRoute().stops.map((s) => s.nextMoveBacktrack)).toEqual([false, false, false]);
  });

  it("미리보기 실패 → [다시 계산] → 성공", async () => {
    const real = scheduleMock.previewScheduleMock;
    const spy = jest
      .spyOn(scheduleMock, "previewScheduleMock")
      .mockImplementationOnce(() => Promise.reject(new Error("mock 실패")));
    await openDay3AndReorder();
    await advance(PREVIEW_DEBOUNCE_MS);

    expect(notice()).toHaveTextContent("이동 시간을 미리 계산하지 못했어요");
    expect(notice()).toHaveTextContent("저장하면 이동 시간과 거리를 다시 계산해요");
    expect(within(timeline()).getAllByText("시간 미정")).toHaveLength(3);

    spy.mockImplementation(real);
    fireEvent.click(screen.getByRole("button", { name: "다시 계산" }));
    expect(notice()).toHaveTextContent("이동 시간을 다시 계산하고 있어요…");
    await advance(MOCK_DELAY_MS);

    expect(spy).toHaveBeenCalledTimes(2);
    expect(noticeLines()[0]).toBe(`이동 ${약}41분 → ${약}1시간 9분 (+28분)`);
    expect(screen.queryByRole("button", { name: "다시 계산" })).not.toBeInTheDocument();
    expect(within(timeline()).queryByText("시간 미정")).not.toBeInTheDocument();
  });
});
