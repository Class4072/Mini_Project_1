import { useCallback, useEffect, useRef, useState } from "react";
import { logger } from "../../utils/logger";
import { getTrip } from "./tripApi";
import { TripForbiddenError, TripNotFoundError } from "./tripErrors";
import { mergeRefreshedDay } from "./itineraryDraft";

/*
 * 저장 뒤 AI 가 비동기로 다시 쓰는 추천 이유·동선 설명을 재조회로 받는다 (#68, 결정 0035).
 * BE(PR #115)는 저장 응답에 옛 이유를 담고, 커밋 뒤 @Async 로 AI(타임아웃 100초)를 불러 DB 만 고친다.
 *
 * - 대기: 저장 응답의 routeDescription 이 null 이고 장소가 있는 일차만 (순서가 바뀐 저장. 원본 순서로 되돌린
 *   저장은 원본 문구가 바로 오고 갱신도 없다)
 * - 끝남: 재조회에서 그 일차의 routeDescription 이 값으로 바뀜 → reason·routeDescription 만 합친다(applyRefreshed).
 *   AI 는 설명과 이유를 한 트랜잭션에서 쓰므로 장소 reason 은 하나하나 비교하지 않는다
 * - 버림: 요청 뒤 그 일차가 다시 저장됨(저장 세대가 바뀜), 응답 때 저장 중, placeId 순서가 지금 baseDays 와 다름
 * - 멈춤: 끝남, 시점을 다 씀(→ timeout), 403·404(→ timeout), 화면 이탈. 탭이 숨겨지면 쉬었다가 보이면 이어 간다
 *
 * 돌려주는 값: { status: { [dayIndex]: "pending" | "timeout" }, track(dayIndex, savedDay) }
 *   track 은 저장 성공마다 부른다. 대기가 필요 없는 저장이면 그 일차 상태를 지운다.
 */

// 재조회 간격(ms). 앞 조회가 끝난 뒤부터 잰다. 3·6·10·15·25·40·60·90·120초 → 9번, 약 2분
// (AI 타임아웃 100초 + 여유). 횟수는 이 배열 길이다.
export const REFRESH_POLL_DELAYS_MS = Object.freeze([
  3_000, 3_000, 4_000, 5_000, 10_000, 15_000, 20_000, 30_000, 30_000,
]);
export const REFRESH_STATUS = Object.freeze({ PENDING: "pending", TIMEOUT: "timeout" });

export function needsDescriptionRefresh(savedDay) {
  return Boolean(savedDay) && savedDay.routeDescription == null && savedDay.places.length > 0;
}

function isHidden() {
  return typeof document !== "undefined" && document.visibilityState === "hidden";
}

function pendingIndices(status) {
  return Object.keys(status)
    .filter((key) => status[key] === REFRESH_STATUS.PENDING)
    .map(Number);
}

function withoutKeys(object, keys) {
  if (keys.length === 0) return object;
  const next = { ...object };
  keys.forEach((key) => delete next[key]);
  return next;
}

