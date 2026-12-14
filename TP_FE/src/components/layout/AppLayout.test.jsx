import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import AppLayout from "./AppLayout";

describe("AppLayout", () => {
  it("헤더의 로고와 푸터의 이용약관 링크를 렌더링한다 (인증 플래그 기본 false → 로그인 버튼 없음)", () => {
    render(
      <MemoryRouter>
        <AppLayout />
      </MemoryRouter>,
    );

    const header = screen.getByRole("banner");
    expect(within(header).getByText("TP")).toBeInTheDocument();
    expect(within(header).queryByRole("button", { name: "로그인" })).not.toBeInTheDocument();

    const footer = screen.getByRole("contentinfo");
    expect(within(footer).getByRole("link", { name: "이용약관" })).toBeInTheDocument();
  });
});
