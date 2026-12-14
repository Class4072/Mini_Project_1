import { act, fireEvent, render, screen } from "@testing-library/react";
import GeneratingOverlay from "./GeneratingOverlay";
import {
  DEFAULT_GENERATING_HINT,
  DEFAULT_GENERATING_STAGES,
  formatElapsed,
} from "./generatingStages";

const stageText = () => screen.getByRole("dialog").querySelector("[aria-live]");

function advanceSeconds(sec) {
  act(() => {
    jest.advanceTimersByTime(sec * 1000);
  });
}

describe("GeneratingOverlay", () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it("닫혀 있으면 아무것도 그리지 않는다", () => {
    const { container } = render(<GeneratingOverlay open={false} onCancel={() => {}} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("modal dialog 로 열리고 제목·기본 안내 문구를 보여주며 [취소] 에 포커스를 준다", () => {
    render(<GeneratingOverlay open onCancel={() => {}} />);
    const dialog = screen.getByRole("dialog", { name: "일정을 만들고 있어요" });
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(screen.getByText(DEFAULT_GENERATING_HINT)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "취소" })).toHaveFocus();
    // 진행률은 보여주지 않는다
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
    expect(dialog).not.toHaveTextContent("%");
  });

  it("기본 단계는 0/15/30/75초에 바뀌고 마지막 단계에서 멈춘다", () => {
    render(<GeneratingOverlay open onCancel={() => {}} />);
    const [s0, s15, s30, s75] = DEFAULT_GENERATING_STAGES.map((stage) => stage.text);
    expect(s0).toBe("가볼 만한 장소를 고르고 있어요");

    expect(stageText()).toHaveTextContent(s0);
    advanceSeconds(14);
    expect(stageText()).toHaveTextContent(s0);
    advanceSeconds(1); // 15초
    expect(stageText()).toHaveTextContent(s15);
    advanceSeconds(14); // 29초
    expect(stageText()).toHaveTextContent(s15);
    advanceSeconds(1); // 30초
    expect(stageText()).toHaveTextContent(s30);
    advanceSeconds(44); // 74초
    expect(stageText()).toHaveTextContent(s30);
    advanceSeconds(1); // 75초
    expect(stageText()).toHaveTextContent(s75);
    advanceSeconds(600); // 한참 지나도 처음으로 돌아가지 않는다
    expect(stageText()).toHaveTextContent(s75);
  });

  it("단계 문구만 aria-live 로 읽고, 지난 시간은 live 영역 밖에 있다", () => {
    render(<GeneratingOverlay open onCancel={() => {}} />);
    expect(stageText()).toHaveAttribute("aria-live", "polite");
    const live = screen.getByRole("dialog").querySelectorAll("[aria-live]");
    expect(live).toHaveLength(1);
    expect(live[0]).not.toHaveTextContent("0초");
    expect(screen.getByText("0초").closest("[aria-live]")).toBeNull();
  });

  it("지난 시간은 열린 시점부터 N초, 60초부터 N분 N초로 보여준다", () => {
    render(<GeneratingOverlay open onCancel={() => {}} />);
    expect(screen.getByText("0초")).toBeInTheDocument();
    advanceSeconds(59);
    expect(screen.getByText("59초")).toBeInTheDocument();
    advanceSeconds(1);
    expect(screen.getByText("1분 0초")).toBeInTheDocument();
    advanceSeconds(65);
    expect(screen.getByText("2분 5초")).toBeInTheDocument();
  });

  it("다시 열면 지난 시간과 단계가 처음부터 시작한다", () => {
    const { rerender } = render(<GeneratingOverlay open onCancel={() => {}} />);
    advanceSeconds(20);
    expect(screen.getByText("20초")).toBeInTheDocument();

    rerender(<GeneratingOverlay open={false} onCancel={() => {}} />);
    rerender(<GeneratingOverlay open onCancel={() => {}} />);
    expect(screen.getByText("0초")).toBeInTheDocument();
    expect(stageText()).toHaveTextContent(DEFAULT_GENERATING_STAGES[0].text);
  });

  it("[취소] 를 누르면 onCancel 을 부르고, Esc 로는 부르지 않는다", () => {
    const onCancel = jest.fn();
    render(<GeneratingOverlay open onCancel={onCancel} />);
    fireEvent.keyDown(screen.getByRole("button", { name: "취소" }), { key: "Escape" });
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onCancel).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "취소" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("stages·hint·title 을 바꿔 쓸 수 있고, onCancel 이 없으면 [취소] 없이 dialog 에 포커스를 준다", () => {
    render(
      <GeneratingOverlay
        open
        title="일정을 다시 만들고 있어요"
        stages={[
          { atSec: 0, text: "조건을 반영하고 있어요" },
          { atSec: 5, text: "거의 다 됐어요" },
        ]}
        hint="조금만 기다려 주세요"
      />,
    );
    const dialog = screen.getByRole("dialog", { name: "일정을 다시 만들고 있어요" });
    expect(dialog).toHaveFocus();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.getByText("조금만 기다려 주세요")).toBeInTheDocument();
    expect(stageText()).toHaveTextContent("조건을 반영하고 있어요");
    advanceSeconds(5);
    expect(stageText()).toHaveTextContent("거의 다 됐어요");
  });
});

describe("formatElapsed", () => {
  it.each([
    [0, "0초"],
    [59, "59초"],
    [60, "1분 0초"],
    [61, "1분 1초"],
    [125, "2분 5초"],
  ])("%i초 → %s", (sec, label) => {
    expect(formatElapsed(sec)).toBe(label);
  });
});
