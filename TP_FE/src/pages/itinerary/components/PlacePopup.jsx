import ChevronUpIcon from "../../../components/icons/ChevronUpIcon";
import styles from "./PlacePopup.module.css";
import { preventMouseFocus } from "../../../utils/preventMouseFocus";

function indoorLabel(isIndoor) {
  if (isIndoor === true) return "실내";
  if (isIndoor === false) return "실외";
  return null;
}

const NEXT_STEP_HINT = "다음 단계에서 쓸 수 있어요";

// 선택한 장소 정보. 접으면 닫히고, 지도 마커 옆 이름표가 펼치기 버튼으로 바뀐다(ItineraryPage).
// 아래 [다른 장소로 바꾸기](자리만, 이슈 #39) · [일정에서 삭제](onRemove, 저장 전까지 되돌리기로 복구).
export default function PlacePopup({ place, onCollapse, onRemove, removeDisabled = false }) {
  const meta = [
    place.timeRangeLabel,
    place.stayLabel && `체류 ${place.stayLabel}`,
    indoorLabel(place.isIndoor),
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <section className={styles.popup} aria-label={`${place.placeName} 장소 정보`}>
      {place.imageUrl && (
        <img className={styles.image} src={place.imageUrl} alt={place.placeName} />
      )}
      <div className={styles.head}>
        <span className={styles.number} aria-hidden="true">
          {place.step}
        </span>
        <h2 className={styles.name} title={place.placeName}>
          {place.placeName}
        </h2>
        <button
          type="button"
          onMouseDown={preventMouseFocus}
          className={styles.collapse}
          aria-label="장소 정보 접기"
          aria-expanded="true"
          onClick={onCollapse}
        >
          <ChevronUpIcon />
        </button>
      </div>
      {meta && <p className={styles.meta}>{meta}</p>}
      {place.reason && (
        <div className={styles.reason}>
          <span className={styles.reasonLabel}>AI 추천 이유</span>
          <p className={styles.reasonText}>{place.reason}</p>
        </div>
      )}
      <div className={styles.actions}>
        <button
          type="button"
          onMouseDown={preventMouseFocus}
          className={styles.action}
          disabled
          title={NEXT_STEP_HINT}
        >
          다른 장소로 바꾸기
        </button>
        <button
          type="button"
          onMouseDown={preventMouseFocus}
          className={[styles.action, styles.danger].join(" ")}
          disabled={removeDisabled}
          onClick={() => onRemove?.(place.uid)}
        >
          일정에서 삭제
        </button>
      </div>
    </section>
  );
}
