import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  horizontalListSortingStrategy,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import BusIcon from "../../../components/icons/BusIcon";
import CarIcon from "../../../components/icons/CarIcon";
import GripIcon from "../../../components/icons/GripIcon";
import WalkIcon from "../../../components/icons/WalkIcon";
import { TIME_PENDING_LABEL } from "../../../features/itinerary/itineraryDraft";
import DayWeather from "./DayWeather";
import styles from "./Timeline.module.css";
import { preventMouseFocus } from "../../../utils/preventMouseFocus";

const TRANSPORT_ICONS = { CAR: CarIcon, PUBLIC_TRANSIT: BusIcon, WALK: WalkIcon };

// 마우스는 6px 이상 끌어야 드래그 시작 (손잡이 클릭과 구분)
const POINTER_ACTIVATION = { distance: 6 };

// 스크린리더 안내 (dnd-kit 기본 문구는 영어)
const SCREEN_READER_INSTRUCTIONS = {
  draggable:
    "순서를 바꾸려면 스페이스바나 엔터를 누르세요. 왼쪽·오른쪽 화살표로 옮기고, " +
    "스페이스바나 엔터로 내려놓습니다. Esc 를 누르면 취소합니다.",
};

function createAnnouncements(places) {
  const nameOf = (id) => places.find((place) => place.uid === id)?.placeName ?? "장소";
  const positionOf = (id) => places.findIndex((place) => place.uid === id) + 1;
  return {
    onDragStart: ({ active }) =>
      `${nameOf(active.id)}을(를) 집었어요. 지금 ${positionOf(active.id)}번째예요.`,
    onDragOver: ({ active, over }) =>
      over
        ? `${nameOf(active.id)}을(를) ${positionOf(over.id)}번째 자리로 옮기는 중이에요.`
        : `${nameOf(active.id)}이(가) 목록 밖에 있어요.`,
    onDragEnd: ({ active, over }) =>
      over
        ? `${nameOf(active.id)}을(를) ${positionOf(over.id)}번째에 놓았어요.`
        : `${nameOf(active.id)}을(를) 놓았어요. 순서는 그대로예요.`,
    onDragCancel: ({ active }) => `순서 변경을 취소했어요. ${nameOf(active.id)}은(는) 제자리예요.`,
  };
}

const TimelineCard = memo(function TimelineCard({ place, selected, onSelect, handle }) {
  const ref = useRef(null);
  const meta = [place.categoryLabel, place.stayLabel].filter(Boolean).join(" · ");
  const time = place.timePending ? TIME_PENDING_LABEL : place.startTime;

  // 지도 마커로 선택이 바뀌어도 카드가 보이게 가로 스크롤을 맞춘다.
  useEffect(() => {
    if (selected) ref.current?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [selected]);

  // 카드 = [선택 버튼] + [순서 변경 손잡이]. 버튼 안에 버튼을 넣지 않으려고 나란히 둔다.
  return (
    <div
      ref={ref}
      className={[styles.card, selected && styles.cardSelected].filter(Boolean).join(" ")}
    >
      <button
        type="button"
        onMouseDown={preventMouseFocus}
        className={styles.select}
        aria-pressed={selected}
        aria-label={`${place.step}번 ${place.placeName}`}
        onClick={() => onSelect(place.uid)}
      >
        <span className={styles.cardHead}>
          <span className={styles.number} aria-hidden="true">
            {place.step}
          </span>
          {time && (
            <span
              className={[styles.time, place.timePending && styles.timePending]
                .filter(Boolean)
                .join(" ")}
            >
              {time}
            </span>
          )}
        </span>
        <span className={styles.name} title={place.placeName}>
          {place.placeName}
        </span>
        {meta && <span className={styles.meta}>{meta}</span>}
        {place.orderChanged && (
          <span className={styles.changedBadge}>순서 변경 · 기존 {place.originalStep}번째</span>
        )}
        {place.memo && <span className={styles.memo}>{place.memo}</span>}
      </button>
      {handle}
    </div>
  );
});

export const BACKTRACK_LABEL = "되돌아감";

// 카드 사이 이동 정보. 미리보기(#41)에서 되돌아가는 구간(backtrack)이면 작은 "되돌아감" 표시
function MoveInfo({ move, transport }) {
  const Icon = TRANSPORT_ICONS[transport] ?? CarIcon;
  const label = [move.durationLabel, move.distanceLabel].filter(Boolean).join(" ");
  const ariaLabel = `다음 장소까지 이동 ${label}${move.backtrack ? ", 되돌아가는 구간" : ""}`;
  return (
    <div className={styles.move} role="note" aria-label={ariaLabel}>
      <Icon size={18} />
      {move.durationLabel && <span className={styles.moveTime}>{move.durationLabel}</span>}
      {move.distanceLabel && <span className={styles.moveDist}>{move.distanceLabel}</span>}
      {move.backtrack && (
        <span className={styles.moveBacktrack} aria-hidden="true">
          {BACKTRACK_LABEL}
        </span>
      )}
    </div>
  );
}

// 정렬 항목 = 카드 li. 카드 사이 이동 정보는 항목 안(카드 뒤)에 둔다.
const SortableTimelineItem = memo(function SortableTimelineItem({
  place,
  selected,
  onSelect,
  sortable,
  disabled,
  showMove,
  transport,
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: place.uid,
    disabled: !sortable || disabled,
    attributes: { roleDescription: "순서를 바꿀 수 있는 장소" },
  });

  const handle = sortable ? (
    <button
      ref={setActivatorNodeRef}
      type="button"
      className={styles.handle}
      {...attributes}
      {...listeners}
      // 마우스로 누르거나 끈 뒤 포커스 테두리가 남지 않게 (키보드 포커스·:focus-visible 은 그대로)
      onMouseDown={preventMouseFocus}
      disabled={disabled}
      aria-label="순서 변경"
    >
      <GripIcon size={18} />
    </button>
  ) : null;

  return (
    <li
      ref={setNodeRef}
      className={[styles.item, isDragging && styles.itemDragging].filter(Boolean).join(" ")}
      style={{ transform: CSS.Translate.toString(transform), transition }}
    >
      <TimelineCard place={place} selected={selected} onSelect={onSelect} handle={handle} />
      {showMove && place.moveToNext && <MoveInfo move={place.moveToNext} transport={transport} />}
    </li>
  );
});

