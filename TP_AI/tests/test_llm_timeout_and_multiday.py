import json
from datetime import date
from unittest.mock import patch

import httpx
import pytest

from app.core.llm_client import llm_client
from app.schemas.ai import AIScheduleRequest


def _spot(idx: int) -> dict:
    return {
        "id": f"p{idx}",
        "name": f"장소{idx}",
        "category": "관광" if idx % 2 else "식당",
        "latitude": 35.15 + idx * 0.005,
        "longitude": 129.10 + idx * 0.005,
    }


def _single_day_json(place_id: str, place_name: str, day_date: str) -> str:
    return json.dumps(
        {
            "tripName": "부산 힐링 3일 코스",
            "weatherSummary": "맑은 날씨 중심의 편안한 일정입니다.",
            "dailySchedules": [
                {
                    "day": 1,
                    "date": day_date,
                    "weatherCondition": "SUNNY",
                    "routeDescription": "인접 동선으로 이동합니다.",
                    "places": [
                        {
                            "step": 1,
                            "placeId": place_id,
                            "placeName": place_name,
                            "category": "관광",
                            "startTime": "10:00",
                            "endTime": "12:00",
                            "stayTimeMinutes": 120,
                            "latitude": 35.16,
                            "longitude": 129.11,
                            "reason": "추천 코스",
                        }
                    ],
                }
            ],
        },
        ensure_ascii=False,
    )


@pytest.mark.asyncio
async def test_timeout_retries_and_sets_generated_by_llm():
    """httpx 타임아웃 발생 시 잔여 예산이 있으면 재시도하여 성공 시 generatedBy=LLM을 반환한다."""
    candidates = [_spot(1), _spot(2)]
    req = AIScheduleRequest(
        regionCodes=["6"],
        startDate=date(2026, 12, 20),
        endDate=date(2026, 12, 20),
        themes=["NATURE"],
    )

    calls = 0

    async def mock_call(system, user, timeout_sec=None, num_predict=None):
        nonlocal calls
        calls += 1
        if calls == 1:
            raise httpx.ReadTimeout("")
        return _single_day_json("p1", "장소1", "2026-12-20")

    with patch.object(llm_client, "_call_provider_raw", side_effect=mock_call):
        resp = await llm_client.generate_schedule_with_retry(req, candidates, budget_sec=60.0)

    assert calls == 2
    assert resp.generatedBy == "LLM"
    assert resp.dailySchedules[0].places[0].placeId == "p1"


@pytest.mark.asyncio
async def test_fallback_sets_generated_by_fallback():
    """연결 실패로 Fallback 전환 시 generatedBy=FALLBACK을 반환한다."""
    candidates = [_spot(1), _spot(2)]
    req = AIScheduleRequest(
        regionCodes=["6"],
        startDate=date(2026, 12, 20),
        endDate=date(2026, 12, 20),
        themes=["NATURE"],
    )

    async def mock_fail(system, user, timeout_sec=None, num_predict=None):
        raise httpx.ConnectError("connection refused")

    with patch.object(llm_client, "_call_provider_raw", side_effect=mock_fail):
        resp = await llm_client.generate_schedule_with_retry(req, candidates, budget_sec=60.0)

    assert resp.generatedBy == "FALLBACK"
    assert len(resp.dailySchedules) == 1


@pytest.mark.asyncio
async def test_multi_day_splits_calls_per_day():
    """3일 일정은 일차별로 분할 호출해 1~3일차 일정을 조합하고 중복 장소를 피한다."""
    grouped = [[_spot(1), _spot(2)], [_spot(3), _spot(4)], [_spot(5), _spot(6)]]
    pool = [s for day in grouped for s in day]
    req = AIScheduleRequest(
        regionCodes=["6"],
        startDate=date(2026, 12, 20),
        endDate=date(2026, 12, 22),
        themes=["FOOD"],
    )

    call_idx = 0

    async def mock_day_call(system, user, timeout_sec=None, num_predict=None):
        nonlocal call_idx
        call_idx += 1
        pick = call_idx * 2 - 1
        day_date = f"2026-12-{19 + call_idx:02d}"
        return _single_day_json(f"p{pick}", f"장소{pick}", day_date)

    with patch.object(llm_client, "_call_provider_raw", side_effect=mock_day_call):
        resp = await llm_client.generate_multi_day_schedule(req, grouped, pool)

    assert call_idx == 3
    assert resp.generatedBy == "LLM"
    assert [d.day for d in resp.dailySchedules] == [1, 2, 3]
    assert [d.date for d in resp.dailySchedules] == ["2026-12-20", "2026-12-21", "2026-12-22"]
    picked_ids = [str(d.places[0].placeId) for d in resp.dailySchedules]
    assert picked_ids == ["p1", "p3", "p5"]
