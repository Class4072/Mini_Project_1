import json
from datetime import date

import pytest

from app.core.code_mapper import code_mapper
from app.core.json_parser import LLMResponseFormatError, schedule_parser
from app.core.llm_client import llm_client
from app.core.prompt_builder import prompt_builder
from app.core.route_planner import route_planner
from app.schemas.ai import AIScheduleRequest


def test_walk_transport_prefers_nearby_spots_within_cap():
    """WALK 이동수단일 때 점수가 높아도 2.5km 밖 장소 대신 도보 반경 내 장소를 우선 선택한다 (#95)."""
    spots = [
        {"id": "s1", "name": "출발 명소", "category": "TOUR_SPOT", "latitude": 35.1500, "longitude": 129.1000, "score": 1.0},
        {"id": "r_near", "name": "근처 식당", "category": "RESTAURANT", "latitude": 35.1550, "longitude": 129.1000, "score": 0.6},
        {"id": "r_far", "name": "먼 고득점 식당", "category": "RESTAURANT", "latitude": 35.3000, "longitude": 129.1000, "score": 2.0},
        {"id": "c_near", "name": "근처 카페", "category": "CAFE", "latitude": 35.1570, "longitude": 129.1000, "score": 0.8},
    ]
    grouped = route_planner.optimize_category_aware_itinerary(
        spots=spots,
        travel_days=1,
        spots_per_day=3,
        transport="WALK",
    )
    picked_ids = [s["id"] for s in grouped[0]]
    assert "r_near" in picked_ids
    assert "r_far" not in picked_ids


def test_prompt_includes_season_sunset_companion_and_transport_limits():
    """프롬프트에 계절·일몰·동행 수칙·이동수단 수치 제약·장소 수 범위가 포함되고 가을 예시 편향이 없다 (#95, #96, #98)."""
    assert "가을" not in prompt_builder.SYSTEM_PROMPT
    assert "오션뷰" not in prompt_builder.SYSTEM_PROMPT

    req = AIScheduleRequest(
        regionCodes=["6"],
        startDate=date(2026, 12, 20),
        endDate=date(2026, 12, 21),
        companionType="FAMILY_WITH_KIDS",
        transport="WALK",
        placesPerDay="PACKED",
        themes=["NATURE"],
    )
    candidates = [
        {"id": "1", "name": "해운대", "category": "TOUR_SPOT", "latitude": 35.15, "longitude": 129.16, "description": "해변", "metadata": {"is_indoor": False}},
    ]
    prompt = prompt_builder.build_user_prompt(req, candidates)
    assert "겨울" in prompt
    assert "17:15" in prompt
    assert "아이 동반" in prompt
    assert "2.5km·35분" in prompt
    assert "6~7곳" in prompt


def test_fallback_guarantees_minimum_60min_for_meals():
    """Fallback 일정에서 이동 시간이 길어도 식당 체류 시간은 최소 60분을 보장한다 (#98)."""
    req = AIScheduleRequest(
        regionCodes=["6"],
        startDate=date(2026, 12, 20),
        endDate=date(2026, 12, 20),
        companionType="FAMILY_WITH_PARENTS",
        transport="PUBLIC_TRANSIT",
        placesPerDay="RELAXED",
        themes=["FOOD"],
    )
    candidates = [
        {"id": "1", "name": "명소A", "category": "TOUR_SPOT", "latitude": 35.10, "longitude": 129.10},
        {"id": "2", "name": "식당B", "category": "RESTAURANT", "latitude": 35.25, "longitude": 129.10},
        {"id": "3", "name": "카페C", "category": "CAFE", "latitude": 35.26, "longitude": 129.10},
    ]
    resp = llm_client.build_fallback_schedule(req, candidates)
    meal_place = next(p for p in resp.dailySchedules[0].places if p.placeId == "2")
    assert meal_place.stayTimeMinutes >= 60


def test_places_per_day_mapping_and_parser_enforcement():
    """PACKED는 6곳 이상으로 매핑되고, 최소 장소 수 미달 시 검증 오류가 발생한다 (#96)."""
    assert code_mapper.get_spots_per_day("PACKED") == 6
    assert code_mapper.get_places_per_day_range("PACKED") == (6, 7)
    assert code_mapper.get_places_per_day_range("NORMAL") == (4, 5)
    assert code_mapper.get_places_per_day_range("RELAXED") == (2, 3)

    candidates = [
        {"id": str(i), "name": f"장소{i}", "category": "TOUR_SPOT", "latitude": 35.1 + i * 0.01, "longitude": 129.1}
        for i in range(1, 6)
    ]
    under_filled = json.dumps(
        {
            "tripName": "부산 여행 1일 코스",
            "weatherSummary": "맑은 날씨 기준 일정",
            "dailySchedules": [
                {
                    "day": 1,
                    "date": "2026-12-20",
                    "weatherCondition": "SUNNY",
                    "places": [
                        {
                            "step": 1,
                            "placeId": "1",
                            "placeName": "장소1",
                            "category": "TOUR_SPOT",
                            "startTime": "10:00",
                            "endTime": "11:00",
                            "stayTimeMinutes": 60,
                            "latitude": 35.11,
                            "longitude": 129.1,
                            "reason": "추천",
                        },
                        {
                            "step": 2,
                            "placeId": "2",
                            "placeName": "장소2",
                            "category": "TOUR_SPOT",
                            "startTime": "11:20",
                            "endTime": "12:20",
                            "stayTimeMinutes": 60,
                            "latitude": 35.12,
                            "longitude": 129.1,
                            "reason": "추천",
                        },
                    ],
                }
            ],
        },
        ensure_ascii=False,
    )
    parsed = schedule_parser.parse_and_validate(
        raw_response=under_filled,
        candidate_places=candidates,
        expected_days=1,
        min_places_per_day=4,
        max_places_per_day=5,
    )
    places = parsed.dailySchedules[0].places
    assert len(places) == 4
    assert [str(p.placeId) for p in places] == ["1", "2", "3", "4"]
    assert [p.step for p in places] == [1, 2, 3, 4]


def test_prompt_includes_all_days_requirement():
    """프롬프트에 Day 1부터 Day N까지 빠짐없이 생성 지시가 포함된다."""
    req = AIScheduleRequest(
        regionCodes=["6"],
        startDate="2026-12-20",
        endDate="2026-12-22",
        themes=["NATURE"],
    )
    candidates = [
        {"id": 1, "name": "해운대", "category": "TOUR_SPOT", "latitude": 35.158, "longitude": 129.16, "metadata": {"is_indoor": False}},
    ]
    user_prompt = prompt_builder.build_user_prompt(req, candidates)
    assert "Day 1부터 Day 3까지 빠짐없이 생성하십시오" in user_prompt
