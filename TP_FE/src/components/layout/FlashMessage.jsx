import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import CloseIcon from "../icons/CloseIcon";
import { preventMouseFocus } from "../../utils/preventMouseFocus";
import styles from "./FlashMessage.module.css";

export const FLASH_DURATION_MS = 5000;

// 이동할 때 넘긴 한 번짜리 안내를 화면 위에 잠깐 보인다.
//   navigate("/", { state: { flash: "탈퇴가 완료되었습니다" } })
// 받은 뒤에는 history state 를 비워 새로고침·뒤로 가기로 다시 뜨지 않게 한다.
export default function FlashMessage() {
  const location = useLocation();
  const navigate = useNavigate();
  const incoming = location.state?.flash;
  const [flash, setFlash] = useState(null);

  // 새 안내를 받으면 렌더 중에 옮겨 담는다 (React 권장: 이전 렌더 값으로 state 맞추기)
  if (typeof incoming === "string" && flash?.key !== location.key) {
    setFlash({ key: location.key, message: incoming });
  }

  useEffect(() => {
    if (typeof incoming !== "string") return;
    const { pathname, search, hash } = location;
    navigate(`${pathname}${search}${hash}`, { replace: true, state: null });
  }, [incoming, location, navigate]);

  useEffect(() => {
    if (!flash) return undefined;
    const timer = setTimeout(() => setFlash(null), FLASH_DURATION_MS);
    return () => clearTimeout(timer);
  }, [flash]);

  if (!flash) return null;
  return (
    <div className={styles.flash} role="status">
      <span>{flash.message}</span>
      <button
        type="button"
        onMouseDown={preventMouseFocus}
        className={styles.close}
        aria-label="안내 닫기"
        onClick={() => setFlash(null)}
      >
        <CloseIcon size={16} />
      </button>
    </div>
  );
}
