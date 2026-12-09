import { formatDistanceDiff, formatDurationDiff } from "./format";

// 비교 패널(RouteChangeNotice)의 미리보기 요약 문구 (이슈 #41).
// 숫자 라벨은 일차의 totalMoveLabel·totalDistanceLabel 그대로 ("약" 포함), 차이는 분·미터 값으로 계산한다.

const hasNumber = (value) => typeof value === "number" && Number.isFinite(value);

// 비교 한 줄의 조각: { name, before, after, diff }. before 합계가 없으면 before·diff 는 null.
// 화면은 "이동 41분 → 약 33분 (−8분)" 처럼 그린다.
function comparePart(name, afterLabel, afterValue, beforeLabel, beforeValue, formatDiff) {
  if (!afterLabel) return null;
  if (!beforeLabel || !hasNumber(beforeValue) || !hasNumber(afterValue)) {
    return { name, before: null, after: afterLabel, diff: null };
  }
  return {
    name,
    before: beforeLabel,
    after: afterLabel,
    diff: formatDiff(afterValue - beforeValue),
  };
}

// 미리보기 일차(after)와 저장된 일차(before) 합계 비교 — 이동·거리 각 한 줄 (값이 없는 줄은 뺀다)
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
  ].filter(Boolean);
}

export function countBacktracks(day) {
  return (day?.places ?? []).filter((place) => place.moveToNext?.backtrack === true).length;
}
