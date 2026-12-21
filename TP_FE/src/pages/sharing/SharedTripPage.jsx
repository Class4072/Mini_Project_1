import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import Button from "../../components/Button/Button";
import ErrorBoundary, { ErrorFallback } from "../../components/ErrorBoundary/ErrorBoundary";
import PinIcon from "../../components/icons/PinIcon";
import { TRIP_STATUS } from "../../features/itinerary/itineraryLabels";
import { getRegionView } from "../../features/itinerary/regionView";
import { useSharedTrip } from "../../features/sharing/useSharedTrip";
import { useViewportSizeKey } from "../../hooks/useViewportWidth";
import ItineraryMap from "../itinerary/components/ItineraryMap";
import StatusScreen from "../itinerary/components/StatusScreen";
import ReadOnlyDayList from "./components/ReadOnlyDayList";
import styles from "./SharedTripPage.module.css";

export const CREATE_MY_TRIP_LABEL = "TP에서 나도 일정 만들기";
const DEFAULT_TITLE = "TP";

// 지도 위에 패널이 없으므로 여백은 고정값. 오른쪽은 확대·축소 버튼 자리.
const MAP_INSETS = { top: 32, right: 72, bottom: 32, left: 32 };
const getMapInsets = () => MAP_INSETS;
// 넓은 화면은 목록이 지도 오른쪽, 좁은 화면은 아래라 방향을 말하지 않는다.
export const MAP_ERROR_MESSAGE = "지도를 불러오지 못했어요. 일정 목록에서 장소를 확인해 주세요.";

// 마커 번호는 화면 순서대로. 공유 화면은 읽기 전용이라 선택·펼치기·편집이 없다.
function toStops(day) {
  return (day?.places ?? []).map((place, index) => ({
    uid: place.uid,
    step: index + 1,
    name: place.placeName,
    lat: place.latitude,
    lng: place.longitude,
    timeLabel: place.timeRangeLabel,
    nextMoveLabel: place.moveToNext?.durationLabel ?? null,
    nextMoveBacktrack: place.moveToNext?.backtrack === true,
  }));
}

function useDocumentTitle(title) {
  useEffect(() => {
    const previous = document.title;
    document.title = title;
    return () => {
      document.title = previous;
    };
  }, [title]);
}

// document.title 은 SharedTripContent 가 정한다.
// 공유 일정 화면 (C안 "한눈에 보기"): 상단 정보 + 지도(선택한 일차 동선) + 일차별 목록. 로그인 없이 연다.
function SharedTripView({ trip }) {
  const [dayIndex, setDayIndex] = useState(0);
  const viewportSizeKey = useViewportSizeKey();
  const day = trip.days[dayIndex] ?? null;
  const stops = useMemo(() => toStops(day), [day]);
  const emptyView = useMemo(() => getRegionView(trip), [trip]);
  const navigate = useNavigate();
  const meta = [trip.dateRangeLabel, trip.regionName].filter(Boolean).join(" · ");

  return (
    <div className={styles.screen}>
      <header className={styles.header}>
        <div className={styles.brand}>
          <span className={styles.logoMark}>
            <PinIcon size={18} />
          </span>
          <span className={styles.logoText}>TP</span>
        </div>
        <div className={styles.titleBlock}>
          <p className={styles.eyebrow}>공유받은 여행 일정</p>
          <h1 className={styles.title}>{trip.title}</h1>
          {meta && <p className={styles.meta}>{meta}</p>}
        </div>
        <Button className={styles.cta} onClick={() => navigate("/")}>
          {CREATE_MY_TRIP_LABEL}
        </Button>
      </header>

      <div className={styles.body}>
        <section className={styles.mapArea} aria-label="지도">
          {trip.days.length > 1 && (
            <div className={styles.dayChips} role="group" aria-label="지도에 표시할 일차">
              {trip.days.map((d, index) => (
                <button
                  key={d.scheduleId ?? d.dayNumber}
                  type="button"
                  className={styles.dayChip}
                  aria-pressed={index === dayIndex}
                  onClick={() => setDayIndex(index)}
                >
                  {d.dayNumber}일차
                </button>
              ))}
            </div>
          )}
          <div className={styles.mapFrame}>
            <ErrorBoundary
              fallback={(reset) => (
                <ErrorFallback message="지도를 표시하지 못했어요" onRetry={reset} />
              )}
            >
              <ItineraryMap
                stops={stops}
                selectedUid={null}
                expandableUid={null}
                emptyView={emptyView}
                viewKey={dayIndex}
                layoutKey={viewportSizeKey}
                panRequest={null}
                getInsets={getMapInsets}
                mapType="roadmap"
                readOnly
                errorMessage={MAP_ERROR_MESSAGE}
                centerMessage
              />
            </ErrorBoundary>
          </div>
        </section>

        <section className={styles.listArea} aria-label="일정">
          <ReadOnlyDayList days={trip.days} selectedDayIndex={dayIndex} onSelectDay={setDayIndex} />
        </section>
      </div>
    </div>
  );
}

