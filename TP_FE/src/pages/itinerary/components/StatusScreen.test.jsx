import { render, screen } from "@testing-library/react";
import StatusScreen from "./StatusScreen";

describe("StatusScreen", () => {
  it("기본은 일정 화면 최소 너비를 지키는 화면 (fluid 아님)", () => {
    render(<StatusScreen title="일정을 찾을 수 없어요" description="설명" />);
    const main = screen.getByRole("main");
    expect(main).toHaveClass("screen");
    expect(main).not.toHaveClass("fluid");
    expect(screen.getByRole("heading", { name: "일정을 찾을 수 없어요" })).toBeInTheDocument();
  });

  it("fluid 면 최소 너비 없는 화면 (공유 화면)", () => {
    render(<StatusScreen title="공유 링크를 찾을 수 없어요" fluid />);
    expect(screen.getByRole("main")).toHaveClass("screen", "fluid");
  });

  it("busy 면 카드가 status 역할", () => {
    render(<StatusScreen title="불러오는 중" busy />);
    expect(screen.getByRole("status")).toHaveTextContent("불러오는 중");
  });
});
