import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import ErrorBoundary, { ErrorFallback } from "../../components/ErrorBoundary/ErrorBoundary";
import GeneratingOverlay from "../../components/GeneratingOverlay/GeneratingOverlay";
import RegionMap from "../../features/map/RegionMap";
import { REGIONS } from "../../features/trip-request/tripRequestOptions";
import { useGenerateItinerary } from "../../features/trip-request/useGenerateItinerary";
import { useTripRequest } from "../../features/trip-request/useTripRequest";
import { useBeforeUnload } from "../../hooks/useBeforeUnload";
import RegionStep from "./components/RegionStep";
import TripQuestionFlow from "./components/TripQuestionFlow";
import styles from "./MainPage.module.css";

const MAP_REGIONS = REGIONS.map((region) => ({ code: region.value, name: region.label }));

export default function MainPage() {
  const trip = useTripRequest();
  const navigate = useNavigate();
  const handleSuccess = useCallback(
    (itineraryId) => navigate(`/itinerary/${encodeURIComponent(itineraryId)}`),
    [navigate],
  );
  const generate = useGenerateItinerary({ onSuccess: handleSuccess });
  const isSubmitting = generate.status === "submitting";
  // 생성 중에 새로고침·탭 닫기를 하면 브라우저 확인 창을 띄운다.
  useBeforeUnload(isSubmitting);

  // 취소하면 덮개가 사라진 뒤 [일정 만들기] 버튼으로 포커스를 돌린다.
  const submitButtonRef = useRef(null);
  const restoreFocusRef = useRef(false);
  const handleCancel = () => {
    restoreFocusRef.current = true;
    generate.cancel();
  };
  useEffect(() => {
    if (isSubmitting || !restoreFocusRef.current) return;
    restoreFocusRef.current = false;
    submitButtonRef.current?.focus();
  }, [isSubmitting]);

  // 오류 문구는 제출한 답 그대로일 때만 보여준다. (답을 바꾸면 state 가 바뀌어 사라짐)
  const [submittedState, setSubmittedState] = useState(null);
  const submitError =
    generate.status === "error" && submittedState === trip.state ? generate.errorMessage : null;

  const handleSubmit = (requestBody) => {
    setSubmittedState(trip.state);
    generate.submit(requestBody);
  };

  return (
    <main className={styles.section}>
      {/* 생성 중에는 질문 패널과 지도를 함께 덮고(GeneratingOverlay) 덮인 영역은 inert 로 막는다. 헤더는 덮지 않는다. */}
      <div className={styles.workspace}>
        <div className={styles.grid} inert={isSubmitting}>
          <div className={styles.panel}>
            {trip.state.currentStep === "region" ? (
              <RegionStep regionCode={trip.state.regionCode} onSelect={trip.actions.selectRegion} />
            ) : (
              <TripQuestionFlow
                trip={trip}
                onSubmit={handleSubmit}
                isSubmitting={isSubmitting}
                submitError={submitError}
                submitButtonRef={submitButtonRef}
              />
            )}
          </div>
          <div className={styles.map}>
            {/* 지도 렌더링 오류는 지도 자리에만 가둔다. 왼쪽 질문 패널은 계속 쓸 수 있다. */}
            <ErrorBoundary
              fallback={(reset) => (
                <ErrorFallback
                  message="지도를 표시하지 못했어요"
                  onRetry={reset}
                  className={styles.mapFallback}
                />
              )}
            >
              <RegionMap
                regions={MAP_REGIONS}
                selectedRegionCode={trip.state.regionCode}
                onSelectRegion={trip.actions.selectRegion}
              />
            </ErrorBoundary>
          </div>
        </div>
        <GeneratingOverlay open={isSubmitting} onCancel={handleCancel} />
      </div>
    </main>
  );
}
