import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { saveSchedule } from "../../features/itinerary/scheduleApi";
import {
  buildSaveScheduleMockResponse,
  resetSaveScheduleMock,
} from "../../features/itinerary/scheduleApi.mock";
import { getTrip } from "../../features/itinerary/tripApi";
import { getMockSavedDay, MOCK_TRIP } from "../../features/itinerary/tripApi.mock";
import { REFRESH_POLL_DELAYS_MS } from "../../features/itinerary/useDescriptionRefresh";
import { toDayView, toTripView } from "../../features/itinerary/toTripView";
import { createMap, loadMapSdk } from "../../features/map/mapProvider";
import ItineraryPage from "./ItineraryPage";

jest.mock("../../features/map/mapProvider");
jest.mock("../../features/itinerary/tripApi");
jest.mock("../../features/itinerary/scheduleApi");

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

// 1일차 uid(scheduleId-placeId): 101-1001 용두암, 101-1002 동문재래시장, 101-1003 함덕해수욕장, 101-1004 서우봉 카페거리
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
    drag("101-1001", "101-1003");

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
    expect(notice()).toHaveTextContent("이동 시간을 다시 계산하고 있어요…"); // 미리보기 계산 중 (#41)
    expect(screen.getByRole("button", { name: "저장" })).toBeEnabled();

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

    drag("101-1002", "101-1001");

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
    drag("101-1001", "101-1004");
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
    drag("101-1001", "101-1002");
    expect(screen.getByText(DIRTY_BADGE)).toBeInTheDocument();
    drag("101-1001", "101-1002"); // 지금 2번째인 용두암을 다시 1번째 자리(동문재래시장)로
    expect(screen.queryByText(DIRTY_BADGE)).not.toBeInTheDocument();
    expect(screen.getByText(HINT)).toBeInTheDocument();
    expect(moveInfos()).toHaveLength(3);
  });

  it("일차별로 따로 기억한다: 다른 일차로 갔다 와도 바꾼 순서가 남는다", async () => {
    await renderReady();
    drag("101-1001", "101-1002");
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
    act(() => mockDndProps.onDragStart({ active: { id: "101-1002" } }));
    expect(moveInfos()).toHaveLength(0);
    act(() => mockDndProps.onDragCancel({ active: { id: "101-1002" } }));
    expect(moveInfos()).toHaveLength(3);

    drag("101-1002", null); // 목록 밖에 놓음
    drag("101-1002", "101-1002"); // 제자리
    expect(screen.queryByText(DIRTY_BADGE)).not.toBeInTheDocument();
    expect(moveInfos()).toHaveLength(3);
  });

  it("스크린리더 안내문은 한국어", async () => {
    await renderReady();
    const { announcements, screenReaderInstructions } = mockDndProps.accessibility;
    expect(screenReaderInstructions.draggable).toMatch(/스페이스바나 엔터/);
    expect(announcements.onDragStart({ active: { id: "101-1001" } })).toBe(
      "용두암을(를) 집었어요. 지금 1번째예요.",
    );
    expect(announcements.onDragEnd({ active: { id: "101-1001" }, over: { id: "101-1003" } })).toBe(
      "용두암을(를) 3번째에 놓았어요.",
    );
  });
});

// ---- 2단계: 삭제·저장·나갈 때 경고 ----

// 저장 mock: 보낸 순서대로 장소를 돌려주는 응답(scheduleApi.mock 과 같은 규칙)을 화면용 일차로
const savedDayFor = (request) => toDayView(buildSaveScheduleMockResponse(request));
const deferred = () => {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};
// 헤더 [저장] (저장 중에는 비교 패널 버튼도 "저장 중…" 이라 DOM 순서상 첫 번째인 헤더 것을 쓴다)
const saveButton = () => screen.getAllByRole("button", { name: /^저장( 중…)?$/ })[0];
const selectCard = (name) => fireEvent.click(screen.getByRole("button", { name }));
const removeSelected = () => fireEvent.click(screen.getByRole("button", { name: "일정에서 삭제" }));

