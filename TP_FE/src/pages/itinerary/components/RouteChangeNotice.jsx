import AlertIcon from "../../../components/icons/AlertIcon";
import SparkleIcon from "../../../components/icons/SparkleIcon";
import { countBacktracks, previewSummary } from "../../../features/itinerary/previewSummary";
import { PREVIEW_FAILED_MESSAGE } from "../../../features/itinerary/scheduleApi";
import { PREVIEW_STATUS } from "../../../features/itinerary/useSchedulePreview";
import { OPTIMIZE_LOCK_TEXT } from "../../../features/itinerary/useScheduleOptimize";
import styles from "./RouteChangeNotice.module.css";
import { preventMouseFocus } from "../../../utils/preventMouseFocus";

export const PREVIEW_LOADING_TEXT = "이동 시간을 다시 계산하고 있어요…";
export const RESTORED_TEXT = "처음 일정으로 돌아왔어요. 저장하면 확정돼요";
export const RECALC_ON_SAVE_TEXT = "저장하면 이동 시간과 거리를 다시 계산해요";
export const REWRITE_ON_SAVE_TEXT = "저장하면 AI 동선 설명을 다시 만들어요";
export const SUGGESTION_NOTE_TEXT = "직선거리 기준 추정";

// 비교 한 줄. 화살표 앞뒤에서만 줄이 바뀌도록 양쪽을 nowrap 조각으로 묶는다.
function ComparePart({ part }) {
  if (!part.before) {
    return (
      <p className={styles.compare}>
        <span className={styles.nowrap}>{`${part.name} ${part.after}`}</span>
      </p>
    );
  }
  return (
    <p className={styles.compare}>
      <span className={styles.nowrap}>{`${part.name} ${part.before}`}</span>
      {" → "}
      <span className={styles.nowrap}>{`${part.after} (${part.diff})`}</span>
    </p>
  );
}

// 순서를 바꾼 일차에서 동선 카드 아래에 보이는 비교 패널 (시안 "동선이 바뀌었어요").
// - status: 미리보기(#41) 상태 "idle" | "loading" | "error" (useSchedulePreview)
// - before: 마지막으로 저장된 그 일차 (합계·라벨 비교 기준). after: 미리보기가 반영된 일차(previewed) 또는 null
// - onRetry: 미리보기 실패 시 [다시 계산]
// - onRevert: 이 일차를 마지막으로 저장된 순서로
// - onApply: 이 일차만 바로 저장 (성공하면 저장된 순서가 새 "기존" 이 되고 패널이 사라진다).
//   미리보기 계산 중에도 누를 수 있다 (저장은 미리보기와 무관)
// - saving: 저장 중에는 되돌리기·적용 버튼 비활성
// - optimizing: 동선 최적화 중에는 [이대로 적용]만 비활성 (title 로 이유). 되돌리기·[최적화 전으로]는
//   눌러도 된다: 순서가 바뀌면 진행 중인 최적화가 취소되고 늦게 온 응답은 버린다 (결정 0030 8항)
// - restoresInitial: 처음 일정과 똑같이 되돌린 경우 (이동 정보가 정확해서 다시 계산·비교하지 않음)
// - suggestion: 동선 최적화(#42) 제안 문구. 맨 위 한 줄 + "직선거리 기준 추정" 보조 문구
//   (AI 직선거리 기준이라 아래 미리보기 수치와 다를 수 있음). null 이면 줄을 숨긴다
// - onUndoOptimize: 있으면 [최적화 전으로] (최적화 결과가 보이는 동안만 페이지가 넘긴다)
export default function RouteChangeNotice({
  onRevert,
  onApply,
  saving = false,
  optimizing = false,
  restoresInitial = false,
  status = PREVIEW_STATUS.IDLE,
  before = null,
  after = null,
  onRetry,
  suggestion = null,
  onUndoOptimize,
}) {
  let lines;
  let compare = [];
  let retryable = false;
  if (restoresInitial) {
    lines = [RESTORED_TEXT];
  } else if (status === PREVIEW_STATUS.LOADING) {
    lines = [PREVIEW_LOADING_TEXT];
  } else if (status === PREVIEW_STATUS.ERROR) {
    lines = [PREVIEW_FAILED_MESSAGE, RECALC_ON_SAVE_TEXT];
    retryable = true;
  } else if (after) {
    const backtracks = countBacktracks(after);
    compare = previewSummary(before, after);
    lines = [
      backtracks > 0 ? `되돌아가는 구간이 ${backtracks}곳 있어요` : null,
      REWRITE_ON_SAVE_TEXT,
    ].filter(Boolean);
  } else {
    lines = [RECALC_ON_SAVE_TEXT];
  }

  return (
    <section className={styles.notice} aria-labelledby="route-change-title">
      <div className={styles.head}>
        <AlertIcon className={styles.icon} size={18} />
        <h2 id="route-change-title" className={styles.title}>
          동선이 바뀌었어요
        </h2>
      </div>
      {suggestion && (
        <div className={styles.suggestion}>
          <SparkleIcon className={styles.suggestionIcon} size={14} />
          <p className={styles.suggestionText}>
            {suggestion} <span className={styles.suggestionNote}>{SUGGESTION_NOTE_TEXT}</span>
          </p>
        </div>
      )}
      <div className={styles.status} aria-live="polite">
        {compare.map((part) => (
          <ComparePart key={part.name} part={part} />
        ))}
        {lines.map((line) => (
          <p key={line} className={styles.body}>
            {line}
          </p>
        ))}
      </div>
      {(retryable || onUndoOptimize) && (
        <div className={styles.links}>
          {retryable && (
            <button
              type="button"
              onMouseDown={preventMouseFocus}
              className={styles.retry}
              onClick={onRetry}
            >
              다시 계산
            </button>
          )}
          {onUndoOptimize && (
            <button
              type="button"
              onMouseDown={preventMouseFocus}
              className={styles.retry}
              disabled={saving}
              onClick={onUndoOptimize}
            >
              최적화 전으로
            </button>
          )}
        </div>
      )}
      <div className={styles.actions}>
        <button
          type="button"
          onMouseDown={preventMouseFocus}
          className={styles.secondary}
          disabled={saving}
          onClick={onRevert}
        >
          기존 순서로 되돌리기
        </button>
        <button
          type="button"
          onMouseDown={preventMouseFocus}
          className={styles.primary}
          disabled={saving || optimizing}
          title={optimizing ? OPTIMIZE_LOCK_TEXT : undefined}
          onClick={onApply}
        >
          {saving ? "저장 중…" : "이대로 적용"}
        </button>
      </div>
    </section>
  );
}
