import ChevronDownIcon from "../../../components/icons/ChevronDownIcon";
import ChevronUpIcon from "../../../components/icons/ChevronUpIcon";
import SparkleIcon from "../../../components/icons/SparkleIcon";
import WeatherIcon from "../../../components/icons/WeatherIcon";
import styles from "./RouteSummaryCard.module.css";
import { preventMouseFocus } from "../../../utils/preventMouseFocus";

// 왼쪽 위 동선 설명 카드. 이동 시간·거리·AI 설명은 값이 있을 때만 보여준다 (없으면 null).
// 순서를 바꾼 일차(day.dirty)는 미리보기(#41) 전까지 이 값들이 비어 있고, 대신 "저장 후 다시 계산" 한 줄을 보인다.
// 미리보기가 반영되면(day.previewed) 이동 시간·거리는 미리보기 값이고 그 한 줄은 숨긴다 (AI 설명 안내는 비교 패널).
// [처음 일정으로 되돌리기]: 그 일차가 이 화면에서 처음 받은 일정과 순서·구성이 다를 때만(canRestoreInitial).
// 누르면 처음 일정으로 되돌린 draft 가 된다(저장은 하지 않음).
export default function RouteSummaryCard({
  day,
  open,
  onToggle,
  canRestoreInitial = false,
  restoreDisabled = false,
  onRestoreInitial,
}) {
  const placeCountLabel = `${day.places.length}곳`;
  const summary = [placeCountLabel, day.totalMoveLabel, day.totalDistanceLabel]
    .filter(Boolean)
    .join(" · ");
  const dayTitle = `${day.dayNumber}일차`;

  if (!open) {
    return (
      <div className={styles.collapsed} data-map-panel="card">
        <SparkleIcon className={styles.sparkle} />
        <span className={styles.collapsedTitle}>
          {[dayTitle, day.weatherLabel].filter(Boolean).join(" · ")}
        </span>
        <span className={styles.collapsedSummary}>{summary}</span>
        <button
          type="button"
          onMouseDown={preventMouseFocus}
          className={styles.iconButton}
          aria-label="동선 설명 펼치기"
          aria-expanded="false"
          onClick={onToggle}
        >
          <ChevronDownIcon size={16} />
        </button>
      </div>
    );
  }

  return (
    <section className={styles.card} aria-label="동선 설명" data-map-panel="card">
      <div className={styles.head}>
        <h2 className={styles.title}>
          {dayTitle}
          {day.longDateLabel ? ` · ${day.longDateLabel}` : ""}
        </h2>
        {day.weatherLabel && (
          <span className={styles.weather}>
            <WeatherIcon condition={day.weatherCondition} />
            {day.weatherLabel}
          </span>
        )}
        <button
          type="button"
          onMouseDown={preventMouseFocus}
          className={styles.iconButton}
          aria-label="동선 설명 접기"
          aria-expanded="true"
          onClick={onToggle}
        >
          <ChevronUpIcon />
        </button>
      </div>

      {day.dirty && !day.restoresInitial && !day.previewed && (
        <p className={styles.staleNote}>순서가 바뀌어 저장 후 다시 계산돼요</p>
      )}
      {day.routeDescription && (
        <div className={styles.description}>
          <span className={styles.descriptionLabel}>
            <SparkleIcon size={14} />
            AI 동선 설명
          </span>
          <p className={styles.descriptionText}>{day.routeDescription}</p>
        </div>
      )}

      <dl className={styles.stats}>
        <div className={styles.stat}>
          <dt>장소</dt>
          <dd>{placeCountLabel}</dd>
        </div>
        {day.totalMoveLabel && (
          <div className={styles.stat}>
            <dt>이동 시간</dt>
            <dd>{day.totalMoveLabel}</dd>
          </div>
        )}
        {day.totalDistanceLabel && (
          <div className={styles.stat}>
            <dt>이동 거리</dt>
            <dd>{day.totalDistanceLabel}</dd>
          </div>
        )}
      </dl>

      {canRestoreInitial && (
        <button
          type="button"
          onMouseDown={preventMouseFocus}
          className={styles.restoreButton}
          disabled={restoreDisabled}
          onClick={onRestoreInitial}
        >
          처음 일정으로 되돌리기
        </button>
      )}
    </section>
  );
}