export function useDescriptionRefresh({ tripId, baseDays, saving, applyRefreshed }) {
  const [status, setStatus] = useState({});
  const statusRef = useRef(status);
  const baseDaysRef = useRef(baseDays);
  const savingRef = useRef(saving);
  const generationRef = useRef({}); // { [dayIndex]: 저장 세대 }. 저장 성공마다 +1
  const runRef = useRef({ id: 0, step: 0, timer: null, waitingVisible: false });
  const mountedRef = useRef(true);
  const tickRef = useRef(null);

  useEffect(() => {
    baseDaysRef.current = baseDays;
    savingRef.current = saving;
  });

  const updateStatus = useCallback((updater) => {
    statusRef.current = updater(statusRef.current);
    setStatus(statusRef.current);
  }, []);

  const giveUp = useCallback(() => {
    const pending = pendingIndices(statusRef.current);
    if (pending.length === 0) return;
    updateStatus((prev) => {
      const next = { ...prev };
      pending.forEach((index) => (next[index] = REFRESH_STATUS.TIMEOUT));
      return next;
    });
  }, [updateStatus]);

  const schedule = useCallback(() => {
    const run = runRef.current;
    clearTimeout(run.timer);
    run.timer = null;
    if (pendingIndices(statusRef.current).length === 0) return;
    if (run.step >= REFRESH_POLL_DELAYS_MS.length) {
      giveUp();
      return;
    }
    const runId = run.id;
    run.timer = setTimeout(() => {
      run.timer = null;
      if (runRef.current.id !== runId) return;
      if (isHidden()) {
        run.waitingVisible = true; // 보이면 이 차례부터 다시 (숨긴 시간은 세지 않음)
        return;
      }
      tickRef.current?.(runId);
    }, REFRESH_POLL_DELAYS_MS[run.step]);
  }, [giveUp]);

  const tick = useCallback(
    async (runId) => {
      const run = runRef.current;
      const pending = pendingIndices(statusRef.current);
      if (pending.length === 0) return;
      const generations = Object.fromEntries(
        pending.map((index) => [index, generationRef.current[index] ?? 0]),
      );
      run.step += 1;
      let trip;
      try {
        trip = await getTrip(tripId);
      } catch (error) {
        if (!mountedRef.current) return;
        if (error instanceof TripForbiddenError || error instanceof TripNotFoundError) {
          clearTimeout(run.timer);
          giveUp();
          return;
        }
        logger.warn("[추천 이유 재조회] 실패", error);
        if (runRef.current.id === runId) schedule();
        return;
      }
      if (!mountedRef.current) return;

      const done = [];
      if (!savingRef.current) {
        pending.forEach((index) => {
          if ((generationRef.current[index] ?? 0) !== generations[index]) return; // 그 사이 다시 저장됨
          if (statusRef.current[index] !== REFRESH_STATUS.PENDING) return;
          const fresh = trip?.days?.[index];
          if (fresh?.routeDescription == null) return; // 아직 AI 결과 없음
          if (!mergeRefreshedDay(baseDaysRef.current[index], fresh)) return; // 순서가 다름
          applyRefreshed(index, fresh);
          done.push(String(index));
        });
      }
      if (done.length > 0) updateStatus((prev) => withoutKeys(prev, done));
      if (runRef.current.id === runId) schedule();
    },
    [tripId, applyRefreshed, giveUp, schedule, updateStatus],
  );

  useEffect(() => {
    tickRef.current = tick;
  });

  // 저장 성공마다 부른다 (useScheduleSave 의 applySaved 옆). 대기할 일차가 생기면 시점을 처음부터 다시 센다.
  const track = useCallback(
    (dayIndex, savedDay) => {
      generationRef.current[dayIndex] = (generationRef.current[dayIndex] ?? 0) + 1;
      if (!needsDescriptionRefresh(savedDay)) {
        if (dayIndex in statusRef.current) {
          updateStatus((prev) => withoutKeys(prev, [String(dayIndex)]));
        }
        return;
      }
      updateStatus((prev) => ({ ...prev, [dayIndex]: REFRESH_STATUS.PENDING }));
      const run = runRef.current;
      run.id += 1;
      run.step = 0;
      run.waitingVisible = false;
      schedule();
    },
    [schedule, updateStatus],
  );

  // 탭이 다시 보이면 쉬던 차례를 바로 이어 간다
  useEffect(() => {
    const onVisibility = () => {
      const run = runRef.current;
      if (isHidden() || !run.waitingVisible) return;
      run.waitingVisible = false;
      tickRef.current?.(run.id);
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    const run = runRef.current;
    return () => {
      mountedRef.current = false;
      clearTimeout(run.timer);
      run.id += 1;
    };
  }, []);

  return { status, track };
}
