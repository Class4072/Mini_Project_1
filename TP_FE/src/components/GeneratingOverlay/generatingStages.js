// GeneratingOverlay 기본 문구와 시간 표기. (컴포넌트 파일은 컴포넌트만 내보내야 fast refresh 가 동작한다)

// 진행률이 아니라 지난 시간에 따라 바꿔 보여주는 안내 문구. 마지막 단계에서 멈춘다.
export const DEFAULT_GENERATING_STAGES = [
  { atSec: 0, text: "가볼 만한 장소를 고르고 있어요" },
  { atSec: 15, text: "날씨를 반영하고 있어요" },
  { atSec: 30, text: "동선을 정리하고 있어요" },
  { atSec: 75, text: "평소보다 오래 걸리고 있어요. 조금만 더 기다려 주세요" },
];
export const DEFAULT_GENERATING_TITLE = "일정을 만들고 있어요";
export const DEFAULT_GENERATING_HINT = "보통 1분 안팎 걸려요";

// 60초 미만은 "N초", 60초부터는 "N분 N초"
export function formatElapsed(totalSec) {
  if (totalSec < 60) return `${totalSec}초`;
  return `${Math.floor(totalSec / 60)}분 ${totalSec % 60}초`;
}
