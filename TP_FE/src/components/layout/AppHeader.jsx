import { Link } from "react-router-dom";
import AuthMenu from "../../features/auth/AuthMenu";
import PinIcon from "../icons/PinIcon";
import styles from "./AppHeader.module.css";

export default function AppHeader() {
  return (
    <header className={styles.header}>
      <Link to="/" className={styles.logo}>
        <span className={styles.logoMark}>
          <PinIcon size={20} />
        </span>
        <span className={styles.logoText}>TP</span>
      </Link>
      {/* 내 일정·로그인 메뉴. VITE_AUTH_ENABLED=false 면 그리지 않는다 (결정 0029·0031) */}
      <AuthMenu />
    </header>
  );
}
