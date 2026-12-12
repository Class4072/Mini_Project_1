import { useNavigate } from "react-router-dom";
import Button from "../../components/Button/Button";
import Notice from "../../components/Notice/Notice";
import LoginButton from "./LoginButton";
import { useAuth } from "./useAuth";

// 로그인한 사용자만 보는 화면(/my/*)의 공통 관문 (결정 0031).
// - 인증 플래그 꺼짐: "준비 중인 기능" + [홈으로]
// - 로그인 확인 중: 로딩
// - 비회원: 로그인 안내 + [로그인] (결정 0028 결정 3)
// - 로그인: children (로그인 상태일 때만 그려서 그 안의 API 호출도 그때만 한다)
export default function AuthGate({ loginTitle, loginDescription, children }) {
  const { enabled, status } = useAuth();
  const navigate = useNavigate();

  if (!enabled) {
    return (
      <Notice title="준비 중인 기능이에요" description="로그인과 내 일정은 곧 열려요.">
        <Button onClick={() => navigate("/")}>홈으로</Button>
      </Notice>
    );
  }
  if (status === "loading") return <Notice title="불러오는 중이에요" busy />;
  if (status !== "authenticated") {
    return (
      <Notice title={loginTitle} description={loginDescription}>
        <LoginButton variant="primary" size="md" align="center" />
      </Notice>
    );
  }
  return children;
}
