import { formatDistanceDiff, formatDurationDiff } from "./format";

// 비교 패널(RouteChangeNotice)의 미리보기 요약 문구 (이슈 #41).
// 숫자 라벨은 일차의 totalMoveLabel·totalDistanceLabel 그대로 ("약" 포함), 차이는 분·미터 값으로 계산한다.

const hasNumber = (value) => typeof value === "number" && Number.isFinite(value);

// "이동 41분 → 33분 (−8분)" / before 합계가 없으면 "이동 33분"
function comparePart(name, afterLabel, afterValue, beforeLabel, beforeValue, formatDiff) {
  if (!afterLabel) return null;
  if (!beforeLabel || !hasNumber(beforeValue) || !hasNumber(afterValue)) {
    return `${name} ${afterLabel}`;
  }
  return `${name} ${beforeLabel} → ${afterLabel} (${formatDiff(afterValue - beforeValue)})`;
}

// 미리보기 일차(after)와 저장된 일차(before) 합계를 비교한 한 줄
export function previewSummary(before, after) {
  return [
    comparePart(
      "이동",
      after.totalMoveLabel,
      after.totalMoveMinutes,
      before?.totalMoveLabel,
      before?.totalMoveMinutes,
      formatDurationDiff,
    ),
    comparePart(
      "거리",
      after.totalDistanceLabel,
      after.totalDistanceMeters,
      before?.totalDistanceLabel,
      before?.totalDistanceMeters,
      formatDistanceDiff,
    ),
  ]
    .filter(Boolean)
    .join(" · ");
}

export function countBacktracks(day) {
  return (day?.places ?? []).filter((place) => place.moveToNext?.backtrack === true).length;
}
