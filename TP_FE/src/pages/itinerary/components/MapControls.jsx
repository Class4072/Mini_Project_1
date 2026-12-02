import LayersIcon from "../../../components/icons/LayersIcon";
import styles from "./MapControls.module.css";
import { preventMouseFocus } from "../../../utils/preventMouseFocus";

const MAP_TYPES = [
  { value: "roadmap", label: "지도" },
  { value: "skyview", label: "스카이뷰" },
];

// 오른쪽 위: 지도/스카이뷰 전환, 정보 모두 접기/펼치기
export default function MapControls({ mapType, onChangeMapType, anyOpen, onToggleAll }) {
  return (
    <div className={styles.controls} data-map-inset="top">
      <div className={styles.segment} role="group" aria-label="지도 종류">
        {MAP_TYPES.map(({ value, label }) => (
          <button
            key={value}
            type="button"
            onMouseDown={preventMouseFocus}
            aria-pressed={mapType === value}
            className={[styles.segmentButton, mapType === value && styles.segmentSelected]
              .filter(Boolean)
              .join(" ")}
            onClick={() => onChangeMapType(value)}
          >
            {label}
          </button>
        ))}
      </div>
      <button
        type="button"
        onMouseDown={preventMouseFocus}
        className={styles.toggleAll}
        onClick={onToggleAll}
      >
        <LayersIcon />
        {anyOpen ? "정보 모두 접기" : "정보 모두 펼치기"}
      </button>
    </div>
  );
}
