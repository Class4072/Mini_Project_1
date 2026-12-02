import { Fragment, memo, useEffect, useRef } from "react";
import BusIcon from "../../../components/icons/BusIcon";
import CarIcon from "../../../components/icons/CarIcon";
import WalkIcon from "../../../components/icons/WalkIcon";
import styles from "./Timeline.module.css";

const TRANSPORT_ICONS = { CAR: CarIcon, PUBLIC_TRANSIT: BusIcon, WALK: WalkIcon };

function preventMouseFocus(event) {
  event.preventDefault();
}

const TimelineCard = memo(function TimelineCard({ place, selected, onSelect }) {
  const ref = useRef(null);
  const meta = [place.categoryLabel, place.stayLabel].filter(Boolean).join(" · ");

  // 지도 마커로 선택이 바뀌어도 카드가 보이게 가로 스크롤을 맞춘다.
  useEffect(() => {
    if (selected) ref.current?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [selected]);

  return (
    <button
      ref={ref}
      type="button"
      className={[styles.card, selected && styles.cardSelected].filter(Boolean).join(" ")}
      aria-pressed={selected}
      aria-label={`${place.step}번 ${place.placeName}`}
      onClick={() => onSelect(place.step)}
      // 마우스 클릭으로는 포커스를 옮기지 않는다 (선택 테두리 밖에 포커스 테두리가 겹쳐 보이지 않게).
      // 키보드(Tab)로 들어온 포커스는 그대로이고 :focus-visible 테두리를 보인다.
      onMouseDown={preventMouseFocus}
    >
      <span className={styles.cardHead}>
        <span className={styles.number} aria-hidden="true">
          {place.step}
        </span>
        {place.startTime && <span className={styles.time}>{place.startTime}</span>}
      </span>
      <span className={styles.name}>{place.placeName}</span>
      {meta && <span className={styles.meta}>{meta}</span>}
      {place.memo && <span className={styles.memo}>{place.memo}</span>}
    </button>
  );
});

function MoveInfo({ move, transport }) {
  const Icon = TRANSPORT_ICONS[transport] ?? CarIcon;
  const label = [move.durationLabel, move.distanceLabel].filter(Boolean).join(" ");
  return (
    <li className={styles.move} aria-label={`다음 장소까지 이동 ${label}`}>
      <Icon size={18} />
      {move.durationLabel && <span className={styles.moveTime}>{move.durationLabel}</span>}
      {move.distanceLabel && <span className={styles.moveDist}>{move.distanceLabel}</span>}
    </li>
  );
}

// 하단 가로 타임라인. 카드 사이 이동 정보는 BE 가정 필드(moveToNext)가 있을 때만 그린다.
export default function Timeline({ day, transport, selectedStep, onSelect }) {
  return (
    <section
      className={styles.timeline}
      aria-label={`${day.dayNumber}일차 타임라인`}
      data-map-inset="bottom"
    >
      <h2 className={styles.title}>{day.dayNumber}일차 타임라인</h2>
      {day.places.length === 0 ? (
        <p className={styles.empty}>이 날은 일정이 없어요</p>
      ) : (
        <ol className={styles.list}>
          {day.places.map((place) => (
            <Fragment key={place.step}>
              <li className={styles.item}>
                <TimelineCard
                  place={place}
                  selected={place.step === selectedStep}
                  onSelect={onSelect}
                />
              </li>
              {place.moveToNext && <MoveInfo move={place.moveToNext} transport={transport} />}
            </Fragment>
          ))}
        </ol>
      )}
    </section>
  );
}
