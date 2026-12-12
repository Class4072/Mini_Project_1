import { useCallback, useId, useRef, useState } from "react";
import Button from "../../components/Button/Button";
import LoginProviderPopup from "./LoginProviderPopup";
import styles from "./LoginButton.module.css";
import { useAuth } from "./useAuth";

// [로그인] 버튼 + 제공자 선택 팝업. 헤더 메뉴(AuthMenu)와 내 일정 화면의 로그인 안내가 함께 쓴다.
export default function LoginButton({
  variant = "secondary",
  size = "sm",
  align = "end",
  children,
}) {
  const { login } = useAuth();
  const [open, setOpen] = useState(false);
  const triggerRef = useRef(null);
  const popupId = useId();
  const handleClose = useCallback(() => setOpen(false), []);

  return (
    <div className={styles.anchor}>
      <Button
        ref={triggerRef}
        variant={variant}
        size={size}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? popupId : undefined}
        onClick={() => setOpen((value) => !value)}
      >
        {children ?? "로그인"}
      </Button>
      {open && (
        <LoginProviderPopup
          id={popupId}
          align={align}
          triggerRef={triggerRef}
          onSelect={(provider) => {
            setOpen(false);
            login(provider);
          }}
          onClose={handleClose}
        />
      )}
    </div>
  );
}
