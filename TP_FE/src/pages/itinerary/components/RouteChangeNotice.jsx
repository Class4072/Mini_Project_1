import AlertIcon from "../../../components/icons/AlertIcon";
import styles from "./RouteChangeNotice.module.css";
import { preventMouseFocus } from "../../../utils/preventMouseFocus";

// 순서를 바꾼 일차에서 동선 카드 아래에 보이는 비교 패널 (시안 "동선이 바뀌었어요").
// 이동 시간 비교·AI 제안은 미리보기 API(#41·#42) 뒤에 채운다.
// - onRevert: 이 일차를 마지막으로 저장된 순서로
// - onApply: 이 일차만 바로 저장 (성공하면 저장된 순서가 새 "기존" 이 되고 패널이 사라진다)
// - saving: 저장 중에는 두 버튼 모두 비활성
// - restoresInitial: 처음 일정과 똑같이 되돌린 경우 (이동 정보가 정확해서 다시 계산할 필요 없음)
export default function RouteChangeNotice({
  onRevert,
  onApply,
  saving = false,
  restoresInitial = false,
}) {
  return (
    <section className={styles.notice} aria-labelledby="route-change-title">
      <div className={styles.head}>
        <AlertIcon className={styles.icon} size={18} />
        <h2 id="route-change-title" className={styles.title}>
          동선이 바뀌었어요
        </h2>
      </div>
      <p className={styles.body}>
        {restoresInitial
          ? "처음 일정으로 돌아왔어요. 저장하면 확정돼요"
          : "저장하면 이동 시간과 거리를 다시 계산해요"}
      </p>
      <div className={styles.actions}>
        <button
          type="button"
          onMouseDown={preventMouseFocus}
          className={styles.secondary}
          disabled={saving}
          onClick={onRevert}
        >
          기존 순서로 되돌리기
        </button>
        <button
          type="button"
          onMouseDown={preventMouseFocus}
          className={styles.primary}
          disabled={saving}
          onClick={onApply}
        >
          {saving ? "저장 중…" : "이대로 적용"}
        </button>
      </div>
    </section>
  );
}
