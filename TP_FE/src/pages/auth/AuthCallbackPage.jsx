import { useEffect, useRef } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import Button from "../../components/Button/Button";
import { takeReturnTo } from "../../features/auth/returnTo";
import { useAuth } from "../../features/auth/useAuth";
import styles from "./AuthCallbackPage.module.css";

// BE 가 소셜 로그인을 마치고 돌려보내는 화면 (/auth/callback, 실패 시 ?error=<코드>).
// 성공: 로그인 상태를 다시 읽고 로그인 전 경로(returnTo, 없으면 /)로 이동한다.
export default function AuthCallbackPage() {
  const [searchParams] = useSearchParams();
  const error = searchParams.get("error");
  const { reload } = useAuth();
  const navigate = useNavigate();
  // StrictMode 에서 effect 가 두 번 돌아도 한 번만 처리한다.
  const handled = useRef(false);

  useEffect(() => {
    if (handled.current) return;
    handled.current = true;
    const returnTo = takeReturnTo();
    if (error) return;
    // cleanup 으로 취소하지 않는다: StrictMode 는 cleanup 뒤 effect 를 다시 돌리지만 handled 로 막혀 이동이 사라진다.
    reload().finally(() => navigate(returnTo, { replace: true }));
  }, [error, reload, navigate]);

  if (error) {
    return (
      <main className={styles.screen}>
        <div className={styles.card}>
          <h1 className={styles.title}>로그인하지 못했어요</h1>
          <p className={styles.description}>
            잠시 후 다시 시도해 주세요. 로그인하지 않아도 일정은 만들 수 있어요.
          </p>
          <p className={styles.code}>오류 코드: {error}</p>
          <Button onClick={() => navigate("/", { replace: true })}>홈으로</Button>
        </div>
      </main>
    );
  }

  return (
    <main className={styles.screen}>
      <div className={styles.card} role="status">
        <h1 className={styles.title}>로그인하는 중이에요</h1>
      </div>
    </main>
  );
}
