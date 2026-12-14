import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { AuthContext, DEFAULT_AUTH } from "../../features/auth/authContext";
import AppHeader from "./AppHeader";

function renderHeader(auth = {}) {
  const value = { ...DEFAULT_AUTH, login: jest.fn(), logout: jest.fn(), ...auth };
  render(
    <AuthContext.Provider value={value}>
      <MemoryRouter>
        <AppHeader />
      </MemoryRouter>
    </AuthContext.Provider>,
  );
  return value;
}

describe("AppHeader 로그인 영역", () => {
  it("인증 플래그가 꺼져 있으면 로그인 UI 를 보이지 않는다", () => {
    renderHeader({ enabled: false });
    expect(screen.queryByRole("button", { name: "로그인" })).not.toBeInTheDocument();
  });

  it("확인 중(loading)에는 버튼을 보이지 않는다", () => {
    renderHeader({ enabled: true, status: "loading" });
    expect(screen.queryByRole("button", { name: "로그인" })).not.toBeInTheDocument();
  });

  it("비로그인: [로그인] → 제공자 선택 → login(provider)", () => {
    const auth = renderHeader({ enabled: true, status: "anonymous" });
    const trigger = screen.getByRole("button", { name: "로그인" });
    expect(trigger).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(trigger);
    const dialog = screen.getByRole("dialog", { name: "로그인" });
    expect(within(dialog).getAllByRole("button", { name: /로 로그인$/ })).toHaveLength(3);
    expect(within(dialog).getByRole("button", { name: "카카오로 로그인" })).toHaveFocus();

    fireEvent.click(within(dialog).getByRole("button", { name: "구글로 로그인" }));
    expect(auth.login).toHaveBeenCalledWith("google");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("제공자 선택 창은 Esc 로 닫히고 로그인 버튼으로 포커스가 돌아간다", () => {
    renderHeader({ enabled: true, status: "anonymous" });
    const trigger = screen.getByRole("button", { name: "로그인" });
    fireEvent.click(trigger);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it("로그인됨: 닉네임과 [로그아웃]", () => {
    const auth = renderHeader({
      enabled: true,
      status: "authenticated",
      user: { userId: 1, nickname: "여행자", provider: "kakao" },
    });
    expect(screen.getByText("여행자님")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "로그아웃" }));
    expect(auth.logout).toHaveBeenCalled();
  });
});
