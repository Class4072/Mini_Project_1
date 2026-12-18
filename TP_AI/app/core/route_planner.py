import math
from typing import List, Dict, Any, Optional
from app.schemas.ai import MapViewport, MapBounds


class RoutePlanner:
    """위경도 좌표를 활용한 거리 계산, 최적 동선 정렬 및 일자별 일정 분할 엔진"""

    EARTH_RADIUS_KM = 6371.0  # 지구 반경 (km)
    AVERAGE_SPEED_KMH = 35.0  # 여행지 간 기본 평균 이동 속도 (시속 35km 기준)

    @classmethod
    def calculate_distance_km(cls, lat1: float, lon1: float, lat2: float, lon2: float) -> float:
        """Haversine 공식 기반 두 지점 간의 직선 거리(km) 계산 (부동소수점 도메인 에러 방어)"""
        d_lat = math.radians(lat2 - lat1)
        d_lon = math.radians(lon2 - lon1)
        a = (
            math.sin(d_lat / 2) ** 2
            + math.cos(math.radians(lat1))
            * math.cos(math.radians(lat2))
            * math.sin(d_lon / 2) ** 2
        )
        # 부동소수점 정밀도 오차로 인한 math domain error 방어
        a = min(1.0, max(0.0, a))
        c = 2 * math.atan2(math.sqrt(a), math.sqrt(max(0.0, 1.0 - a)))
        return round(cls.EARTH_RADIUS_KM * c, 2)

    @classmethod
    def estimate_travel_time_min(cls, distance_km: float, transport: Optional[str] = None) -> int:
        """이동 수단(CAR/PUBLIC_TRANSIT/WALK) 및 거리에 따른 정밀 예상 소요 시간(분) 계산"""
        if distance_km <= 0.1:
            return 0

        transport_clean = (transport or "CAR").upper()
        if "WALK" in transport_clean or "도보" in transport_clean:
            # 도보: 평균 4.5km/h, 도로 굴곡률 1.15
            hours = (distance_km * 1.15) / 4.5
            return max(3, int(math.ceil(hours * 60)))
        elif "TRANSIT" in transport_clean or "대중교통" in transport_clean:
            # 대중교통: 평균 22km/h + 대기/환승 버퍼 8분
            hours = (distance_km * 1.25) / 22.0
            return max(8, int(math.ceil(hours * 60)) + 8)
        else:
            # 자가용/렌터카 (CAR): 평균 38km/h, 도로 굴곡률 1.25 + 주차 버퍼 5분
            hours = (distance_km * 1.25) / 38.0
            return max(5, int(math.ceil(hours * 60)) + 5)

    @classmethod
    def calculate_map_viewport(cls, spots: List[Any]) -> Optional[MapViewport]:
        """장소 목록의 위경도로부터 카카오맵 중심 좌표 및 뷰포트 Bounds 계산"""
        valid_coords = []
        for s in spots:
            lat = s.get("latitude") if isinstance(s, dict) else getattr(s, "latitude", None)
            lon = s.get("longitude") if isinstance(s, dict) else getattr(s, "longitude", None)
            if lat is not None and lon is not None:
                valid_coords.append((float(lat), float(lon)))

        if not valid_coords:
            return None

        lats = [c[0] for c in valid_coords]
        lons = [c[1] for c in valid_coords]

        min_lat, max_lat = min(lats), max(lats)
        min_lon, max_lon = min(lons), max(lons)

        center_lat = round(sum(lats) / len(lats), 6)
        center_lon = round(sum(lons) / len(lons), 6)

        return MapViewport(
            centerLatitude=center_lat,
            centerLongitude=center_lon,
            bounds=MapBounds(
                minLatitude=round(min_lat, 6),
                maxLatitude=round(max_lat, 6),
                minLongitude=round(min_lon, 6),
                maxLongitude=round(max_lon, 6),
            ),
        )

    @classmethod
    def optimize_spot_order(cls, spots: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
        """Greedy Nearest Neighbor 기법을 적용하여 이동 거리를 최소화하는 순서로 스팟 정렬"""
        if len(spots) <= 2:
            return spots

        unvisited = spots.copy()
        # 첫 번째 스팟을 시작점으로 선정
        current = unvisited.pop(0)
        ordered = [current]

        while unvisited:
            next_spot = min(
                unvisited,
                key=lambda s: cls.calculate_distance_km(
                    current["latitude"], current["longitude"],
                    s["latitude"], s["longitude"]
                ),
            )
            unvisited.remove(next_spot)
            ordered.append(next_spot)
            current = next_spot

        return ordered

    TRANSPORT_LIMITS: Dict[str, Dict[str, float]] = {
        "WALK": {"max_km": 2.5, "max_min": 35, "decay": 1.8},
        "PUBLIC_TRANSIT": {"max_km": 15.0, "max_min": 60, "decay": 0.7},
        "CAR": {"max_km": 40.0, "max_min": 75, "decay": 0.25},
    }

    @classmethod
    def get_transport_limits(cls, transport: Optional[str]) -> Dict[str, float]:
        key = (transport or "PUBLIC_TRANSIT").strip().upper()
        if key in ("도보", "WALK"):
            return cls.TRANSPORT_LIMITS["WALK"]
        if key in ("자동차", "CAR"):
            return cls.TRANSPORT_LIMITS["CAR"]
        return cls.TRANSPORT_LIMITS["PUBLIC_TRANSIT"]

    @classmethod
    def optimize_category_aware_itinerary(
        cls,
        spots: List[Dict[str, Any]],
        travel_days: int = 1,
        spots_per_day: int = 4,
        start_anchor: Optional[Dict[str, Any]] = None,
        transport: Optional[str] = "PUBLIC_TRANSIT",
    ) -> List[List[Dict[str, Any]]]:
        """식사 시간대 식당 배치 및 [식사 ➡️ 카페 or 컨텐츠] 자연스러운 시퀀스 & 거점 앵커링 동선 가중치 최적화"""
        if not spots:
            return []

        # 1. 카테고리별 분류 풀 생성
        def is_restaurant(s):
            cat = s.get("category", "")
            return cat == "RESTAURANT" or any(k in cat for k in ["맛집", "식당", "음식", "미식", "푸드", "요리", "수산물", "대구탕", "순두부", "고기", "밥"])

        def is_cafe(s):
            cat = s.get("category", "")
            return cat == "CAFE" or any(k in cat for k in ["카페", "디저트", "베이커리", "커피", "찻집", "티타임"])

        restaurants = [s for s in spots if is_restaurant(s)]
        cafes = [s for s in spots if is_cafe(s)]
        contents = [s for s in spots if not is_restaurant(s) and not is_cafe(s)]

        all_pool = spots.copy()
        used_ids = set()

        daily_grouped = []

        # 하루 방문 수에 따른 자연스러운 여행자 행동 패턴 시퀀스
        # [식사] 직후에는 반드시 [카페] 또는 [컨텐츠(가벼운 산책/전시)]가 순서대로 위치하도록 설계
        base_patterns = {
            3: ["content", "restaurant", "cafe"],  # 오전 명소 -> 점심 식사 -> 식사 후 카페
            4: ["content", "restaurant", "cafe", "content"],  # 오전 명소 -> 점심 식사 -> 식사 후 카페 -> 오후 컨텐츠
            5: ["content", "restaurant", "cafe", "content", "restaurant"],  # ... -> 저녁 식사
            6: ["content", "restaurant", "cafe", "content", "restaurant", "content"], # ... -> 저녁 후 야경/컨텐츠
        }

        pattern = base_patterns.get(
            spots_per_day,
            ["content", "restaurant", "cafe", "content"]
        )
        if spots_per_day > len(pattern):
            # 6곳 초과 시 [카페/컨텐츠]를 번갈아 추가
            extra = ["cafe", "content"] * ((spots_per_day - len(pattern) + 1) // 2)
            pattern.extend(extra[: spots_per_day - len(pattern)])
        elif spots_per_day < len(pattern):
            pattern = pattern[:spots_per_day]

        daily_grouped = []
        prev_day_last_spot = None  # 이전 일차의 마지막 장소 (일자 간 이동 점프 방지 앵커)

        for day in range(1, travel_days + 1):
            day_schedule: List[Dict[str, Any]] = []
            # Day 1: 시작 거점(KTX역/공항/숙소)이 주어지면 해당 위치부터 출발, Day 2+: 이전 일차의 마지막 장소 연계
            current_loc = start_anchor if (day == 1 and start_anchor) else prev_day_last_spot


            for step_idx, slot_type in enumerate(pattern, start=1):
                prev_slot = pattern[step_idx - 2] if step_idx > 1 else None
                is_post_meal = (prev_slot == "restaurant")  # 직전이 식사였는지 여부

                candidate_pool = []
                if slot_type == "restaurant":
                    candidate_pool = [s for s in restaurants if s["id"] not in used_ids]
                elif slot_type == "cafe":
                    candidate_pool = [s for s in cafes if s["id"] not in used_ids]
                else:
                    candidate_pool = [s for s in contents if s["id"] not in used_ids]

                # 해당 카테고리가 부족할 경우: 식사 직후면 [카페 or 컨텐츠] 중 남은 것 우선 선택
                if not candidate_pool and is_post_meal:
                    candidate_pool = [
                        s for s in all_pool
                        if s["id"] not in used_ids and not is_restaurant(s)
                    ]

                # 그래도 없으면 이전 카테고리와 연속 중복되지 않는 미방문 장소
                if not candidate_pool:
                    prev_cat = day_schedule[-1]["category"] if day_schedule else None
                    candidate_pool = [
                        s for s in all_pool
                        if s["id"] not in used_ids and s.get("category") != prev_cat
                    ]

                # 최종 잔여 풀
                if not candidate_pool:
                    candidate_pool = [s for s in all_pool if s["id"] not in used_ids]

                if not candidate_pool:
                    break

                limits = cls.get_transport_limits(transport)
                max_km = limits["max_km"]
                base_decay = limits["decay"]

                # 이동수단별 구간 최대 거리(max_km) 이내 후보 우선 필터링, 부족 시 점진 확대 (이슈 #95)
                if current_loc:
                    for mult in (1.0, 1.5, 2.5):
                        within_limit = [
                            s for s in candidate_pool
                            if cls.calculate_distance_km(
                                current_loc["latitude"], current_loc["longitude"],
                                s["latitude"], s["longitude"],
                            ) <= max_km * mult
                        ]
                        if within_limit:
                            candidate_pool = within_limit
                            break

                # 거리 가중치(Distance Weighting) 계산:
                # 특히 식사 직후 방문하는 카페/컨텐츠는 이동 피로도를 줄이기 위해 식당 인접 거리 가중치 대폭 적용
                def calculate_choice_priority(spot):
                    if not current_loc:
                        return spot.get("score", 1.0)

                    dist_km = cls.calculate_distance_km(
                        current_loc["latitude"], current_loc["longitude"],
                        spot["latitude"], spot["longitude"]
                    )

                    # 식사 직후 장소는 거리 페널티를 더 강하게 적용 (인접한 곳 선호)
                    dist_decay = base_decay * 1.5 if is_post_meal else base_decay
                    distance_factor = 1.0 / (1.0 + (dist_km * dist_decay))

                    base_score = spot.get("score", 1.0)
                    return base_score * distance_factor

                best_spot = max(candidate_pool, key=calculate_choice_priority)

                day_schedule.append(best_spot)
                used_ids.add(best_spot["id"])
                current_loc = best_spot

            if day_schedule:
                daily_grouped.append(day_schedule)
                prev_day_last_spot = day_schedule[-1]


        return daily_grouped



    @classmethod
    def build_itinerary(
        cls,
        spots: List[Dict[str, Any]],
        travel_days: int = 1,
        spots_per_day: int = 3,
    ) -> List[Dict[str, Any]]:
        """선정된 스팟들을 일자별(Day 1, Day 2...)로 나누고 이동 경로 및 소요 시간을 계산하여 일정 생성"""
        if not spots:
            return []

        # 1. 전체 이동 동선 최적화 정렬
        ordered_spots = cls.optimize_spot_order(spots)

        total_spots_needed = travel_days * spots_per_day
        selected_spots = ordered_spots[:total_spots_needed]

        itinerary = []
        spot_idx = 0

        for day in range(1, travel_days + 1):
            day_spots = selected_spots[spot_idx : spot_idx + spots_per_day]
            spot_idx += spots_per_day

            if not day_spots:
                break

            day_routes = []
            prev_spot = None

            for order_idx, spot in enumerate(day_spots, start=1):
                dist_km = 0.0
                travel_min = 0
                
                if prev_spot is not None:
                    dist_km = cls.calculate_distance_km(
                        prev_spot["latitude"], prev_spot["longitude"],
                        spot["latitude"], spot["longitude"]
                    )
                    travel_min = cls.estimate_travel_time_min(dist_km)

                meta = spot.get("metadata", {})
                stay_min = meta.get("estimated_stay_min", 60)

                day_routes.append({
                    "order": order_idx,
                    "spot_id": spot["id"],
                    "name": spot["name"],
                    "category": spot["category"],
                    "address": spot.get("address"),
                    "latitude": spot["latitude"],
                    "longitude": spot["longitude"],
                    "description": spot["description"],
                    "stay_duration_min": stay_min,
                    "distance_from_prev_km": dist_km,
                    "estimated_travel_min": travel_min,
                    "tags": meta.get("tags", []),
                })
                prev_spot = spot

            total_day_distance = sum(r["distance_from_prev_km"] for r in day_routes)
            total_day_travel_time = sum(r["estimated_travel_min"] for r in day_routes)

            itinerary.append({
                "day": day,
                "title": f"Day {day} 코스 탐방",
                "total_spots": len(day_routes),
                "total_distance_km": round(total_day_distance, 2),
                "total_travel_time_min": total_day_travel_time,
                "routes": day_routes,
            })

        return itinerary

    @classmethod
    def optimize_day_route(
        cls,
        places: List[Any],
        transport: Optional[str] = "PUBLIC_TRANSIT",
        pin_first: bool = True,
    ) -> Dict[str, Any]:
        """하루 장소 목록의 이동 시간·거리를 최소화하는 순서를 계산하고 전후 비교 및 제안 문구를 반환합니다.

        고정 규칙:
        - pin_first=True 이면 index 0(첫 장소) 위치 고정
        - place.fixed=True 인 장소는 원래 인덱스 위치에 고정
        - 나머지 자유 슬롯을 Nearest Neighbor + 자유 슬롯 맞바꾸기(pair swap)로 최적화
        """
        n = len(places)

        def get_attr(obj: Any, name: str, default: Any = None) -> Any:
            return obj.get(name, default) if isinstance(obj, dict) else getattr(obj, name, default)

        def total_metrics(seq: List[Any]) -> tuple[int, int]:
            total_min = 0
            total_meters = 0
            for i in range(len(seq) - 1):
                km = cls.calculate_distance_km(
                    float(get_attr(seq[i], "latitude")),
                    float(get_attr(seq[i], "longitude")),
                    float(get_attr(seq[i + 1], "latitude")),
                    float(get_attr(seq[i + 1], "longitude")),
                )
                total_meters += int(round(km * 1000))
                total_min += cls.estimate_travel_time_min(km, transport)
            return total_min, total_meters

        before_min, before_m = total_metrics(places)
        if n <= 2:
            return {
                "places": places,
                "before_min": before_min,
                "before_m": before_m,
                "after_min": before_min,
                "after_m": before_m,
                "suggestion": None,
            }

        fixed_indices = {
            idx
            for idx, p in enumerate(places)
            if (idx == 0 and pin_first) or bool(get_attr(p, "fixed", False))
        }
        free_indices = [idx for idx in range(n) if idx not in fixed_indices]

        if len(free_indices) <= 1:
            return {
                "places": places,
                "before_min": before_min,
                "before_m": before_m,
                "after_min": before_min,
                "after_m": before_m,
                "suggestion": None,
            }

        # 1. Nearest Neighbor 초기 배치 (이전 슬롯과 가장 가까운 자유 장소 선택)
        remaining = [places[idx] for idx in free_indices]
        result: List[Optional[Any]] = [places[i] if i in fixed_indices else None for i in range(n)]

        for idx in range(n):
            if result[idx] is not None:
                continue
            prev_place = result[idx - 1] if idx > 0 else None
            if prev_place is not None:
                best = min(
                    remaining,
                    key=lambda p: cls.calculate_distance_km(
                        float(get_attr(prev_place, "latitude")),
                        float(get_attr(prev_place, "longitude")),
                        float(get_attr(p, "latitude")),
                        float(get_attr(p, "longitude")),
                    ),
                )
            else:
                best = remaining[0]
            remaining.remove(best)
            result[idx] = best

        ordered: List[Any] = [p for p in result if p is not None]

        # 2. 자유 슬롯 대상 pair swap 개선 (두 자유 슬롯을 맞바꿔 더 짧으면 채택)
        best_min, best_m = total_metrics(ordered)
        improved = True
        while improved:
            improved = False
            for i_pos in range(len(free_indices) - 1):
                for j_pos in range(i_pos + 1, len(free_indices)):
                    idx_a = free_indices[i_pos]
                    idx_b = free_indices[j_pos]
                    candidate = ordered.copy()
                    candidate[idx_a], candidate[idx_b] = candidate[idx_b], candidate[idx_a]
                    cand_min, cand_m = total_metrics(candidate)
                    if (cand_min, cand_m) < (best_min, best_m):
                        ordered = candidate
                        best_min, best_m = cand_min, cand_m
                        improved = True

        # 개선이 없으면 원래 순서 유지
        if (best_min, best_m) >= (before_min, before_m):
            return {
                "places": places,
                "before_min": before_min,
                "before_m": before_m,
                "after_min": before_min,
                "after_m": before_m,
                "suggestion": None,
            }

        # 3. AI 한 문장 제안 생성
        suggestion = cls._build_optimize_suggestion(
            before_places=places,
            after_places=ordered,
            saved_min=before_min - best_min,
            saved_meters=before_m - best_m,
            get_attr=get_attr,
        )

        return {
            "places": ordered,
            "before_min": before_min,
            "before_m": before_m,
            "after_min": best_min,
            "after_m": best_m,
            "suggestion": suggestion,
        }

    @classmethod
    def _build_optimize_suggestion(
        cls,
        before_places: List[Any],
        after_places: List[Any],
        saved_min: int,
        saved_meters: int,
        get_attr: Any,
    ) -> Optional[str]:
        """최적화 전후 순서를 비교해 대표 변경 구간 한 문장 제안을 생성합니다."""
        before_pos = {str(get_attr(p, "placeId")): idx for idx, p in enumerate(before_places)}
        target_idx = 1
        max_shift = -1
        for idx in range(1, len(after_places)):
            pid = str(get_attr(after_places[idx], "placeId"))
            shift = abs(before_pos.get(pid, idx) - idx)
            if shift > max_shift:
                max_shift = shift
                target_idx = idx

        prev_name = str(get_attr(after_places[target_idx - 1], "placeName"))
        curr_name = str(get_attr(after_places[target_idx], "placeName"))
        if saved_min >= 1:
            return f"{curr_name}은(는) {prev_name} 바로 다음 순서가 {saved_min}분 더 짧아요"
        if saved_meters > 0:
            return f"{curr_name}을(를) {prev_name} 바로 다음으로 옮기면 이동 거리가 {saved_meters}m 줄어요"
        return None


route_planner = RoutePlanner()
