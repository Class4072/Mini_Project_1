import {
  applyDraft,
  applyDraftToDay,
  arrayMove,
  createEditState,
  editReducer,
  EMPTY_DRAFT,
  isDayDirty,
  movePlace,
  removePlace,
  revertDay,
  TIME_PENDING_LABEL,
  toScheduleSaveRequest,
} from "./itineraryDraft";

function place(scheduleId, step, extra = {}) {
  return {
    uid: `${scheduleId}-${step}`,
    step,
    placeName: `장소${step}`,
    startTime: `1${step}:00`,
    endTime: `1${step}:30`,
    timeRangeLabel: `1${step}:00 – 1${step}:30`,
    moveToNext: { durationMinutes: 10, durationLabel: "10분" },
    ...extra,
  };
}

function day(scheduleId, count) {
  return {
    scheduleId,
    dayNumber: scheduleId,
    places: Array.from({ length: count }, (_, i) => place(scheduleId, i + 1)),
    totalMoveMinutes: 30,
    totalDistanceMeters: 12000,
    totalMoveLabel: "30분",
    totalDistanceLabel: "12km",
    routeDescription: "AI 설명",
  };
}

const days = [day(1, 3), day(2, 2)];
const uids = (d) => d.places.map((p) => p.uid);
const steps = (d) => d.places.map((p) => p.step);

describe("arrayMove", () => {
  it("항목을 옮긴 새 배열을 돌려주고 원본은 그대로 둔다", () => {
    const list = ["a", "b", "c"];
    expect(arrayMove(list, 0, 2)).toEqual(["b", "c", "a"]);
    expect(arrayMove(list, 2, 0)).toEqual(["c", "a", "b"]);
    expect(list).toEqual(["a", "b", "c"]);
  });
});

describe("movePlace", () => {
  it("일차의 순서를 uid 목록으로 기록한다", () => {
    const draft = movePlace(EMPTY_DRAFT, days, 0, 0, 2);
    expect(draft[0]).toEqual(["1-2", "1-3", "1-1"]);
    expect(isDayDirty(draft, 0)).toBe(true);
    expect(isDayDirty(draft, 1)).toBe(false);
  });

  it("이어서 옮기면 바뀐 순서를 기준으로 옮긴다", () => {
    const once = movePlace(EMPTY_DRAFT, days, 0, 0, 2); // 2,3,1
    const twice = movePlace(once, days, 0, 0, 1); // 3,2,1
    expect(twice[0]).toEqual(["1-3", "1-2", "1-1"]);
  });

  it("원래 순서로 돌아오면 dirty 가 풀린다 (키 삭제)", () => {
    const moved = movePlace(EMPTY_DRAFT, days, 0, 0, 2);
    const back = movePlace(moved, days, 0, 2, 0);
    expect(back).toEqual({});
    expect(isDayDirty(back, 0)).toBe(false);
  });

  it("일차별로 독립: 다른 일차를 옮겨도 앞 일차 draft 는 유지", () => {
    const first = movePlace(EMPTY_DRAFT, days, 0, 0, 1);
    const both = movePlace(first, days, 1, 0, 1);
    expect(both[0]).toEqual(["1-2", "1-1", "1-3"]);
    expect(both[1]).toEqual(["2-2", "2-1"]);
    expect(revertDay(both, 1)).toEqual({ 0: ["1-2", "1-1", "1-3"] });
  });

  it("범위 밖·같은 위치·없는 일차는 무시하고 같은 객체를 돌려준다", () => {
    const draft = movePlace(EMPTY_DRAFT, days, 0, 0, 1);
    expect(movePlace(draft, days, 0, 1, 1)).toBe(draft);
    expect(movePlace(draft, days, 0, -1, 1)).toBe(draft);
    expect(movePlace(draft, days, 0, 0, 3)).toBe(draft);
    expect(movePlace(draft, days, 5, 0, 1)).toBe(draft);
  });
});

describe("revertDay", () => {
  it("그 일차만 원래 순서로 되돌린다", () => {
    const draft = movePlace(movePlace(EMPTY_DRAFT, days, 0, 0, 1), days, 1, 0, 1);
    const reverted = revertDay(draft, 0);
    expect(reverted).toEqual({ 1: ["2-2", "2-1"] });
    expect(revertDay(reverted, 0)).toBe(reverted);
  });
});

