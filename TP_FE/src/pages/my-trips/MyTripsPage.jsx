import { useMemo } from "react";
import { useNavigate } from "react-router-dom";
import Button from "../../components/Button/Button";
import LoginButton from "../../features/auth/LoginButton";
import { useAuth } from "../../features/auth/useAuth";
import { useMyTrips } from "../../features/itinerary/useMyTrips";
import TripCard from "./components/TripCard";
import styles from "./MyTripsPage.module.css";
import { toTripCardView } from "./tripCardFormat";

function Notice({ title, description, children, busy = false }) {
  return (
    <div className={styles.notice} role={busy ? "status" : undefined}>
      <h2 className={styles.noticeTitle}>{title}</h2>
      {description && <p className={styles.noticeDescription}>{description}</p>}
      {children && <div className={styles.noticeActions}>{children}</div>}
    </div>
  );
}

// 내 일정 목록 (/my/trips, #38). 상태별 화면 (결정 0031):
// - 인증 플래그 꺼짐: "준비 중인 기능" (목록 API 호출 안 함)
// - 로그인 확인 중: 로딩 / 비회원: 로그인 안내 + [로그인] (결정 0028 결정 3)
// - 로그인: 목록 · 빈 목록 · 오류
export default function MyTripsPage() {
  const { enabled, status } = useAuth();
  const navigate = useNavigate();
  const listEnabled = enabled && status === "authenticated";
  const { status: listStatus, trips, retry } = useMyTrips(listEnabled);
  const cards = useMemo(() => trips.map(toTripCardView), [trips]);
  const goHome = () => navigate("/");

  let body;
  if (!enabled) {
    body = (
      <Notice title="준비 중인 기능이에요" description="로그인과 내 일정은 곧 열려요.">
        <Button onClick={goHome}>홈으로</Button>
      </Notice>
    );
  } else if (status === "loading" || (listEnabled && listStatus === "loading")) {
    body = <Notice title="불러오는 중이에요" busy />;
  } else if (status !== "authenticated") {
    body = (
      <Notice
        title="로그인하면 내 일정을 볼 수 있어요"
        description="로그인하지 않아도 일정은 만들 수 있지만, 저장한 일정을 다시 보려면 로그인이 필요해요."
      >
        <LoginButton variant="primary" size="md" align="center" />
      </Notice>
    );
  } else if (listStatus === "error") {
    body = (
      <Notice title="일정을 불러오지 못했어요" description="잠시 후 다시 시도해 주세요.">
        <Button onClick={retry}>다시 시도</Button>
      </Notice>
    );
  } else if (cards.length === 0) {
    body = (
      <Notice
        title="아직 만든 일정이 없어요"
        description="몇 가지 질문에 답하면 일정을 만들어 드려요."
      >
        <Button onClick={goHome}>새 일정 만들기</Button>
      </Notice>
    );
  } else {
    body = (
      <ul className={styles.list}>
        {cards.map((card) => (
          <li key={card.tripId}>
            <TripCard card={card} />
          </li>
        ))}
      </ul>
    );
  }

  return (
    <main className={styles.page}>
      <h1 className={styles.title}>내 일정</h1>
      {body}
    </main>
  );
}
