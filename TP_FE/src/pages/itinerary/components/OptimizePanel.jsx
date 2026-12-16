import { useState } from "react";
import { OPTIMIZE_FAILED_MESSAGE } from "../../../features/itinerary/scheduleApi";
import { OPTIMIZE_LOCK_TEXT, OPTIMIZE_STATUS } from "../../../features/itinerary/useScheduleOptimize";
import { preventMouseFocus } from "../../../utils/preventMouseFocus";
import styles from "./OptimizePanel.module.css";

export const OPTIMIZE_PANEL_ID = "optimize-panel";
export const ALREADY_OPTIMAL_TEXT = "이미 이동이 가장 짧은 순서예요";
export const OPTIMIZE_HINT_TEXT = "체크한 장소는 지금 자리에 그대로 두고 나머지 순서를 바꿔요";

/*
 * [동선 최적화 다시 하기] 를 누르면 동선 카드 아래에 열리는 패널 (이슈 #42, 결정 0030).
 * - 그날 장소 체크 목록: 체크한 장소는 지금 자리에 고정 (첫 장소는 기본 체크). 요청은 pinFirst=false + fixed
 * - [최적화] → onRun(fixedUids). 결과 순서는 페이지가 바로 draft 에 적용하고 패널을 닫는다
 * - 이 패널에서 실행했는데 순서가 그대로면(이미 최적) ALREADY_OPTIMAL_TEXT
 * - 실패하면 error(BE message, 없으면 기본 문구)와 [다시 시도] (같은 체크로 다시 부른다)
 * - [닫기] → onClose (페이지가 요청을 취소한다)
 * props: day(화면용 일차), status(useScheduleOptimize 의 그 일차 상태), error, result(그 일차의 보이는 결과),
 *        disabled(저장 중), onRun, onClose
 * 고정 체크는 패널 안에서만 기억한다 (draft 에 남기지 않음). 일차가 바뀌면 페이지가 패널을 닫는다.
 */
export default function OptimizePanel({
  day,
  status = OPTIMIZE_STATUS.IDLE,
  error = null,
  result = null,
  disabled = false,
  onRun,
  onClose,
}) {
  const [fixedUids, setFixedUids] = useState(() => {
    const first = day.places[0]?.uid;
    return new Set(first ? [first] : []);
  });
  const [ran, setRan] = useState(false); // 이 패널에서 실행했는가 ("이미 최적" 문구 조건)
  const loading = status === OPTIMIZE_STATUS.LOADING;
  const failed = status === OPTIMIZE_STATUS.ERROR;
  const alreadyOptimal = ran && !loading && !failed && result?.changed === false;
  const runDisabled = disabled || loading;

  const toggle = (uid) => {
    setRan(false);
    setFixedUids((prev) => {
      const next = new Set(prev);
      if (next.has(uid)) next.delete(uid);
      else next.add(uid);
      return next;
    });
  };

  const run = () => {
    setRan(true);
    onRun?.([...fixedUids]);
  };

  return (
    <section id={OPTIMIZE_PANEL_ID} className={styles.panel} aria-labelledby="optimize-panel-title">
      <h2 id="optimize-panel-title" className={styles.title}>
        동선 최적화
      </h2>
      <fieldset className={styles.fieldset} disabled={loading}>
        <legend className={styles.legend}>고정할 장소</legend>
        <p className={styles.hint}>{OPTIMIZE_HINT_TEXT}</p>
        <ol className={styles.list}>
          {day.places.map((place) => (
            <li key={place.uid}>
              <label className={styles.item}>
                <input
                  type="checkbox"
                  className={styles.checkbox}
                  checked={fixedUids.has(place.uid)}
                  onChange={() => toggle(place.uid)}
                />
                <span className={styles.step}>{place.step}</span>
                <span className={styles.name}>{place.placeName}</span>
              </label>
            </li>
          ))}
        </ol>
      </fieldset>

      <div className={styles.status} aria-live="polite">
        {loading && (
          <>
            <p className={styles.body}>가장 짧은 순서를 찾고 있어요…</p>
            <p className={styles.body}>{OPTIMIZE_LOCK_TEXT}</p>
          </>
        )}
        {failed && <p className={styles.error}>{error || OPTIMIZE_FAILED_MESSAGE}</p>}
        {alreadyOptimal && <p className={styles.body}>{ALREADY_OPTIMAL_TEXT}</p>}
      </div>

      <div className={styles.actions}>
        <button
          type="button"
          onMouseDown={preventMouseFocus}
          className={styles.secondary}
          onClick={onClose}
        >
          닫기
        </button>
        <button
          type="button"
          onMouseDown={preventMouseFocus}
          className={styles.primary}
          disabled={runDisabled}
          onClick={run}
        >
          {loading ? "최적화 중…" : failed ? "다시 시도" : "최적화"}
        </button>
      </div>
    </section>
  );
}
