import { MOCK_TRIP } from "./tripApi.mock";
import { ESTIMATE_PREFIX, toPlaceUids, toTripView } from "./toTripView";
import { WEATHER_TRIP, WEATHER_TRIP_NOW } from "./__fixtures__/tripDetail.weather";

const clone = (value) => JSON.parse(JSON.stringify(value));

// 일정 보강 필드(moveToNext, totalMoveMinutes, totalDistanceMeters, routeDescription, memo)가 빠진 응답.
function withoutAssumedFields(raw) {
  return {
    ...raw,
    dailySchedules: raw.dailySchedules.map((day) => {
      const rest = { ...day };
      delete rest.totalMoveMinutes;
      delete rest.totalDistanceMeters;
      delete rest.routeDescription;
      return {
        ...rest,
        places: day.places.map((p) => {
          const place = { ...p };
          delete place.moveToNext;
          delete place.memo;
          return place;
        }),
      };
    }),
  };
}

describe("toTripView", () => {
  it("여행 정보를 화면용으로 바꾼다 (제목이 없으면 '지역명 n박 m일')", () => {
    const view = toTripView(MOCK_TRIP);
    expect(view).toMatchObject({
      tripId: 1,
      status: "COMPLETED",
      isCompleted: true,
      title: "제주 2박 3일",
      dateRangeLabel: "10.10 – 10.12",
      travelerLabel: "2명",
      transportLabel: "자동차",
    });
    expect(view.days.map((d) => d.dayNumber)).toEqual([1, 2, 3]);
  });

  it("제목이 있으면 그대로 쓰고, 당일 여행은 '당일치기' 로 표시한다", () => {
    expect(toTripView({ ...MOCK_TRIP, title: "우리 제주 여행" }).title).toBe("우리 제주 여행");
    expect(toTripView({ ...MOCK_TRIP, startDate: "2026-10-10", endDate: "2026-10-10" }).title).toBe(
      "제주 당일치기",
    );
    expect(toTripView({ ...MOCK_TRIP, regionName: null }).title).toBe("여행 2박 3일");
  });

  it("COMPLETED 가 아니면 isCompleted 가 false 다", () => {
    expect(toTripView({ ...MOCK_TRIP, status: "FAILED" }).isCompleted).toBe(false);
    expect(toTripView({ ...MOCK_TRIP, status: "GENERATING" }).isCompleted).toBe(false);
  });

  it("일차·장소를 dayNumber·step 순으로 정렬한다", () => {
    const [day1, day2] = MOCK_TRIP.dailySchedules;
    const shuffled = {
      ...MOCK_TRIP,
      dailySchedules: [{ ...day2, places: [...day2.places].reverse() }, day1],
    };
    const view = toTripView(shuffled);
    expect(view.days.map((d) => d.dayNumber)).toEqual([1, 2]);
    expect(view.days[1].places.map((p) => p.step)).toEqual([1, 2, 3, 4, 5]);
    // 정렬 후 마지막 장소에는 다음 구간이 없다
    expect(view.days[1].places.at(-1).moveToNext).toBeNull();
    expect(view.days[1].places[0].moveToNext).not.toBeNull();
  });

  it("장소마다 저장해도 바뀌지 않는 uid(`scheduleId-placeId`)를 붙인다", () => {
    const view = toTripView(MOCK_TRIP);
    const day = view.days[0];
    expect(day.places.map((p) => p.uid)).toEqual(
      day.places.map((p) => `${day.scheduleId}-${p.placeId}`),
    );
    const all = view.days.flatMap((d) => d.places.map((p) => p.uid));
    expect(new Set(all).size).toBe(all.length); // 일차가 달라도 겹치지 않는다
  });

  it("같은 일차에 같은 장소가 또 나오면 등장 순서대로 -2, -3 을 붙인다", () => {
    expect(
      toPlaceUids(7, [{ placeId: 1 }, { placeId: 2 }, { placeId: 1 }, { placeId: 1 }]),
    ).toEqual(["7-1", "7-2", "7-1-2", "7-1-3"]);
    const raw = clone(MOCK_TRIP);
    const [first, second] = raw.dailySchedules[0].places;
    raw.dailySchedules[0].places = [first, { ...second, placeId: first.placeId }];
    expect(toTripView(raw).days[0].places.map((p) => p.uid)).toEqual(["101-1001", "101-1001-2"]);
  });

  it("일차·장소 표시값을 만든다", () => {
    const day = toTripView(MOCK_TRIP).days[1];
    expect(day).toMatchObject({
      shortDateLabel: "10.11",
      longDateLabel: "10월 11일 (일)",
      weatherLabel: "맑음 21°",
    });
    expect(day.places[3]).toMatchObject({
      step: 4,
      placeName: "비자림",
      categoryLabel: "레포츠",
      timeRangeLabel: "14:00 – 15:30",
      stayLabel: "1시간 30분",
      isIndoor: false,
      reason: "햇빛이 강한 오후 시간이라 그늘진 숲길을 배치했어요.",
      imageUrl: null,
    });
  });

  it("시각은 'HH:mm:ss' 로 와도 'HH:mm' 으로 맞추고, 시각이 없으면 null 이다", () => {
    const raw = clone(MOCK_TRIP);
    raw.dailySchedules[0].places[0].startTime = "10:00:00";
    raw.dailySchedules[0].places[0].endTime = null;
    raw.dailySchedules[0].places[1].startTime = null;
    raw.dailySchedules[0].places[1].endTime = null;
    raw.dailySchedules[0].places[1].stayTimeMinutes = null;
    const [first, second] = toTripView(raw).days[0].places;
    expect(first.timeRangeLabel).toBe("10:00");
    expect(second.timeRangeLabel).toBeNull();
    expect(second.stayLabel).toBeNull();
  });

  describe("일정 보강 필드 (moveToNext·일자 합계·routeDescription·memo)", () => {
    it("있으면 표시값까지 만든다", () => {
      const day = toTripView(MOCK_TRIP).days[1];
      expect(day.routeDescription).toMatch(/^동쪽 해안의 일출 명소/);
      expect(day.totalMoveLabel).toBe("1시간 13분");
      expect(day.totalDistanceLabel).toBe("47.9km");
      expect(day.places[0].memo).toBe("메모 · 등반로 왕복 약 50분");
      expect(day.places[2].moveToNext).toEqual({
        durationMinutes: 38,
        distanceMeters: 27000,
        source: "KAKAO",
        isEstimate: false,
        backtrack: false,
        durationLabel: "38분",
        distanceLabel: "27km",
      });
    });

    it("없으면 모두 null 이고 가짜 값을 만들지 않는다", () => {
      const view = toTripView(withoutAssumedFields(MOCK_TRIP));
      view.days.forEach((day) => {
        expect(day.routeDescription).toBeNull();
        expect(day.totalMoveMinutes).toBeNull();
        expect(day.totalDistanceMeters).toBeNull();
        expect(day.totalMoveLabel).toBeNull();
        expect(day.totalDistanceLabel).toBeNull();
        day.places.forEach((place) => {
          expect(place.moveToNext).toBeNull();
          expect(place.memo).toBeNull();
        });
      });
      // 실제 응답에 있는 필드는 그대로
      expect(view.days[1].places[3].reason).toMatch(/그늘진 숲길/);
    });

    it("moveToNext 값이 숫자가 아니면 없는 것으로 본다", () => {
      const raw = clone(MOCK_TRIP);
      raw.dailySchedules[0].places[0].moveToNext = { durationMinutes: "8분" };
      raw.dailySchedules[0].places[1].moveToNext = { durationMinutes: 5, distanceMeters: null };
      const [first, second] = toTripView(raw).days[0].places;
      expect(first.moveToNext).toBeNull();
      expect(second.moveToNext).toEqual({
        durationMinutes: 5,
        distanceMeters: null,
        source: null,
        isEstimate: false,
        backtrack: false,
        durationLabel: "5분",
        distanceLabel: null,
      });
    });
  });

  describe("추정 이동값 '약' 표시 (결정 0021)", () => {
    it("'약' 뒤는 줄바꿈 없는 공백이다", () => {
      expect(ESTIMATE_PREFIX).toBe("약\u00A0");
    });

    it("KAKAO 구간은 라벨을 그대로 쓴다", () => {
      const day = toTripView(MOCK_TRIP).days[0];
      expect(day.places[0].moveToNext).toMatchObject({
        source: "KAKAO",
        isEstimate: false,
        backtrack: false,
        durationLabel: "8분",
        distanceLabel: "2.3km",
      });
      expect(day).toMatchObject({
        isTotalEstimate: false,
        totalMoveLabel: "52분",
        totalDistanceLabel: "31.2km",
      });
    });

    it("ESTIMATE 구간은 시간·거리 라벨 앞에 '약 ' 을 붙인다", () => {
      const move = toTripView(MOCK_TRIP).days[2].places[1].moveToNext;
      expect(move).toEqual({
        durationMinutes: 23,
        distanceMeters: 15800,
        source: "ESTIMATE",
        isEstimate: true,
        backtrack: false,
        durationLabel: `${ESTIMATE_PREFIX}23분`,
        distanceLabel: `${ESTIMATE_PREFIX}15.8km`,
      });
    });

    it("KAKAO·ESTIMATE 가 섞인 일자는 합계에도 '약 ' 을 붙인다", () => {
      const day = toTripView(MOCK_TRIP).days[2];
      expect(day.places[0].moveToNext.durationLabel).toBe("18분");
      expect(day.places[1].moveToNext.durationLabel).toBe(`${ESTIMATE_PREFIX}23분`);
      expect(day).toMatchObject({
        isTotalEstimate: true,
        totalMoveMinutes: 41,
        totalDistanceMeters: 29400,
        totalMoveLabel: `${ESTIMATE_PREFIX}41분`,
        totalDistanceLabel: `${ESTIMATE_PREFIX}29.4km`,
      });
    });

    it("source 가 없으면 KAKAO 와 같게 '약' 없이 표시한다", () => {
      const raw = clone(MOCK_TRIP);
      raw.dailySchedules[2].places.forEach((place) => {
        if (place.moveToNext) delete place.moveToNext.source;
      });
      const day = toTripView(raw).days[2];
      expect(day.places[1].moveToNext).toMatchObject({
        source: null,
        isEstimate: false,
        backtrack: false,
        durationLabel: "23분",
        distanceLabel: "15.8km",
      });
      expect(day).toMatchObject({
        isTotalEstimate: false,
        totalMoveLabel: "41분",
        totalDistanceLabel: "29.4km",
      });
    });
  });

  describe("moveToNext.backtrack (PR #51 가정 필드)", () => {
    it("backtrack 이 true 면 true", () => {
      const raw = clone(MOCK_TRIP);
      raw.dailySchedules[0].places[1].moveToNext.backtrack = true;
      const [first, second] = toTripView(raw).days[0].places;
      expect(second.moveToNext.backtrack).toBe(true);
      expect(first.moveToNext.backtrack).toBe(false);
    });

    it("없거나 true 가 아니면 false", () => {
      const raw = clone(MOCK_TRIP);
      raw.dailySchedules[0].places[0].moveToNext.backtrack = "true";
      const [first, second] = toTripView(raw).days[0].places;
      expect(first.moveToNext.backtrack).toBe(false);
      expect(second.moveToNext.backtrack).toBe(false);
    });
  });

  it("날씨 값이 없으면 weatherLabel 이 null 이다", () => {
    const raw = clone(MOCK_TRIP);
    raw.dailySchedules[0].weatherCondition = null;
    raw.dailySchedules[0].temperature = null;
    expect(toTripView(raw).days[0].weatherLabel).toBeNull();
  });

  describe("날씨 (dayWeather)", () => {
    it("일차마다 weather 를 붙인다 (예보 / 예보 전 / 상태 없음)", () => {
      const days = toTripView(WEATHER_TRIP, { now: WEATHER_TRIP_NOW }).days;
      expect(days.map((d) => d.weather?.label ?? null)).toEqual([
        "흐림 최고 19°",
        "비 최고 16°",
        "눈 최고 0°",
        "예보 전",
        null,
      ]);
      expect(days[1].weather).toMatchObject({ isForecast: true, alertLabel: "비 예보" });
      expect(days[3].weather).toMatchObject({ isForecast: false, alertLabel: null });
    });

    it("now 를 넘기면 지난 예보 전 일차는 weather 가 null", () => {
      const after = new Date("2026-12-19T00:00:00+09:00"); // 4일차(12/18) 다음 날
      const days = toTripView(WEATHER_TRIP, { now: after }).days;
      expect(days[3].weather).toBeNull();
      expect(days[0].weather).toMatchObject({ isForecast: true }); // 지난 예보는 그대로
    });

    it("예보 일차가 있으면 weatherSummary 를 그대로 둔다", () => {
      expect(toTripView(WEATHER_TRIP).weatherSummary).toBe(
        "둘째 날 비, 셋째 날 눈 예보가 있어 실내 위주로 구성했어요.",
      );
    });

    it("예보 일차가 하나도 없으면 weatherSummary 는 null", () => {
      const raw = clone(WEATHER_TRIP);
      raw.dailySchedules = raw.dailySchedules.slice(3);
      expect(toTripView(raw).weatherSummary).toBeNull();
    });

    it("weatherSummary 가 비어 있으면 null", () => {
      expect(toTripView({ ...WEATHER_TRIP, weatherSummary: "  " }).weatherSummary).toBeNull();
      expect(toTripView({ ...WEATHER_TRIP, weatherSummary: undefined }).weatherSummary).toBeNull();
    });
  });
});
