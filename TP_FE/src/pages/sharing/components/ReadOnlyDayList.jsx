import styles from "./ReadOnlyDayList.module.css";

// 공유 화면(C안 "한눈에 보기")의 읽기 전용 일정 목록.
// 일차별 장소 순서·이름·시간·다음 장소까지 이동만 보여준다. 드래그 손잡이·편집 버튼은 없다.
// 화면에 tripId·scheduleId·placeId 를 그리지 않는다 (key 로만 쓴다).
export default function ReadOnlyDayList({ days, selectedDayIndex, onSelectDay }) {
  if (days.length === 0) return <p className={styles.empty}>공유된 일정에 장소가 없어요.</p>;

  return (
    <div className={styles.list}>
      {days.map((day, index) => {
        const selected = index === selectedDayIndex;
        const heading = `${day.dayNumber}일차${day.shortDateLabel ? ` · ${day.shortDateLabel}` : ""}`;
        return (
          <section
            key={day.scheduleId ?? day.dayNumber}
            className={[styles.day, selected && styles.daySelected].filter(Boolean).join(" ")}
            aria-label={heading}
          >
            <div className={styles.dayHeader}>
              <h2 className={styles.dayTitle}>{heading}</h2>
              {onSelectDay && (
                <button
                  type="button"
                  className={styles.mapButton}
                  aria-pressed={selected}
                  onClick={() => onSelectDay(index)}
                >
                  {selected ? "지도에 표시 중" : "지도에서 보기"}
                </button>
              )}
            </div>
            {day.places.length === 0 ? (
              <p className={styles.empty}>이날은 방문할 장소가 없어요.</p>
            ) : (
              <ol className={styles.places}>
                {day.places.map((place, placeIndex) => (
                  <li key={place.uid} className={styles.place}>
                    <span className={styles.step} aria-hidden="true">
                      {placeIndex + 1}
                    </span>
                    <div className={styles.body}>
                      <p className={styles.name}>{place.placeName}</p>
                      {(place.timeRangeLabel || place.categoryLabel) && (
                        <p className={styles.meta}>
                          {[place.timeRangeLabel, place.categoryLabel].filter(Boolean).join(" · ")}
                        </p>
                      )}
                      {place.reason && <p className={styles.reason}>{place.reason}</p>}
                      {place.moveToNext?.durationLabel && (
                        <p className={styles.move}>
                          다음 장소까지 {place.moveToNext.durationLabel}
                          {place.moveToNext.distanceLabel
                            ? ` · ${place.moveToNext.distanceLabel}`
                            : ""}
                        </p>
                      )}
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </section>
        );
      })}
    </div>
  );
}