// 일정이 COMPLETED 가 아닌 공유 링크: 만드는 중이면 다시 열어 보라고, 실패·알 수 없는 상태면 볼 일정이 없다고 안내한다.
const NOT_COMPLETED_COPY = {
  [TRIP_STATUS.GENERATING]: {
    title: "아직 일정을 만들고 있어요",
    description: "잠시 후 이 링크를 다시 열어 주세요.",
    retry: true,
  },
};
const UNAVAILABLE_COPY = {
  title: "볼 수 있는 일정이 없어요",
  description: "공유한 사람에게 일정을 다시 만들어 공유해 달라고 요청해 주세요.",
  retry: false,
};

function SharedTripContent() {
  const { token } = useParams();
  const navigate = useNavigate();
  const { status, trip, retry } = useSharedTrip(token);
  useDocumentTitle(status === "ok" && trip?.isCompleted ? `${trip.title} | TP` : DEFAULT_TITLE);
  const goHome = useCallback(() => navigate("/"), [navigate]);
  const homeButton = (
    <Button variant="secondary" onClick={goHome}>
      {CREATE_MY_TRIP_LABEL}
    </Button>
  );

  if (status === "loading")
    return <StatusScreen fluid title="공유된 일정을 불러오는 중이에요" busy />;
  if (status === "notFound") {
    return (
      <StatusScreen
        fluid
        title="공유 링크를 찾을 수 없어요"
        description="주소가 잘못되었거나 공유가 취소된 일정이에요."
      >
        {homeButton}
      </StatusScreen>
    );
  }
  if (status === "expired") {
    return (
      <StatusScreen
        fluid
        title="공유 기간이 끝난 링크예요"
        description="공유한 사람에게 새 링크를 요청해 주세요."
      >
        {homeButton}
      </StatusScreen>
    );
  }
  if (status === "error" || !trip) {
    return (
      <StatusScreen
        fluid
        title="일정을 불러오지 못했어요"
        description="네트워크 상태를 확인하고 다시 시도해 주세요."
      >
        <Button onClick={retry}>다시 시도</Button>
        {homeButton}
      </StatusScreen>
    );
  }
  if (!trip.isCompleted) {
    const copy = NOT_COMPLETED_COPY[trip.status] ?? UNAVAILABLE_COPY;
    return (
      <StatusScreen fluid title={copy.title} description={copy.description}>
        {copy.retry && <Button onClick={retry}>다시 불러오기</Button>}
        {homeButton}
      </StatusScreen>
    );
  }
  return <SharedTripView key={trip.tripId} trip={trip} />;
}

export default function SharedTripPage() {
  const { token } = useParams();
  return (
    <ErrorBoundary
      resetKeys={[token]}
      fallback={(reset) => (
        <ErrorFallback message="공유된 일정을 표시하지 못했어요" onRetry={reset} />
      )}
    >
      <SharedTripContent />
    </ErrorBoundary>
  );
}
