import { NATIONAL_VIEW, REGION_GEO } from "../map/regionGeo";
import { REGIONS } from "../trip-request/tripRequestOptions";

const PLACES_VIEW_LEVEL = 10;

// 장소가 없는 일차에 보여줄 지도 중심.
// 1) 대표 지역 코드가 TourAPI 코드면 그 지역 좌표, 2) 지역 이름으로 찾기,
// 3) 다른 일차 장소들의 가운데, 4) 전국 보기 순으로 정한다.
// (BE trip.regionCode 는 region_code(예: JEJU) 일 수 있어 이름으로도 찾는다)
export function getRegionView(trip) {
  const byCode = REGION_GEO[trip.regionCode];
  if (byCode) return { center: byCode.center, level: byCode.level };

  const name = trip.regionName ?? "";
  const region = name && REGIONS.find((r) => name.startsWith(r.label) || r.label.startsWith(name));
  const byName = region && REGION_GEO[region.value];
  if (byName) return { center: byName.center, level: byName.level };

  const places = trip.days.flatMap((day) => day.places);
  if (places.length > 0) {
    const sum = places.reduce(
      (acc, p) => ({ lat: acc.lat + p.latitude, lng: acc.lng + p.longitude }),
      { lat: 0, lng: 0 },
    );
    return {
      center: { lat: sum.lat / places.length, lng: sum.lng / places.length },
      level: PLACES_VIEW_LEVEL,
    };
  }
  return NATIONAL_VIEW;
}
