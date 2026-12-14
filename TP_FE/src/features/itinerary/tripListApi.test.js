import { apiClient } from "../../api/client";
import { env } from "../../config/env";
import {
  getMyTrips,
  normalizeTripList,
  normalizeTripListItem,
  TRIP_LIST_PATH,
} from "./tripListApi";

jest.mock("../../api/client", () => ({ apiClient: { get: jest.fn() } }));

const ITEM = {
  tripId: 3,
  title: "강릉 1박 2일",
  regionNames: ["강원"],
  startDate: "2026-12-24",
  endDate: "2026-12-25",
  dayCount: 2,
  createdAt: "2026-12-01T00:00:00Z",
  updatedAt: "2026-12-02T00:00:00Z",
};

describe("normalizeTripList", () => {
  it.each([
    ["배열", [ITEM]],
    ["ApiResponse<배열>", { success: true, data: [ITEM] }],
    ["ApiResponse<Page>(content)", { success: true, data: { content: [ITEM], totalElements: 1 } }],
    ["페이지 객체(items)", { items: [ITEM] }],
    ["페이지 객체(trips)", { trips: [ITEM] }],
  ])("%s 응답을 같은 내부 형태로 바꾼다", (_label, body) => {
    expect(normalizeTripList(body)).toEqual([
      {
        tripId: "3",
        title: "강릉 1박 2일",
        regionNames: ["강원"],
        startDate: "2026-12-24",
        endDate: "2026-12-25",
        dayCount: 2,
        createdAt: "2026-12-01T00:00:00Z",
        updatedAt: "2026-12-02T00:00:00Z",
      },
    ]);
  });

  it("빈 응답·모르는 형태는 빈 목록", () => {
    expect(normalizeTripList(null)).toEqual([]);
    expect(normalizeTripList({ success: true, data: null })).toEqual([]);
    expect(normalizeTripList({ foo: 1 })).toEqual([]);
  });

  it("받은 순서를 그대로 두고(정렬 안 함) tripId 없는 항목은 뺀다", () => {
    const list = normalizeTripList([{ tripId: 9 }, { title: "id 없음" }, { id: 1 }, null]);
    expect(list.map((t) => t.tripId)).toEqual(["9", "1"]);
  });

  it("지역명은 regionNames · regions[].regionName · regionName 중 있는 것을 쓴다", () => {
    expect(normalizeTripListItem({ tripId: 1, regionName: "제주" }).regionNames).toEqual(["제주"]);
    expect(
      normalizeTripListItem({ tripId: 1, regions: [{ regionName: "부산" }, { name: "경남" }] })
        .regionNames,
    ).toEqual(["부산", "경남"]);
    expect(normalizeTripListItem({ tripId: 1 }).regionNames).toEqual([]);
  });

  it("일차 수가 없으면 시작·종료일로 센다", () => {
    const base = { tripId: 1, startDate: "2026-10-11" };
    expect(normalizeTripListItem({ ...base, endDate: "2026-10-13" }).dayCount).toBe(3);
    expect(normalizeTripListItem({ ...base, endDate: "2026-10-11" }).dayCount).toBe(1);
    expect(normalizeTripListItem({ ...base, endDate: "2026-10-01" }).dayCount).toBeNull();
    expect(normalizeTripListItem({ tripId: 1, title: "  " }).title).toBeNull();
  });
});

describe("getMyTrips", () => {
  const original = { ...env };
  afterEach(() => Object.assign(env, original));

  it("GET /api/v1/trips 응답을 정규화해 돌려준다", async () => {
    env.useMock = false;
    apiClient.get.mockResolvedValue({ data: { success: true, data: [ITEM] } });
    const trips = await getMyTrips();
    expect(apiClient.get).toHaveBeenCalledWith(TRIP_LIST_PATH);
    expect(TRIP_LIST_PATH).toBe("/api/v1/trips");
    expect(trips[0].tripId).toBe("3");
  });
});
