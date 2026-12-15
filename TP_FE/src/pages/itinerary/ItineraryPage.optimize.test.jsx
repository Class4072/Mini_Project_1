import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import * as scheduleMock from "../../features/itinerary/scheduleApi.mock";
import { getTrip } from "../../features/itinerary/tripApi";
import { MOCK_DELAY_MS, MOCK_TRIP } from "../../features/itinerary/tripApi.mock";
import { toTripView } from "../../features/itinerary/toTripView";
import { PREVIEW_DEBOUNCE_MS } from "../../features/itinerary/useSchedulePreview";
import { OPTIMIZE_LOCK_TEXT } from "../../features/itinerary/useScheduleOptimize";
import { loadMapSdk } from "../../features/map/mapProvider";
import { ALREADY_OPTIMAL_TEXT } from "./components/OptimizePanel";
import { SUGGESTION_NOTE_TEXT } from "./components/RouteChangeNotice";
import ItineraryPage from "./ItineraryPage";

// 동선 최적화(#42, 결정 0030) 화면 흐름. scheduleApi 는 실제 코드 + mock 응답(env.useMock = true)을 쓴다.
// mock 최적화는 TP_AI route_planner 와 같은 결과를 낸다 (scheduleApi.test.js 참고).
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

// 2일차: 2001 성산일출봉 → 2002 광치기해변 → 2003 섭지코지 → 2004 비자림 → 2005 월정리 해변.
// 첫 장소 고정을 풀고 최적화하면 섭지코지 → 성산일출봉 → 광치기해변 → 비자림 → 월정리 해변.
const SUGGESTION = "성산일출봉은(는) 섭지코지 바로 다음 순서가 3분 더 짧아요";
const DAY2_SAVED = [
  "1번 성산일출봉",
  "2번 광치기해변",
  "3번 섭지코지",
  "4번 비자림",
  "5번 월정리 해변",
];
const DAY2_OPTIMIZED = [
  "1번 섭지코지",
  "2번 성산일출봉",
  "3번 광치기해변",
  "4번 비자림",
  "5번 월정리 해변",
];

const notice = () => screen.queryByRole("region", { name: "동선이 바뀌었어요" });
const panel = () => screen.queryByRole("region", { name: "동선 최적화" });
const summaryCard = () => screen.getByRole("region", { name: "동선 설명" });
const optimizeButton = () =>
  within(summaryCard()).getByRole("button", { name: /동선 최적화 다시 하기|최적화 중…/ });
const cardNames = () =>
  screen.getAllByRole("button", { name: /^\d번 / }).map((b) => b.getAttribute("aria-label"));
const handles = () => screen.queryAllByRole("button", { name: "순서 변경" });
const headerSave = () =>
  within(screen.getByRole("banner")).getByRole("button", { name: /^(저장|저장 중…)$/ });
const applyButton = () =>
  within(notice()).getByRole("button", { name: /^(이대로 적용|저장 중…)$/ });
const panelRun = () => within(panel()).getByRole("button", { name: /^(최적화|최적화 중…|다시 시도)$/ });

// 2일차에서 순서를 하나 바꿔(저장·적용 버튼이 보이게) 최적화 패널을 연다
async function openDirtyDay2Panel() {
  await renderReady();
  fireEvent.click(screen.getByRole("tab", { name: /^2일차/ }));
  drag("102-2002", "102-2003"); // 광치기해변 ↔ 섭지코지
  expect(headerSave()).not.toBeDisabled();
  expect(applyButton()).not.toBeDisabled();
  fireEvent.click(optimizeButton());
  expect(panel()).toBeInTheDocument();
}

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

async function advance(ms) {
  await act(async () => {
    jest.advanceTimersByTime(ms);
  });
}

function drag(activeUid, overUid) {
  act(() => mockDndProps.onDragStart({ active: { id: activeUid } }));
  act(() => mockDndProps.onDragEnd({ active: { id: activeUid }, over: { id: overUid } }));
}

