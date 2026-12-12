import { fireEvent, render, screen } from "@testing-library/react";
import { OPTIMIZE_FAILED_MESSAGE } from "../../../features/itinerary/scheduleApi";
import { OPTIMIZE_STATUS } from "../../../features/itinerary/useScheduleOptimize";
import OptimizePanel, { ALREADY_OPTIMAL_TEXT } from "./OptimizePanel";

const day = {
  scheduleId: 101,
  places: [
    { uid: "101-1", step: 1, placeId: 1, placeName: "용두암" },
    { uid: "101-2", step: 2, placeId: 2, placeName: "동문재래시장" },
    { uid: "101-3", step: 3, placeId: 3, placeName: "함덕해수욕장" },
  ],
};
const unchangedResult = { changed: false, order: ["101-1", "101-2", "101-3"] };

function renderPanel(props = {}) {
  const handlers = { onRun: jest.fn(), onClose: jest.fn() };
  const utils = render(<OptimizePanel day={day} {...handlers} {...props} />);
  return { ...handlers, ...utils };
}
const checkbox = (name) => screen.getByRole("checkbox", { name: new RegExp(name) });
const runButton = () => screen.getByRole("button", { name: /최적화|다시 시도/ });

describe("OptimizePanel", () => {
  it("그날 장소 체크 목록, 첫 장소만 기본 고정", () => {
    renderPanel();
    expect(screen.getByRole("region", { name: "동선 최적화" })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "고정할 장소" })).toBeInTheDocument();
    expect(screen.getAllByRole("checkbox").map((c) => c.checked)).toEqual([true, false, false]);
    expect(checkbox("용두암")).toBeChecked();
  });

  it("[최적화]는 체크한 장소 uid 로 onRun, 첫 장소 고정을 풀 수 있다", () => {
    const { onRun } = renderPanel();
    fireEvent.click(checkbox("용두암"));
    fireEvent.click(checkbox("함덕해수욕장"));
    fireEvent.click(screen.getByRole("button", { name: "최적화" }));
    expect(onRun).toHaveBeenCalledWith(["101-3"]);
  });

  it("[닫기]는 onClose", () => {
    const { onClose } = renderPanel();
    fireEvent.click(screen.getByRole("button", { name: "닫기" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("최적화 중: 버튼 '최적화 중…' 비활성, 체크 막음, [닫기]는 된다", () => {
    const { onClose } = renderPanel({ status: OPTIMIZE_STATUS.LOADING });
    expect(screen.getByRole("button", { name: "최적화 중…" })).toBeDisabled();
    expect(checkbox("동문재래시장")).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "닫기" }));
    expect(onClose).toHaveBeenCalled();
  });

  it("실패: BE 문구(없으면 기본 문구)와 [다시 시도] — 같은 체크로 다시 부른다", () => {
    const { onRun, rerender } = renderPanel({
      status: OPTIMIZE_STATUS.ERROR,
      error: "일정을 찾을 수 없습니다.",
    });
    expect(screen.getByText("일정을 찾을 수 없습니다.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "다시 시도" }));
    expect(onRun).toHaveBeenCalledWith(["101-1"]);

    rerender(
      <OptimizePanel
        day={day}
        status={OPTIMIZE_STATUS.ERROR}
        error={null}
        onRun={onRun}
        onClose={jest.fn()}
      />,
    );
    expect(screen.getByText(OPTIMIZE_FAILED_MESSAGE)).toBeInTheDocument();
  });

  it("이 패널에서 실행했는데 순서가 그대로면 '이미 최적' 문구, 체크를 바꾸면 숨김", () => {
    const { onRun, rerender } = renderPanel({ result: unchangedResult });
    // 실행하기 전의 결과(예전 실행)로는 보이지 않는다
    expect(screen.queryByText(ALREADY_OPTIMAL_TEXT)).not.toBeInTheDocument();

    fireEvent.click(runButton());
    expect(onRun).toHaveBeenCalled();
    rerender(
      <OptimizePanel day={day} result={unchangedResult} onRun={onRun} onClose={jest.fn()} />,
    );
    expect(screen.getByText(ALREADY_OPTIMAL_TEXT)).toBeInTheDocument();

    fireEvent.click(checkbox("동문재래시장"));
    expect(screen.queryByText(ALREADY_OPTIMAL_TEXT)).not.toBeInTheDocument();
  });

  it("disabled(저장 중·2곳 이하)면 [최적화] 비활성", () => {
    renderPanel({ disabled: true });
    expect(screen.getByRole("button", { name: "최적화" })).toBeDisabled();
  });

  it("AI 이동 합계는 보이지 않는다", () => {
    renderPanel({
      result: { changed: false, beforeTotalMoveMinutes: 53, afterTotalMoveMinutes: 41 },
    });
    expect(screen.queryByText(/53|41/)).not.toBeInTheDocument();
  });
});
