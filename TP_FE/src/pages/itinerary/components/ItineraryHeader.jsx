import PencilIcon from "../../../components/icons/PencilIcon";
import AuthMenu from "../../../features/auth/AuthMenu";
import PinIcon from "../../../components/icons/PinIcon";
import { useRef } from "react";
import { Link } from "react-router-dom";
import ShareIcon from "../../../components/icons/ShareIcon";
import styles from "./ItineraryHeader.module.css";
import { preventMouseFocus } from "../../../utils/preventMouseFocus";
import { OPTIMIZE_LOCK_TEXT } from "../../../features/itinerary/useScheduleOptimize";

const NEXT_STEP_HINT = "다음 단계에서 쓸 수 있어요";

// 지도 위 상단 플로팅 헤더. 공유·여행 정보 편집은 다음 단계 기능이라 자리만 두고 비활성.
// 순서를 바꾼 일차(day.dirty) 탭에는 작은 점과 "변경됨" 을 붙인다.
// compact(좁은 화면): "여행 정보 편집"·"공유" 는 아이콘만. 날짜·인원 줄은 CSS 로 말줄임, 저장은 항상 보인다.
// 저장: 바뀐 일차가 있으면(canSave) 활성, 저장 중(saving)에는 "저장 중…" 비활성.
// 동선 최적화 중(optimizing)에도 비활성, title 로 이유를 알린다 (결정 0030 8항).
// 맨 오른쪽 AuthMenu(내 일정·로그인)는 VITE_AUTH_ENABLED=true 일 때만 보인다.
export default function ItineraryHeader({
  trip,
  selectedDayIndex,
  onSelectDay,
  compact = false,
  canSave = false,
  saving = false,
  optimizing = false,
  onSave,
}) {
  const tabRefs = useRef([]);
  // 탭 키보드: ←/→ 로 이전·다음 일차(끝에서 반대쪽으로), Home/End 로 처음·마지막. 고르면서 포커스도 옮긴다.
  const handleTabKeyDown = (event) => {
    const last = trip.days.length - 1;
    const next = {
      ArrowRight: selectedDayIndex === last ? 0 : selectedDayIndex + 1,
      ArrowLeft: selectedDayIndex === 0 ? last : selectedDayIndex - 1,
      Home: 0,
      End: last,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    onSelectDay(next);
    tabRefs.current[next]?.focus();
  };
  const meta = [trip.dateRangeLabel, trip.travelerLabel, trip.transportLabel]
    .filter(Boolean)
    .join(" · ");

  return (
    <header
      className={[styles.header, compact && styles.compact].filter(Boolean).join(" ")}
      data-map-inset="top"
    >
      {/* 로고 → 메인. 저장 중·최적화 중·저장 안 한 변경이 있으면 확인 후 이동, 새 탭 열기(수정키·가운데 클릭)는 그대로 */}
      <Link
        to="/"
        className={styles.brand}
        onClick={(event) => {
          if (
            event.button !== 0 ||
            event.metaKey ||
            event.ctrlKey ||
            event.shiftKey ||
            event.altKey
          )
            return;
          const message = saving
            ? "저장 중이에요. 지금 나가면 저장이 끝나지 않을 수 있어요. 메인으로 이동할까요?"
            : optimizing
              ? "동선을 최적화하고 있어요. 지금 나가면 결과가 반영되지 않아요. 메인으로 이동할까요?"
              : canSave
                ? "저장하지 않은 변경이 있어요. 메인으로 이동할까요?"
                : null;
          if (message && !window.confirm(message)) event.preventDefault();
        }}
      >
        <span className={styles.logoMark}>
          <PinIcon size={18} />
        </span>
        <span className={styles.logoText}>TP</span>
      </Link>
      <span className={styles.divider} aria-hidden="true" />
      <div className={styles.titleBlock}>
        <h1 className={styles.title}>{trip.title}</h1>
        {meta && (
          <span className={styles.meta} title={meta}>
            {meta}
          </span>
        )}
      </div>
      <button
        type="button"
        onMouseDown={preventMouseFocus}
        className={[styles.editButton, compact && styles.iconOnly].filter(Boolean).join(" ")}
        disabled
        title={NEXT_STEP_HINT}
        aria-label={compact ? "여행 정보 편집" : undefined}
      >
        <PencilIcon size={14} />
        {!compact && "여행 정보 편집"}
      </button>

      <div className={styles.tabsWrap}>
        {trip.days.length > 0 && (
          <div
            role="tablist"
            aria-label="일차"
            className={styles.tabs}
            onKeyDown={handleTabKeyDown}
          >
            {trip.days.map((day, index) => {
              const selected = index === selectedDayIndex;
              const label = `${day.dayNumber}일차${day.shortDateLabel ? ` · ${day.shortDateLabel}` : ""}`;
              return (
                <button
                  key={day.scheduleId ?? day.dayNumber}
                  type="button"
                  onMouseDown={preventMouseFocus}
                  role="tab"
                  ref={(element) => {
                    tabRefs.current[index] = element;
                  }}
                  aria-selected={selected}
                  tabIndex={selected ? 0 : -1}
                  className={[styles.tab, selected && styles.tabSelected].filter(Boolean).join(" ")}
                  aria-label={day.dirty ? `${label}, 변경됨` : undefined}
                  onClick={() => onSelectDay(index)}
                >
                  {label}
                  {day.dirty && <span className={styles.dirtyDot} aria-hidden="true" />}
                </button>
              );
            })}
          </div>
        )}
      </div>

      <button
        type="button"
        onMouseDown={preventMouseFocus}
        className={[styles.shareButton, compact && styles.iconOnly].filter(Boolean).join(" ")}
        disabled
        title={NEXT_STEP_HINT}
        aria-label={compact ? "공유" : undefined}
      >
        <ShareIcon size={16} />
        {!compact && "공유"}
      </button>
      <button
        type="button"
        onMouseDown={preventMouseFocus}
        className={styles.saveButton}
        disabled={!canSave || saving || optimizing}
        title={optimizing ? OPTIMIZE_LOCK_TEXT : canSave ? undefined : "바뀐 내용이 없어요"}
        onClick={onSave}
      >
        {saving ? "저장 중…" : "저장"}
      </button>
      {/* 내 일정·로그인 메뉴. 플래그가 꺼져 있으면 아무것도 그리지 않아 기존 헤더와 같다 */}
      <AuthMenu compact={compact} />
    </header>
  );
}
