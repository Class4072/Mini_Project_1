import AlertIcon from "../../../components/icons/AlertIcon";
import styles from "./RouteChangeNotice.module.css";
import { preventMouseFocus } from "../../../utils/preventMouseFocus";

// 순서를 바꾼 일차에서 동선 카드 아래에 보이는 비교 패널 (시안 "동선이 바뀌었어요").
// 이번 단계는 안내와 되돌리기만. 이동 시간 비교·AI 제안은 미리보기 API(#41·#42) 뒤에 채운다.
// - onRevert: 이 일차를 원래 순서로
// - onApply: 패널만 접는다 (순서는 그대로, 저장은 헤더 [저장])
export default function RouteChangeNotice({ onRevert, onApply }) {
  return (
    <section className={styles.notice} aria-labelledby="route-change-title">
      <div className={styles.head}>
        <AlertIcon className={styles.icon} size={18} />
        <h2 id="route-change-title" className={styles.title}>
          동선이 바뀌었어요
        </h2>
      </div>
      <p className={styles.body}>저장하면 이동 시간과 거리를 다시 계산해요</p>
      <div className={styles.actions}>
        <button
          type="button"
          onMouseDown={preventMouseFocus}
          className={styles.secondary}
          onClick={onRevert}
        >
          기존 순서로 되돌리기
        </button>
        <button
          type="button"
          onMouseDown={preventMouseFocus}
          className={styles.primary}
          onClick={onApply}
        >
          이대로 적용
        </button>
      </div>
    </section>
  );
}
