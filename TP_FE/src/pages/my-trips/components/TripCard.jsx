import { memo } from "react";
import { Link } from "react-router-dom";
import PinIcon from "../../../components/icons/PinIcon";
import styles from "./TripCard.module.css";

// 내 일정 목록 카드. 카드 전체가 일정 화면(/itinerary/:tripId) 링크다.
function TripCard({ card }) {
  return (
    <Link to={`/itinerary/${encodeURIComponent(card.tripId)}`} className={styles.card}>
      <h2 className={styles.title}>{card.title}</h2>
      {card.regionLabel && (
        <p className={styles.region}>
          <PinIcon size={14} />
          {card.regionLabel}
        </p>
      )}
      {card.periodLabel && <p className={styles.period}>{card.periodLabel}</p>}
      {card.updatedLabel && <p className={styles.updated}>{card.updatedLabel}</p>}
    </Link>
  );
}

export default memo(TripCard);