async function openDay2Panel() {
  await renderReady();
  fireEvent.click(screen.getByRole("tab", { name: /^2일차/ }));
  fireEvent.click(optimizeButton());
  expect(panel()).toBeInTheDocument();
}

// 패널에서 첫 장소 고정을 풀고 [최적화]
function runWithoutFixed() {
  fireEvent.click(within(panel()).getByRole("checkbox", { name: /성산일출봉/ }));
  fireEvent.click(within(panel()).getByRole("button", { name: "최적화" }));
}

describe("ItineraryPage 동선 최적화 (#42)", () => {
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

  it("최적화 → 바로 draft 변경 → 미리보기 비교 → [이대로 적용] 저장", async () => {
    const save = jest.spyOn(scheduleMock, "saveScheduleMock");
    await openDay2Panel();
    expect(cardNames()).toEqual(DAY2_SAVED);
    expect(optimizeButton()).toHaveAttribute("aria-expanded", "true");

    runWithoutFixed();
    // 최적화 중: 버튼 문구, 드래그·삭제 막음
    expect(optimizeButton()).toHaveTextContent("최적화 중…");
    expect(optimizeButton()).toBeDisabled();
    expect(handles().every((h) => h.disabled)).toBe(true);
    expect(screen.getByRole("button", { name: "일정에서 삭제" })).toBeDisabled();

    await advance(MOCK_DELAY_MS);
    // 바로 적용: 순서가 바뀌고 패널은 닫힌다. 저장은 아직 안 함
    expect(cardNames()).toEqual(DAY2_OPTIMIZED);
    expect(panel()).not.toBeInTheDocument();
    expect(save).not.toHaveBeenCalled();
    expect(handles().every((h) => !h.disabled)).toBe(true);

    // 비교 패널: 맨 위 suggestion + 보조 문구, [최적화 전으로], 미리보기 계산 중
    expect(notice()).toHaveTextContent(`${SUGGESTION} ${SUGGESTION_NOTE_TEXT}`);
    expect(within(notice()).getByRole("button", { name: "최적화 전으로" })).toBeInTheDocument();
    expect(notice()).toHaveTextContent("이동 시간을 다시 계산하고 있어요…");

    await advance(PREVIEW_DEBOUNCE_MS);
    await advance(MOCK_DELAY_MS);
    // 비교는 미리보기 수치로만 (AI 합계는 보이지 않음)
    expect(notice()).toHaveTextContent(/이동 .+ → .+\(/);
    expect(notice()).not.toHaveTextContent("시간을 다시 계산하고 있어요");
    expect(
      within(screen.getByRole("region", { name: /일차 타임라인$/ })).queryByText("시간 미정"),
    ).not.toBeInTheDocument();

    fireEvent.click(within(notice()).getByRole("button", { name: "이대로 적용" }));
    await advance(MOCK_DELAY_MS);
    expect(save).toHaveBeenCalledTimes(1);
    const request = save.mock.calls[0][0];
    expect(request.scheduleId).toBe(102);
    expect(request.places.map((p) => p.placeId)).toEqual([2003, 2001, 2002, 2004, 2005]);
    expect(request.places.every((p) => p.startTime && p.endTime)).toBe(true); // 미리보기 시각
    expect(cardNames()).toEqual(DAY2_OPTIMIZED);
    expect(notice()).not.toBeInTheDocument();
    expect(screen.getByText("저장했어요")).toBeInTheDocument();
  });

  it("실패 → BE 문구 → [다시 시도] → 성공", async () => {
    const real = scheduleMock.optimizeScheduleMock;
    const spy = jest
      .spyOn(scheduleMock, "optimizeScheduleMock")
      .mockImplementationOnce(() => Promise.reject(new Error("AI 서비스에 연결할 수 없습니다.")));
    await openDay2Panel();
    runWithoutFixed();
    await advance(0);

    expect(panel()).toHaveTextContent("AI 서비스에 연결할 수 없습니다.");
    expect(cardNames()).toEqual(DAY2_SAVED);
    expect(notice()).not.toBeInTheDocument();
    expect(optimizeButton()).not.toBeDisabled();

    spy.mockImplementation(real);
    fireEvent.click(within(panel()).getByRole("button", { name: "다시 시도" }));
    // 다시 시도는 같은 체크(첫 장소 고정 해제)로 부른다
    expect(spy.mock.calls[1][1].places[0]).toEqual({ placeId: 2001, fixed: false });
    await advance(MOCK_DELAY_MS);
    expect(cardNames()).toEqual(DAY2_OPTIMIZED);
    expect(panel()).not.toBeInTheDocument();
  });

  it("[최적화 전으로]: 최적화 직전 순서(직접 바꾼 순서)로 돌아가고 suggestion 은 사라진다", async () => {
    await renderReady();
    fireEvent.click(screen.getByRole("tab", { name: /^2일차/ }));
    drag("102-2002", "102-2003"); // 광치기해변 ↔ 섭지코지
    const beforeOptimize = [
      "1번 성산일출봉",
      "2번 섭지코지",
      "3번 광치기해변",
      "4번 비자림",
      "5번 월정리 해변",
    ];
    expect(cardNames()).toEqual(beforeOptimize);

    fireEvent.click(optimizeButton());
    runWithoutFixed();
    await advance(MOCK_DELAY_MS);
    expect(cardNames()).toEqual(DAY2_OPTIMIZED);
    expect(notice()).toHaveTextContent(SUGGESTION);

    fireEvent.click(within(notice()).getByRole("button", { name: "최적화 전으로" }));
    expect(cardNames()).toEqual(beforeOptimize);
    expect(notice()).toBeInTheDocument(); // 직접 바꾼 순서라 아직 저장 전
    expect(notice()).not.toHaveTextContent(SUGGESTION);
    expect(screen.queryByRole("button", { name: "최적화 전으로" })).not.toBeInTheDocument();

    // 기존 순서로 되돌리기는 마지막 저장 순서로
    fireEvent.click(screen.getByRole("button", { name: "기존 순서로 되돌리기" }));
    expect(cardNames()).toEqual(DAY2_SAVED);
  });

  it("이미 최적이면 순서를 바꾸지 않고 패널에 안내", async () => {
    await renderReady(); // 1일차는 첫 장소 고정 기준 이미 최적
    fireEvent.click(optimizeButton());
    const before = cardNames();
    fireEvent.click(within(panel()).getByRole("button", { name: "최적화" }));
    await advance(MOCK_DELAY_MS);

    expect(cardNames()).toEqual(before);
    expect(panel()).toHaveTextContent(ALREADY_OPTIMAL_TEXT);
    expect(notice()).not.toBeInTheDocument();
    expect(screen.queryByText(SUGGESTION_NOTE_TEXT)).not.toBeInTheDocument();

    fireEvent.click(within(panel()).getByRole("button", { name: "닫기" }));
    expect(panel()).not.toBeInTheDocument();
    expect(optimizeButton()).toHaveAttribute("aria-expanded", "false");
  });

  it("최적화 중 [닫기]·일차 변경은 요청을 취소한다", async () => {
    await openDay2Panel();
    runWithoutFixed();
    fireEvent.click(within(panel()).getByRole("button", { name: "닫기" }));
    await advance(MOCK_DELAY_MS);
    expect(cardNames()).toEqual(DAY2_SAVED);
    expect(optimizeButton()).toHaveTextContent("동선 최적화 다시 하기");

    fireEvent.click(optimizeButton());
    runWithoutFixed();
    fireEvent.click(screen.getByRole("tab", { name: /^1일차/ }));
    expect(panel()).not.toBeInTheDocument();
    await advance(MOCK_DELAY_MS);
    fireEvent.click(screen.getByRole("tab", { name: /^2일차/ }));
    expect(cardNames()).toEqual(DAY2_SAVED);
    expect(notice()).not.toBeInTheDocument();
  });

  describe("잠금 (결정 0030 8항, #77 리뷰)", () => {
    it("최적화 대기 중 [저장]·[이대로 적용]·드래그·삭제 잠금과 안내 → 응답 성공 후 다시 활성", async () => {
      await openDirtyDay2Panel();
      runWithoutFixed();

      expect(headerSave()).toBeDisabled();
      expect(headerSave()).toHaveAttribute("title", OPTIMIZE_LOCK_TEXT);
      expect(applyButton()).toBeDisabled();
      expect(applyButton()).toHaveAttribute("title", OPTIMIZE_LOCK_TEXT);
      expect(panel()).toHaveTextContent(OPTIMIZE_LOCK_TEXT);
      expect(handles().every((h) => h.disabled)).toBe(true);
      expect(screen.getByRole("button", { name: "일정에서 삭제" })).toBeDisabled();
      // 되돌리기는 막지 않는다 (누르면 순서가 바뀌어 요청이 취소된다)
      expect(within(notice()).getByRole("button", { name: "기존 순서로 되돌리기" })).not.toBeDisabled();

      await advance(MOCK_DELAY_MS);
      expect(cardNames()).toEqual(DAY2_OPTIMIZED);
      expect(headerSave()).not.toBeDisabled();
      expect(headerSave()).not.toHaveAttribute("title");
      expect(applyButton()).not.toBeDisabled();
      expect(applyButton()).not.toHaveAttribute("title");
      expect(handles().every((h) => !h.disabled)).toBe(true);
      expect(screen.getByRole("button", { name: "일정에서 삭제" })).not.toBeDisabled();
    });

    it("최적화 실패 후 [저장]·[이대로 적용]이 다시 활성", async () => {
      jest
        .spyOn(scheduleMock, "optimizeScheduleMock")
        .mockImplementationOnce(() => Promise.reject(new Error("AI 서비스에 연결할 수 없습니다.")));
      await openDirtyDay2Panel();
      runWithoutFixed();
      expect(headerSave()).toBeDisabled();

      await advance(0);
      expect(panel()).toHaveTextContent("AI 서비스에 연결할 수 없습니다.");
      expect(panel()).not.toHaveTextContent(OPTIMIZE_LOCK_TEXT);
      expect(headerSave()).not.toBeDisabled();
      expect(applyButton()).not.toBeDisabled();
      expect(handles().every((h) => !h.disabled)).toBe(true);
    });

    it("저장 중에는 최적화를 시작할 수 없다 (패널 [최적화]·카드 버튼)", async () => {
      const optimizeSpy = jest.spyOn(scheduleMock, "optimizeScheduleMock");
      await openDirtyDay2Panel();
      fireEvent.click(headerSave());

      expect(headerSave()).toHaveTextContent("저장 중…");
      expect(panelRun()).toBeDisabled();
      expect(optimizeButton()).toBeDisabled();
      fireEvent.click(panelRun());
      expect(optimizeSpy).not.toHaveBeenCalled();

      await advance(MOCK_DELAY_MS);
      expect(screen.getByText("저장했어요")).toBeInTheDocument();
      expect(panelRun()).not.toBeDisabled();
      expect(optimizeButton()).not.toBeDisabled();
    });
  });

  it("2곳 이하인 일차는 버튼 비활성 (3곳은 된다)", async () => {
    await renderReady();
    fireEvent.click(screen.getByRole("tab", { name: /^3일차/ }));
    expect(optimizeButton()).not.toBeDisabled(); // 3곳
    fireEvent.click(screen.getByRole("button", { name: /^1번 / }));
    fireEvent.click(screen.getByRole("button", { name: "일정에서 삭제" }));
    expect(cardNames()).toHaveLength(2);
    expect(optimizeButton()).toBeDisabled();
  });
});
