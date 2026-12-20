import {
  applyDraft,
  applyDraftToDay,
  arrayMove,
  createEditState,
  editReducer,
  mergeRefreshedDay,
  EMPTY_DRAFT,
  hasRepeatedPlaces,
  orderFromOptimized,
  reorderDay,
  toScheduleOptimizeRequest,
  isDayDirty,
  movePlace,
  differsFromInitial,
  removePlace,
  restoreInitialDay,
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

  it("바뀐 일차는 시각을 빼고 placeId·memo 를 지금 순서로 보낸다 (reason 은 서버가 관리, #68)", () => {
    const view = applyDraftToDay(withText, ["1-2", "1-1"]);
    expect(toScheduleSaveRequest(view)).toEqual({
      scheduleId: 1,
      places: [
        { placeId: 102, memo: "메모" },
        { placeId: 101, memo: null },
      ],
    });
  });

  it("안 바뀐 일차는 시각도 그대로 보낸다", () => {
    const view = applyDraftToDay(withText, undefined);
    expect(toScheduleSaveRequest(view).places[0]).toEqual({
      placeId: 101,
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

describe("처음 일정으로 되돌리기", () => {
  // 처음: 1-1, 1-2, 1-3 (시각 있음) → 저장된 일정: 1-3, 1-1 (1-2 삭제, 시각 없음)
  const initialDays = days;
  const savedDay = {
    ...days[0],
    places: [
      { ...days[0].places[2], step: 1, startTime: null, endTime: null, timeRangeLabel: null },
      { ...days[0].places[0], step: 2, startTime: null, endTime: null, timeRangeLabel: null },
    ],
    routeDescription: null,
  };
  const baseDays = [savedDay, days[1]];

  it("differsFromInitial: 화면 순서·구성이 처음과 다른가", () => {
    expect(differsFromInitial(applyDraftToDay(days[0], undefined), initialDays[0])).toBe(false);
    expect(differsFromInitial(applyDraftToDay(savedDay, undefined), initialDays[0])).toBe(true);
    expect(differsFromInitial(applyDraftToDay(days[0], ["1-2", "1-1", "1-3"]), days[0])).toBe(true);
    expect(differsFromInitial(applyDraftToDay(days[0], undefined), undefined)).toBe(false);
  });

  it("restoreInitialDay: 처음 순서의 draft (지운 장소 포함), 저장된 일정이 이미 처음과 같으면 draft 없음", () => {
    expect(restoreInitialDay(EMPTY_DRAFT, baseDays, initialDays, 0)).toEqual({
      0: ["1-1", "1-2", "1-3"],
    });
    const moved = movePlace(EMPTY_DRAFT, days, 0, 0, 1);
    expect(restoreInitialDay(moved, days, initialDays, 0)).toEqual({});
    expect(restoreInitialDay(EMPTY_DRAFT, baseDays, initialDays, 9)).toBe(EMPTY_DRAFT);
  });

  it("처음과 완전히 같으면 처음 값(시각·이동 정보·일자 합계·AI 설명)을 그대로 보인다", () => {
    const view = applyDraftToDay(savedDay, ["1-1", "1-2", "1-3"], initialDays[0]);
    expect(view).toMatchObject({
      dirty: true,
      restoresInitial: true,
      routeDescription: "AI 설명",
      totalMoveMinutes: 30,
      totalMoveLabel: "30분",
      totalDistanceLabel: "12km",
    });
    expect(uids(view)).toEqual(["1-1", "1-2", "1-3"]);
    expect(view.places.map((p) => p.startTime)).toEqual(["11:00", "12:00", "13:00"]);
    expect(view.places.every((p) => !p.timePending)).toBe(true);
    expect(view.places[0].moveToNext).toEqual(days[0].places[0].moveToNext);
    // "기존" 은 마지막 저장 순서 기준. 되살린 장소(1-2)는 저장된 순서가 없다
    expect(view.places.map((p) => p.originalStep)).toEqual([2, null, 1]);
    expect(view.places.map((p) => p.orderChanged)).toEqual([true, false, true]);
  });

  it("거기서 다시 바꾸면 기존 규칙 (시간 미정, 이동 정보·합계·AI 설명 숨김)", () => {
    const view = applyDraftToDay(savedDay, ["1-2", "1-1", "1-3"], initialDays[0]);
    expect(view.restoresInitial).toBe(false);
    expect(view.places.every((p) => p.timePending && p.startTime === null)).toBe(true);
    expect(view.places.every((p) => p.moveToNext === null)).toBe(true);
    expect(view).toMatchObject({ routeDescription: null, totalMoveLabel: null });
    expect(view.places[0].placeName).toBe("장소2"); // 저장본에 없는 장소는 처음 일정 값으로
  });

  it("isTotalEstimate: 처음 일정 그대로면 처음 값, 순서가 바뀌어 합계를 숨기면 false", () => {
    // 처음 일정은 추정 구간이 섞인 일자("약" 표시), 저장본은 추정 아님 → 처음 값을 따라야 한다
    const estimatedInitial = {
      ...initialDays[0],
      isTotalEstimate: true,
      totalMoveLabel: "약 30분",
      totalDistanceLabel: "약 12km",
    };
    const restored = applyDraftToDay(
      { ...savedDay, isTotalEstimate: false },
      ["1-1", "1-2", "1-3"],
      estimatedInitial,
    );
    expect(restored).toMatchObject({
      restoresInitial: true,
      isTotalEstimate: true,
      totalMoveLabel: "약 30분",
      totalDistanceLabel: "약 12km",
    });

    // 순서가 바뀌면 저장본이 추정이어도 합계를 숨기므로 false
    const reordered = applyDraftToDay(
      { ...savedDay, isTotalEstimate: true },
      ["1-2", "1-1", "1-3"],
      estimatedInitial,
    );
    expect(reordered).toMatchObject({
      restoresInitial: false,
      isTotalEstimate: false,
      totalMoveLabel: null,
      totalDistanceLabel: null,
    });
  });

  it("저장 요청: 처음 일정 그대로면 원래 시각을 보내고, 아니면 시각을 뺀다", () => {
    const restored = applyDraftToDay(savedDay, ["1-1", "1-2", "1-3"], initialDays[0]);
    expect(toScheduleSaveRequest(restored).places.map((p) => [p.startTime, p.endTime])).toEqual([
      ["11:00", "11:30"],
      ["12:00", "12:30"],
      ["13:00", "13:30"],
    ]);
    const changed = applyDraftToDay(savedDay, ["1-2", "1-1", "1-3"], initialDays[0]);
    expect(toScheduleSaveRequest(changed).places.every((p) => !("startTime" in p))).toBe(true);
  });

  it("editReducer: restoreInitial 은 draft 만, saved 뒤에도 initialDays 는 그대로", () => {
    let state = createEditState(days);
    state = editReducer(state, { type: "saved", dayIndex: 0, day: savedDay });
    expect(state.initialDays).toBe(days);
    state = editReducer(state, { type: "restoreInitial", dayIndex: 0 });
    expect(state.draft).toEqual({ 0: ["1-1", "1-2", "1-3"] });
    expect(state.baseDays[0]).toBe(savedDay);
    const view = applyDraft(state.baseDays, state.draft, state.initialDays);
    expect(view[0].restoresInitial).toBe(true);
  });
});

describe("미리보기 결과 반영 (#41)", () => {
  const ORDER = ["1-2", "1-1", "1-3"];
  // 미리보기 응답(화면용 일차): ORDER 순서의 시각·이동 정보·합계
  const previewDay = {
    ...days[0],
    routeDescription: null,
    totalMoveMinutes: 25,
    totalDistanceMeters: 9000,
    isTotalEstimate: true,
    totalMoveLabel: "약 25분",
    totalDistanceLabel: "약 9km",
    places: ORDER.map((uid, index) => ({
      ...place(1, Number(uid.slice(2))),
      step: index + 1,
      reason: "미리보기 응답의 이유",
      startTime: `0${index + 7}:00`,
      endTime: `0${index + 7}:40`,
      timeRangeLabel: `0${index + 7}:00 – 0${index + 7}:40`,
      stayTimeMinutes: 40,
      stayLabel: "40분",
      moveToNext:
        index < 2 ? { durationMinutes: 5 + index, durationLabel: `약 ${5 + index}분` } : null,
    })),
  };
  const moved = () =>
    editReducer(createEditState(days), { type: "move", dayIndex: 0, fromIndex: 0, toIndex: 1 });
  const previewed = (state, order = ORDER) =>
    editReducer(state, { type: "previewed", dayIndex: 0, order, day: previewDay });
  const view = (state) => applyDraft(state.baseDays, state.draft, state.initialDays, state.preview);

  it("같은 순서의 미리보기는 시각·체류·이동 정보·일자 합계를 미리보기 값으로 보인다", () => {
    const state = previewed(moved());
    expect(state.preview[0].order).toEqual(ORDER);
    const day1 = view(state)[0];
    expect(day1).toMatchObject({
      dirty: true,
      restoresInitial: false,
      previewed: true,
      totalMoveMinutes: 25,
      totalDistanceMeters: 9000,
      isTotalEstimate: true,
      totalMoveLabel: "약 25분",
      totalDistanceLabel: "약 9km",
      routeDescription: null,
    });
    expect(uids(day1)).toEqual(ORDER);
    expect(steps(day1)).toEqual([1, 2, 3]);
    expect(day1.places.map((p) => [p.startTime, p.endTime, p.timePending])).toEqual([
      ["07:00", "07:40", false],
      ["08:00", "08:40", false],
      ["09:00", "09:40", false],
    ]);
    expect(day1.places[0]).toMatchObject({
      timeRangeLabel: "07:00 – 07:40",
      stayTimeMinutes: 40,
      stayLabel: "40분",
      moveToNext: { durationMinutes: 5, durationLabel: "약 5분" },
      // 순서와 무관한 값은 draft 값 그대로
      placeName: "장소2",
      originalStep: 2,
      orderChanged: true,
    });
    expect(day1.places[0].reason).toBeUndefined();
    expect(day1.places[2].moveToNext).toBeNull();
  });

  it("지금 draft 순서와 다른 order 의 미리보기는 저장하지 않고, 순서를 또 바꾸면 반영되지 않는다", () => {
    const state = moved();
    expect(previewed(state, ["1-3", "1-2", "1-1"])).toBe(state);
    // draft 가 없는(안 바뀐) 일차도 무시
    const clean = createEditState(days);
    expect(previewed(clean, ["1-1", "1-2", "1-3"])).toBe(clean);

    let next = previewed(state);
    next = editReducer(next, { type: "move", dayIndex: 0, fromIndex: 1, toIndex: 2 });
    expect(next.preview[0]).toBeDefined(); // 지우지는 않지만
    const day1 = view(next)[0];
    expect(day1.previewed).toBeUndefined(); // order 가 달라 반영 안 됨
    expect(day1.places.every((p) => p.timePending && p.moveToNext === null)).toBe(true);
    expect(day1).toMatchObject({ totalMoveLabel: null, isTotalEstimate: false });
  });

  it("revert·saved 는 그 일차 미리보기를 지운다", () => {
    const state = previewed(moved());
    expect(editReducer(state, { type: "revert", dayIndex: 0 }).preview).toEqual({});
    const saved = editReducer(state, { type: "saved", dayIndex: 0, day: days[0] });
    expect(saved.preview).toEqual({});
    expect(saved.draft).toEqual({});
  });

  it("restoreInitial 은 미리보기를 지우고, 처음 일정 그대로면 미리보기가 있어도 처음 값을 쓴다", () => {
    const [p1, p2, p3] = days[0].places;
    const savedDay = { ...days[0], places: [p2, p1, p3], totalMoveLabel: "저장본 합계" };
    let state = editReducer(createEditState(days), { type: "saved", dayIndex: 0, day: savedDay });
    state = editReducer(state, { type: "move", dayIndex: 0, fromIndex: 0, toIndex: 1 }); // 처음 순서
    expect(state.draft[0]).toEqual(["1-1", "1-2", "1-3"]);
    state = previewed(state, ["1-1", "1-2", "1-3"]);
    const day1 = view(state)[0];
    expect(day1.restoresInitial).toBe(true);
    expect(day1.previewed).toBeUndefined();
    expect(day1).toMatchObject({ totalMoveLabel: "30분", routeDescription: "AI 설명" });
    expect(day1.places[0].startTime).toBe("11:00");

    expect(editReducer(state, { type: "restoreInitial", dayIndex: 0 }).preview).toEqual({});
  });

  it("저장 요청: 미리보기가 반영된 일차는 미리보기 시각을 보낸다 (없으면 시각 없음)", () => {
    const state = previewed(moved());
    const request = toScheduleSaveRequest(view(state)[0]);
    expect(request.places.map((p) => [p.startTime, p.endTime])).toEqual([
      ["07:00", "07:40"],
      ["08:00", "08:40"],
      ["09:00", "09:40"],
    ]);
    const withoutPreview = toScheduleSaveRequest(view(moved())[0]);
    expect(withoutPreview.places.every((p) => !("startTime" in p) && !("endTime" in p))).toBe(true);
  });
});

describe("동선 최적화 (#42)", () => {
  // uid 규칙은 toPlaceUids 와 같다: 같은 장소가 또 나오면 -2
  const viewDay = (entries) => ({
    scheduleId: 101,
    places: entries.map(([uid, placeId]) => ({ uid, placeId })),
  });
  const plain = viewDay([
    ["101-1", 1],
    ["101-2", 2],
    ["101-3", 3],
    ["101-4", 4],
  ]);
  const repeated = viewDay([
    ["101-1", 1],
    ["101-2", 2],
    ["101-1-2", 1],
    ["101-3", 3],
  ]);

  it("toScheduleOptimizeRequest: 지금 순서, pinFirst 는 false, 고정은 fixedUids 로만", () => {
    expect(toScheduleOptimizeRequest(plain, ["101-1", "101-3"])).toEqual({
      pinFirst: false,
      places: [
        { placeId: 1, fixed: true },
        { placeId: 2, fixed: false },
        { placeId: 3, fixed: true },
        { placeId: 4, fixed: false },
      ],
    });
    expect(toScheduleOptimizeRequest(plain, new Set(["101-4"])).places.map((p) => p.fixed)).toEqual(
      [false, false, false, true],
    );
    expect(toScheduleOptimizeRequest(plain).places.every((p) => !p.fixed)).toBe(true);
    // 같은 장소가 두 번이면 uid 로 따로 고정한다
    expect(toScheduleOptimizeRequest(repeated, ["101-1-2"]).places.map((p) => p.fixed)).toEqual([
      false,
      false,
      true,
      false,
    ]);
  });

  it("hasRepeatedPlaces", () => {
    expect(hasRepeatedPlaces(plain)).toBe(false);
    expect(hasRepeatedPlaces(repeated)).toBe(true);
    expect(hasRepeatedPlaces(viewDay([]))).toBe(false);
  });

  it("orderFromOptimized: placeId 순서 → uid 순서", () => {
    expect(orderFromOptimized(plain, [1, 3, 2, 4])).toEqual(["101-1", "101-3", "101-2", "101-4"]);
  });

  it("orderFromOptimized: 같은 장소는 응답에 나온 차례대로 지금 순서의 uid 를 짝짓는다", () => {
    expect(orderFromOptimized(repeated, [1, 1, 3, 2])).toEqual([
      "101-1",
      "101-1-2",
      "101-3",
      "101-2",
    ]);
    expect(orderFromOptimized(repeated, [3, 1, 2, 1])).toEqual([
      "101-3",
      "101-1",
      "101-2",
      "101-1-2",
    ]);
  });

  it("orderFromOptimized: 구성이 다르면 null", () => {
    expect(orderFromOptimized(plain, [1, 2, 3])).toBeNull(); // 빠짐
    expect(orderFromOptimized(plain, [1, 2, 3, 9])).toBeNull(); // 모르는 장소
    expect(orderFromOptimized(plain, [1, 1, 2, 3])).toBeNull(); // 한 번뿐인 장소가 두 번
    expect(orderFromOptimized(repeated, [1, 2, 3, 3])).toBeNull();
    expect(orderFromOptimized(plain, null)).toBeNull();
  });

  describe("reorderDay / editReducer reorder", () => {
    const days = [day(1, 4), day(2, 2)];

    it("재배열이면 draft 로, 저장 순서와 같아지면 draft 를 지운다", () => {
      const draft = reorderDay(EMPTY_DRAFT, days, 0, ["1-1", "1-3", "1-2", "1-4"]);
      expect(draft).toEqual({ 0: ["1-1", "1-3", "1-2", "1-4"] });
      expect(reorderDay(draft, days, 0, ["1-1", "1-2", "1-3", "1-4"])).toEqual({});
    });

    it("지금 순서의 재배열이 아니면(장소 추가·누락·다른 일차) 그대로", () => {
      expect(reorderDay(EMPTY_DRAFT, days, 0, ["1-1", "1-2", "1-3"])).toBe(EMPTY_DRAFT);
      expect(reorderDay(EMPTY_DRAFT, days, 0, ["1-1", "1-2", "1-3", "2-1"])).toBe(EMPTY_DRAFT);
      expect(reorderDay(EMPTY_DRAFT, days, 0, ["1-1", "1-1", "1-2", "1-3"])).toBe(EMPTY_DRAFT);
      expect(reorderDay(EMPTY_DRAFT, days, 9, ["1-1"])).toBe(EMPTY_DRAFT);
      expect(reorderDay(EMPTY_DRAFT, days, 0, null)).toBe(EMPTY_DRAFT);
    });

    it("삭제가 있는 draft 에서는 남은 장소의 재배열만 받는다", () => {
      const removed = removePlace(EMPTY_DRAFT, days, 0, "1-2");
      expect(reorderDay(removed, days, 0, ["1-4", "1-1", "1-3"])).toEqual({
        0: ["1-4", "1-1", "1-3"],
      });
      expect(reorderDay(removed, days, 0, ["1-4", "1-1", "1-3", "1-2"])).toBe(removed);
    });

    it("reorder 액션: 순서가 그대로면 상태를 바꾸지 않고, 바뀌면 미리보기는 순서로 걸러진다", () => {
      const state = createEditState(days);
      expect(
        editReducer(state, { type: "reorder", dayIndex: 0, order: ["1-1", "1-2", "1-3", "1-4"] }),
      ).toBe(state);
      const next = editReducer(state, {
        type: "reorder",
        dayIndex: 0,
        order: ["1-4", "1-3", "1-2", "1-1"],
      });
      expect(next.draft).toEqual({ 0: ["1-4", "1-3", "1-2", "1-1"] });
      const view = applyDraft(next.baseDays, next.draft, next.initialDays, next.preview);
      expect(view[0].dirty).toBe(true);
      expect(view[0].places.map((p) => p.step)).toEqual([1, 2, 3, 4]);
      // 최적화 전으로: 이전 순서로 다시 reorder
      expect(
        editReducer(next, { type: "reorder", dayIndex: 0, order: ["1-1", "1-2", "1-3", "1-4"] })
          .draft,
      ).toEqual({});
    });
  });
});

describe("저장 뒤 재조회 합치기 (refreshed, 결정 0035)", () => {
  const withIds = (d) => ({
    ...d,
    places: d.places.map((p) => ({ ...p, placeId: 100 + p.step, reason: `옛 이유 ${p.step}` })),
  });
  const saved = { ...withIds(day(1, 3)), routeDescription: null };
  const fresh = {
    ...saved,
    routeDescription: "새 설명",
    totalMoveMinutes: 999, // 이동 정보·시각 등은 합치지 않는다
    places: saved.places.map((p) => ({
      ...p,
      reason: `새 이유 ${p.step}`,
      startTime: "23:00",
      memo: "다른 메모",
    })),
  };

  it("reason·routeDescription 만 uid 별로 합치고 나머지는 저장 값 그대로", () => {
    const merged = mergeRefreshedDay(saved, fresh);
    expect(merged.routeDescription).toBe("새 설명");
    expect(merged.totalMoveMinutes).toBe(saved.totalMoveMinutes);
    expect(merged.places.map((p) => p.reason)).toEqual(["새 이유 1", "새 이유 2", "새 이유 3"]);
    expect(merged.places.map((p) => p.startTime)).toEqual(saved.places.map((p) => p.startTime));
    expect(merged.places.every((p) => p.memo === undefined)).toBe(true);
  });

  it("placeId 순서나 일차가 다르면 null", () => {
    const reversed = { ...fresh, places: [...fresh.places].reverse() };
    expect(mergeRefreshedDay(saved, reversed)).toBeNull();
    expect(mergeRefreshedDay(saved, { ...fresh, places: fresh.places.slice(1) })).toBeNull();
    expect(mergeRefreshedDay(saved, { ...fresh, scheduleId: 9 })).toBeNull();
    expect(mergeRefreshedDay(undefined, fresh)).toBeNull();
  });

  it("편집 중인 일차도 draft·preview·initialDays 는 그대로 두고 baseDays 의 문구만 바꾼다", () => {
    const initial = [withIds(day(1, 3)), withIds(day(2, 2))];
    let state = editReducer(createEditState(initial), { type: "saved", dayIndex: 0, day: saved });
    state = editReducer(state, { type: "move", dayIndex: 0, fromIndex: 0, toIndex: 2 });
    const draftBefore = state.draft;
    const previewBefore = state.preview;

    const next = editReducer(state, { type: "refreshed", dayIndex: 0, day: fresh });
    expect(next.draft).toBe(draftBefore);
    expect(next.preview).toBe(previewBefore);
    expect(next.initialDays).toBe(initial);
    expect(next.baseDays[0].routeDescription).toBe("새 설명");
    expect(next.baseDays[1]).toBe(state.baseDays[1]);
    // 화면(draft 순서)에서도 새 이유가 보인다
    const view = applyDraft(next.baseDays, next.draft, next.initialDays, next.preview)[0];
    expect(view.dirty).toBe(true);
    expect(uids(view)).toEqual(["1-2", "1-3", "1-1"]);
    expect(view.places.map((p) => p.reason)).toEqual(["새 이유 2", "새 이유 3", "새 이유 1"]);
  });

  it("합칠 수 없으면 상태를 바꾸지 않는다", () => {
    const state = editReducer(createEditState([saved]), { type: "saved", dayIndex: 0, day: saved });
    const reversed = { ...fresh, places: [...fresh.places].reverse() };
    expect(editReducer(state, { type: "refreshed", dayIndex: 0, day: reversed })).toBe(state);
    expect(editReducer(state, { type: "refreshed", dayIndex: 5, day: fresh })).toBe(state);
  });
});
