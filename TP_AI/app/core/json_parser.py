import json
import re
from datetime import date
from typing import Dict, Any, List, Optional, Set
from pydantic import ValidationError

from app.schemas.ai import AISchedulePlace, AIScheduleResponse
from app.core.code_mapper import code_mapper
from app.core.logger import app_logger
from app.core.prompt_builder import prompt_builder
from app.core.route_planner import route_planner


class LLMResponseFormatError(Exception):
    """LLM 응답이 올바른 JSON 형식이 아니거나 스키마와 불일치할 때 발생"""
    def __init__(self, message: str, raw_text: str):
        super().__init__(message)
        self.message = message
        self.raw_text = raw_text


class LLMHallucinationError(Exception):
    """LLM이 후보 장소군에 없는 장소를 임의로 날조(환각)했을 때 발생"""
    def __init__(self, message: str, hallucinated_places: List[str]):
        super().__init__(message)
        self.message = message
        self.hallucinated_places = hallucinated_places


class ScheduleJSONParser:
    """LLM 여행 일정 응답 파싱 및 AI 환각(Hallucination) 검증기"""

    @classmethod
    def clean_json_string(cls, raw_text: str) -> str:
        """마크다운 코드블록 및 앞뒤 부가 텍스트 제거 후 순수 JSON 블록만 추출"""
        text = raw_text.strip()

        # 1. ```json ... ``` 또는 ``` ... ``` 마크다운 코드블록 제거
        match = re.search(r"```(?:json)?\s*([\s\S]*?)\s*```", text, re.IGNORECASE)
        if match:
            text = match.group(1).strip()

        # 2. 첫 번째 '{' 부터 마지막 '}' 까지 추출 (앞뒤 불필요한 인사말 제거)
        first_brace = text.find("{")
        last_brace = text.rfind("}")

        if first_brace != -1 and last_brace != -1 and last_brace > first_brace:
            text = text[first_brace : last_brace + 1].strip()

        return text

    @classmethod
    def repair_json_syntax(cls, json_str: str) -> str:
        """LLM이 자주 범하는 JSON 문법 오류(Trailing comma 등)를 자동으로 복구"""
        text = json_str

        # 1. 객체/배열 끝 쉼표(Trailing Comma: ,} 또는 ,] ) 제거
        text = re.sub(r",\s*([}\]])", r"\1", text)

        # 2. 주석(// ...) 제거
        text = re.sub(r"//.*?\n", "\n", text)

        return text

    @classmethod
    def parse_and_validate(
        cls,
        raw_response: str,
        candidate_places: List[Dict[str, Any]],
        strict_hallucination_check: bool = True,
        expected_days: Optional[int] = None,
        min_places_per_day: Optional[int] = None,
        max_places_per_day: Optional[int] = None,
    ) -> AIScheduleResponse:
        """LLM 원본 응답 텍스트를 AIScheduleResponse로 구조화하고 환각 및 일수를 검증합니다.
        문법 오류 발생 시 1차 자동 복구(Auto-Repair)를 시도합니다.
        """
        # 1. 텍스트 정제
        cleaned = cls.clean_json_string(raw_response)

        # 2. JSON 로드 (1차 일반 로드 -> 실패 시 Auto-Repair 후 재시도)
        data = None
        decode_err = None
        try:
            data = json.loads(cleaned)
        except json.JSONDecodeError as e:
            decode_err = e
            # 자동 문법 복구 시도
            try:
                repaired = cls.repair_json_syntax(cleaned)
                data = json.loads(repaired)
                app_logger.info("🔧 [JSON Auto-Repair 성공] 끝 쉼표/문법 오류를 자체 복구하여 파싱에 성공했습니다.")
                decode_err = None
            except Exception:
                pass

        if decode_err is not None or data is None:
            app_logger.warning(
                f"[JSON 파싱 실패] 위치: 라인 {decode_err.lineno}, 컬럼 {decode_err.colno} ({decode_err.msg}) | 원본 미리보기: {cleaned[:150]}"
            )
            raise LLMResponseFormatError(
                f"JSON 디코딩 실패 (line {decode_err.lineno}, col {decode_err.colno}): {decode_err.msg}",
                raw_text=raw_response,
            )

        # 3. Pydantic 스키마 검증
        try:
            schedule_response = AIScheduleResponse.model_validate(data)
        except ValidationError as e:
            app_logger.warning(f"[Pydantic 스키마 검증 실패] {e.error_count()}개의 필드 오류 발생: {e}")
            raise LLMResponseFormatError(
                f"Pydantic 스키마 검증 실패: {e.errors()}",
                raw_text=raw_response,
            )

        # 4. 여행 일수 무결성 검증
        if expected_days and len(schedule_response.dailySchedules) < expected_days:
            app_logger.warning(
                f"[일수 부족 검출] 요청된 여행 일수({expected_days}일)보다 적은 {len(schedule_response.dailySchedules)}일차만 생성됨"
            )
            raise LLMResponseFormatError(
                f"요청된 여행 일수({expected_days}일)보다 적은 {len(schedule_response.dailySchedules)}일차 일정만 생성되었습니다. Day 1부터 Day {expected_days}까지 빠짐없이 모두 생성해야 합니다.",
                raw_text=raw_response,
            )

        # 5. 환각(Hallucination) 검증 및 중복 장소 보정
        if strict_hallucination_check and candidate_places:
            cls.verify_candidates_integrity(schedule_response, candidate_places)

        # 5-1. 일차별 장소 수 범위 보정 (이슈 #96: 부족 시 재요청 대신 남은 후보에서 가까운 장소로 채움)
        if min_places_per_day or max_places_per_day:
            cls._enforce_places_per_day(
                schedule_response,
                candidate_places=candidate_places,
                min_places_per_day=min_places_per_day,
                max_places_per_day=max_places_per_day,
            )

        # 6. 응답 문구 내 영문 날씨 코드(SUNNY, RAIN 등) 한국어 정제 (이슈 #31)
        schedule_response.weatherSummary = code_mapper.sanitize_korean_text(schedule_response.weatherSummary)
        for daily in schedule_response.dailySchedules:
            for place in daily.places:
                place.reason = code_mapper.sanitize_korean_text(place.reason)

        return schedule_response


    @classmethod
    def verify_candidates_integrity(
        cls,
        schedule: AIScheduleResponse,
        candidate_places: List[Dict[str, Any]],
    ) -> None:
        """반환된 장소들이 실제 후보 목록에 존재하는지 검증하고, ID 오류 및 중복 방문을 안전하게 자동 복구합니다."""
        # 후보 장소들의 ID 및 장소명 맵 생성 (비교 용이하도록 공백/소문자 정규화)
        cand_by_id: Dict[str, Dict[str, Any]] = {}
        cand_by_name: Dict[str, Dict[str, Any]] = {}

        for c in candidate_places:
            c_id = str(c.get("id", "")).strip()
            if c_id:
                cand_by_id[c_id] = c
            c_name = str(c.get("name", "")).strip().replace(" ", "").lower()
            if c_name:
                cand_by_name[c_name] = c

        hallucinated = []
        generic_names = {"카페", "식당", "맛집", "공원", "해변", "바다", "명소", "호텔", "펜션", "숙소"}

        for daily in schedule.dailySchedules:
            for place in daily.places:
                p_id = str(place.placeId).strip()
                p_name = str(place.placeName).strip().replace(" ", "").lower()

                # 1. ID 일치 확인
                matched_cand = cand_by_id.get(p_id)

                # 2. ID 불일치 시 장소명으로 정밀 매칭 및 ID 자동 치유 (Auto-Healing)
                if not matched_cand and p_name and p_name not in generic_names:
                    if p_name in cand_by_name:
                        matched_cand = cand_by_name[p_name]
                    else:
                        for vn, cand in cand_by_name.items():
                            if len(p_name) >= 3 and len(vn) >= 3:
                                if (p_name in vn or vn in p_name):
                                    len_ratio = min(len(p_name), len(vn)) / max(len(p_name), len(vn))
                                    if len_ratio >= 0.5:
                                        matched_cand = cand
                                        break

                if matched_cand:
                    # 후보 장소의 실제 tour_places.id 및 좌표로 보정
                    place.placeId = matched_cand["id"]
                    if matched_cand.get("latitude"):
                        place.latitude = float(matched_cand["latitude"])
                    if matched_cand.get("longitude"):
                        place.longitude = float(matched_cand["longitude"])
                else:
                    hallucinated.append(f"'{place.placeName}' (ID: {place.placeId})")

        if hallucinated:
            app_logger.warning(
                f"[AI 환각 검출] 후보군에 없는 장소 발견: {', '.join(hallucinated)}"
            )
            raise LLMHallucinationError(
                f"후보 장소군에 존재하지 않는 장소가 포함되었습니다: {', '.join(hallucinated)}",
                hallucinated_places=hallucinated,
            )

        # 3. 전체 일정 중복 장소 자동 치유 (각 장소는 전체 일정 중 단 1회만 방문 보장)
        used_place_ids: Set[str] = set()
        for daily in schedule.dailySchedules:
            for place in daily.places:
                p_id_str = str(place.placeId)
                if p_id_str in used_place_ids:
                    alt_cand = next(
                        (c for c in candidate_places if str(c["id"]) not in used_place_ids and c["category"] == place.category),
                        next((c for c in candidate_places if str(c["id"]) not in used_place_ids), None)
                    )
                    if alt_cand:
                        app_logger.info(
                            f"🔄 [중복 장소 치유] Day {daily.day} Step {place.step}: '{place.placeName}'({place.placeId}) -> '{alt_cand['name']}'({alt_cand['id']})"
                        )
                        place.placeId = alt_cand["id"]
                        place.placeName = alt_cand["name"]
                        place.category = alt_cand["category"]
                        place.latitude = float(alt_cand["latitude"])
                        place.longitude = float(alt_cand["longitude"])
                        p_id_str = str(alt_cand["id"])
                used_place_ids.add(p_id_str)

    @classmethod
    def _enforce_places_per_day(
        cls,
        schedule: AIScheduleResponse,
        candidate_places: List[Dict[str, Any]],
        min_places_per_day: Optional[int],
        max_places_per_day: Optional[int],
    ) -> None:
        used_ids: Set[str] = {
            str(p.placeId).strip()
            for d in schedule.dailySchedules
            for p in d.places
        }
        num_days = max(1, len(schedule.dailySchedules))
        total_min_needed = (min_places_per_day or 0) * num_days
        has_enough_total = len(candidate_places) >= total_min_needed

        for daily in schedule.dailySchedules:
            if max_places_per_day and len(daily.places) > max_places_per_day:
                daily.places = daily.places[:max_places_per_day]

            sunset_min = cls._sunset_minutes_for_date(daily.date)
            max_end_min = 21 * 60

            if min_places_per_day and len(daily.places) < min_places_per_day:
                if not has_enough_total:
                    app_logger.warning(
                        f"⚠️ [장소 수 부족] 전체 후보({len(candidate_places)}곳)가 "
                        f"필요 최소치({total_min_needed}곳)보다 적어 남은 후보만 보충합니다."
                    )
                while len(daily.places) < min_places_per_day:
                    unused = [
                        c for c in candidate_places
                        if str(c.get("id", "")).strip() not in used_ids
                    ]
                    if not unused:
                        break

                    inserted = cls._try_insert_into_gap(daily, unused, sunset_min)
                    if inserted is not None:
                        used_ids.add(str(inserted["id"]).strip())
                        continue

                    if daily.places:
                        last = daily.places[-1]
                        start_min = cls._parse_hhmm(last.endTime) + 15
                    else:
                        start_min = 10 * 60

                    end_min = start_min + 60
                    if end_min > max_end_min:
                        app_logger.info(
                            f"🌙 [야간 추가 중단] Day {daily.day}: 21:00 이후({start_min // 60:02d}:{start_min % 60:02d})에는 장소를 더 붙이지 않습니다."
                        )
                        break

                    prev_place = daily.places[-1] if daily.places else None
                    eligible = cls._filter_candidates_for_slot(
                        unused,
                        start_min,
                        sunset_min,
                        prev_place=prev_place,
                    )
                    if not eligible:
                        break

                    if daily.places:
                        last = daily.places[-1]
                        picked = min(
                            eligible,
                            key=lambda c: route_planner.calculate_distance_km(
                                float(last.latitude), float(last.longitude),
                                float(c["latitude"]), float(c["longitude"]),
                            ),
                        )
                    else:
                        picked = eligible[0]

                    daily.places.append(
                        cls._build_added_place(
                            step=len(daily.places) + 1,
                            picked=picked,
                            start_min=start_min,
                            end_min=end_min,
                            reason="일정 흐름에 맞춰 추가로 추천된 장소입니다.",
                        )
                    )
                    used_ids.add(str(picked["id"]).strip())

            for idx, place in enumerate(daily.places, start=1):
                place.step = idx

    @classmethod
    def _try_insert_into_gap(
        cls,
        daily: Any,
        unused: List[Dict[str, Any]],
        sunset_min: int,
    ) -> Optional[Dict[str, Any]]:
        """앞 장소 끝+15분 ~ 다음 장소 시작-15분 사이가 60분 이상인 낮 빈 시간대에 끼워 넣는다 (#113)."""
        for idx in range(len(daily.places) - 1):
            prev_place = daily.places[idx]
            next_place = daily.places[idx + 1]
            start_min = cls._parse_hhmm(prev_place.endTime) + 15
            latest_end = cls._parse_hhmm(next_place.startTime) - 15
            if latest_end - start_min < 60:
                continue

            end_min = start_min + 60
            eligible = cls._filter_candidates_for_slot(
                unused,
                start_min,
                sunset_min,
                prev_place=prev_place,
                next_place=next_place,
            )
            if not eligible:
                continue

            picked = min(
                eligible,
                key=lambda c: (
                    route_planner.calculate_distance_km(
                        float(prev_place.latitude), float(prev_place.longitude),
                        float(c["latitude"]), float(c["longitude"]),
                    )
                    + route_planner.calculate_distance_km(
                        float(c["latitude"]), float(c["longitude"]),
                        float(next_place.latitude), float(next_place.longitude),
                    )
                ),
            )
            daily.places.insert(
                idx + 1,
                cls._build_added_place(
                    step=idx + 2,
                    picked=picked,
                    start_min=start_min,
                    end_min=end_min,
                    reason="비어 있는 시간대 동선에 맞춰 추가로 추천된 장소입니다.",
                ),
            )
            return picked
        return None

    @classmethod
    def _filter_candidates_for_slot(
        cls,
        candidates: List[Dict[str, Any]],
        start_min: int,
        sunset_min: int,
        prev_place: Optional[Any] = None,
        next_place: Optional[Any] = None,
    ) -> List[Dict[str, Any]]:
        pool = candidates
        if start_min >= sunset_min:
            pool = [c for c in pool if cls._is_indoor(c)]

        adjacent_is_meal = (
            (prev_place is not None and cls._is_restaurant(prev_place))
            or (next_place is not None and cls._is_restaurant(next_place))
        )
        is_meal_window = (11 * 60 + 30 <= start_min <= 13 * 60 + 30) or (17 * 60 + 30 <= start_min <= 19 * 60 + 30)
        if adjacent_is_meal or not is_meal_window:
            non_restaurants = [c for c in pool if not cls._is_restaurant(c)]
            if non_restaurants:
                pool = non_restaurants
        return pool

    @staticmethod
    def _is_restaurant(cand: Any) -> bool:
        raw_cat = cand.get("category", "") if isinstance(cand, dict) else getattr(cand, "category", "")
        cat = str(raw_cat or "").upper()
        return cat == "RESTAURANT" or any(k in cat for k in ["식당", "맛집", "음식", "미식"])

    @staticmethod
    def _is_indoor(cand: Dict[str, Any]) -> bool:
        meta = cand.get("metadata") or {}
        if meta.get("is_indoor") is True or cand.get("is_indoor") is True:
            return True
        if "실내" in (meta.get("weather_suitability") or []):
            return True
        cat = str(cand.get("category", "")).upper()
        return cat in {"RESTAURANT", "CAFE", "SHOPPING", "INDOOR_EXHIBITION", "MUSEUM"} or any(
            k in cat for k in ["식당", "맛집", "카페", "디저트", "쇼핑", "박물관", "미술관", "전시", "실내"]
        )

    @classmethod
    def _sunset_minutes_for_date(cls, date_str: str) -> int:
        try:
            target_date = date.fromisoformat(str(date_str))
        except Exception:
            target_date = date(2026, 10, 15)
        _, sunset_hhmm = prompt_builder._season_and_sunset(target_date)
        return cls._parse_hhmm(sunset_hhmm)

    @staticmethod
    def _build_added_place(
        step: int,
        picked: Dict[str, Any],
        start_min: int,
        end_min: int,
        reason: str,
    ) -> AISchedulePlace:
        return AISchedulePlace(
            step=step,
            placeId=picked["id"],
            placeName=picked["name"],
            category=code_mapper.get_category_korean(picked.get("category")),
            startTime=f"{start_min // 60:02d}:{start_min % 60:02d}",
            endTime=f"{end_min // 60:02d}:{end_min % 60:02d}",
            stayTimeMinutes=max(0, end_min - start_min),
            latitude=float(picked["latitude"]),
            longitude=float(picked["longitude"]),
            reason=reason,
        )

    @staticmethod
    def _parse_hhmm(hhmm: str) -> int:
        try:
            h, m = str(hhmm).split(":", 1)
            return int(h) * 60 + int(m)
        except Exception:
            return 10 * 60


schedule_parser = ScheduleJSONParser()

