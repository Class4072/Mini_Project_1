import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import AppLayout from "../../components/layout/AppLayout";
import { FLASH_DURATION_MS } from "../../components/layout/FlashMessage";
import * as authApi from "../../features/auth/authApi";
import AuthProvider from "../../features/auth/AuthProvider";
import WithdrawPage, { WITHDRAW_DONE_MESSAGE } from "./WithdrawPage";

jest.mock("../../features/auth/authApi", () => ({
  fetchMe: jest.fn(),
  refreshSession: jest.fn(),
  logout: jest.fn(),
  withdraw: jest.fn(),
  startLogin: jest.fn(),
}));

const USER = { userId: 1, nickname: "여행자", provider: "kakao" };
const unauthorized = () => Object.assign(new Error("401"), { response: { status: 401 } });

// /my/trips 에서 [회원 탈퇴] 로 들어온 상태 (취소 = 이전 화면)
function renderWithdraw(enabled = true) {
  render(
    <AuthProvider enabled={enabled}>
      <MemoryRouter initialEntries={["/my/trips", "/my/withdraw"]} initialIndex={1}>
        <Routes>
          <Route element={<AppLayout />}>
            <Route path="/" element={<p>홈 화면</p>} />
            <Route path="/my/trips" element={<p>내 일정 화면</p>} />
            <Route path="/my/withdraw" element={<WithdrawPage />} />
          </Route>
        </Routes>
      </MemoryRouter>
    </AuthProvider>,
  );
}

async function renderLoggedIn() {
  authApi.fetchMe.mockResolvedValue(USER);
  renderWithdraw();
  await screen.findByText(/여행자님, 탈퇴하기 전에/);
}

const withdrawButton = () => screen.getByRole("button", { name: /탈퇴하기|다시 시도|탈퇴하는 중/ });
const checkConfirm = () =>
  fireEvent.click(screen.getByRole("checkbox", { name: "안내를 확인했습니다" }));

describe("WithdrawPage", () => {
  beforeEach(() => jest.clearAllMocks());

  it("인증 플래그가 꺼져 있으면 준비 중 안내 (me·탈퇴 API 호출 없음)", async () => {
    renderWithdraw(false);
    expect(screen.getByRole("heading", { name: "준비 중인 기능이에요" })).toBeInTheDocument();
    await act(async () => {});
    expect(authApi.fetchMe).not.toHaveBeenCalled();
  });

  it("비회원이면 로그인 안내와 [로그인]", async () => {
    authApi.fetchMe.mockRejectedValue(unauthorized());
    renderWithdraw();
    expect(
      await screen.findByRole("heading", { name: "로그인한 뒤 탈퇴할 수 있어요" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  });

  it("확인 체크 전에는 탈퇴 버튼이 비활성이다", async () => {
    await renderLoggedIn();
    expect(withdrawButton()).toBeDisabled();
    checkConfirm();
    expect(withdrawButton()).toBeEnabled();
  });

  it("성공: anonymous 로 바뀌고 메인으로 가서 완료 안내를 한 번 보인다", async () => {
    jest.useFakeTimers();
    try {
      authApi.withdraw.mockResolvedValue();
      await renderLoggedIn();
      checkConfirm();
      fireEvent.click(withdrawButton());

      expect(await screen.findByText("홈 화면")).toBeInTheDocument();
      expect(screen.getByRole("status")).toHaveTextContent(WITHDRAW_DONE_MESSAGE);
      expect(authApi.withdraw).toHaveBeenCalledTimes(1);
      // 헤더가 비로그인 상태로 바뀜
      const header = screen.getByRole("banner");
      expect(within(header).getByRole("button", { name: "로그인" })).toBeInTheDocument();
      expect(within(header).queryByText("여행자님")).not.toBeInTheDocument();

      await act(async () => jest.advanceTimersByTime(FLASH_DURATION_MS));
      expect(screen.queryByText(WITHDRAW_DONE_MESSAGE)).not.toBeInTheDocument();
    } finally {
      jest.useRealTimers();
    }
  });

  it("실패: 오류 안내와 [다시 시도] → 다시 시도하면 성공", async () => {
    jest.spyOn(console, "error").mockImplementation(() => {});
    authApi.withdraw.mockRejectedValueOnce(new Error("500")).mockResolvedValueOnce();
    await renderLoggedIn();
    checkConfirm();
    fireEvent.click(withdrawButton());

    expect(await screen.findByRole("alert")).toHaveTextContent("탈퇴하지 못했어요");
    expect(screen.getByRole("button", { name: "다시 시도" })).toBeEnabled();
    expect(screen.getByText(/여행자님, 탈퇴하기 전에/)).toBeInTheDocument(); // 로그인 상태 유지

    fireEvent.click(screen.getByRole("button", { name: "다시 시도" }));
    expect(await screen.findByText("홈 화면")).toBeInTheDocument();
    expect(authApi.withdraw).toHaveBeenCalledTimes(2);
    console.error.mockRestore();
  });

  it("진행 중에는 버튼을 막아 여러 번 눌러도 한 번만 요청한다", async () => {
    let finish;
    authApi.withdraw.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    await renderLoggedIn();
    checkConfirm();
    const button = withdrawButton();
    fireEvent.click(button);
    fireEvent.click(button);
    fireEvent.click(button);

    expect(await screen.findByRole("button", { name: "탈퇴하는 중…" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "탈퇴하는 중…" }));
    expect(authApi.withdraw).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "취소" })).toBeDisabled();

    await act(async () => finish());
    expect(await screen.findByText("홈 화면")).toBeInTheDocument();
  });

  it("[취소] 는 이전 화면으로 돌아간다", async () => {
    await renderLoggedIn();
    fireEvent.click(screen.getByRole("button", { name: "취소" }));
    expect(screen.getByText("내 일정 화면")).toBeInTheDocument();
    expect(authApi.withdraw).not.toHaveBeenCalled();
  });
});