// 하단 가로 타임라인. 손잡이를 끌어(또는 키보드로) 같은 일차 안에서 순서를 바꾼다.
// 카드 사이 이동 정보는 moveToNext 가 있을 때만, 드래그 중에는 모두 숨긴다. 되돌아가는 구간은 "되돌아감" 표시.
// onMove(fromIndex, toIndex): 화면 안 순서만 바뀐다 (저장은 헤더 [저장] / 비교 패널 [이대로 적용]).
// disabled: 저장 중에는 순서를 바꿀 수 없다.
// 제목 옆에 그 일차 날씨(day.weather, DayWeather), 제목 줄 오른쪽에 여행 날씨 요약(weatherSummary, 선택)을
// 한 줄 말줄임으로 보인다 (전체 문장은 title).
export default function Timeline({
  day,
  transport,
  selectedUid,
  onSelect,
  onMove,
  disabled = false,
  weatherSummary = null,
}) {
  const [activeUid, setActiveUid] = useState(null);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: POINTER_ACTIVATION }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const places = day.places;
  const sortable = places.length > 1;
  const uids = useMemo(() => places.map((place) => place.uid), [places]);
  const accessibility = useMemo(
    () => ({
      announcements: createAnnouncements(places),
      screenReaderInstructions: SCREEN_READER_INSTRUCTIONS,
    }),
    [places],
  );

  const handleDragStart = useCallback(({ active }) => setActiveUid(active.id), []);
  const handleDragCancel = useCallback(() => setActiveUid(null), []);
  const handleDragEnd = useCallback(
    ({ active, over }) => {
      setActiveUid(null);
      if (!over || active.id === over.id) return;
      const from = uids.indexOf(active.id);
      const to = uids.indexOf(over.id);
      if (from !== -1 && to !== -1) onMove?.(from, to);
    },
    [uids, onMove],
  );

  return (
    <section
      className={styles.timeline}
      aria-label={`${day.dayNumber}일차 타임라인`}
      data-map-inset="bottom"
    >
      <div className={styles.titleRow}>
        <h2 className={styles.title}>{day.dayNumber}일차 타임라인</h2>
        <DayWeather weather={day.weather} />
        {day.dirty ? (
          <span className={styles.dirtyBadge}>순서 변경됨 · 저장 전</span>
        ) : (
          sortable && <span className={styles.hint}>카드를 끌어서 순서를 바꿀 수 있어요</span>
        )}
        {weatherSummary && (
          <p className={styles.weatherSummary} title={weatherSummary}>
            {weatherSummary}
          </p>
        )}
      </div>
      {places.length === 0 ? (
        <p className={styles.empty}>이 날은 일정이 없어요</p>
      ) : (
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          accessibility={accessibility}
          onDragStart={handleDragStart}
          onDragEnd={handleDragEnd}
          onDragCancel={handleDragCancel}
        >
          <SortableContext items={uids} strategy={horizontalListSortingStrategy}>
            <ol className={styles.list}>
              {places.map((place) => (
                <SortableTimelineItem
                  key={place.uid}
                  place={place}
                  selected={place.uid === selectedUid}
                  onSelect={onSelect}
                  sortable={sortable}
                  disabled={disabled}
                  showMove={activeUid === null}
                  transport={transport}
                />
              ))}
            </ol>
          </SortableContext>
        </DndContext>
      )}
    </section>
  );
}
