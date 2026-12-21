import ChevronDownIcon from "../../../components/icons/ChevronDownIcon";
import ChevronUpIcon from "../../../components/icons/ChevronUpIcon";
import SparkleIcon from "../../../components/icons/SparkleIcon";
import WeatherIcon from "../../../components/icons/WeatherIcon";
import { toRouteCardWeatherLabel } from "../../../features/itinerary/dayWeather";
import { formatDistance, formatDuration } from "../../../features/itinerary/format";
import { OPTIMIZE_PANEL_ID } from "./OptimizePanel";
import styles from "./RouteSummaryCard.module.css";
import { preventMouseFocus } from "../../../utils/preventMouseFocus";

// 왼쪽 위 동선 설명 카드. 이동 시간·거리·AI 설명은 값이 있을 때만 보여준다 (없으면 null).
// 날씨는 예보인 일차만 타임라인 칩과 같은 정보로 보이고, 예보 전·날씨 없음이면 "N일차"만 보인다 (결정 0033).
// 순서를 바꾼 일차(day.dirty)는 미리보기(#41) 전까지 이 값들이 비어 있고, 대신 "저장 후 다시 계산" 한 줄을 보인다.
// 미리보기가 반영되면(day.previewed) 이동 시간·거리는 미리보기 값이고 그 한 줄은 숨긴다 (AI 설명 안내는 비교 패널).
// 저장 뒤 AI 가 동선 설명을 다시 쓰는 동안(refreshStatus "pending")은 "다시 쓰고 있어요", 약 2분 안에 받지 못하면
// ("timeout") 조용한 안내 한 줄을 보인다 (결정 0035). 다시 순서를 바꾼 일차(dirty)는 위 "저장 후 다시 계산" 줄만.
// [처음 일정으로 되돌리기]: 그 일차가 이 화면에서 처음 받은 일정과 순서·구성이 다를 때만(canRestoreInitial).
// 누르면 처음 일정으로 되돌린 draft 가 된다(저장은 하지 않음).
// [동선 최적화 다시 하기](#42): onOptimize 가 있을 때 [처음 일정으로 되돌리기] 옆에 보인다. 누르면 최적화 패널을
// 열고 닫는다(optimizeExpanded). 2곳 이하(canOptimize false)·저장 중(restoreDisabled)·최적화 중이면 비활성,
// 최적화 중에는 "최적화 중…".
// 이동 시간·거리 칸의 값. 값은 한 줄(nowrap)로 두고, 추정값(isTotalEstimate)이면 "약" 을 작은 보조 글씨로
// 따로 그린다 (값 라벨에 붙은 "약" 때문에 칸 안에서 "1시간 9 / 분" 처럼 끊기지 않게).
function StatValue({ label, value, format, estimate }) {
  const plain = estimate ? (format(value) ?? label) : label;
  return (
    <dd>
      {estimate && (
        <>
          <span className={styles.estimate}>약</span>{" "}
        </>
      )}
      <span className={styles.value}>{plain}</span>
    </dd>
  );
}

export default function RouteSummaryCard({
  day,
  open,
  onToggle,
  canRestoreInitial = false,
  restoreDisabled = false,
  onRestoreInitial,
  canOptimize = false,
  optimizing = false,
  optimizeExpanded = false,
  onOptimize,
  refreshStatus = null,
}) {
  const placeCountLabel = `${day.places.length}곳`;
  const summary = [placeCountLabel, day.totalMoveLabel, day.totalDistanceLabel]
    .filter(Boolean)
    .join(" · ");
  const dayTitle = `${day.dayNumber}일차`;
  const weatherLabel = toRouteCardWeatherLabel(day.weather);

  if (!open) {
    return (
      <div className={styles.collapsed} data-map-panel="card">
        <SparkleIcon className={styles.sparkle} />
        <span className={styles.collapsedTitle}>
          {[dayTitle, weatherLabel].filter(Boolean).join(" · ")}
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
        {weatherLabel && (
          <span className={styles.weather}>
            <WeatherIcon condition={day.weather.condition} />
            {weatherLabel}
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
      {!day.dirty && refreshStatus === "pending" && (
        <p className={styles.refreshNote} role="status">
          AI가 바뀐 순서에 맞춰 동선 설명과 추천 이유를 쓰고 있어요
        </p>
      )}
      {!day.dirty && refreshStatus === "timeout" && !day.routeDescription && (
        <p className={styles.staleNote}>AI 설명을 아직 받지 못했어요. 일정은 저장됐어요.</p>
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
            <StatValue
              label={day.totalMoveLabel}
              value={day.totalMoveMinutes}
              format={formatDuration}
              estimate={day.isTotalEstimate === true}
            />
          </div>
        )}
        {day.totalDistanceLabel && (
          <div className={styles.stat}>
            <dt>이동 거리</dt>
            <StatValue
              label={day.totalDistanceLabel}
              value={day.totalDistanceMeters}
              format={formatDistance}
              estimate={day.isTotalEstimate === true}
            />
          </div>
        )}
      </dl>

      {(canRestoreInitial || onOptimize) && (
        <div className={styles.actions}>
          {canRestoreInitial && (
            <button
              type="button"
              onMouseDown={preventMouseFocus}
              className={styles.restoreButton}
              disabled={restoreDisabled || optimizing}
              onClick={onRestoreInitial}
            >
              처음 일정으로 되돌리기
            </button>
          )}
          {onOptimize && (
            <button
              type="button"
              onMouseDown={preventMouseFocus}
              className={styles.restoreButton}
              disabled={!canOptimize || restoreDisabled || optimizing}
              aria-expanded={optimizeExpanded}
              aria-controls={optimizeExpanded ? OPTIMIZE_PANEL_ID : undefined}
              onClick={onOptimize}
            >
              {optimizing ? "최적화 중…" : "동선 최적화 다시 하기"}
            </button>
          )}
        </div>
      )}
    </section>
  );
}