describe("applyDraftToDay", () => {
  it("draft 가 없으면 값은 그대로, originalStep = step, dirty false", () => {
    const view = applyDraftToDay(days[0], undefined);
    expect(view.dirty).toBe(false);
    expect(steps(view)).toEqual([1, 2, 3]);
    expect(view.places.map((p) => p.originalStep)).toEqual([1, 2, 3]);
    expect(view.places.every((p) => !p.orderChanged && !p.timePending)).toBe(true);
    expect(view.places[0].moveToNext).toEqual(days[0].places[0].moveToNext);
    expect(view.routeDescription).toBe("AI 설명");
  });

  it("순서를 바꾸면 step 을 새로 매기고 uid·originalStep 은 유지한다", () => {
    const view = applyDraftToDay(days[0], ["1-2", "1-1", "1-3"]);
    expect(uids(view)).toEqual(["1-2", "1-1", "1-3"]);
    expect(steps(view)).toEqual([1, 2, 3]);
    expect(view.places.map((p) => p.originalStep)).toEqual([2, 1, 3]);
    expect(view.places.map((p) => p.orderChanged)).toEqual([true, true, false]);
  });

  it("dirty 일차는 이동 정보·합계·AI 설명을 숨기고 시각은 '시간 미정'", () => {
    const view = applyDraftToDay(days[0], ["1-3", "1-2", "1-1"]);
    expect(view.dirty).toBe(true);
    expect(view.places.every((p) => p.moveToNext === null)).toBe(true);
    expect(view.places.every((p) => p.startTime === null && p.endTime === null)).toBe(true);
    expect(view.places.every((p) => p.timePending)).toBe(true);
    expect(view.places[0].timeRangeLabel).toBe(TIME_PENDING_LABEL);
    expect(view).toMatchObject({
      totalMoveMinutes: null,
      totalDistanceMeters: null,
      totalMoveLabel: null,
      totalDistanceLabel: null,
      routeDescription: null,
    });
  });

  it("원본 일차 객체는 바꾸지 않는다", () => {
    applyDraftToDay(days[0], ["1-3", "1-2", "1-1"]);
    expect(steps(days[0])).toEqual([1, 2, 3]);
    expect(days[0].places[0].startTime).toBe("11:00");
  });
});

describe("applyDraft", () => {
  it("일차마다 draft 를 적용한다", () => {
    const view = applyDraft(days, { 1: ["2-2", "2-1"] });
    expect(view.map((d) => d.dirty)).toEqual([false, true]);
    expect(uids(view[1])).toEqual(["2-2", "2-1"]);
    expect(uids(view[0])).toEqual(["1-1", "1-2", "1-3"]);
  });
});

describe("removePlace", () => {
  it("그 장소를 뺀 순서를 기록하고, 이어서 옮기기·빼기도 된다", () => {
    const draft = removePlace(EMPTY_DRAFT, days, 0, "1-2");
    expect(draft[0]).toEqual(["1-1", "1-3"]);
    expect(isDayDirty(draft, 0)).toBe(true);
    expect(movePlace(draft, days, 0, 0, 1)[0]).toEqual(["1-3", "1-1"]);
    expect(removePlace(removePlace(draft, days, 0, "1-1"), days, 0, "1-3")[0]).toEqual([]);
  });

  it("없는 장소·없는 일차는 무시, 되돌리기로 복구", () => {
    const draft = removePlace(EMPTY_DRAFT, days, 0, "1-2");
    expect(removePlace(draft, days, 0, "1-2")).toBe(draft);
    expect(removePlace(draft, days, 9, "1-1")).toBe(draft);
    expect(revertDay(draft, 0)).toEqual({});
  });

  it("모두 빼도 dirty 이고 화면용 일차는 장소 0곳", () => {
    const draft = ["1-1", "1-2", "1-3"].reduce(
      (d, uid) => removePlace(d, days, 0, uid),
      EMPTY_DRAFT,
    );
    const view = applyDraftToDay(days[0], draft[0]);
    expect(view.dirty).toBe(true);
    expect(view.places).toEqual([]);
  });

  it("삭제로 번호만 당겨진 장소는 orderChanged 가 아니다", () => {
    const view = applyDraftToDay(days[0], ["1-2", "1-3"]);
    expect(steps(view)).toEqual([1, 2]);
    expect(view.places.map((p) => p.originalStep)).toEqual([2, 3]);
    expect(view.places.map((p) => p.orderChanged)).toEqual([false, false]);
    expect(applyDraftToDay(days[0], ["1-3", "1-1"]).places.map((p) => p.orderChanged)).toEqual([
      true,
      true,
    ]);
  });
});

