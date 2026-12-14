import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { AuthContext, DEFAULT_AUTH } from "../../features/auth/authContext";
import { RETURN_TO_KEY } from "../../features/auth/authPaths";
import AuthCallbackPage from "./AuthCallbackPage";

function renderAt(url, reload = jest.fn().mockResolvedValue()) {
  render(
    <AuthContext.Provider value={{ ...DEFAULT_AUTH, enabled: true, reload }}>
      <MemoryRouter initialEntries={[url]}>
        <Routes>
          <Route path="/auth/callback" element={<AuthCallbackPage />} />
          <Route path="/" element={<p>홈 화면</p>} />
          <Route path="/itinerary/:id" element={<p>일정 화면</p>} />
        </Routes>
      </MemoryRouter>
    </AuthContext.Provider>,
  );
  return reload;
}

describe("AuthCallbackPage", () => {
  afterEach(() => window.sessionStorage.clear());

  it("성공: 로그인 상태를 다시 읽고 returnTo 로 이동한 뒤 returnTo 를 지운다", async () => {
    window.sessionStorage.setItem(RETURN_TO_KEY, "/itinerary/3");
    const reload = renderAt("/auth/callback");
    expect(screen.getByRole("status")).toHaveTextContent("로그인하는 중이에요");
    expect(await screen.findByText("일정 화면")).toBeInTheDocument();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(window.sessionStorage.getItem(RETURN_TO_KEY)).toBeNull();
  });

  it("returnTo 가 없으면 홈으로 간다", async () => {
    renderAt("/auth/callback");
    expect(await screen.findByText("홈 화면")).toBeInTheDocument();
  });

  it("error 가 있으면 안내와 홈으로 버튼을 보이고 reload 하지 않는다", async () => {
    const reload = renderAt("/auth/callback?error=access_denied");
    expect(screen.getByRole("heading", { name: "로그인하지 못했어요" })).toBeInTheDocument();
    expect(screen.getByText("오류 코드: access_denied")).toBeInTheDocument();
    expect(reload).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "홈으로" }));
    expect(await screen.findByText("홈 화면")).toBeInTheDocument();
  });
});
