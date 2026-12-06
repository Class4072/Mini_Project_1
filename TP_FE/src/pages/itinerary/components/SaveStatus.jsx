import { useEffect, useState } from "react";
import CloseIcon from "../../../components/icons/CloseIcon";
import styles from "./SaveStatus.module.css";
import { preventMouseFocus } from "../../../utils/preventMouseFocus";

export const SAVED_MESSAGE_MS = 3000;

// 헤더 아래 저장 결과 안내.
// - 성공: "저장했어요" 를 몇 초 보여주고 사라진다 (savedCount 가 바뀔 때마다, aria-live)
// - 실패: error 문구를 닫을 때까지 보여준다 (role="alert")
export default function SaveStatus({ savedCount, error, onDismissError }) {
  const [shownCount, setShownCount] = useState(savedCount);
  const showSaved = savedCount > 0 && shownCount !== savedCount && !error;

  useEffect(() => {
    if (savedCount === 0) return undefined;
    const timer = setTimeout(() => setShownCount(savedCount), SAVED_MESSAGE_MS);
    return () => clearTimeout(timer);
  }, [savedCount]);

  return (
    <div className={styles.wrap}>
      <p className={styles.live} aria-live="polite" role="status">
        {showSaved && <span className={styles.saved}>저장했어요</span>}
      </p>
      {error && (
        <div className={styles.error} role="alert">
          <span>{error}</span>
          <button
            type="button"
            onMouseDown={preventMouseFocus}
            className={styles.close}
            aria-label="저장 오류 닫기"
            onClick={onDismissError}
          >
            <CloseIcon size={14} />
          </button>
        </div>
      )}
    </div>
  );
}