describe("ItineraryPage 편집 2단계 (삭제·저장)", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockDndProps = null;
    loadMapSdk.mockResolvedValue();
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1440 });
    saveSchedule.mockImplementation(async (request) => savedDayFor(request));
    resetSaveScheduleMock();
  });

  it("손잡이를 마우스로 누르면 포커스를 옮기지 않는다 (키보드 포커스만 테두리)", async () => {
    await renderReady();
    const [grip] = screen.getAllByRole("button", { name: "순서 변경" });
    expect(fireEvent.mouseDown(grip)).toBe(false);
    act(() => grip.focus());
    expect(grip).toHaveFocus();
  });

  describe("삭제", () => {
    it("팝업에 [다른 장소로 바꾸기](비활성)·[일정에서 삭제]가 있다", async () => {
      await renderReady();
      expect(screen.getByRole("button", { name: "다른 장소로 바꾸기" })).toBeDisabled();
      expect(screen.getByRole("button", { name: "일정에서 삭제" })).toBeEnabled();
    });

    it("선택한 장소를 지우면 다음 장소가, 마지막이면 이전 장소가 선택된다", async () => {
      await renderReady();
      selectCard("2번 동문재래시장");
      removeSelected();
      expect(cardNames()).toEqual(["1번 용두암", "2번 함덕해수욕장", "3번 서우봉 카페거리"]);
      expect(screen.getByRole("button", { name: "2번 함덕해수욕장" })).toHaveAttribute(
        "aria-pressed",
        "true",
      );

      selectCard("3번 서우봉 카페거리");
      removeSelected();
      expect(screen.getByRole("button", { name: "2번 함덕해수욕장" })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
    });

    it("삭제만 한 일차도 변경으로 보고(이동 정보 숨김·시간 미정·패널), 번호만 당겨진 카드엔 배지가 없다", async () => {
      await renderReady();
      selectCard("1번 용두암");
      removeSelected();
      expect(screen.getByText(DIRTY_BADGE)).toBeInTheDocument();
      expect(moveInfos()).toHaveLength(0);
      expect(within(timeline()).getAllByText("시간 미정")).toHaveLength(3);
      expect(screen.queryByText(/^순서 변경 · 기존/)).not.toBeInTheDocument();
      expect(notice()).toHaveTextContent("이동 시간을 다시 계산하고 있어요…"); // 미리보기 계산 중 (#41)
    });

    it("마지막 장소까지 지우면 '이 날은 일정이 없어요', 되돌리면 복구된다", async () => {
      await renderReady();
      for (let i = 0; i < 4; i += 1) removeSelected();
      expect(screen.getByText("이 날은 일정이 없어요")).toBeInTheDocument();
      expect(handle().clearRoute).toHaveBeenCalled();

      fireEvent.click(screen.getByRole("button", { name: "기존 순서로 되돌리기" }));
      expect(cardNames()).toHaveLength(4);
    });
  });

  describe("저장", () => {
    it("바뀐 일차가 없으면 [저장] 비활성, 있으면 활성", async () => {
      await renderReady();
      expect(saveButton()).toBeDisabled();
      drag("101-1001", "101-1002");
      expect(saveButton()).toBeEnabled();
      drag("101-1001", "101-1002"); // 원래 순서로
      expect(saveButton()).toBeDisabled();
    });

    it("[저장] 은 바뀐 일차를 순서대로 저장하고, 시각·reason 은 빼고 memo 는 원래 값으로 보낸다", async () => {
      await renderReady();
      drag("101-1001", "101-1002");
      fireEvent.click(screen.getByRole("tab", { name: "3일차 · 10.12" }));
      selectCard("1번 " + MOCK_TRIP.dailySchedules[2].places[0].placeName);
      removeSelected();

      fireEvent.click(saveButton());
      await screen.findByText("저장했어요");

      expect(saveSchedule.mock.calls.map(([req]) => req.scheduleId)).toEqual([101, 103]);
      const [first] = saveSchedule.mock.calls[0];
      const original = MOCK_TRIP.dailySchedules[0].places;
      expect(first.places).toEqual([
        { placeId: 1002, memo: original[1].memo },
        { placeId: 1001, memo: original[0].memo },
        { placeId: 1003, memo: original[2].memo },
        { placeId: 1004, memo: original[3].memo },
      ]);
      expect(first.places[1].memo).toBeNull();
      expect(first.places[0].memo).toBe("메모 · 고기국수 줄 서는 곳");
      expect(saveSchedule.mock.calls[1][0].places).toHaveLength(
        MOCK_TRIP.dailySchedules[2].places.length - 1,
      );

      // 반영: 변경 표시가 모두 풀리고, 응답의 이동 정보(추정값)는 보이고 AI 설명은 순서가 바뀌어 없음
      expect(saveButton()).toBeDisabled();
      expect(screen.queryByText(DIRTY_BADGE)).not.toBeInTheDocument();
      expect(screen.getByRole("tab", { name: "1일차 · 10.10" })).toBeInTheDocument();
      expect(moveInfos()).toHaveLength(MOCK_TRIP.dailySchedules[2].places.length - 2);
      expect(screen.queryByText("AI 동선 설명")).not.toBeInTheDocument();
    });

    it("저장 뒤 AI 문구를 기다리는 동안 '쓰고 있어요'·'업데이트 중', 재조회로 채워지면 바로 보인다 (결정 0035)", async () => {
      jest.useFakeTimers();
      try {
        await renderReady();
        drag("101-1001", "101-1002");
        // 재조회 응답: 저장된 1일차에 AI 가 늦게 쓴 설명·이유가 들어 있다
        getTrip.mockImplementation(async () => {
          const savedDay = getMockSavedDay(101);
          return toTripView({
            ...MOCK_TRIP,
            dailySchedules: MOCK_TRIP.dailySchedules.map((d) =>
              d.scheduleId === 101
                ? {
                    ...savedDay,
                    routeDescription: "새 동선 설명",
                    places: savedDay.places.map((p) => ({
                      ...p,
                      reason: `새 이유 ${p.placeName}`,
                    })),
                  }
                : d,
            ),
          });
        });

        fireEvent.click(screen.getByRole("button", { name: "이대로 적용" }));
        await screen.findByText("AI가 바뀐 순서에 맞춰 동선 설명과 추천 이유를 쓰고 있어요");
        expect(screen.getByText("업데이트 중")).toBeInTheDocument(); // 선택된 장소 팝업
        expect(screen.queryByText("새 동선 설명")).not.toBeInTheDocument();

        await act(() => jest.advanceTimersByTimeAsync(REFRESH_POLL_DELAYS_MS[0]));
        expect(screen.getByText("새 동선 설명")).toBeInTheDocument();
        expect(screen.getByText("새 이유 용두암")).toBeInTheDocument();
        expect(screen.queryByText("업데이트 중")).not.toBeInTheDocument();
        expect(
          screen.queryByText("AI가 바뀐 순서에 맞춰 동선 설명과 추천 이유를 쓰고 있어요"),
        ).not.toBeInTheDocument();
      } finally {
        jest.useRealTimers();
      }
    });

    it("AI 문구를 끝내 받지 못하면 저장됐다는 조용한 안내와 '추천 이유 없음'", async () => {
      jest.useFakeTimers();
      try {
        await renderReady();
        selectCard("1번 용두암");
        removeSelected(); // 동문재래시장이 선택된다
        // 재조회해도 설명이 계속 비어 있다 (AI 실패·타임아웃). 이유 칸은 비워 둔다
        getTrip.mockImplementation(async () => {
          const savedDay = getMockSavedDay(101);
          return toTripView({
            ...MOCK_TRIP,
            dailySchedules: MOCK_TRIP.dailySchedules.map((d) =>
              d.scheduleId === 101 ? savedDay : d,
            ),
          });
        });
        saveSchedule.mockImplementation(async (request) => {
          const day = savedDayFor(request);
          return { ...day, places: day.places.map((p) => ({ ...p, reason: null })) };
        });

        fireEvent.click(screen.getByRole("button", { name: "이대로 적용" }));
        await screen.findByText("추천 이유를 쓰는 중이에요");
        for (const ms of REFRESH_POLL_DELAYS_MS) {
          await act(() => jest.advanceTimersByTimeAsync(ms));
        }
        expect(
          screen.getByText("AI 설명을 아직 받지 못했어요. 일정은 저장됐어요."),
        ).toBeInTheDocument();
        expect(screen.getByText("추천 이유 없음")).toBeInTheDocument();
        expect(screen.queryByText(/새로고침/)).not.toBeInTheDocument();
      } finally {
        jest.useRealTimers();
      }
    });

    it("[이대로 적용] 은 지금 일차만 저장하고, 이후 되돌리기는 저장된 순서로 돌아간다", async () => {
      await renderReady();
      drag("101-1001", "101-1002"); // 동문재래시장, 용두암, 함덕, 서우봉
      fireEvent.click(screen.getByRole("tab", { name: "2일차 · 10.11" }));
      drag(`102-2001`, `102-2002`);
      fireEvent.click(screen.getByRole("tab", { name: "1일차 · 10.10, 변경됨" }));

      fireEvent.click(screen.getByRole("button", { name: "이대로 적용" }));
      await waitFor(() => expect(notice()).not.toBeInTheDocument());
      expect(saveSchedule).toHaveBeenCalledTimes(1);
      expect(saveSchedule.mock.calls[0][0].scheduleId).toBe(101);
      expect(screen.getByRole("tab", { name: /^2일차 · 10.11, 변경됨$/ })).toBeInTheDocument();
      expect(cardNames()[0]).toBe("1번 동문재래시장");

      // 저장 뒤에도 같은 장소는 같은 uid (동문재래시장 = 101-1002)
      drag("101-1002", "101-1004");
      fireEvent.click(screen.getByRole("button", { name: "기존 순서로 되돌리기" }));
      expect(cardNames()).toEqual([
        "1번 동문재래시장",
        "2번 용두암",
        "3번 함덕해수욕장",
        "4번 서우봉 카페거리",
      ]);
    });

    it("저장 뒤에도 선택한 장소가 그대로 선택돼 있다 (uid 가 저장 전후 같음)", async () => {
      await renderReady();
      selectCard("3번 함덕해수욕장");
      drag("101-1003", "101-1001");
      fireEvent.click(saveButton());
      await screen.findByText("저장했어요");
      expect(screen.getByRole("button", { name: "1번 함덕해수욕장" })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
    });

    it("저장 중에는 '저장 중…' 비활성, 드래그 손잡이·삭제·패널 버튼을 막는다", async () => {
      const pending = deferred();
      saveSchedule.mockReturnValue(pending.promise);
      await renderReady();
      drag("101-1001", "101-1002");
      fireEvent.click(saveButton());

      expect(saveButton()).toHaveTextContent("저장 중…");
      expect(saveButton()).toBeDisabled();
      screen.getAllByRole("button", { name: "순서 변경" }).forEach((b) => expect(b).toBeDisabled());
      expect(screen.getByRole("button", { name: "일정에서 삭제" })).toBeDisabled();
      expect(screen.getByRole("button", { name: "기존 순서로 되돌리기" })).toBeDisabled();

      await act(async () => pending.resolve(savedDayFor(saveSchedule.mock.calls[0][0])));
      expect(saveButton()).toHaveTextContent(/^저장$/);
    });

    it("일부 일차만 실패하면 성공한 일차는 반영, 실패한 일차는 변경을 남기고 BE 문구를 보여준다", async () => {
      jest.spyOn(console, "error").mockImplementation(() => {}); // 실패 로그는 의도한 것
      saveSchedule.mockImplementation(async (request) => {
        if (request.scheduleId === 102)
          throw new Error("하루 방문 장소는 최대 20곳까지 저장할 수 있습니다.");
        return savedDayFor(request);
      });
      await renderReady();
      drag("101-1001", "101-1002");
      fireEvent.click(screen.getByRole("tab", { name: "2일차 · 10.11" }));
      drag("102-2001", "102-2002");

      fireEvent.click(saveButton());
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "2일차: 하루 방문 장소는 최대 20곳까지 저장할 수 있습니다.",
      );
      expect(screen.queryByText("저장했어요")).not.toBeInTheDocument();
      expect(screen.getByRole("tab", { name: "1일차 · 10.10" })).toBeInTheDocument();
      expect(screen.getByRole("tab", { name: "2일차 · 10.11, 변경됨" })).toBeInTheDocument();
      expect(notice()).toBeInTheDocument(); // 지금 보는 2일차는 아직 바뀐 상태
      expect(saveButton()).toBeEnabled();

      fireEvent.click(screen.getByRole("button", { name: "저장 오류 닫기" }));
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });

    it("'저장했어요' 는 몇 초 뒤 사라진다", async () => {
      await renderReady();
      jest.useFakeTimers();
      try {
        drag("101-1001", "101-1002");
        fireEvent.click(saveButton());
        await act(async () => {}); // 저장 Promise 처리
        expect(screen.getByText("저장했어요").closest("[aria-live]")).toHaveAttribute(
          "aria-live",
          "polite",
        );
        act(() => jest.advanceTimersByTime(3000));
        expect(screen.queryByText("저장했어요")).not.toBeInTheDocument();
      } finally {
        jest.useRealTimers();
      }
    });
  });

  it("저장하지 않은 변경이 있는 동안만 beforeunload 경고를 등록한다", async () => {
    const add = jest.spyOn(window, "addEventListener");
    const remove = jest.spyOn(window, "removeEventListener");
    try {
      await renderReady();
      const registered = () => add.mock.calls.filter(([type]) => type === "beforeunload");
      expect(registered()).toHaveLength(0);

      drag("101-1001", "101-1002");
      expect(registered()).toHaveLength(1);
      const handler = registered()[0][1];
      const event = new Event("beforeunload", { cancelable: true });
      handler(event);
      expect(event.defaultPrevented).toBe(true);

      fireEvent.click(saveButton());
      await screen.findByText("저장했어요");
      expect(remove).toHaveBeenCalledWith("beforeunload", handler);
    } finally {
      add.mockRestore();
      remove.mockRestore();
    }
  });
});

