import { useId, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import Button from "../../components/Button/Button";
import AuthGate from "../../features/auth/AuthGate";
import { MY_TRIPS_PATH } from "../../features/auth/authPaths";
import { useAuth } from "../../features/auth/useAuth";
import { logger } from "../../utils/logger";
import styles from "./WithdrawPage.module.css";

export const WITHDRAW_DONE_MESSAGE = "탈퇴가 완료되었습니다";

// 로그인 상태에서만 그려진다 (AuthGate).
function WithdrawForm() {
  const { user, withdraw } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const checkboxId = useId();
  const [confirmed, setConfirmed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [failed, setFailed] = useState(false);
  // 같은 렌더 안의 연속 클릭까지 막는다 (state 는 다음 렌더에야 버튼을 비활성으로 만든다)
  const inFlight = useRef(false);

  const handleWithdraw = async () => {
    if (!confirmed || inFlight.current) return;
    inFlight.current = true;
    setSubmitting(true);
    setFailed(false);
    try {
      await withdraw(); // 성공하면 AuthProvider 가 anonymous 로 바뀐다
      navigate("/", { replace: true, state: { flash: WITHDRAW_DONE_MESSAGE } });
    } catch (error) {
      logger.error("[회원 탈퇴] 실패", error);
      setFailed(true);
      setSubmitting(false);
      inFlight.current = false;
    }
  };

  // 바로 들어온 경우(앱 안 이전 화면 없음)는 내 일정으로
  const handleCancel = () => {
    if (location.key === "default") navigate(MY_TRIPS_PATH);
    else navigate(-1);
  };

  return (
    <div className={styles.card}>
      <p className={styles.lead}>
        {user?.nickname ? `${user.nickname}님, ` : ""}탈퇴하기 전에 아래 내용을 확인해 주세요.
      </p>
      <ul className={styles.notes}>
        <li>탈퇴하면 이 계정으로 로그인할 수 없고, 로그인 상태가 바로 끝나요.</li>
        {/* TODO(#70): 저장한 일정(trips)을 탈퇴 때 어떻게 처리할지(삭제·보관 기간 등)는 BE 정책이 정해지면 문구를 확정한다. 지금은 단정하지 않는다. */}
        <li>저장한 일정을 어떻게 처리할지는 정해지는 대로 이곳에 안내할게요.</li>
      </ul>

      <label htmlFor={checkboxId} className={styles.confirm}>
        <input
          id={checkboxId}
          type="checkbox"
          checked={confirmed}
          disabled={submitting}
          onChange={(event) => setConfirmed(event.target.checked)}
        />
        안내를 확인했습니다
      </label>

      {failed && (
        <p className={styles.error} role="alert">
          탈퇴하지 못했어요. 잠시 후 다시 시도해 주세요.
        </p>
      )}

      <div className={styles.actions}>
        <Button variant="secondary" onClick={handleCancel} disabled={submitting}>
          취소
        </Button>
        <Button
          variant="danger"
          onClick={handleWithdraw}
          disabled={!confirmed || submitting}
          aria-busy={submitting || undefined}
        >
          {submitting ? "탈퇴하는 중…" : failed ? "다시 시도" : "탈퇴하기"}
        </Button>
      </div>
    </div>
  );
}

// 회원 탈퇴 (/my/withdraw, A-03). 플래그·로그인 상태별 안내는 내 일정과 같은 AuthGate.
export default function WithdrawPage() {
  return (
    <main className={styles.page}>
      <h1 className={styles.title}>회원 탈퇴</h1>
      <AuthGate
        loginTitle="로그인한 뒤 탈퇴할 수 있어요"
        loginDescription="탈퇴할 계정으로 먼저 로그인해 주세요."
      >
        <WithdrawForm />
      </AuthGate>
    </main>
  );
}