describe("toScheduleSaveRequest", () => {
  const withText = {
    ...days[0],
    places: days[0].places.map((p, i) => ({
      ...p,
      placeId: 100 + p.step,
      reason: i === 0 ? "추천 이유" : null,
      memo: i === 1 ? "메모" : null,
    })),
  };

  it("바뀐 일차는 시각을 빼고 placeId·reason·memo 를 지금 순서로 보낸다", () => {
    const view = applyDraftToDay(withText, ["1-2", "1-1"]);
    expect(toScheduleSaveRequest(view)).toEqual({
      scheduleId: 1,
      places: [
        { placeId: 102, reason: null, memo: "메모" },
        { placeId: 101, reason: "추천 이유", memo: null },
      ],
    });
  });

  it("안 바뀐 일차는 시각도 그대로 보낸다", () => {
    const view = applyDraftToDay(withText, undefined);
    expect(toScheduleSaveRequest(view).places[0]).toEqual({
      placeId: 101,
      reason: "추천 이유",
      memo: null,
      startTime: "11:00",
      endTime: "11:30",
    });
  });

  it("장소를 모두 뺀 일차는 빈 배열", () => {
    expect(toScheduleSaveRequest(applyDraftToDay(withText, [])).places).toEqual([]);
  });
});

describe("editReducer", () => {
  const savedDay1 = {
    ...days[0],
    places: [place(1, 1, { placeName: "장소2" }), place(1, 2, { placeName: "장소1" })],
  };

  it("move·remove·revert 는 draft 만 바꾸고, 바뀌지 않으면 같은 state 를 돌려준다", () => {
    const state = createEditState(days);
    const moved = editReducer(state, { type: "move", dayIndex: 0, fromIndex: 0, toIndex: 1 });
    expect(moved.baseDays).toBe(days);
    expect(moved.draft[0]).toEqual(["1-2", "1-1", "1-3"]);
    const removed = editReducer(moved, { type: "remove", dayIndex: 1, uid: "2-1" });
    expect(removed.draft[1]).toEqual(["2-2"]);
    expect(editReducer(removed, { type: "revert", dayIndex: 0 }).draft).toEqual({ 1: ["2-2"] });
    expect(editReducer(state, { type: "move", dayIndex: 0, fromIndex: 0, toIndex: 0 })).toBe(state);
  });

  it("saved: 그 일차를 응답으로 바꾸고 그 일차 draft 만 비운다. 이후 되돌리기는 저장된 순서로", () => {
    let state = createEditState(days);
    state = editReducer(state, { type: "move", dayIndex: 0, fromIndex: 0, toIndex: 1 });
    state = editReducer(state, { type: "remove", dayIndex: 1, uid: "2-1" });
    state = editReducer(state, { type: "saved", dayIndex: 0, day: savedDay1 });

    expect(state.baseDays[0]).toBe(savedDay1);
    expect(state.baseDays[1]).toBe(days[1]);
    expect(state.draft).toEqual({ 1: ["2-2"] });

    // 저장된 일차의 uid(1-1 = 장소2)로 다시 옮기고 되돌리면 저장된 순서
    state = editReducer(state, { type: "move", dayIndex: 0, fromIndex: 0, toIndex: 1 });
    state = editReducer(state, { type: "revert", dayIndex: 0 });
    expect(applyDraft(state.baseDays, state.draft)[0].places.map((p) => p.placeName)).toEqual([
      "장소2",
      "장소1",
    ]);
  });

  it("없는 일차의 saved·모르는 action 은 무시", () => {
    const state = createEditState(days);
    expect(editReducer(state, { type: "saved", dayIndex: 7, day: savedDay1 })).toBe(state);
    expect(editReducer(state, { type: "unknown" })).toBe(state);
  });
});
