import { useCallback, useEffect, useRef, useState } from "react";
import MinusIcon from "../../../components/icons/MinusIcon";
import PlusIcon from "../../../components/icons/PlusIcon";
import { createMap, loadMapSdk } from "../../../features/map/mapProvider";
import styles from "./ItineraryMap.module.css";
import { preventMouseFocus } from "../../../utils/preventMouseFocus";

// 일정 동선 지도. 카카오 SDK 는 mapProvider 를 통해서만 쓴다.
// 지도를 자동으로 움직이는 경우는 아래뿐이다. 그 밖(리렌더·패널 접기/펼치기·드래그 뒤)에는 움직이지 않는다.
// - 범위 맞춤(fitRoute / 장소 없으면 emptyView): 최초 로드, 일차 전환(viewKey),
//   실제로 창 크기가 바뀐 경우(layoutKey) 중 사용자가 지도를 직접 움직이지 않았을 때
// - 선택 마커 보이게 하기(panIntoView): 사용자가 카드·마커·펼치기 버튼으로 고를 때마다(panRequest)
// - getInsets(): 지도 위 패널이 가리는 여백(실측)
// 순서 변경(편집)으로 stops 가 바뀌면 마커 번호·선만 다시 그리고 범위는 그대로 둔다 (결정 0017).
//
// 화면은 장소를 uid 로 고르고, mapProvider 는 화면에 보이는 번호(step)로 마커를 다룬다.
// 여기서 uid ↔ step 을 바꿔 준다. stops: [{ uid, step, name, lat, lng, timeLabel, nextMoveLabel, nextMoveBacktrack }]
// readOnly: 마커를 누를 수 없는 표시용으로 그린다(공유 화면). errorMessage: 지도를 못 불렀을 때 문구(화면 배치에 맞게).
// centerMessage: 불러오는 중·실패 문구를 지도 한가운데에 둔다(공유 화면). 기본은 아래 타임라인 패널을 피해 위쪽에 둔다.
const DEFAULT_ERROR_MESSAGE = "지도를 불러오지 못했어요. 아래 타임라인에서 일정을 확인해 주세요.";

export default function ItineraryMap({
  stops,
  selectedUid,
  expandableUid,
  emptyView,
  viewKey,
  layoutKey,
  panRequest,
  getInsets,
  mapType,
  onMarkerClick,
  onExpand,
  readOnly = false,
  errorMessage = DEFAULT_ERROR_MESSAGE,
  centerMessage = false,
}) {
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const [status, setStatus] = useState("loading"); // 'loading' | 'ready' | 'error'
  const messageClass = centerMessage ? `${styles.message} ${styles.messageCenter}` : styles.message;

  // 마커 클릭 콜백을 순서가 바뀌어도 같은 함수로 두려고 최신 stops 를 ref 로 본다.
  const stopsRef = useRef(stops);
  useEffect(() => {
    stopsRef.current = stops; // 아래 effect 들보다 먼저 실행되도록 맨 앞에 둔다
  }, [stops]);
  const stepOf = (uid) => stops.find((stop) => stop.uid === uid)?.step ?? null;
  const selectedStep = stepOf(selectedUid);
  const expandableStep = stepOf(expandableUid);
  const handleMarkerClick = useCallback(
    (step) => {
      const uid = stopsRef.current.find((stop) => stop.step === step)?.uid;
      if (uid !== undefined) onMarkerClick?.(uid);
    },
    [onMarkerClick],
  );
  const handleExpand = useCallback(
    (step) => {
      const uid = stopsRef.current.find((stop) => stop.step === step)?.uid;
      if (uid !== undefined) onExpand?.(uid);
    },
    [onExpand],
  );

  useEffect(() => {
    let cancelled = false;
    loadMapSdk()
      .then(() => {
        if (cancelled) return;
        mapRef.current = createMap(containerRef.current, { ...emptyView, zoomControl: false });
        setStatus("ready");
      })
      .catch(() => {
        if (!cancelled) setStatus("error");
      });
    return () => {
      cancelled = true;
      mapRef.current?.destroy();
      mapRef.current = null;
    };
    // 지도는 처음 한 번만 만든다. 이후 범위 이동은 아래 effect 에서 한다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (status !== "ready") return;
    if (stops.length === 0) {
      mapRef.current.clearRoute();
      return;
    }
    mapRef.current.setRoute({
      stops,
      selectedStep,
      expandableStep,
      onMarkerClick: handleMarkerClick,
      onExpand: handleExpand,
      readOnly,
    });
  }, [status, stops, selectedStep, expandableStep, handleMarkerClick, handleExpand, readOnly]);

  const frameDay = () => {
    if (stops.length === 0) mapRef.current.setView(emptyView);
    else mapRef.current.fitRoute(getInsets());
  };

  // 최초 로드·일차 전환: 범위 맞춤
  useEffect(() => {
    if (status === "ready") frameDay();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, viewKey]);

  // 실제로 창 크기가 바뀐 경우: 지도 크기를 다시 잡고, 사용자가 지도를 움직이지 않았을 때만 범위를 다시 맞춘다
  const lastLayoutKey = useRef(layoutKey);
  useEffect(() => {
    if (status !== "ready" || lastLayoutKey.current === layoutKey) return;
    lastLayoutKey.current = layoutKey;
    mapRef.current.relayout();
    if (!mapRef.current.hasUserMoved()) frameDay();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, layoutKey]);

  // 사용자가 장소를 고를 때마다: 그 마커가 패널에 가려지면 지도를 옮긴다 (드래그한 뒤에도 동작)
  // 요청(panRequest)이 새로 왔을 때만. 순서만 바뀐 경우에는 옮기지 않는다.
  useEffect(() => {
    if (status !== "ready" || !panRequest) return;
    const step = stopsRef.current.find((stop) => stop.uid === panRequest.uid)?.step;
    if (step === undefined) return;
    mapRef.current.panIntoView(step, getInsets());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, panRequest]);

  useEffect(() => {
    if (status === "ready") mapRef.current.setMapType(mapType);
  }, [status, mapType]);

  return (
    <div className={styles.map}>
      <div ref={containerRef} className={styles.canvas} />
      {status === "loading" && <p className={messageClass}>지도를 불러오는 중이에요</p>}
      {status === "error" && <p className={messageClass}>{errorMessage}</p>}
      {status === "ready" && (
        <div className={styles.zoom} data-map-inset="right">
          <button
            type="button"
            onMouseDown={preventMouseFocus}
            aria-label="확대"
            onClick={() => mapRef.current?.zoomIn()}
          >
            <PlusIcon size={18} />
          </button>
          <button
            type="button"
            onMouseDown={preventMouseFocus}
            aria-label="축소"
            onClick={() => mapRef.current?.zoomOut()}
          >
            <MinusIcon size={18} />
          </button>
        </div>
      )}
    </div>
  );
}
