import time
import re
import json
import asyncio
import httpx
from typing import List, Dict, Any, Optional
from datetime import timedelta

from app.config import settings
from app.schemas.ai import (
    AIScheduleRequest,
    AIScheduleResponse,
    AIDailySchedule,
    AISchedulePlace,
    AIRewriteReasonsRequest,
    AIRewriteReasonsResponse,
    AIRewriteDayOutput,
    AIRewritePlaceOutput,
)
from app.core.logger import app_logger
from app.core.prompt_builder import prompt_builder
from app.core.code_mapper import code_mapper
from app.core.route_planner import route_planner
from app.core.json_parser import (
    schedule_parser,
    LLMResponseFormatError,
    LLMHallucinationError,
)


class LLMClient:
    """Ollama / Gemini / OpenAI 연동 및 포맷 오류/환각 재요청 처리 엔진"""

    def __init__(self):
        self.timeout = settings.LLM_TIMEOUT_SECONDS
        self.max_retries = 1  # 90초 이내 응답 보장: 최초 시도 1회 + 재시도 최대 1회 (실패 시 즉시 신뢰성 높은 Fallback 전환)
        self._client: Optional[httpx.AsyncClient] = None

    def get_client(self) -> httpx.AsyncClient:
        """재사용 가능한 HTTP 클라이언트 커넥션 풀 획득 (CWE-770 리소스 고갈 방어)"""
        if self._client is None or self._client.is_closed:
            limits = httpx.Limits(max_keepalive_connections=20, max_connections=50)
            self._client = httpx.AsyncClient(timeout=self.timeout, limits=limits)
        return self._client

    async def close(self):
        """수명주기 종료 시 HTTP 커넥션 풀 정상 해제"""
        if self._client is not None and not self._client.is_closed:
            await self._client.aclose()
            self._client = None

    async def _call_provider_raw(
        self,
        system_prompt: str,
        user_prompt: str,
        timeout_sec: Optional[float] = None,
        num_predict: Optional[int] = None,
    ) -> str:
        """설정된 LLM_PROVIDER에 따라 비동기 HTTP 호출 수행"""
        provider = settings.LLM_PROVIDER.lower()
        client = self.get_client()
        call_timeout = timeout_sec or self.timeout

        if provider == "ollama":
            url = f"{settings.OLLAMA_BASE_URL.rstrip('/')}/api/generate"
            options: Dict[str, Any] = {
                "temperature": 0.2,  # 환각 방지를 위한 낮은 온도
            }
            if num_predict is not None:
                options["num_predict"] = num_predict
            payload = {
                "model": settings.LLM_MODEL_NAME,
                "system": system_prompt,
                "prompt": user_prompt,
                "format": "json",  # Ollama 공식 문법 제약(Grammar-constrained) 순수 JSON 모드 강제
                "stream": False,
                "options": options,
            }
            res = await client.post(url, json=payload, timeout=call_timeout)
            res.raise_for_status()
            data = res.json()
            return data.get("response", "")

        elif provider == "openai":
            if not settings.OPENAI_API_KEY:
                raise ValueError("OPENAI_API_KEY가 설정되어 있지 않습니다.")
            url = "https://api.openai.com/v1/chat/completions"
            headers = {
                "Authorization": f"Bearer {settings.OPENAI_API_KEY}",
                "Content-Type": "application/json",
            }
            payload = {
                "model": settings.LLM_MODEL_NAME or "gpt-4o-mini",
                "messages": [
                    {"role": "system", "content": system_prompt},
                    {"role": "user", "content": user_prompt},
                ],
                "temperature": 0.2,
                "response_format": {"type": "json_object"},
            }
            res = await client.post(url, headers=headers, json=payload)
            res.raise_for_status()
            data = res.json()
            return data["choices"][0]["message"]["content"]

        elif provider == "gemini":
            if not settings.GEMINI_API_KEY:
                raise ValueError("GEMINI_API_KEY가 설정되어 있지 않습니다.")
            model_name = settings.LLM_MODEL_NAME or "gemini-1.5-flash"
            # 보안 강화: URL 쿼리 파라미터 대신 헤더 인증을 사용하여 로그/예외 시 API 키 노출 방지
            url = f"https://generativelanguage.googleapis.com/v1beta/models/{model_name}:generateContent"
            headers = {
                "x-goog-api-key": settings.GEMINI_API_KEY,
                "Content-Type": "application/json",
            }
            payload = {
                "system_instruction": {"parts": [{"text": system_prompt}]},
                "contents": [{"parts": [{"text": user_prompt}]}],
                "generationConfig": {
                    "temperature": 0.2,
                    "response_mime_type": "application/json",
                },
            }
            res = await client.post(url, headers=headers, json=payload)
            res.raise_for_status()
            data = res.json()
            candidates = data.get("candidates", [])
            if not candidates:
                raise ValueError("Gemini로부터 응답을 받지 못했습니다.")
            return candidates[0]["content"]["parts"][0]["text"]


        else:
            # mock provider (테스트 및 로컬 오프라인 환경)
            return self._generate_mock_llm_response(user_prompt)

    def _generate_mock_llm_response(self, user_prompt: str) -> str:
        """테스트 및 LLM 비활성화 환경을 위한 Mock 응답 생성기"""
        # 사용자 프롬프트 내 장소 정보 파싱하여 자연스러운 JSON 반환
        return json.dumps({
            "tripName": "AI 맞춤 감성 힐링 여행 코스",
            "weatherSummary": "기상 및 계절 정보를 반영하여 실내외 명소와 힐링 스팟을 최적으로 배치했습니다.",
            "dailySchedules": []
        }, ensure_ascii=False)

    async def generate_schedule_with_retry(
        self,
        req: AIScheduleRequest,
        candidate_places: List[Dict[str, Any]],
        structured_routes: Optional[List[Dict[str, Any]]] = None,
        budget_sec: Optional[float] = None,
    ) -> AIScheduleResponse:
        """포맷 오류 및 AI 환각 검출 시 피드백 기반 자동 재요청(Self-Correction)을 수행합니다."""

        system_prompt = prompt_builder.SYSTEM_PROMPT
        error_feedback: Optional[str] = None
        last_raw_response = ""
        overall_start = time.perf_counter()
        deadline_sec = budget_sec if budget_sec is not None else settings.LLM_TOTAL_BUDGET_SECONDS
        expected_days = max(1, (req.endDate - req.startDate).days + 1)
        num_predict = min(3072, max(2048, expected_days * 750))

        for attempt in range(1, self.max_retries + 2):
            elapsed_overall = time.perf_counter() - overall_start
            remaining_budget = deadline_sec - elapsed_overall
            if remaining_budget < 15.0:
                app_logger.warning(
                    f"⏱️ [시간 예산 초과 방어] 잔여 시간 {remaining_budget:.1f}초 부족으로 Fallback 일정을 즉시 생성합니다."
                )
                break

            if attempt > 1:
                backoff_sec = 0.5 * (attempt - 1)
                app_logger.info(f"⏳ [재시도 백오프 대기] {backoff_sec:.1f}초 후 재요청을 수행합니다...")
                await asyncio.sleep(backoff_sec)

            user_prompt = prompt_builder.build_user_prompt(
                req=req,
                candidate_places=candidate_places,
                error_feedback=error_feedback,
            )

            start_time = time.perf_counter()
            call_timeout = min(self.timeout, max(10.0, remaining_budget - 3.0))
            app_logger.info(
                f"[LLM 호출 시도 {attempt}/{self.max_retries + 1}] provider={settings.LLM_PROVIDER}, "
                f"model={settings.LLM_MODEL_NAME} (timeout={call_timeout:.1f}s, 잔여예산={remaining_budget:.1f}s)"
            )

            try:
                raw_text = await self._call_provider_raw(
                    system_prompt,
                    user_prompt,
                    timeout_sec=call_timeout,
                    num_predict=num_predict,
                )
                last_raw_response = raw_text
                duration_ms = (time.perf_counter() - start_time) * 1000

                app_logger.info(
                    f"LLM 응답 수신 완료 | latency_ms={duration_ms:.2f}, raw_length={len(raw_text)}"
                )

                # 1. 응답 파싱 및 환각 검증 (여행 일수·일차별 장소 수 검증 포함)
                min_spots, max_spots = code_mapper.get_places_per_day_range(req.placesPerDay)
                parsed_schedule = schedule_parser.parse_and_validate(
                    raw_response=raw_text,
                    candidate_places=candidate_places,
                    strict_hallucination_check=True,
                    expected_days=expected_days,
                    min_places_per_day=min_spots,
                    max_places_per_day=max_spots,
                )

                forecast_dates = {str(w.date) for w in (req.dailyWeathers or [])}
                for daily in parsed_schedule.dailySchedules:
                    if not (daily.routeDescription and daily.routeDescription.strip()):
                        day_has_forecast = str(daily.date) in forecast_dates
                        daily.routeDescription = self.build_daily_route_description(
                            daily.weatherCondition,
                            daily.places,
                            has_forecast=day_has_forecast,
                            transport=req.transport,
                        )
                parsed_schedule.tripName = code_mapper.build_trip_title(
                    req.regionCodes, req.regionCode, req.themes, req.theme, expected_days
                )

                parsed_schedule.generatedBy = "LLM"
                app_logger.info(
                    f"✅ [성공] 일정 파싱 및 환각 검증 통과! (총 {len(parsed_schedule.dailySchedules)}일차 일정 구성 완료)"
                )
                return parsed_schedule

            except LLMResponseFormatError as fe:
                app_logger.warning(
                    f"⚠️ [재시도 사유: 포맷 오류] (시도 {attempt}/{self.max_retries + 1}): {fe.message}"
                )
                error_feedback = f"JSON 포맷 검증 실패: {fe.message}"

            except LLMHallucinationError as he:
                app_logger.warning(
                    f"⚠️ [재시도 사유: AI 환각 발생] (시도 {attempt}/{self.max_retries + 1}): {he.message}"
                )
                error_feedback = (
                    f"AI 환각 검출: 다음 장소들은 제공된 목록에 없습니다 ({', '.join(he.hallucinated_places)}).\n"
                    "반드시 [선택 가능한 후보 장소 목록]에 명시된 ID와 이름만 정확히 사용하십시오. "
                    "임의로 가상의 장소를 지어내면 시스템이 거부합니다."
                )

            except httpx.TimeoutException as te:
                app_logger.warning(
                    f"⏱️ [LLM 타임아웃] (시도 {attempt}/{self.max_retries + 1}) {type(te).__name__}: {te or repr(te)}"
                )

            except Exception as e:
                app_logger.error(
                    f"❌ [LLM 호출 실패] {type(e).__name__}: {e or repr(e)}"
                )
                # LLM 엔드포인트 자체 연결 실패 시 즉시 폴백으로 전환
                break

        # 모든 재시도 소진 시 안전한 Fallback Generator 가동 (시스템 다운 방지)
        app_logger.warning(
            "🚨 [Fallback 실행] LLM 재시도 횟수 초과 또는 연동 불가로 인해 2단계 동선 최적화 기반 안전한 일정을 생성합니다."
        )
        return self.build_fallback_schedule(
            req=req,
            candidate_places=candidate_places,
            structured_routes=structured_routes,
        )

    async def generate_multi_day_schedule(
        self,
        req: AIScheduleRequest,
        daily_grouped: List[List[Dict[str, Any]]],
        candidate_pool: List[Dict[str, Any]],
    ) -> AIScheduleResponse:
        """3일 이상 다일 일정을 일차별로 분할 호출해 단일 LLM 타임아웃을 방지한다 (이슈 #100)."""
        overall_start = time.perf_counter()
        total_budget = settings.LLM_TOTAL_BUDGET_SECONDS
        total_days = len(daily_grouped)

        used_place_ids: set[str] = set()
        combined_days: List[AIDailySchedule] = []
        trip_name: Optional[str] = None
        weather_summary: Optional[str] = None
        any_fallback = False

        for day_idx, day_spots in enumerate(daily_grouped):
            day_num = day_idx + 1
            curr_date = req.startDate + timedelta(days=day_idx)
            date_str = curr_date.strftime("%Y-%m-%d")

            day_candidates: List[Dict[str, Any]] = []
            seen_local: set[str] = set()
            for spot in day_spots:
                sid = str(spot["id"])
                if sid not in used_place_ids and sid not in seen_local:
                    day_candidates.append(spot)
                    seen_local.add(sid)

            # 일차 후보가 부족하거나 LLM 선택 폭을 주기 위해 거리 상한 내 미사용 여유 후보 최대 2곳 보충 (이후 일차 예약 장소 제외 우선)
            reserved_future_ids = {
                str(s["id"]) for future_spots in daily_grouped[day_idx + 1 :] for s in future_spots
            }
            unused_pool = [
                spot for spot in candidate_pool
                if str(spot["id"]) not in used_place_ids
                and str(spot["id"]) not in seen_local
                and str(spot["id"]) not in reserved_future_ids
            ]
            if day_candidates and unused_pool:
                anchor = day_candidates[-1]
                max_km = route_planner.get_transport_limits(req.transport)["max_km"]
                within = [
                    s for s in unused_pool
                    if route_planner.calculate_distance_km(
                        anchor["latitude"], anchor["longitude"], s["latitude"], s["longitude"]
                    ) <= max_km
                ]
                ordered_spare = sorted(
                    within or unused_pool,
                    key=lambda s: route_planner.calculate_distance_km(
                        anchor["latitude"], anchor["longitude"], s["latitude"], s["longitude"]
                    ),
                )
            else:
                ordered_spare = unused_pool

            spare_added = 0
            for spot in ordered_spare:
                sid = str(spot["id"])
                day_candidates.append(spot)
                seen_local.add(sid)
                spare_added += 1
                if spare_added >= 2 and len(day_candidates) >= len(day_spots) + 2:
                    break

            if not day_candidates:
                day_candidates = list(day_spots) or candidate_pool[:4]

            day_weathers = [dw for dw in (req.dailyWeathers or []) if dw.date == curr_date]
            day_req = req.model_copy(
                update={
                    "startDate": curr_date,
                    "endDate": curr_date,
                    "dailyWeathers": day_weathers,
                }
            )

            elapsed = time.perf_counter() - overall_start
            remaining_budget = total_budget - elapsed

            if remaining_budget < 15.0:
                app_logger.warning(
                    f"⏱️ [다일 분할 시간 예산 부족] {day_num}/{total_days}일차는 즉시 Fallback으로 생성합니다 "
                    f"(잔여={remaining_budget:.1f}s)"
                )
                day_resp = self.build_fallback_schedule(req=day_req, candidate_places=day_candidates)
            else:
                day_budget = min(35.0, remaining_budget)
                day_resp = await self.generate_schedule_with_retry(
                    req=day_req,
                    candidate_places=day_candidates,
                    budget_sec=day_budget,
                )

            if day_resp.generatedBy == "FALLBACK":
                any_fallback = True

            if day_resp.dailySchedules:
                day_sched = day_resp.dailySchedules[0]
                day_sched.day = day_num
                day_sched.date = date_str
                for p in day_sched.places:
                    used_place_ids.add(str(p.placeId))
                combined_days.append(day_sched)

        trip_name = code_mapper.build_trip_title(
            req.regionCodes, req.regionCode, req.themes, req.theme, total_days
        )
        if req.dailyWeathers:
            weather_summary = (
                "기상 예보와 동선 효율을 반영하여 계절과 테마에 맞게 구성한 일정입니다."
            )
        else:
            weather_summary = (
                "기상 예보가 아직 없어 계절과 여행 테마 기준으로 구성한 일정입니다."
            )

        return AIScheduleResponse(
            tripName=trip_name,
            weatherSummary=weather_summary,
            dailySchedules=combined_days,
            generatedBy="FALLBACK" if any_fallback else "LLM",
        )

    @staticmethod
    def build_daily_route_description(
        weather_condition: str,
        day_places: List[AISchedulePlace],
        has_forecast: bool = True,
        transport: Optional[str] = "PUBLIC_TRANSIT",
    ) -> str:
        """일차별 예보 유무와 실제 구간 거리를 근거로 1~2문장 한국어 동선 설명을 생성한다 (#93, #99)."""
        if has_forecast:
            cond_upper = (weather_condition or "").upper()
            if "RAIN" in cond_upper or "비" in cond_upper:
                weather_phrase = "비 예보에 맞춰 실내·인접 동선 위주로"
            elif "SNOW" in cond_upper or "눈" in cond_upper:
                weather_phrase = "눈 소식에 맞춰 이동 부담이 적은 코스로"
            elif "CLOUD" in cond_upper or "흐림" in cond_upper or "흐린" in cond_upper or "구름" in cond_upper:
                weather_phrase = "흐린 날씨에 맞춰"
            else:
                weather_phrase = "맑은 날씨에 맞춰"
        else:
            weather_phrase = "계절과 테마 흐름에 맞춰"

        if not day_places:
            return f"{weather_phrase} 하루 일정을 구성했습니다."
        if len(day_places) == 1:
            return f"{weather_phrase} {day_places[0].placeName} 중심으로 여유롭게 둘러보는 일정입니다."

        first_name = day_places[0].placeName
        last_name = day_places[-1].placeName
        max_leg_km = 0.0
        for idx in range(len(day_places) - 1):
            leg_km = route_planner.calculate_distance_km(
                day_places[idx].latitude,
                day_places[idx].longitude,
                day_places[idx + 1].latitude,
                day_places[idx + 1].longitude,
            )
            max_leg_km = max(max_leg_km, leg_km)

        max_allowed_km = route_planner.get_transport_limits(transport)["max_km"]
        if max_leg_km <= max_allowed_km:
            return (
                f"{weather_phrase} {first_name}부터 {last_name}까지 인접 장소 위주로 "
                f"이동 부담을 줄여 구성한 동선입니다."
            )
        return f"{weather_phrase} {first_name}부터 {last_name}까지 주요 거점을 순서대로 둘러보는 동선입니다."

    def build_fallback_schedule(
        self,
        req: AIScheduleRequest,
        candidate_places: List[Dict[str, Any]],
        structured_routes: Optional[List[Dict[str, Any]]] = None,
    ) -> AIScheduleResponse:
        """LLM 오류 시 환각 없이 100% 신뢰할 수 있는 룰 기반 일정 생성기 (Fallback)"""
        
        # 1. 일자별 스케줄 구성
        days_count = max(1, (req.endDate - req.startDate).days + 1)
        weather_map = {w.date: w for w in (req.dailyWeathers or [])}

        daily_schedules = []
        places_pool = list(candidate_places)
        places_per_day = code_mapper.get_spots_per_day(req.placesPerDay)
        start_hour = code_mapper.get_start_time_hour(req.startTime)

        spot_index = 0
        for day_idx in range(1, days_count + 1):
            curr_date = req.startDate + timedelta(days=day_idx - 1)
            weather_info = weather_map.get(curr_date)
            weather_condition = weather_info.condition if weather_info else "SUNNY"

            day_places: List[AISchedulePlace] = []
            selected_for_day = places_pool[spot_index : spot_index + places_per_day]
            spot_index += places_per_day

            # 남은 장소가 부족할 경우 순환
            if not selected_for_day and places_pool:
                selected_for_day = places_pool[:places_per_day]

            # 가용 시간대 계산 (시작시간 ~ 최대 22:30 종료)
            max_end_hour = 22
            total_slots = len(selected_for_day)

            curr_prev_spot = None
            total_day_dist = 0.0

            curr_minute = start_hour * 60
            max_minute = max_end_hour * 60 + 30
            # 장소당 할당 가능한 시간 (분)
            available_time = max(180, max_minute - curr_minute)
            step_slot_min = max(60, min(120, available_time // max(1, total_slots)))

            for step_idx, spot in enumerate(selected_for_day, start=1):
                # 직전 장소와의 거리 및 이동 시간 산출
                dist_km = 0.0
                travel_min = 0
                if curr_prev_spot:
                    dist_km = route_planner.calculate_distance_km(
                        curr_prev_spot["latitude"], curr_prev_spot["longitude"],
                        spot["latitude"], spot["longitude"],
                    )
                    travel_min = route_planner.estimate_travel_time_min(dist_km, req.transport)
                    total_day_dist += dist_km

                cat_str = str(spot.get("category", "")).upper()
                is_meal = cat_str == "RESTAURANT" or any(k in cat_str for k in ["식당", "맛집", "음식", "미식"])
                min_stay = 60 if is_meal else 45
                desired_stay = max(min_stay, min(90, step_slot_min))

                start_m = min(curr_minute + travel_min, max_minute - min_stay)
                stay_m = desired_stay
                end_m = min(start_m + stay_m, max_minute)

                start_t = f"{start_m // 60:02d}:{start_m % 60:02d}"
                end_t = f"{end_m // 60:02d}:{end_m % 60:02d}"
                prev_spot_for_reason = curr_prev_spot
                curr_minute = end_m
                curr_prev_spot = spot

                themes_name = code_mapper.get_theme_descriptions(req.themes) if req.themes else (req.theme or "힐링 코스")
                reason_text = self._build_fallback_place_reason(
                    spot=spot,
                    step_idx=step_idx,
                    start_minute=start_m,
                    weather_condition=weather_condition,
                    themes_name=themes_name,
                    prev_spot=prev_spot_for_reason,
                )

                day_places.append(
                    AISchedulePlace(
                        step=step_idx,
                        placeId=spot["id"],
                        placeName=spot["name"],
                        category=spot["category"],
                        startTime=start_t,
                        endTime=end_t,
                        stayTimeMinutes=max(30, end_m - start_m),
                        latitude=spot["latitude"],
                        longitude=spot["longitude"],
                        distanceFromPrevKm=round(dist_km, 2) if step_idx > 1 else None,
                        estimatedTravelMinutes=travel_min if step_idx > 1 else None,
                        transportMode=req.transport or "PUBLIC_TRANSIT",
                        reason=reason_text,
                        address=spot.get("address"),
                    )
                )

            date_str = curr_date.strftime("%Y-%m-%d")
            forecast_dates = {str(w.date) for w in (req.dailyWeathers or [])}
            has_forecast = date_str in forecast_dates
            daily_schedules.append(
                AIDailySchedule(
                    day=day_idx,
                    date=date_str,
                    weatherCondition=weather_condition,
                    routeDescription=self.build_daily_route_description(
                        weather_condition,
                        day_places,
                        has_forecast=has_forecast,
                        transport=req.transport,
                    ),
                    totalDayDistanceKm=round(total_day_dist, 2),
                    places=day_places,
                )
            )

        trip_name = code_mapper.build_trip_title(
            req.regionCodes, req.regionCode, req.themes, req.theme, days_count
        )
        if req.dailyWeathers:
            weather_summary = (
                "기상 예보와 동선 효율을 반영하여 계절과 테마에 맞게 구성한 일정입니다."
            )
        else:
            weather_summary = (
                "기상 예보가 아직 없어 계절과 여행 테마 기준으로 구성한 일정입니다."
            )

        return AIScheduleResponse(
            tripName=trip_name,
            weatherSummary=weather_summary,
            dailySchedules=daily_schedules,
            generatedBy="FALLBACK",
        )

    async def rewrite_reasons(self, req: AIRewriteReasonsRequest) -> AIRewriteReasonsResponse:
        """편집 저장 후 또는 조건 변경 시 기존 순서 유지 + 동선 설명·추천 이유 재생성 (이슈 #43, #46)"""
        fallback = self.build_fallback_reasons(req)
        if settings.LLM_PROVIDER.lower() == "mock":
            return fallback

        try:
            raw_text = await self._call_provider_raw(
                system_prompt=prompt_builder.REWRITE_REASONS_SYSTEM_PROMPT,
                user_prompt=prompt_builder.build_rewrite_reasons_prompt(req),
                timeout_sec=45.0,
            )
            cleaned = schedule_parser.clean_json_string(raw_text)
            try:
                data = json.loads(cleaned)
            except json.JSONDecodeError:
                data = json.loads(schedule_parser.repair_json_syntax(cleaned))

            parsed = AIRewriteReasonsResponse.model_validate(data)
            parsed_days = {d.day: d for d in parsed.dailySchedules}

            merged_days: List[AIRewriteDayOutput] = []
            for fb_day in fallback.dailySchedules:
                llm_day = parsed_days.get(fb_day.day)
                if not llm_day:
                    merged_days.append(fb_day)
                    continue

                by_id = {str(p.placeId).strip(): p.reason.strip() for p in llm_day.places if p.reason and p.reason.strip()}
                by_step = {p.step: p.reason.strip() for p in llm_day.places if p.reason and p.reason.strip()}

                merged_places = [
                    AIRewritePlaceOutput(
                        step=fb_p.step,
                        placeId=fb_p.placeId,
                        reason=by_id.get(str(fb_p.placeId).strip()) or by_step.get(fb_p.step) or fb_p.reason,
                    )
                    for fb_p in fb_day.places
                ]
                route_desc = (
                    llm_day.routeDescription.strip()
                    if llm_day.routeDescription and llm_day.routeDescription.strip()
                    else fb_day.routeDescription
                )
                merged_days.append(
                    AIRewriteDayOutput(
                        day=fb_day.day,
                        routeDescription=route_desc,
                        places=merged_places,
                    )
                )
            return AIRewriteReasonsResponse(dailySchedules=merged_days)
        except Exception as e:
            app_logger.warning(f"⚠️ [동선 설명·추천 이유 재생성 Fallback] 규칙 기반 문구를 반환합니다: {e}")
            return fallback

    def build_fallback_reasons(self, req: AIRewriteReasonsRequest) -> AIRewriteReasonsResponse:
        """LLM 호출 실패/타임아웃 시 바뀐 순서·시간·날씨·조건을 반영한 한국어 동선 설명·추천 이유 생성"""
        total_cnt = req.travelerCount or ((req.adultCount or 0) + (req.childCount or 0)) or 2
        companion_name, _ = code_mapper.get_companion_info(req.companionType, total_cnt)
        transport_label = {
            "CAR": "자차",
            "PUBLIC_TRANSIT": "대중교통",
            "WALK": "도보",
        }.get((req.transport or "PUBLIC_TRANSIT").upper(), "대중교통")

        child_note = f"(어린이 {req.childCount}명 포함) " if req.childCount and req.childCount > 0 else ""

        day_outputs: List[AIRewriteDayOutput] = []
        for day_item in req.dailySchedules:
            cond = (day_item.weatherCondition or "SUNNY").upper()
            weather_adj = (
                "비 오는" if ("RAIN" in cond or "비" in cond)
                else "눈 오는" if ("SNOW" in cond or "눈" in cond)
                else "흐린" if ("CLOUDY" in cond or "OVERCAST" in cond)
                else "맑은"
            )
            place_outputs = []
            for idx, p in enumerate(day_item.places):
                time_hint = f"{p.startTime} 일정에 맞춰 " if p.startTime else ""
                if idx == 0:
                    reason = (
                        f"{weather_adj} 날씨에 {time_hint}{companion_name} {total_cnt}인 {child_note}일정의 첫 코스로 "
                        f"가볍게 시작하기 좋은 {p.placeName}입니다."
                    )
                else:
                    prev_name = day_item.places[idx - 1].placeName
                    reason = (
                        f"{time_hint}{prev_name}에서 {transport_label}로 이어서 둘러보기 좋은 "
                        f"{p.placeName} 코스입니다."
                    )
                place_outputs.append(AIRewritePlaceOutput(step=p.step, placeId=p.placeId, reason=reason))

            if len(day_item.places) >= 2:
                first_name = day_item.places[0].placeName
                last_name = day_item.places[-1].placeName
                route_desc = (
                    f"{weather_adj} 날씨와 {companion_name} {total_cnt}인 {child_note}{transport_label} 이동 조건에 맞춰 "
                    f"{first_name}부터 {last_name}까지 자연스럽게 이어지도록 구성한 동선입니다."
                )
            elif len(day_item.places) == 1:
                route_desc = f"{weather_adj} 날 {day_item.places[0].placeName} 중심으로 여유롭게 즐기는 일정입니다."
            else:
                route_desc = f"{weather_adj} 날씨에 맞춘 하루 일정입니다."
            day_outputs.append(
                AIRewriteDayOutput(
                    day=day_item.day,
                    routeDescription=route_desc,
                    places=place_outputs,
                )
            )
        return AIRewriteReasonsResponse(dailySchedules=day_outputs)

    @staticmethod
    def _build_fallback_place_reason(
        spot: Dict[str, Any],
        step_idx: int,
        start_minute: int,
        weather_condition: str,
        themes_name: str,
        prev_spot: Optional[Dict[str, Any]] = None,
    ) -> str:
        """장소별 카테고리·시간대·날씨·실내 여부에 따라 중복되지 않는 한국어 추천 사유 생성 (이슈 #31)"""
        weather_adj = code_mapper.get_weather_korean(weather_condition, as_adjective=True)
        cat_upper = str(spot.get("category") or "").upper()
        name = str(spot.get("name") or "추천 장소")
        is_indoor = bool(spot.get("is_indoor")) or bool(spot.get("metadata", {}).get("is_indoor"))

        if start_minute < 11 * 60 + 30:
            time_slot = "오전"
        elif start_minute < 14 * 60:
            time_slot = "점심 시간대"
        elif start_minute < 17 * 60 + 30:
            time_slot = "오후"
        else:
            time_slot = "저녁 시간대"

        if cat_upper == "RESTAURANT":
            if prev_spot:
                return f"{time_slot}에 맞춰 {prev_spot['name']}에서 편하게 이동해 식사를 즐길 수 있는 {name}입니다."
            return f"{weather_adj} 날 {time_slot}에 든든하게 식사하기 좋은 맛집으로 {name}을(를) 배치했습니다."
        if cat_upper == "CAFE":
            indoor_tip = "실내에서 아늑하게" if is_indoor else "여유롭게"
            return f"{weather_adj} 날씨에 {indoor_tip} 휴식과 디저트를 즐기기 좋은 {name}입니다."
        if cat_upper == "CULTURE":
            return f"{weather_adj} 날 {time_slot}에 쾌적하게 전시와 문화를 감상할 수 있는 {name} 코스로 구성했습니다."
        if cat_upper == "SHOPPING":
            return f"{time_slot} 동선에 맞춰 가볍게 둘러보며 쇼핑을 즐길 수 있는 {name}입니다."
        if cat_upper in {"LEISURE", "FESTIVAL"}:
            return f"'{themes_name}' 취향에 맞춰 {time_slot}에 활기찬 체험을 즐기기 좋은 {name}입니다."
        if step_idx == 1:
            return f"{weather_adj} 날씨에 맞춰 여행의 첫 일정으로 가볍게 시작하기 좋은 {name}입니다."
        return f"{weather_adj} 날 '{themes_name}' 테마와 자연스럽게 어울리는 {time_slot} 추천 명소 {name}입니다."

llm_client = LLMClient()

