import { useCallback, useEffect, useId, useRef } from "react";
import CloseIcon from "../../components/icons/CloseIcon";
import { preventMouseFocus } from "../../utils/preventMouseFocus";
import { AUTH_PROVIDERS } from "./authPaths";
import styles from "./LoginProviderPopup.module.css";

// 헤더 [로그인] 아래에 뜨는 제공자 선택 팝업. 동작은 RegionPopup 과 같다:
// X·Esc 로 닫으면 triggerRef(로그인 버튼)로 포커스를 돌려주고, 바깥 클릭으로 닫을 때는 그대로 둔다.
// align: 'end'(버튼 오른쪽 끝에 맞춤, 헤더) | 'center'(버튼 가운데, 페이지 본문)
export default function LoginProviderPopup({ id, triggerRef, onSelect, onClose, align = "end" }) {
  const popupRef = useRef(null);
  const titleId = useId();

  const closeAndRestoreFocus = useCallback(() => {
    onClose();
    triggerRef.current?.focus();
  }, [onClose, triggerRef]);

  useEffect(() => {
    popupRef.current.querySelector("[data-provider]")?.focus();
  }, []);

  useEffect(() => {
    const handleKeyDown = (event) => {
      if (event.key === "Escape") closeAndRestoreFocus();
    };
    const handleMouseDown = (event) => {
      if (popupRef.current.contains(event.target)) return;
      if (triggerRef.current?.contains(event.target)) return;
      onClose();
    };
    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("mousedown", handleMouseDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("mousedown", handleMouseDown);
    };
  }, [closeAndRestoreFocus, onClose, triggerRef]);

  return (
    <div
      ref={popupRef}
      id={id}
      role="dialog"
      aria-labelledby={titleId}
      className={[styles.popup, align === "center" && styles.alignCenter].filter(Boolean).join(" ")}
    >
      <div className={styles.header}>
        <h2 id={titleId} className={styles.title}>
          로그인
        </h2>
        <button
          type="button"
          onMouseDown={preventMouseFocus}
          className={styles.closeButton}
          aria-label="닫기"
          onClick={closeAndRestoreFocus}
        >
          <CloseIcon size={18} />
        </button>
      </div>
      <ul className={styles.list}>
        {AUTH_PROVIDERS.map(({ id: provider, label }) => (
          <li key={provider}>
            {/* TODO: 각 사 공식 로그인 버튼 가이드에 맞춘 로고·색으로 바꾼다 (지금은 텍스트만) */}
            <button
              type="button"
              data-provider={provider}
              onMouseDown={preventMouseFocus}
              className={styles.providerButton}
              onClick={() => onSelect(provider)}
            >
              {label}로 로그인
            </button>
          </li>
        ))}
      </ul>
      <p className={styles.note}>로그인하지 않아도 일정을 만들 수 있어요.</p>
    </div>
  );
}
