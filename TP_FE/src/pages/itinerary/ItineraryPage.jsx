import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import Button from "../../components/Button/Button";
import ErrorBoundary, { ErrorFallback } from "../../components/ErrorBoundary/ErrorBoundary";
import { TRIP_STATUS } from "../../features/itinerary/itineraryLabels";
import { getRegionView } from "../../features/itinerary/regionView";
import { useDescriptionRefresh } from "../../features/itinerary/useDescriptionRefresh";
import { useItineraryDraft } from "../../features/itinerary/useItineraryDraft";
import { useSchedulePreview } from "../../features/itinerary/useSchedulePreview";
import { useScheduleSave } from "../../features/itinerary/useScheduleSave";
import {
  canOptimize,
  OPTIMIZE_STATUS,
  useScheduleOptimize,
} from "../../features/itinerary/useScheduleOptimize";
import { useBeforeUnload } from "../../hooks/useBeforeUnload";
import { useTrip } from "../../features/itinerary/useTrip";
import ItineraryHeader from "./components/ItineraryHeader";
import ItineraryMap from "./components/ItineraryMap";
import MapControls from "./components/MapControls";
import OptimizePanel from "./components/OptimizePanel";
import PlacePopup from "./components/PlacePopup";
import RouteChangeNotice from "./components/RouteChangeNotice";
import RouteSummaryCard from "./components/RouteSummaryCard";
import SaveStatus from "./components/SaveStatus";
import StatusScreen from "./components/StatusScreen";
import { useViewportSizeKey, useViewportWidth } from "../../hooks/useViewportWidth";
import { COMPACT_HEADER_WIDTH, measureMapInsets, shouldStartPopupCollapsed } from "./mapInsets";
import Timeline from "./components/Timeline";
import styles from "./ItineraryPage.module.css";

const EMPTY_DAY = { dayNumber: 1, places: [] };

function firstUid(day) {
  return day?.places[0]?.uid ?? null;
}

function toStops(day) {
  return day.places.map((place) => ({
    uid: place.uid,
    step: place.step, // 마커 번호: 순서를 바꾸면 새 순서
    name: place.placeName,
    lat: place.latitude,
    lng: place.longitude,
    timeLabel: place.timeRangeLabel,
    nextMoveLabel: place.moveToNext?.durationLabel ?? null, // 없으면(null) 칩을 그리지 않는다
    nextMoveBacktrack: place.moveToNext?.backtrack === true, // 되돌아가는 구간 칩은 경고 스타일
  }));
}

