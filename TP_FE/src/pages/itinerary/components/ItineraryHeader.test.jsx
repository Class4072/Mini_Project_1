import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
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
