import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { AuthContext, DEFAULT_AUTH } from "../../../features/auth/authContext";
import ItineraryHeader from "./ItineraryHeader";

const TRIP = {
  title: "제주 2박 3일",
  dateRangeLabel: "10.11 – 10.13",
  travelerLabel: "2명",
  transportLabel: "자동차",
  days: [
    { scheduleId: 1, dayNumber: 1, shortDateLabel: "10.11" },
    { scheduleId: 2, dayNumber: 2, shortDateLabel: "10.12" },
  ],
};

function renderHeader(auth, props = {}) {
  const onSave = jest.fn();
  render(
    <AuthContext.Provider value={{ ...DEFAULT_AUTH, ...auth }}>
      <MemoryRouter>
        <ItineraryHeader
          trip={TRIP}
          selectedDayIndex={0}
          onSelectDay={jest.fn()}
          canSave
          onSave={onSave}
          {...props}
        />
      </MemoryRouter>
    </AuthContext.Provider>,
  );
  return onSave;
}

describe("ItineraryHeader 인증 메뉴", () => {
  it("플래그가 꺼져 있으면 인증 메뉴가 없고 기존 버튼은 그대로다", () => {
    const onSave = renderHeader({ enabled: false });
    expect(screen.queryByRole("navigation", { name: "내 계정" })).not.toBeInTheDocument();
    expect(screen.getAllByRole("tab")).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "저장" }));
    expect(onSave).toHaveBeenCalledTimes(1);
  });

  it("플래그가 켜져 있으면 저장 버튼 뒤에 [내 일정]·[로그인] 을 붙인다", () => {
    const onSave = renderHeader({ enabled: true, status: "anonymous" }, { compact: true });
    expect(screen.getByRole("link", { name: "내 일정" })).toHaveAttribute("href", "/my/trips");
    expect(screen.getByRole("button", { name: "로그인" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "저장" }));
    expect(onSave).toHaveBeenCalledTimes(1);
  });
});

describe("ItineraryHeader 로고 링크", () => {
  const MESSAGES = {
    saving: "저장 중이에요. 지금 나가면 저장이 끝나지 않을 수 있어요. 메인으로 이동할까요?",
    optimizing:
      "동선을 최적화하고 있어요. 지금 나가면 결과가 반영되지 않아요. 메인으로 이동할까요?",
    canSave: "저장하지 않은 변경이 있어요. 메인으로 이동할까요?",
  };
  let confirmSpy;

  beforeEach(() => {
    confirmSpy = jest.spyOn(window, "confirm");
  });

  afterEach(() => {
    confirmSpy.mockRestore();
  });

  function renderAtItinerary(props = {}) {
    render(
      <AuthContext.Provider value={{ ...DEFAULT_AUTH, enabled: false }}>
        <MemoryRouter initialEntries={["/itinerary/1"]}>
          <Routes>
            <Route path="/" element={<p>메인 화면</p>} />
            <Route
              path="/itinerary/:tripId"
              element={
                <ItineraryHeader
                  trip={TRIP}
                  selectedDayIndex={0}
                  onSelectDay={jest.fn()}
                  onSave={jest.fn()}
                  {...props}
                />
              }
            />
          </Routes>
        </MemoryRouter>
      </AuthContext.Provider>,
    );
    return screen.getByRole("link", { name: "TP" });
  }

  it("로고는 메인(/) 링크다", () => {
    expect(renderAtItinerary()).toHaveAttribute("href", "/");
  });

  it.each([
    ["저장 중", { saving: true, optimizing: true, canSave: true }, MESSAGES.saving],
    ["최적화 중", { optimizing: true, canSave: true }, MESSAGES.optimizing],
    ["저장 안 한 변경", { canSave: true }, MESSAGES.canSave],
  ])("%s이면 그 상태의 문구로 확인한다", (_label, props, message) => {
    confirmSpy.mockReturnValue(false);
    fireEvent.click(renderAtItinerary(props));
    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(confirmSpy).toHaveBeenCalledWith(message);
  });

  it("확인에서 취소하면 이동하지 않는다", () => {
    confirmSpy.mockReturnValue(false);
    fireEvent.click(renderAtItinerary({ canSave: true }));
    expect(screen.queryByText("메인 화면")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: TRIP.title })).toBeInTheDocument();
  });

  it("확인을 누르면 메인으로 이동한다", () => {
    confirmSpy.mockReturnValue(true);
    fireEvent.click(renderAtItinerary({ canSave: true }));
    expect(screen.getByText("메인 화면")).toBeInTheDocument();
  });

  it("변경이 없으면 확인 없이 바로 이동한다", () => {
    fireEvent.click(renderAtItinerary());
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(screen.getByText("메인 화면")).toBeInTheDocument();
  });

  it.each([["metaKey"], ["ctrlKey"], ["shiftKey"]])(
    "%s 클릭(새 탭·새 창)이면 확인을 띄우지 않는다",
    (key) => {
      fireEvent.click(renderAtItinerary({ canSave: true }), { [key]: true });
      expect(confirmSpy).not.toHaveBeenCalled();
    },
  );

  it("가운데 클릭이면 확인을 띄우지 않는다", () => {
    fireEvent.click(renderAtItinerary({ canSave: true }), { button: 1 });
    expect(confirmSpy).not.toHaveBeenCalled();
  });
});
