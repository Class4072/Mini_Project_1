import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import AuthMenu from "./AuthMenu";
import { AuthContext, DEFAULT_AUTH } from "./authContext";

function renderMenu(auth, props = {}) {
  const value = { ...DEFAULT_AUTH, login: jest.fn(), logout: jest.fn(), ...auth };
  render(
    <AuthContext.Provider value={value}>
      <MemoryRouter>
        <Routes>
          <Route path="/" element={<AuthMenu {...props} />} />
          <Route path="/my/trips" element={<p>내 일정 화면</p>} />
        </Routes>
      </MemoryRouter>
    </AuthContext.Provider>,
  );
  return value;
}

describe("AuthMenu", () => {
  it("플래그가 꺼져 있으면 메뉴 자체를 그리지 않는다", () => {
    renderMenu({ enabled: false });
    expect(screen.queryByRole("navigation")).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "내 일정" })).not.toBeInTheDocument();
  });

  it("비회원에게도 [내 일정] 이 보이고, 누르면 /my/trips 로 간다", () => {
    renderMenu({ enabled: true, status: "anonymous" });
    expect(screen.getByRole("button", { name: "로그인" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("link", { name: "내 일정" }));
    expect(screen.getByText("내 일정 화면")).toBeInTheDocument();
  });

  it("로그인: 닉네임·로그아웃 (compact 면 닉네임 숨김)", () => {
    const user = { userId: 1, nickname: "여행자", provider: "kakao" };
    const auth = renderMenu({ enabled: true, status: "authenticated", user });
    expect(screen.getByText("여행자님")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "로그아웃" }));
    expect(auth.logout).toHaveBeenCalled();
  });

  it("compact 면 닉네임을 숨긴다", () => {
    const user = { userId: 1, nickname: "여행자", provider: "kakao" };
    renderMenu({ enabled: true, status: "authenticated", user }, { compact: true });
    expect(screen.queryByText("여행자님")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "로그아웃" })).toBeInTheDocument();
  });

  it("확인 중에는 [내 일정] 만 보이고 로그인 버튼은 없다", () => {
    renderMenu({ enabled: true, status: "loading" });
    expect(screen.getByRole("link", { name: "내 일정" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "로그인" })).not.toBeInTheDocument();
  });
});