// 일정이 정상(COMPLETED)일 때의 화면: 지도 전체 + 플로팅 패널 (디자인 2차 수정안 편집 화면 B안)
function ItineraryView({ trip }) {
  // 편집(순서 변경·삭제): 저장 전까지 화면 안에서만 바뀐다. days 는 편집이 반영된 화면용 일정.
  const {
    days,
    baseDays,
    hasChanges,
    changedFromInitial,
    movePlace,
    removePlace,
    applyOrder,
    revertDay,
    restoreInitial,
    applySaved,
    applyPreview,
    applyRefreshed,
  } = useItineraryDraft(trip.days);
  // 미리보기(#41): 순서가 바뀐 일차의 시각·이동 정보를 다시 계산해 days 에 반영한다.
  // 상태(loading·error)는 비교 패널에 보인다
  const preview = useSchedulePreview({ days, onPreviewed: applyPreview });
  // 동선 최적화(#42, 결정 0030): 결과 순서를 바로 draft 에 적용하고 패널을 닫는다 → 미리보기·비교 패널로 이어진다.
  // 저장하지 않는다. AI 이동 합계는 보이지 않고 비교는 미리보기 수치로만 한다.
  const [optimizeOpen, setOptimizeOpen] = useState(false);
  const handleOptimized = useCallback(
    (index, order) => {
      applyOrder(index, order);
      setOptimizeOpen(false);
    },
    [applyOrder],
  );
  const optimize = useScheduleOptimize({ days, onOptimized: handleOptimized });
  const viewTrip = useMemo(() => ({ ...trip, days }), [trip, days]);
  const [dayIndex, setDayIndex] = useState(0);
  // 선택은 uid 로 한다. 순서를 바꿔도 같은 장소가 계속 선택돼 있다.
  const [selectedUid, setSelectedUid] = useState(() => firstUid(trip.days[0]));
  const [infoOpen, setInfoOpen] = useState(true);
  // 장소 팝업: 'auto' 면 창 폭에 따라 정한다(좁으면 접힌 상태 = 마커 옆 펼치기 버튼).
  // 사용자가 직접 열고 접으면 'open' / 'closed'. 일차를 바꾸면 다시 'auto'.
  const [popupMode, setPopupMode] = useState("auto");
  const [mapType, setMapType] = useState("roadmap");
  const screenRef = useRef(null);
  const viewportWidth = useViewportWidth();
  const viewportSizeKey = useViewportSizeKey();
  // 사용자가 카드·마커·펼치기 버튼으로 장소를 고른 요청. 같은 장소를 다시 골라도 새 요청이다.
  const [panRequest, setPanRequest] = useState(null);
  const popupOpen =
    popupMode === "auto" ? !shouldStartPopupCollapsed(viewportWidth) : popupMode === "open";
  const getInsets = useCallback(() => measureMapInsets(screenRef.current), []);

  // 저장 성공 → 그 일차 교체(applySaved) + 재조회 대기 등록(refresh.track). track 은 아래 훅이라 ref 로 부른다
  const trackRefreshRef = useRef(null);
  const handleSaved = useCallback(
    (index, savedDay) => {
      applySaved(index, savedDay);
      trackRefreshRef.current?.(index, savedDay);
    },
    [applySaved],
  );
  const saveState = useScheduleSave({ days, applySaved: handleSaved });
  const { saving } = saveState;
  // 저장 뒤 AI 가 비동기로 다시 쓰는 추천 이유·동선 설명을 재조회로 받는다 (#68, 결정 0035)
  const refresh = useDescriptionRefresh({
    tripId: trip.tripId,
    baseDays,
    saving,
    applyRefreshed,
  });
  useEffect(() => {
    trackRefreshRef.current = refresh.track;
  });
  const refreshStatus = refresh.status[dayIndex] ?? null;
  useBeforeUnload(hasChanges);

  const day = days[dayIndex] ?? EMPTY_DAY;
  const optimizing = optimize.status[dayIndex] === OPTIMIZE_STATUS.LOADING;
  const optimizeResult = optimize.results[dayIndex] ?? null; // 지금 순서가 결과 순서일 때만 있다
  const optimizedApplied = optimizeResult?.changed === true;
  // 저장 중·최적화 중에는 드래그·삭제를 막는다. 최적화 중에는 저장·적용도 막는다(optimizing 전달),
  // 저장 중에는 최적화 시작을 막는다(OptimizePanel disabled·RouteSummaryCard restoreDisabled) — 결정 0030 8항
  const editLocked = saving || optimizing;
  const selectedPlace = day.places.find((place) => place.uid === selectedUid) ?? null;
  const showPopup = popupOpen && selectedPlace !== null;
  const anyOpen = infoOpen || showPopup;

  const stops = useMemo(() => toStops(day), [day]);
  const emptyView = useMemo(() => getRegionView(trip), [trip]);

  const { cancel: cancelOptimize } = optimize;
  const closeOptimize = useCallback(() => {
    cancelOptimize(dayIndex);
    setOptimizeOpen(false);
  }, [cancelOptimize, dayIndex]);

  const handleSelectDay = useCallback(
    (index) => {
      if (index !== dayIndex) closeOptimize(); // 일차를 바꾸면 최적화 패널을 닫고 요청을 취소
      setDayIndex(index);
      setSelectedUid(firstUid(days[index]));
      setPopupMode("auto");
    },
    [days, dayIndex, closeOptimize],
  );

  // 타임라인 카드와 지도 마커가 같은 선택 상태를 쓴다.
  const handleSelectPlace = useCallback((uid) => {
    setSelectedUid(uid);
    setPopupMode("open");
    setPanRequest((prev) => ({ uid, id: (prev?.id ?? 0) + 1 }));
  }, []);

  const handleMovePlace = useCallback(
    (fromIndex, toIndex) => movePlace(dayIndex, fromIndex, toIndex),
    [dayIndex, movePlace],
  );

  // 삭제: 그 장소가 선택돼 있었으면 다음 장소(없으면 이전 장소)를 고른다.
  const handleRemovePlace = useCallback(
    (uid) => {
      const index = day.places.findIndex((place) => place.uid === uid);
      if (index === -1) return;
      const next = day.places[index + 1] ?? day.places[index - 1] ?? null;
      removePlace(dayIndex, uid);
      setSelectedUid((prev) => (prev === uid ? (next?.uid ?? null) : prev));
    },
    [day, dayIndex, removePlace],
  );

  const handleToggleOptimize = () => {
    if (optimizeOpen) closeOptimize();
    else setOptimizeOpen(true);
  };

  const handleSaveAll = () =>
    saveState.save(days.map((d, index) => (d.dirty ? index : -1)).filter((i) => i >= 0));

  const handleToggleAll = () => {
    setInfoOpen(!anyOpen);
    setPopupMode(anyOpen ? "closed" : "open");
  };

  return (
    <main ref={screenRef} className={styles.screen}>
      <ErrorBoundary
        fallback={(reset) => (
          <ErrorFallback
            message="지도를 표시하지 못했어요"
            onRetry={reset}
            className={styles.mapFallback}
          />
        )}
      >
        <ItineraryMap
          stops={stops}
          selectedUid={selectedUid}
          expandableUid={selectedPlace && !showPopup ? selectedUid : null}
          emptyView={emptyView}
          viewKey={dayIndex}
          layoutKey={viewportSizeKey}
          panRequest={panRequest}
          getInsets={getInsets}
          mapType={mapType}
          onMarkerClick={handleSelectPlace}
          onExpand={handleSelectPlace}
        />
      </ErrorBoundary>

      <ItineraryHeader
        trip={viewTrip}
        selectedDayIndex={dayIndex}
        onSelectDay={handleSelectDay}
        compact={viewportWidth < COMPACT_HEADER_WIDTH}
        canSave={hasChanges}
        saving={saving}
        optimizing={optimizing}
        onSave={handleSaveAll}
      />
      <SaveStatus
        savedCount={saveState.savedCount}
        error={saveState.error}
        onDismissError={saveState.clearError}
      />

      <div className={styles.leftPanels} data-map-inset="left">
        <div className={styles.routeColumn}>
          <RouteSummaryCard
            day={day}
            open={infoOpen}
            onToggle={() => setInfoOpen((v) => !v)}
            canRestoreInitial={changedFromInitial[dayIndex] === true}
            restoreDisabled={saving}
            onRestoreInitial={() => restoreInitial(dayIndex)}
            canOptimize={canOptimize(day)}
            optimizing={optimizing}
            optimizeExpanded={optimizeOpen}
            onOptimize={handleToggleOptimize}
            refreshStatus={refreshStatus}
          />
          {optimizeOpen && (
            <OptimizePanel
              key={dayIndex}
              day={day}
              status={optimize.status[dayIndex]}
              error={optimize.errors[dayIndex] ?? null}
              result={optimizeResult}
              disabled={saving || !canOptimize(day)}
              onRun={(fixedUids) => optimize.run(dayIndex, fixedUids)}
              onClose={closeOptimize}
            />
          )}
          {day.dirty && (
            <RouteChangeNotice
              saving={saving}
              optimizing={optimizing}
              restoresInitial={day.restoresInitial === true}
              status={preview.status[dayIndex]}
              before={baseDays[dayIndex] ?? null}
              after={day.previewed ? day : null}
              onRetry={() => preview.retry(dayIndex)}
              onRevert={() => revertDay(dayIndex)}
              onApply={() => saveState.save([dayIndex])}
              suggestion={optimizedApplied ? optimizeResult.suggestion : null}
              onUndoOptimize={
                optimizedApplied
                  ? () => applyOrder(dayIndex, optimizeResult.previousOrder)
                  : undefined
              }
            />
          )}
        </div>
        {showPopup && (
          <PlacePopup
            place={selectedPlace}
            onCollapse={() => setPopupMode("closed")}
            onRemove={handleRemovePlace}
            removeDisabled={editLocked}
            refreshStatus={refreshStatus}
          />
        )}
      </div>

      <MapControls
        mapType={mapType}
        onChangeMapType={setMapType}
        anyOpen={anyOpen}
        onToggleAll={handleToggleAll}
      />

      <Timeline
        day={day}
        transport={trip.transport}
        weatherSummary={trip.weatherSummary}
        selectedUid={selectedUid}
        onSelect={handleSelectPlace}
        onMove={handleMovePlace}
        disabled={editLocked}
      />
    </main>
  );
}

