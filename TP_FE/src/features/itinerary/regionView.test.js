import { NATIONAL_VIEW, REGION_GEO } from "../map/regionGeo";
import { getRegionView } from "./regionView";

const place = (latitude, longitude) => ({ latitude, longitude });

describe("getRegionView", () => {
  it("TourAPI 지역 코드면 그 지역 좌표를 쓴다", () => {
    expect(getRegionView({ regionCode: "39", regionName: null, days: [] })).toEqual({
      center: REGION_GEO["39"].center,
      level: REGION_GEO["39"].level,
    });
  });

  it("region_code(예: JEJU)면 지역 이름으로 찾는다", () => {
    expect(getRegionView({ regionCode: "JEJU", regionName: "제주", days: [] }).center).toEqual(
      REGION_GEO["39"].center,
    );
  });

  it("지역을 못 찾으면 다른 일차 장소들의 가운데, 그것도 없으면 전국 보기", () => {
    const trip = {
      regionCode: "X",
      regionName: "모름",
      days: [{ places: [place(33, 126)] }, { places: [place(34, 127)] }, { places: [] }],
    };
    expect(getRegionView(trip)).toEqual({ center: { lat: 33.5, lng: 126.5 }, level: 10 });
    expect(getRegionView({ regionCode: "X", regionName: null, days: [] })).toEqual(NATIONAL_VIEW);
  });
});
