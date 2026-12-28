import json

from app.core.json_parser import schedule_parser


def _cand(pid: str, name: str, category: str, lat: float, lon: float, is_indoor: bool = True) -> dict:
    return {
        "id": pid,
        "name": name,
        "category": category,
        "latitude": lat,
        "longitude": lon,
        "metadata": {"is_indoor": is_indoor},
    }


def test_enforce_places_fills_daytime_gaps_without_exceeding_21_00():
    """LLM이 적은 장소(점심~저녁 공백 포함)를 줄 때 낮 빈 시간에 먼저 끼워 넣고 21:00을 넘기지 않는다 (#113)."""
    candidates = [
        _cand("1", "아침 명소", "TOUR_SPOT", 35.150, 129.100, is_indoor=False),
        _cand("2", "점심 식당", "RESTAURANT", 35.152, 129.100, is_indoor=True),
        _cand("3", "저녁 식당", "RESTAURANT", 35.158, 129.100, is_indoor=True),
        _cand("4", "오후 카페", "CAFE", 35.153, 129.100, is_indoor=True),
        _cand("5", "오후 박물관", "INDOOR_EXHIBITION", 35.154, 129.100, is_indoor=True),
        _cand("6", "오후 소품샵", "SHOPPING", 35.155, 129.100, is_indoor=True),
        _cand("7", "추가 식당", "RESTAURANT", 35.156, 129.100, is_indoor=True),
    ]
    raw = json.dumps(
        {
            "tripName": "부산 1일 코스",
            "weatherSummary": "계절 기준 일정",
            "dailySchedules": [
                {
                    "day": 1,
                    "date": "2026-12-20",
                    "weatherCondition": "SUNNY",
                    "places": [
                        {
                            "step": 1, "placeId": "1", "placeName": "아침 명소", "category": "TOUR_SPOT",
                            "startTime": "10:00", "endTime": "11:30", "stayTimeMinutes": 90,
                            "latitude": 35.150, "longitude": 129.100, "reason": "오전",
                        },
                        {
                            "step": 2, "placeId": "2", "placeName": "점심 식당", "category": "RESTAURANT",
                            "startTime": "12:00", "endTime": "13:30", "stayTimeMinutes": 90,
                            "latitude": 35.152, "longitude": 129.100, "reason": "점심",
                        },
                        {
                            "step": 3, "placeId": "3", "placeName": "저녁 식당", "category": "RESTAURANT",
                            "startTime": "18:00", "endTime": "19:30", "stayTimeMinutes": 90,
                            "latitude": 35.158, "longitude": 129.100, "reason": "저녁",
                        },
                    ],
                }
            ],
        },
        ensure_ascii=False,
    )

    resp = schedule_parser.parse_and_validate(
        raw_response=raw,
        candidate_places=candidates,
        expected_days=1,
        min_places_per_day=6,
        max_places_per_day=7,
    )
    places = resp.dailySchedules[0].places
    assert len(places) == 6
    # 모든 장소가 21:00 이전에 끝나고, 오후 공백(13:30~18:00)에 카페·박물관·소품샵이 우선 채워져야 한다
    assert all(p.endTime <= "21:00" for p in places)
    filled_ids = [str(p.placeId) for p in places[2:5]]
    assert "7" not in filled_ids
    assert [p.step for p in places] == [1, 2, 3, 4, 5, 6]


def test_enforce_places_stops_instead_of_adding_after_21_00():
    """낮 빈 시간이 없고 추가 시 21:00을 넘기면 밤늦게 장소를 붙이지 않는다 (#113)."""
    candidates = [
        _cand("1", "오전 명소", "TOUR_SPOT", 35.150, 129.100, is_indoor=False),
        _cand("2", "저녁 식당", "RESTAURANT", 35.155, 129.100, is_indoor=True),
        _cand("3", "야간 카페", "CAFE", 35.156, 129.100, is_indoor=True),
    ]
    raw = json.dumps(
        {
            "tripName": "부산 1일 코스",
            "weatherSummary": "계절 기준 일정",
            "dailySchedules": [
                {
                    "day": 1,
                    "date": "2026-12-20",
                    "weatherCondition": "SUNNY",
                    "places": [
                        {
                            "step": 1, "placeId": "1", "placeName": "오전 명소", "category": "TOUR_SPOT",
                            "startTime": "18:00", "endTime": "18:45", "stayTimeMinutes": 45,
                            "latitude": 35.150, "longitude": 129.100, "reason": "오후",
                        },
                        {
                            "step": 2, "placeId": "2", "placeName": "저녁 식당", "category": "RESTAURANT",
                            "startTime": "19:00", "endTime": "20:00", "stayTimeMinutes": 60,
                            "latitude": 35.155, "longitude": 129.100, "reason": "저녁",
                        },
                    ],
                }
            ],
        },
        ensure_ascii=False,
    )

    resp = schedule_parser.parse_and_validate(
        raw_response=raw,
        candidate_places=candidates,
        expected_days=1,
        min_places_per_day=4,
        max_places_per_day=5,
    )
    places = resp.dailySchedules[0].places
    assert len(places) == 2
    assert all(p.endTime <= "21:00" for p in places)


