import json
from datetime import date
from unittest.mock import patch

import pytest

from app.core.code_mapper import code_mapper
from app.core.llm_client import llm_client
from app.core.prompt_builder import prompt_builder
from app.schemas.ai import AISchedulePlace, AIScheduleRequest, DailyWeatherInput


def _place(pid: str, name: str, lat: float, lon: float) -> AISchedulePlace:
    return AISchedulePlace(
        step=1,
        placeId=pid,
        placeName=name,
        category="TOUR_SPOT",
        startTime="10:00",
        endTime="11:00",
        stayTimeMinutes=60,
        latitude=lat,
        longitude=lon,
        reason="추천",
    )


def test_fallback_weather_summary_reflects_forecast_presence():
    """예보가 없으면 fallback weatherSummary/routeDescription에 예보 반영 문구가 나오지 않는다 (#93)."""
    req_no_forecast = AIScheduleRequest(
        regionCodes=["6"],
        startDate=date(2026, 12, 20),
        endDate=date(2026, 12, 21),
        themes=["FOOD"],
        dailyWeathers=[],
    )
    candidates = [
        {"id": "1", "name": "해운대", "category": "TOUR_SPOT", "latitude": 35.15, "longitude": 129.16},
        {"id": "2", "name": "달맞이", "category": "CAFE", "latitude": 35.16, "longitude": 129.17},
    ]
    resp = llm_client.build_fallback_schedule(req_no_forecast, candidates)
    assert "예보가 아직 없어" in resp.weatherSummary
    assert "예보를 종합 반영" not in resp.weatherSummary
    assert "계절과 테마 흐름" in (resp.dailySchedules[0].routeDescription or "")

    req_with_forecast = req_no_forecast.model_copy(
        update={"dailyWeathers": [DailyWeatherInput(date=date(2026, 12, 20), condition="RAIN")]}
    )
    resp_rain = llm_client.build_fallback_schedule(req_with_forecast, candidates)
    assert "기상 예보" in resp_rain.weatherSummary
    assert "비 예보" in (resp_rain.dailySchedules[0].routeDescription or "")


def test_route_description_avoids_nearby_claim_on_long_legs():
    """구간 거리가 이동수단 상한을 넘으면 '인접 장소 위주' 문구를 쓰지 않는다 (#99)."""
    far_places = [
        _place("1", "강남역", 37.4979, 127.0276),
        _place("2", "수원역", 37.2659, 127.0001),  # ~26km
    ]
    desc = llm_client.build_daily_route_description(
        "SUNNY", far_places, has_forecast=False, transport="WALK"
    )
    assert "인접" not in desc
    assert "주요 거점을 순서대로" in desc

    prompt_no_forecast = prompt_builder.build_user_prompt(
        AIScheduleRequest(regionCodes=["1"], startDate=date(2026, 12, 20), endDate=date(2026, 12, 20), dailyWeathers=[]),
        [{"id": "1", "name": "경복궁", "category": "TOUR_SPOT", "latitude": 37.57, "longitude": 126.97, "description": ""}],
    )
    assert "기상 예보 데이터 없음" in prompt_no_forecast


def test_unified_trip_title_format_and_region_names():
    """여행 제목은 '{지역} {핵심 테마} {N}일 코스' 형식으로 통일된다 (#101)."""
    assert code_mapper.build_trip_title(["38", "5"], None, ["FOOD", "NATURE"], None, 2) == "전남광주 미식 2일 코스"
    assert code_mapper.build_trip_title(["32"], None, ["HEALING"], None, 4) == "강원 힐링 4일 코스"

    req = AIScheduleRequest(
        regionCodes=["38"],
        startDate=date(2026, 12, 20),
        endDate=date(2026, 12, 21),
        themes=["FOOD"],
    )
    candidates = [
        {"id": "1", "name": "목포해상케이블카", "category": "TOUR_SPOT", "latitude": 34.78, "longitude": 126.38},
        {"id": "2", "name": "유달산", "category": "TOUR_SPOT", "latitude": 34.79, "longitude": 126.38},
    ]
    fb = llm_client.build_fallback_schedule(req, candidates)
    assert fb.tripName == "전남광주 미식 2일 코스"


@pytest.mark.asyncio
async def test_llm_raw_date_title_is_normalized():
    """LLM이 제목에 날짜(YYYY-MM-DD)를 넣으면 통일 형식으로 정규화한다 (#101)."""
    req = AIScheduleRequest(
        regionCodes=["6"],
        startDate=date(2026, 12, 20),
        endDate=date(2026, 12, 20),
        placesPerDay="RELAXED",
        themes=["CAFE"],
    )
    candidates = [
        {"id": "p1", "name": "카페A", "category": "CAFE", "latitude": 35.15, "longitude": 129.10},
        {"id": "p2", "name": "명소B", "category": "TOUR_SPOT", "latitude": 35.155, "longitude": 129.105},
    ]
    raw = json.dumps(
        {
            "tripName": "2026-12-20 ~ 2026-12-20 부산 카페 여행",
            "weatherSummary": "계절 기준 일정입니다.",
            "dailySchedules": [
                {
                    "day": 1,
                    "date": "2026-12-20",
                    "weatherCondition": "SUNNY",
                    "routeDescription": "도심 카페 코스입니다.",
                    "places": [
                        {
                            "step": 1, "placeId": "p1", "placeName": "카페A", "category": "CAFE",
                            "startTime": "10:00", "endTime": "11:00", "stayTimeMinutes": 60,
                            "latitude": 35.15, "longitude": 129.10, "reason": "추천",
                        },
                        {
                            "step": 2, "placeId": "p2", "placeName": "명소B", "category": "TOUR_SPOT",
                            "startTime": "11:15", "endTime": "12:15", "stayTimeMinutes": 60,
                            "latitude": 35.155, "longitude": 129.105, "reason": "추천",
                        },
                    ],
                }
            ],
        },
        ensure_ascii=False,
    )
    with patch.object(llm_client, "_call_provider_raw", return_value=raw):
        resp = await llm_client.generate_schedule_with_retry(req, candidates)
    assert resp.tripName == "부산 카페 1일 코스"


def test_cloudy_forecast_uses_cloudy_phrase():
    """CLOUDY 예보는 맑은 날씨가 아니라 흐린 날씨 문구를 사용한다 (#93)."""
    desc = llm_client.build_daily_route_description("CLOUDY", [], has_forecast=True)
    assert desc.startswith("흐린 날씨에 맞춰")


def test_partial_forecast_dates_only_apply_to_matching_days():
    """일부 날짜만 예보가 있으면 예보 없는 날은 계절/테마 문구를 사용한다 (#93)."""
    req = AIScheduleRequest(
        regionCodes=["6"],
        startDate=date(2026, 12, 20),
        endDate=date(2026, 12, 22),
        placesPerDay="RELAXED",
        themes=["CAFE"],
        dailyWeathers=[
            DailyWeatherInput(date=date(2026, 12, 20), condition="RAIN"),
        ],
    )
    candidates = [
        {"id": i, "name": f"장소{i}", "category": "TOUR_SPOT", "latitude": 35.15 + i * 0.002, "longitude": 129.10}
        for i in range(1, 7)
    ]
    resp = llm_client.build_fallback_schedule(req=req, candidate_places=candidates, structured_routes=[])
    assert "비 예보" in resp.dailySchedules[0].routeDescription
    assert "계절과 테마 흐름에 맞춰" in resp.dailySchedules[1].routeDescription
    assert "계절과 테마 흐름에 맞춰" in resp.dailySchedules[2].routeDescription
