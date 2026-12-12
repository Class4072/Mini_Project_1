import { fireEvent, render, screen } from "@testing-library/react";
import RouteChangeNotice, {
  PREVIEW_LOADING_TEXT,
  RECALC_ON_SAVE_TEXT,
  RESTORED_TEXT,
  REWRITE_ON_SAVE_TEXT,
  SUGGESTION_NOTE_TEXT,
} from "./RouteChangeNotice";
import { ESTIMATE_PREFIX } from "../../../features/itinerary/toTripView";

const 약 = ESTIMATE_PREFIX;
// 비교 줄(<p>)의 글자들. 줄마다 하나
const compareLines = () =>
  [...document.querySelectorAll('[aria-live="polite"] p')]
    .map((p) => p.textContent)
    .filter((text) => /^(이동|거리) /.test(text));

const before = {
  totalMoveMinutes: 41,
  totalDistanceMeters: 29400,
  totalMoveLabel: "41분",
  totalDistanceLabel: "29.4km",
};
const after = (extra = {}, places = []) => ({
  totalMoveMinutes: 33,
  totalDistanceMeters: 24100,
  totalMoveLabel: `${ESTIMATE_PREFIX}33분`,
  totalDistanceLabel: `${ESTIMATE_PREFIX}24.1km`,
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
    expect(compareLines()).toEqual([
      `이동 41분 → ${약}33분 (\u22128분)`,
      `거리 29.4km → ${약}24.1km (\u22125.3km)`,
    ]);
    expect(screen.getByText(REWRITE_ON_SAVE_TEXT)).toBeInTheDocument();
    expect(screen.queryByText(RECALC_ON_SAVE_TEXT)).not.toBeInTheDocument();
    expect(screen.queryByText(/되돌아가는 구간/)).not.toBeInTheDocument();
  });

  it("비교 줄은 화살표 앞뒤만 줄바꿈 가능 (양쪽은 nowrap 조각)", () => {
    renderNotice({ before, after: after() });
    const [moveLine] = document.querySelectorAll('[aria-live="polite"] p');
    const pieces = moveLine.querySelectorAll("span");
    expect([...pieces].map((el) => el.textContent)).toEqual(["이동 41분", `${약}33분 (\u22128분)`]);
    expect(pieces[0].className).toBe(pieces[1].className);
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
    expect(compareLines()).toEqual([
      "이동 41분 → 56분 (+15분)",
      "거리 29.4km → 29.4km (변화 없음)",
    ]);
  });

  it("before 합계가 없으면 미리보기 값만", () => {
    renderNotice({
      before: { totalMoveMinutes: null, totalMoveLabel: null, totalDistanceLabel: null },
      after: after(),
    });
    expect(compareLines()).toEqual([`이동 ${약}33분`, `거리 ${약}24.1km`]);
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

describe("RouteChangeNotice 동선 최적화 (#42)", () => {
  const SUGGESTION = "성산일출봉은(는) 섭지코지 바로 다음 순서가 3분 더 짧아요";

  it("suggestion 이 있으면 맨 위 한 줄 + '직선거리 기준 추정' 보조 문구", () => {
    renderNotice({ suggestion: SUGGESTION, before, after: after() });
    const region = screen.getByRole("region", { name: "동선이 바뀌었어요" });
    const text = screen.getByText(SUGGESTION, { exact: false });
    expect(text).toHaveTextContent(`${SUGGESTION} ${SUGGESTION_NOTE_TEXT}`);
    expect(SUGGESTION_NOTE_TEXT).toBe("직선거리 기준 추정");
    // 비교 줄(미리보기 수치)보다 앞에 있다
    const order = [...region.querySelectorAll("p")].map((p) => p.textContent);
    expect(order[0]).toContain(SUGGESTION);
    expect(order[1]).toMatch(/^이동 /);
  });

  it("suggestion 이 null 이면 줄이 없다", () => {
    renderNotice({ suggestion: null, before, after: after() });
    expect(screen.queryByText(SUGGESTION_NOTE_TEXT)).not.toBeInTheDocument();
  });

  it("onUndoOptimize 가 있을 때만 [최적화 전으로], 저장 중에는 비활성", () => {
    const onUndoOptimize = jest.fn();
    const { unmount } = render(
      <RouteChangeNotice
        onRevert={jest.fn()}
        onApply={jest.fn()}
        onUndoOptimize={onUndoOptimize}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "최적화 전으로" }));
    expect(onUndoOptimize).toHaveBeenCalledTimes(1);
    unmount();

    render(
      <RouteChangeNotice
        onRevert={jest.fn()}
        onApply={jest.fn()}
        onUndoOptimize={jest.fn()}
        saving
      />,
    );
    expect(screen.getByRole("button", { name: "최적화 전으로" })).toBeDisabled();
  });

  it("onUndoOptimize 가 없으면 [최적화 전으로] 없음 (suggestion 만 있어도)", () => {
    renderNotice({ suggestion: SUGGESTION });
    expect(screen.queryByRole("button", { name: "최적화 전으로" })).not.toBeInTheDocument();
  });

  it("미리보기 실패여도 suggestion·[다시 계산]·[최적화 전으로]가 함께 보인다", () => {
    renderNotice({ suggestion: SUGGESTION, status: "error", onUndoOptimize: jest.fn() });
    expect(screen.getByText(SUGGESTION, { exact: false })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "다시 계산" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "최적화 전으로" })).toBeInTheDocument();
  });
});