def test_enforce_places_skips_outdoor_spots_after_sunset():
    """일몰(12월 17:15) 이후 빈 시간·추가 슬롯에는 야외 장소를 고르지 않고 실내 장소를 고른다 (#113)."""
    candidates = [
        _cand("1", "오후 식당", "RESTAURANT", 35.150, 129.100, is_indoor=True),
        _cand("2", "야간 야외공원", "NATURE", 35.151, 129.100, is_indoor=False),
        _cand("3", "야간 실내카페", "CAFE", 35.153, 129.100, is_indoor=True),
    ]
    raw = json.dumps(
        {
            "tripName": "부산 1일 코스",
            "weatherSummary": "계절 기준 일정",
            "dailySchedules": [
                {
                    "day": 1,
                    "date": "2026-12-20",
                    "weatherCondition": "SUNNY",
                    "places": [
                        {
                            "step": 1, "placeId": "1", "placeName": "오후 식당", "category": "RESTAURANT",
                            "startTime": "17:00", "endTime": "18:00", "stayTimeMinutes": 60,
                            "latitude": 35.150, "longitude": 129.100, "reason": "식사",
                        },
                    ],
                }
            ],
        },
        ensure_ascii=False,
    )

    resp = schedule_parser.parse_and_validate(
        raw_response=raw,
        candidate_places=candidates,
        expected_days=1,
        min_places_per_day=2,
        max_places_per_day=3,
    )
    places = resp.dailySchedules[0].places
    assert [str(p.placeId) for p in places] == ["1", "3"]


def test_enforce_places_excludes_restaurant_right_after_lunch():
    """점심(12:00~13:00) 바로 뒤 빈 시간(13:15)에는 가장 가까운 후보가 식당이어도 제외한다 (#113)."""
    candidates = [
        _cand("1", "오전 관광", "TOUR_SPOT", 35.150, 129.100, is_indoor=False),
        _cand("2", "점심 식당", "RESTAURANT", 35.152, 129.100, is_indoor=True),
        _cand("3", "저녁 식당", "RESTAURANT", 35.158, 129.100, is_indoor=True),
        _cand("4", "바로 옆 식당", "RESTAURANT", 35.1521, 129.100, is_indoor=True),
        _cand("5", "조금 먼 카페", "CAFE", 35.154, 129.100, is_indoor=True),
    ]
    raw = json.dumps(
        {
            "tripName": "부산 1일 코스",
            "weatherSummary": "계절 기준 일정",
            "dailySchedules": [
                {
                    "day": 1,
                    "date": "2026-12-20",
                    "weatherCondition": "SUNNY",
                    "places": [
                        {
                            "step": 1, "placeId": "1", "placeName": "오전 관광", "category": "TOUR_SPOT",
                            "startTime": "10:00", "endTime": "11:30", "stayTimeMinutes": 90,
                            "latitude": 35.150, "longitude": 129.100, "reason": "오전",
                        },
                        {
                            "step": 2, "placeId": "2", "placeName": "점심 식당", "category": "음식점",
                            "startTime": "12:00", "endTime": "13:00", "stayTimeMinutes": 60,
                            "latitude": 35.152, "longitude": 129.100, "reason": "점심",
                        },
                        {
                            "step": 3, "placeId": "3", "placeName": "저녁 식당", "category": "음식점",
                            "startTime": "18:00", "endTime": "19:30", "stayTimeMinutes": 90,
                            "latitude": 35.158, "longitude": 129.100, "reason": "저녁",
                        },
                    ],
                }
            ],
        },
        ensure_ascii=False,
    )

    resp = schedule_parser.parse_and_validate(
        raw_response=raw,
        candidate_places=candidates,
        expected_days=1,
        min_places_per_day=4,
        max_places_per_day=5,
    )
    places = resp.dailySchedules[0].places
    assert [str(p.placeId) for p in places] == ["1", "2", "5", "3"]


def test_enforce_places_excludes_restaurant_right_after_dinner():
    """저녁(17:15~19:15) 바로 뒤 슬롯(19:30)에는 가장 가까운 후보가 식당이어도 제외한다 (#113)."""
    candidates = [
        _cand("1", "오후 관광", "TOUR_SPOT", 35.150, 129.100, is_indoor=False),
        _cand("2", "전시관", "INDOOR_EXHIBITION", 35.152, 129.100, is_indoor=True),
        _cand("3", "저녁 식당", "RESTAURANT", 35.154, 129.100, is_indoor=True),
        _cand("4", "바로 옆 식당", "RESTAURANT", 35.1541, 129.100, is_indoor=True),
        _cand("5", "조금 먼 카페", "CAFE", 35.156, 129.100, is_indoor=True),
    ]
    raw = json.dumps(
        {
            "tripName": "부산 1일 코스",
            "weatherSummary": "계절 기준 일정",
            "dailySchedules": [
                {
                    "day": 1,
                    "date": "2026-12-20",
                    "weatherCondition": "SUNNY",
                    "places": [
                        {
                            "step": 1, "placeId": "1", "placeName": "오후 관광", "category": "TOUR_SPOT",
                            "startTime": "14:00", "endTime": "15:30", "stayTimeMinutes": 90,
                            "latitude": 35.150, "longitude": 129.100, "reason": "오후",
                        },
                        {
                            "step": 2, "placeId": "2", "placeName": "전시관", "category": "INDOOR_EXHIBITION",
                            "startTime": "15:45", "endTime": "17:00", "stayTimeMinutes": 75,
                            "latitude": 35.152, "longitude": 129.100, "reason": "전시",
                        },
                        {
                            "step": 3, "placeId": "3", "placeName": "저녁 식당", "category": "음식점",
                            "startTime": "17:15", "endTime": "19:15", "stayTimeMinutes": 120,
                            "latitude": 35.154, "longitude": 129.100, "reason": "저녁",
                        },
                    ],
                }
            ],
        },
        ensure_ascii=False,
    )

    resp = schedule_parser.parse_and_validate(
        raw_response=raw,
        candidate_places=candidates,
        expected_days=1,
        min_places_per_day=4,
        max_places_per_day=5,
    )
    places = resp.dailySchedules[0].places
    assert [str(p.placeId) for p in places] == ["1", "2", "3", "5"]
