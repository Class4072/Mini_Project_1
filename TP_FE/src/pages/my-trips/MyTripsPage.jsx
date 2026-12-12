import { useMemo } from "react";
import { Link, useNavigate } from "react-router-dom";
import Button from "../../components/Button/Button";
import Notice from "../../components/Notice/Notice";
import AuthGate from "../../features/auth/AuthGate";
import { MY_WITHDRAW_PATH } from "../../features/auth/authPaths";
import { useMyTrips } from "../../features/itinerary/useMyTrips";
import TripCard from "./components/TripCard";
import styles from "./MyTripsPage.module.css";
import { toTripCardView } from "./tripCardFormat";

// 로그인 상태에서만 그려진다 → 목록 API 도 이때만 부른다.
function MyTripList() {
  const navigate = useNavigate();
  const { status, trips, retry } = useMyTrips(true);
  const cards = useMemo(() => trips.map(toTripCardView), [trips]);

  let body;
  if (status === "loading") {
    body = <Notice title="불러오는 중이에요" busy />;
  } else if (status === "error") {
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
        <Button onClick={() => navigate("/")}>새 일정 만들기</Button>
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
    <>
      {body}
      <div className={styles.footer}>
        <Link to={MY_WITHDRAW_PATH} className={styles.withdrawLink}>
          회원 탈퇴
        </Link>
      </div>
    </>
  );
}

// 내 일정 목록 (/my/trips, #38). 플래그·로그인 상태별 안내는 AuthGate (결정 0031).
// 로그인: 목록 · 빈 목록 · 오류 + 하단 [회원 탈퇴]
export default function MyTripsPage() {
  return (
    <main className={styles.page}>
      <h1 className={styles.title}>내 일정</h1>
      <AuthGate
        loginTitle="로그인하면 내 일정을 볼 수 있어요"
        loginDescription="로그인하지 않아도 일정은 만들 수 있지만, 저장한 일정을 다시 보려면 로그인이 필요해요."
      >
        <MyTripList />
      </AuthGate>
    </main>
  );
}
