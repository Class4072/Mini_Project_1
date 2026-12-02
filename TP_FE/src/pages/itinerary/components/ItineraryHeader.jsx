import PencilIcon from "../../../components/icons/PencilIcon";
import PinIcon from "../../../components/icons/PinIcon";
import ShareIcon from "../../../components/icons/ShareIcon";
import styles from "./ItineraryHeader.module.css";

const NEXT_STEP_HINT = "다음 단계에서 쓸 수 있어요";

// 지도 위 상단 플로팅 헤더. 공유·저장·여행 정보 편집은 2단계 기능이라 자리만 두고 비활성.
export default function ItineraryHeader({ trip, selectedDayIndex, onSelectDay }) {
  const meta = [trip.dateRangeLabel, trip.travelerLabel, trip.transportLabel]
    .filter(Boolean)
    .join(" · ");

  return (
    <header className={styles.header} data-map-inset="top">
      <div className={styles.brand}>
        <span className={styles.logoMark}>
          <PinIcon size={18} />
        </span>
        <span className={styles.logoText}>TP</span>
      </div>
      <span className={styles.divider} aria-hidden="true" />
      <div className={styles.titleBlock}>
        <h1 className={styles.title}>{trip.title}</h1>
        {meta && <span className={styles.meta}>{meta}</span>}
      </div>
      <button type="button" className={styles.editButton} disabled title={NEXT_STEP_HINT}>
        <PencilIcon size={14} />
        여행 정보 편집
      </button>

      <div className={styles.tabsWrap}>
        {trip.days.length > 0 && (
          <div role="tablist" aria-label="일차" className={styles.tabs}>
            {trip.days.map((day, index) => {
              const selected = index === selectedDayIndex;
              return (
                <button
                  key={day.scheduleId ?? day.dayNumber}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  className={[styles.tab, selected && styles.tabSelected].filter(Boolean).join(" ")}
                  onClick={() => onSelectDay(index)}
                >
                  {day.dayNumber}일차{day.shortDateLabel ? ` · ${day.shortDateLabel}` : ""}
                </button>
              );
            })}
          </div>
        )}
      </div>

      <button type="button" className={styles.shareButton} disabled title={NEXT_STEP_HINT}>
        <ShareIcon size={16} />
        공유
      </button>
      <button type="button" className={styles.saveButton} disabled title={NEXT_STEP_HINT}>
        저장
      </button>
    </header>
  );
}
