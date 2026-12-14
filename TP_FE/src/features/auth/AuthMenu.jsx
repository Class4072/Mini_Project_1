import { NavLink } from "react-router-dom";
import Button from "../../components/Button/Button";
import { MY_TRIPS_PATH } from "./authPaths";
import styles from "./AuthMenu.module.css";
import LoginButton from "./LoginButton";
import { useAuth } from "./useAuth";

// 헤더 인증 메뉴: "내 일정" + 로그인 버튼 / 닉네임·로그아웃. AppHeader·ItineraryHeader 가 함께 쓴다.
// VITE_AUTH_ENABLED=false 면 아무것도 그리지 않는다 (결정 0029·0031).
// 플래그가 켜져 있으면 "내 일정" 은 비회원에게도 보인다 → 그 화면에서 로그인 안내 (결정 0028 결정 3).
// compact(좁은 일정 화면): 닉네임을 숨긴다.
export default function AuthMenu({ compact = false }) {
  const { enabled, status, user, logout } = useAuth();
  if (!enabled) return null;

  return (
    <nav className={styles.menu} aria-label="내 계정">
      <NavLink
        to={MY_TRIPS_PATH}
        className={({ isActive }) =>
          [styles.link, isActive && styles.active].filter(Boolean).join(" ")
        }
      >
        내 일정
      </NavLink>
      {status === "authenticated" && (
        <>
          {!compact && <span className={styles.nickname}>{user?.nickname || "회원"}님</span>}
          <Button variant="secondary" size="sm" onClick={logout}>
            로그아웃
          </Button>
        </>
      )}
      {status === "anonymous" && <LoginButton />}
      {/* loading: 버튼 자리를 비워 둔다 */}
    </nav>
  );
}
