import { fireEvent, render, screen } from "@testing-library/react";
import RouteChangeNotice, {
  PREVIEW_LOADING_TEXT,
  RECALC_ON_SAVE_TEXT,
  RESTORED_TEXT,
  REWRITE_ON_SAVE_TEXT,
} from "./RouteChangeNotice";

const before = {
  totalMoveMinutes: 41,
  totalDistanceMeters: 29400,
  totalMoveLabel: "41분",
  totalDistanceLabel: "29.4km",
};
const after = (extra = {}, places = []) => ({
  totalMoveMinutes: 33,
  totalDistanceMeters: 24100,
  totalMoveLabel: "약 33분",
  totalDistanceLabel: "약 24.1km",
  places,
  ...extra,
});
const movePlace = (backtrack) => ({ moveToNext: { durationMinutes: 5, backtrack } });

function renderNotice(props = {}) {
  const handlers = { onRevert: jest.fn(), onApply: jest.fn(), onRetry: jest.fn() };
  render(<RouteChangeNotice {...handlers} {...props} />);
  return handlers;
}
const liveText = () => document.querySelector('[aria-live="polite"]').textContent;

describe("RouteChangeNotice", () => {
  it("loading: 계산 중 문구, [이대로 적용]은 막지 않는다", () => {
    const { onApply } = renderNotice({ status: "loading", before, after: null });
    expect(liveText()).toBe(PREVIEW_LOADING_TEXT);
    const apply = screen.getByRole("button", { name: "이대로 적용" });
    expect(apply).toBeEnabled();
    fireEvent.click(apply);
    expect(onApply).toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "다시 계산" })).not.toBeInTheDocument();
  });

  it("미리보기: 줄면 −(U+2212), 라벨은 그대로('약' 포함), 끝에 AI 설명 안내", () => {
    renderNotice({ status: "idle", before, after: after() });
    expect(
      screen.getByText("이동 41분 → 약 33분 (−8분) · 거리 29.4km → 약 24.1km (−5.3km)"),
    ).toBeInTheDocument();
    expect(screen.getByText(REWRITE_ON_SAVE_TEXT)).toBeInTheDocument();
    expect(screen.queryByText(RECALC_ON_SAVE_TEXT)).not.toBeInTheDocument();
    expect(screen.queryByText(/되돌아가는 구간/)).not.toBeInTheDocument();
  });

  it("미리보기: 늘면 +, 같으면 '변화 없음'", () => {
    renderNotice({
      before,
      after: after({
        totalMoveMinutes: 56,
        totalMoveLabel: "56분",
        totalDistanceMeters: 29400,
        totalDistanceLabel: "29.4km",
      }),
    });
    expect(
      screen.getByText("이동 41분 → 56분 (+15분) · 거리 29.4km → 29.4km (변화 없음)"),
    ).toBeInTheDocument();
  });

  it("before 합계가 없으면 미리보기 값만", () => {
    renderNotice({
      before: { totalMoveMinutes: null, totalMoveLabel: null, totalDistanceLabel: null },
      after: after(),
    });
    expect(screen.getByText("이동 약 33분 · 거리 약 24.1km")).toBeInTheDocument();
  });

  it("backtrack 구간 수를 한 줄 더 보인다", () => {
    renderNotice({
      before,
      after: after({}, [movePlace(true), movePlace(false), movePlace(true), { moveToNext: null }]),
    });
    expect(screen.getByText("되돌아가는 구간이 2곳 있어요")).toBeInTheDocument();
  });

  it("error: 실패 문구 + 기존 안내, [다시 계산]을 누르면 onRetry", () => {
    const { onRetry } = renderNotice({ status: "error", before, after: null });
    expect(screen.getByText("이동 시간을 미리 계산하지 못했어요")).toBeInTheDocument();
    expect(screen.getByText(RECALC_ON_SAVE_TEXT)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "다시 계산" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("restoresInitial: 상태·미리보기와 무관하게 처음 일정 문구만", () => {
    renderNotice({ restoresInitial: true, status: "loading", before, after: after() });
    expect(liveText()).toBe(RESTORED_TEXT);
    expect(screen.queryByText(/→/)).not.toBeInTheDocument();
  });

  it("미리보기도 상태도 없으면 기존 안내", () => {
    renderNotice();
    expect(liveText()).toBe(RECALC_ON_SAVE_TEXT);
  });
});
