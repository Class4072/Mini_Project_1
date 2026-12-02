import { useEffect, useRef, useState } from "react";
import MinusIcon from "../../../components/icons/MinusIcon";
import PlusIcon from "../../../components/icons/PlusIcon";
import { createMap, loadMapSdk } from "../../../features/map/mapProvider";
import styles from "./ItineraryMap.module.css";

// fitRoute 여백: 지도 위에 떠 있는 헤더·동선 카드·오른쪽 버튼·하단 타임라인을 피한다.
const ROUTE_PADDING = { top: 120, right: 160, bottom: 290, left: 400 };

// 일정 동선 지도. 카카오 SDK 는 mapProvider 를 통해서만 쓴다.
// - stops 가 있으면 동선을 그리고, viewKey(일차)가 바뀔 때 범위를 맞춘다
// - stops 가 비면 동선을 지우고 emptyView(지역 중심)로 옮긴다
export default function ItineraryMap({
  stops,
  selectedStep,
  expandableStep,
  emptyView,
  viewKey,
  mapType,
  onMarkerClick,
  onExpand,
}) {
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const [status, setStatus] = useState("loading"); // 'loading' | 'ready' | 'error'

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
    mapRef.current.setRoute({ stops, selectedStep, expandableStep, onMarkerClick, onExpand });
  }, [status, stops, selectedStep, expandableStep, onMarkerClick, onExpand]);

  // 일차가 바뀔 때만 범위를 맞춘다. (선택만 바뀔 때는 지도를 움직이지 않는다)
  useEffect(() => {
    if (status !== "ready") return;
    if (stops.length === 0) mapRef.current.setView(emptyView);
    else mapRef.current.fitRoute(ROUTE_PADDING);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, viewKey]);

  useEffect(() => {
    if (status === "ready") mapRef.current.setMapType(mapType);
  }, [status, mapType]);

  return (
    <div className={styles.map}>
      <div ref={containerRef} className={styles.canvas} />
      {status === "loading" && <p className={styles.message}>지도를 불러오는 중이에요</p>}
      {status === "error" && (
        <p className={styles.message}>
          지도를 불러오지 못했어요. 아래 타임라인에서 일정을 확인해 주세요.
        </p>
      )}
      {status === "ready" && (
        <div className={styles.zoom}>
          <button type="button" aria-label="확대" onClick={() => mapRef.current?.zoomIn()}>
            <PlusIcon size={18} />
          </button>
          <button type="button" aria-label="축소" onClick={() => mapRef.current?.zoomOut()}>
            <MinusIcon size={18} />
          </button>
        </div>
      )}
    </div>
  );
}
