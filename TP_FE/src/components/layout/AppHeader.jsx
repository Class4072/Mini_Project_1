import { useCallback, useId, useRef, useState } from "react";
import { Link } from "react-router-dom";
import LoginProviderPopup from "../../features/auth/LoginProviderPopup";
import { useAuth } from "../../features/auth/useAuth";
import Button from "../Button/Button";
import PinIcon from "../icons/PinIcon";
import styles from "./AppHeader.module.css";

// 로그인 영역은 VITE_AUTH_ENABLED=true 일 때만 보인다 (결정 0029).
function AccountMenu() {
  const { status, user, login, logout } = useAuth();
  const [open, setOpen] = useState(false);
  const triggerRef = useRef(null);
  const popupId = useId();
  const handleClose = useCallback(() => setOpen(false), []);

  if (status === "loading") return <div className={styles.account} aria-busy="true" />;

  if (status === "authenticated") {
    return (
      <div className={styles.account}>
        <span className={styles.nickname}>{user?.nickname || "회원"}님</span>
        <Button variant="secondary" size="sm" onClick={logout}>
          로그아웃
        </Button>
      </div>
    );
  }

  return (
    <div className={styles.account}>
      <Button
        ref={triggerRef}
        variant="secondary"
        size="sm"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? popupId : undefined}
        onClick={() => setOpen((value) => !value)}
      >
        로그인
      </Button>
      {open && (
        <LoginProviderPopup
          id={popupId}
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

export default function AppHeader() {
  const { enabled } = useAuth();

  return (
    <header className={styles.header}>
      <Link to="/" className={styles.logo}>
        <span className={styles.logoMark}>
          <PinIcon size={20} />
        </span>
        <span className={styles.logoText}>TP</span>
      </Link>
      {enabled && <AccountMenu />}
    </header>
  );
}