const NOT_COMPLETED_COPY = {
  [TRIP_STATUS.GENERATING]: {
    title: "아직 일정을 만들고 있어요",
    description: "잠시 후 다시 열어 주세요.",
  },
  [TRIP_STATUS.FAILED]: {
    title: "일정을 만들지 못했어요",
    description: "처음 화면에서 조건을 골라 다시 만들어 주세요.",
  },
};
const UNKNOWN_STATUS_COPY = {
  title: "일정을 보여줄 수 없어요",
  description: "처음 화면에서 다시 만들어 주세요.",
};

function ItineraryContent() {
  const { itineraryId } = useParams();
  const navigate = useNavigate();
  const { status, trip, retry } = useTrip(itineraryId);
  const goHome = () => navigate("/");
  const homeButton = (
    <Button variant="secondary" onClick={goHome}>
      처음으로
    </Button>
  );

  if (status === "loading") return <StatusScreen title="일정을 불러오는 중이에요" busy />;
  if (status === "notFound") {
    return (
      <StatusScreen
        title="일정을 찾을 수 없어요"
        description="주소가 잘못되었거나 삭제된 일정이에요."
      >
        {homeButton}
      </StatusScreen>
    );
  }
  if (status === "forbidden") {
    // 다시 시도해도 같은 결과라 [다시 시도] 는 두지 않는다 (PR #87 소유권 검사)
    return (
      <StatusScreen
        title="이 일정을 볼 권한이 없어요"
        description="다른 브라우저나 기기에서 만든 일정은 열 수 없어요."
      >
        <Button onClick={goHome}>TP에서 나도 일정 만들기</Button>
      </StatusScreen>
    );
  }
  if (status === "error") {
    return (
      <StatusScreen
        title="일정을 불러오지 못했어요"
        description="네트워크 상태를 확인하고 다시 시도해 주세요."
      >
        <Button onClick={retry}>다시 시도</Button>
        {homeButton}
      </StatusScreen>
    );
  }
  if (!trip.isCompleted) {
    const copy = NOT_COMPLETED_COPY[trip.status] ?? UNKNOWN_STATUS_COPY;
    return (
      <StatusScreen title={copy.title} description={copy.description}>
        {homeButton}
      </StatusScreen>
    );
  }
  // 다른 일정으로 이동하면 선택·접힘 상태를 새로 시작한다.
  return <ItineraryView key={trip.tripId} trip={trip} />;
}

// 앱 헤더·푸터 없이 지도 전체를 쓰는 화면이라 AppLayout 밖에 두고 자체 Error Boundary 를 둔다.
export default function ItineraryPage() {
  const { itineraryId } = useParams();
  return (
    <ErrorBoundary
      resetKeys={[itineraryId]}
      fallback={(reset) => (
        <ErrorFallback
          message="일정 화면을 표시하지 못했어요"
          onRetry={reset}
          className={styles.pageFallback}
        />
      )}
    >
      <ItineraryContent />
    </ErrorBoundary>
  );
}