describe("ItineraryPage 처음 일정으로 되돌리기", () => {
  const restoreButton = () => screen.queryByRole("button", { name: "처음 일정으로 되돌리기" });
  const cardTimes = () =>
    screen
      .getAllByRole("button", { name: /^\d번 / })
      .map((b) => b.querySelector("span > span:nth-child(2)")?.textContent ?? null);

  beforeEach(() => {
    jest.clearAllMocks();
    mockDndProps = null;
    loadMapSdk.mockResolvedValue();
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1440 });
    saveSchedule.mockImplementation(async (request) => savedDayFor(request));
    resetSaveScheduleMock();
  });

  it("처음 일정과 다를 때만 보인다 (저장 전 draft 도 포함)", async () => {
    await renderReady();
    expect(restoreButton()).not.toBeInTheDocument();
    drag("101-1001", "101-1002");
    expect(restoreButton()).toBeInTheDocument();
    drag("101-1001", "101-1002"); // 원래 순서로
    expect(restoreButton()).not.toBeInTheDocument();
  });

  it("a → b 저장 → 되돌리기 → a 순서·처음 시각, [이대로 적용] 하면 처음 시각을 보낸다", async () => {
    await renderReady();
    drag("101-1001", "101-1003"); // b: 동문, 함덕, 용두암, 서우봉
    fireEvent.click(saveButton());
    await screen.findByText("저장했어요");
    expect(screen.queryByText(DIRTY_BADGE)).not.toBeInTheDocument();
    expect(restoreButton()).toBeInTheDocument();

    fireEvent.click(restoreButton());
    expect(cardNames()).toEqual([
      "1번 용두암",
      "2번 동문재래시장",
      "3번 함덕해수욕장",
      "4번 서우봉 카페거리",
    ]);
    expect(cardTimes()).toEqual(["10:00", "11:00", "13:00", "15:20"]);
    expect(screen.getByText(DIRTY_BADGE)).toBeInTheDocument();
    expect(notice()).toHaveTextContent("처음 일정으로 돌아왔어요. 저장하면 확정돼요");
    // 처음 일정과 같은 순서라 처음 이동 정보·합계·AI 설명·구간 칩을 그대로 보인다
    expect(moveInfos().map((m) => m.getAttribute("aria-label"))).toEqual([
      "다음 장소까지 이동 8분 2.3km",
      "다음 장소까지 이동 28분 17.8km",
      "다음 장소까지 이동 16분 11.1km",
    ]);
    const summary = within(screen.getByRole("region", { name: "동선 설명" }));
    expect(summary.getByText("AI 동선 설명")).toBeInTheDocument();
    expect(summary.getByText("이동 시간")).toBeInTheDocument();
    expect(summary.queryByText("순서가 바뀌어 저장 후 다시 계산돼요")).not.toBeInTheDocument();
    expect(lastRoute().stops.map((s) => s.nextMoveLabel)).toEqual(["8분", "28분", "16분", null]);
    expect(screen.getByRole("region", { name: "용두암 장소 정보" })).toHaveTextContent("체류 40분");
    expect(restoreButton()).not.toBeInTheDocument();
    // "기존" 은 마지막 저장 순서(b) 기준
    expect(screen.getByText("순서 변경 · 기존 3번째")).toBeInTheDocument();

    saveSchedule.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "이대로 적용" }));
    await waitFor(() => expect(notice()).not.toBeInTheDocument());
    expect(
      saveSchedule.mock.calls[0][0].places.map((p) => [p.placeId, p.startTime, p.endTime]),
    ).toEqual([
      [1001, "10:00", "10:40"],
      [1002, "11:00", "12:30"],
      [1003, "13:00", "15:00"],
      [1004, "15:20", "16:30"],
    ]);
    expect(cardTimes()).toEqual(["10:00", "11:00", "13:00", "15:20"]);
  });

  it("다시 순서를 바꾸면 '시간 미정' 으로 돌아간다", async () => {
    await renderReady();
    drag("101-1001", "101-1003");
    fireEvent.click(saveButton());
    await screen.findByText("저장했어요");
    fireEvent.click(restoreButton());
    drag("101-1004", "101-1003");
    expect(within(timeline()).getAllByText("시간 미정")).toHaveLength(4);
    expect(moveInfos()).toHaveLength(0);
    expect(notice()).toHaveTextContent("이동 시간을 다시 계산하고 있어요…"); // 미리보기 계산 중 (#41)
    expect(screen.getByText("순서가 바뀌어 저장 후 다시 계산돼요")).toBeInTheDocument();
  });

  it("지우고 저장한 장소도 되돌아오고, 선택은 그대로", async () => {
    await renderReady();
    selectCard("2번 동문재래시장");
    removeSelected(); // 함덕해수욕장이 선택된다
    fireEvent.click(saveButton());
    await screen.findByText("저장했어요");
    expect(cardNames()).toHaveLength(3);
    expect(screen.getByRole("button", { name: "2번 함덕해수욕장" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    fireEvent.click(restoreButton());
    expect(cardNames()).toEqual([
      "1번 용두암",
      "2번 동문재래시장",
      "3번 함덕해수욕장",
      "4번 서우봉 카페거리",
    ]);
    expect(screen.getByRole("button", { name: "3번 함덕해수욕장" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("저장 중에는 비활성", async () => {
    const pending = deferred();
    saveSchedule.mockReturnValue(pending.promise);
    await renderReady();
    drag("101-1001", "101-1002");
    fireEvent.click(saveButton());
    expect(restoreButton()).toBeDisabled();
    await act(async () => pending.resolve(savedDayFor(saveSchedule.mock.calls[0][0])));
    expect(restoreButton()).toBeEnabled();
  });
});
