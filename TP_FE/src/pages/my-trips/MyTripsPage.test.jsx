import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { AuthContext, DEFAULT_AUTH } from "../../features/auth/authContext";
import { getMyTrips } from "../../features/itinerary/tripListApi";
import MyTripsPage from "./MyTripsPage";

jest.mock("../../features/itinerary/tripListApi", () => ({ getMyTrips: jest.fn() }));

const TRIPS = [
  {
    tripId: "1",
    title: "제주 2박 3일",
    regionNames: ["제주"],
    startDate: "2026-10-11",
    endDate: "2026-10-13",
    dayCount: 3,
    createdAt: "2026-12-01T01:00:00Z",
    updatedAt: "2026-12-10T12:30:00Z",
  },
  {
    tripId: "2",
    title: null,
    regionNames: ["부산"],
    startDate: "2026-11-02",
    endDate: "2026-11-02",
    dayCount: 1,
    createdAt: null,
    updatedAt: null,
  },
];

function renderPage(auth) {
  const value = { ...DEFAULT_AUTH, login: jest.fn(), ...auth };
  render(
    <AuthContext.Provider value={value}>
      <MemoryRouter initialEntries={["/my/trips"]}>
        <Routes>
          <Route path="/my/trips" element={<MyTripsPage />} />
          <Route path="/" element={<p>홈 화면</p>} />
          <Route path="/itinerary/:id" element={<p>일정 화면</p>} />
        </Routes>
      </MemoryRouter>
    </AuthContext.Provider>,
  );
  return value;
}

const LOGGED_IN = {
  enabled: true,
  status: "authenticated",
  user: { userId: 1, nickname: "여행자", provider: "kakao" },
};

describe("MyTripsPage", () => {
  beforeEach(() => jest.clearAllMocks());

  it("인증 플래그가 꺼져 있으면 준비 중 안내만 보이고 목록 API 를 부르지 않는다", async () => {
    renderPage({ enabled: false });
    expect(screen.getByRole("heading", { name: "준비 중인 기능이에요" })).toBeInTheDocument();
    await act(async () => {});
    expect(getMyTrips).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "홈으로" }));
    expect(screen.getByText("홈 화면")).toBeInTheDocument();
  });

  it("로그인 확인 중에는 로딩을 보이고 목록 API 를 부르지 않는다", () => {
    renderPage({ enabled: true, status: "loading" });
    expect(screen.getByRole("status")).toHaveTextContent("불러오는 중이에요");
    expect(getMyTrips).not.toHaveBeenCalled();
  });

  it("비회원: 로그인 안내와 [로그인] → 제공자 선택 창이 열린다", () => {
    const auth = renderPage({ enabled: true, status: "anonymous" });
    expect(
      screen.getByRole("heading", { name: "로그인하면 내 일정을 볼 수 있어요" }),
    ).toBeInTheDocument();
    expect(getMyTrips).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "로그인" }));
    const dialog = screen.getByRole("dialog", { name: "로그인" });
    fireEvent.click(within(dialog).getByRole("button", { name: "카카오로 로그인" }));
    expect(auth.login).toHaveBeenCalledWith("kakao");
  });

  it("로그인: 목록 카드를 보이고 카드를 누르면 일정 화면으로 간다", async () => {
    getMyTrips.mockResolvedValue(TRIPS);
    renderPage(LOGGED_IN);
    expect(screen.getByRole("status")).toHaveTextContent("불러오는 중이에요");

    const first = await screen.findByRole("link", { name: /제주 2박 3일/ });
    expect(first).toHaveAttribute("href", "/itinerary/1");
    expect(within(first).getByText("2026.10.11 – 10.13 · 3일")).toBeInTheDocument();
    expect(within(first).getByText("2026.12.10 수정")).toBeInTheDocument();
    // 제목 없는 여행은 지역·기간으로 제목을 만든다
    expect(screen.getByRole("link", { name: /부산 당일치기/ })).toBeInTheDocument();
    expect(getMyTrips).toHaveBeenCalledTimes(1);

    fireEvent.click(first);
    expect(screen.getByText("일정 화면")).toBeInTheDocument();
  });

  it("로그인 상태에서만 하단에 [회원 탈퇴] 링크가 있다", async () => {
    getMyTrips.mockResolvedValue(TRIPS);
    renderPage(LOGGED_IN);
    expect(await screen.findByRole("link", { name: "회원 탈퇴" })).toHaveAttribute(
      "href",
      "/my/withdraw",
    );
  });

  it("비회원에게는 [회원 탈퇴] 링크가 없다", () => {
    renderPage({ enabled: true, status: "anonymous" });
    expect(screen.queryByRole("link", { name: "회원 탈퇴" })).not.toBeInTheDocument();
  });

  it("로그인: 빈 목록이면 안내와 [새 일정 만들기]", async () => {
    getMyTrips.mockResolvedValue([]);
    renderPage(LOGGED_IN);
    expect(
      await screen.findByRole("heading", { name: "아직 만든 일정이 없어요" }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "새 일정 만들기" }));
    expect(screen.getByText("홈 화면")).toBeInTheDocument();
  });

  it("로그인: 오류면 안내와 [다시 시도] → 다시 불러온다", async () => {
    jest.spyOn(console, "error").mockImplementation(() => {});
    getMyTrips.mockRejectedValueOnce(new Error("Network Error")).mockResolvedValueOnce(TRIPS);
    renderPage(LOGGED_IN);

    expect(
      await screen.findByRole("heading", { name: "일정을 불러오지 못했어요" }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "다시 시도" }));
    expect(await screen.findByRole("link", { name: /제주 2박 3일/ })).toBeInTheDocument();
    expect(getMyTrips).toHaveBeenCalledTimes(2);
    console.error.mockRestore();
  });
});
