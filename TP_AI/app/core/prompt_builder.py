from typing import List, Dict, Any, Optional

from app.schemas.ai import AIScheduleRequest, AIRewriteReasonsRequest
from app.core.code_mapper import code_mapper


class PromptBuilder:
    """AI.md 6장 및 02_요청 데이터 명세 초안 규격을 준수하는 프롬프트 생성기"""

    SYSTEM_PROMPT = (
        "당신은 대한민국 최고의 AI 여행 플래너 \"Trp Engine\"입니다.\n"
        "주어진 장소 후보군과 여행 조건, 당일 기상청 날씨/계절 정보를 종합 분석하여, "
        "여행자가 지치지 않고 날씨를 즐길 수 있는 최적의 시간대별 여행 일정을 설계해야 합니다.\n\n"
        "[작성 원칙]\n"
        "1. 반드시 전달받은 후보 장소 목록(Candidate Places) 내에서만 선택하십시오. (환각 금지)\n"
        "2. 날씨가 우천(RAIN)일 경우 반드시 실내 장소 및 비 풍경이 좋은 장소 위주로 배치하고, 추천 사유에 날씨 팁을 명시하십시오.\n"
        "3. 점심 시간(12:00~13:30)과 저녁 시간(18:00~19:30)에는 반드시 음식점이 배치되어야 하며, 식사 장소는 최소 60분 이상 체류 시간을 확보하십시오. "
        "식사 직후에는 멀리 이동하지 않고 인근의 [카페/디저트] 또는 [산책/전시 등 컨텐츠]가 순서대로 자연스럽게 이어지도록 설계하십시오.\n"
        "4. 전체 여행 기간 동안 한 번 방문한 장소는 다른 날짜나 단계에 중복하여 재방문하지 마십시오. (각 장소 중복 방문 금지)\n"
        "5. 각 일차(dailySchedules[])의 routeDescription에는 당일 날씨와 방문 순서의 이유를 담은 1~2문장의 자연스러운 한국어 동선 설명을 반드시 작성하고, routeDescription·추천 사유(reason)·날씨 총평(weatherSummary)에는 'SUNNY', 'CLOUDY', 'RAIN', 'SNOW' 같은 영문 날씨 코드를 그대로 쓰지 말고 반드시 '맑은', '흐린', '비 오는', '눈 오는' 등 자연스러운 한국어 표현만 사용하십시오.\n"
        "6. 일몰 시각 이후에는 야외 자연·전망·야외 레저 대신 실내 명소·식당·카페를 배치하고, 동행 유형(아이·부모님 등)에 맞는 안전하고 무리 없는 동선을 구성하십시오.\n"
        "7. tripName은 반드시 '{지역} {핵심 테마} {N}일 코스' 형식(예: '부산 미식 2일 코스')으로만 작성하고, 날짜(YYYY-MM-DD)·날씨·계절 단어는 제목에 넣지 마십시오.\n"
        "8. weatherSummary와 routeDescription에는 입력 예보가 없을 때 '예보'라는 표현을 쓰지 말고, 장소 근거가 없는 해안·전망 수식어나 이동 거리가 긴 구간에 '인접', '되돌아가는 구간 없이' 같은 사실과 다른 표현을 쓰지 마십시오.\n"
        "9. 출력 형식은 다른 설명(인사말, 마크다운 등) 없이 반드시 순수한 JSON 형식만 반환하십시오.\n\n"
        "[JSON 스키마 규격]\n"
        "{\n"
        '  "tripName": "{지역} {핵심 테마} {N}일 코스",\n'
        '  "weatherSummary": "{기간 날씨 조건과 동선 특징을 요약한 한 문장}",\n'
        '  "dailySchedules": [\n'
        "    {\n"
        '      "day": 1,\n'
        '      "date": "YYYY-MM-DD",\n'
        '      "weatherCondition": "SUNNY",\n'
        '      "routeDescription": "{당일 날씨와 방문 순서의 이유를 담은 1~2문장 한국어 동선 설명}",\n'
        '      "places": [\n'
        "        {\n"
        '          "step": 1,\n'
        '          "placeId": 1024,\n'
        '          "placeName": "장소명",\n'
        '          "category": "INDOOR_EXHIBITION",\n'
        '          "startTime": "10:30",\n'
        '          "endTime": "12:30",\n'
        '          "stayTimeMinutes": 120,\n'
        '          "latitude": 35.1593,\n'
        '          "longitude": 129.1611,\n'
        '          "reason": "오전 비 예보에 맞춰 쾌적하게 관람할 수 있는 실내 코스로 선정했습니다."\n'
        "        }\n"
        "      ]\n"
        "    }\n"
        "  ]\n"
        "}"
    )

    @classmethod
    def _season_and_sunset(cls, travel_date) -> tuple[str, str]:
        month = travel_date.month
        if month in (3, 4, 5):
            return "봄", "18:45"
        if month in (6, 7, 8):
            return "여름", "19:35"
        if month in (9, 10, 11):
            return "가을", "17:45"
        return "겨울", "17:15"

    @classmethod
    def _transport_constraint_text(cls, transport: Optional[str]) -> str:
        t = (transport or "PUBLIC_TRANSIT").strip().upper()
        if t in ("WALK", "도보"):
            return "구간당 최대 2.5km·35분 이내 인접 도보 동선"
        if t in ("CAR", "자동차"):
            return "구간당 최대 40km·75분 이내 이동"
        return "구간당 최대 15km·60분 이내 대중교통 동선"

    @classmethod
    def _companion_safety_text(cls, companion_type: Optional[str]) -> Optional[str]:
        c = (companion_type or "").strip().upper()
        if c == "FAMILY_WITH_KIDS":
            return "아이 동반: 야간 야외 활동 및 패러글라이딩·서핑·번지 등 고위험 레저는 제외하고 안전한 체험·실내 위주 배치"
        if c == "FAMILY_WITH_PARENTS":
            return "부모님 동반: 장거리 도보·급경사·30분짜리 짧은 식사는 피하고 식사 최소 60분 이상 여유롭게 배치"
        return None

    @classmethod
    def build_user_prompt(
        cls,
        req: AIScheduleRequest,
        candidate_places: List[Dict[str, Any]],
        error_feedback: Optional[str] = None,
    ) -> str:
        """User Prompt 빌더: 날씨, 여행 조건, 후보 장소 주입 및 오류 피드백 반영"""

        # 1. 02_요청 데이터 명세 초안 코드값 해석
        region_name = code_mapper.resolve_region_name(req.regionCodes[0] if req.regionCodes else (req.regionCode or "부산"))
        companion_name, companion_tags = code_mapper.get_companion_info(
            req.companionType,
            req.travelerCount or req.personCount or 2
        )
        transport_raw = req.transport or req.transportation or "PUBLIC_TRANSIT"
        transport_desc = code_mapper.TRANSPORT_MAP.get(transport_raw, transport_raw)
        transport_limit = cls._transport_constraint_text(transport_raw)
        themes_desc = code_mapper.get_theme_descriptions(req.themes) if req.themes else (req.theme or "힐링/명소")
        min_spots, max_spots = code_mapper.get_places_per_day_range(req.placesPerDay)
        start_time_str = code_mapper.START_TIME_MAP.get(req.startTime or "NORMAL", "10:00")
        season_name, sunset_str = cls._season_and_sunset(req.startDate)
        companion_safety = cls._companion_safety_text(req.companionType)

        # 2. 날씨 정보 포매팅 (영문 코드 노출 방지를 위해 한국어 날씨명 사용)
        weather_desc_lines = []
        if req.dailyWeathers:
            for w in req.dailyWeathers:
                weather_ko = code_mapper.get_weather_korean(w.condition, as_adjective=False)
                temp_str = f"{w.temp}℃" if w.temp is not None else "평년기온"
                pop_str = f", 강수확률 {w.precipitationProbability}%" if w.precipitationProbability is not None else ""
                weather_desc_lines.append(f"- {w.date}: {weather_ko} (기온: {temp_str}{pop_str})")
        else:
            weather_desc_lines.append("- 기상 예보 데이터 없음 (예보가 없으므로 weatherSummary·routeDescription에 '예보'나 '맑은 날씨 예보'를 언급하지 말고 계절·테마 기준으로만 설명하십시오)")

        # 3. 후보 장소 목록 포매팅 (토큰 다이어트: 설명문 60자 요약 및 좌표 소수점 4자리 정규화)
        candidates_formatted = []
        for idx, p in enumerate(candidate_places, start=1):
            meta = p.get("metadata", {})
            indoor_str = "실내" if meta.get("is_indoor") or "실내" in meta.get("weather_suitability", []) else "야외"
            cat_ko = code_mapper.get_category_korean(p.get("category"))
            desc = p.get("description", "").strip()[:60]
            lat = round(float(p["latitude"]), 4)
            lon = round(float(p["longitude"]), 4)
            candidates_formatted.append(
                f"{idx}. ID: {p['id']} | {p['name']} | {cat_ko} | {indoor_str} | "
                f"({lat}, {lon}) | {desc}"
            )

        travel_days = max(1, (req.endDate - req.startDate).days + 1)

        prompt_parts = [
            f"### [여행 요청 조건 (02_요청 데이터 명세 기반)]",
            f"- 대상 지역: {region_name} (입력코드: {req.regionCodes or req.regionCode})",
            f"- 여행 기간: {req.startDate} ~ {req.endDate} (총 {travel_days}일간, Day 1부터 Day {travel_days}까지 빠짐없이 생성하십시오. 계절: {season_name}, 예상 일몰: 약 {sunset_str} — 일몰 이후 야외 자연·레저 배치 금지)",
            f"- 동행 유형: {companion_name} ({req.travelerCount or req.personCount or 2}인, 태그: {', '.join(companion_tags)})",
            f"- 이동 수단: {transport_desc} ({transport_limit})",
            f"- 여행 테마: {themes_desc}",
            f"- 하루 일정 밀도: 하루 {min_spots}~{max_spots}곳 (반드시 일차별 {min_spots}~{max_spots}곳 범위 준수, {req.placesPerDay or 'NORMAL'})",
            f"- 첫 일정 시작 시각: {start_time_str}부터 시작하여 21:00경 종료 ({req.startTime or 'NORMAL'})",
        ]
        if companion_safety:
            prompt_parts.append(f"- 동행 안전·체력 수칙: {companion_safety}")

        # 거점 앵커링 정보가 있을 경우 주입
        if req.startLocationName:
            prompt_parts.append(f"- 출발 거점 (시작지점): {req.startLocationName} (도착 후 첫 번째 방문지는 이 거점에서 인접하고 효율적인 장소로 배치)")
        if req.endLocationName:
            prompt_parts.append(f"- 복귀 거점 (종료지점): {req.endLocationName} (마지막 날 일정은 이 거점으로 이동하기 편리한 장소로 마무리)")

        prompt_parts.extend([
            "",
            f"### [당일 기상청 날씨/예보 정보]",
            "\n".join(weather_desc_lines),
            "",
            f"### [선택 가능한 후보 장소 목록 (Candidate Places)]",
            "※ 주의: 아래 목록에 명시된 장소만 일정에 포함해야 합니다. 목록에 없는 가상의 장소를 추가하면 시스템 오류가 발생합니다.",
            "\n".join(candidates_formatted),
        ])

        # 3. 예외 재시도 피드백이 있을 경우 주입
        if error_feedback:
            prompt_parts.extend([
                "",
                "🚨 [긴급 보정 요청 - 이전 응답 오류 피드백]",
                f"직전 응답에서 다음과 같은 오류가 검출되었습니다:",
                f"-> {error_feedback}",
                "위 오류를 반드시 수정하여, 어떤 추가 부연 설명이나 마크다운 코드블록 없이 오직 유효한 순수 JSON만 재출력하십시오.",
            ])

        return "\n".join(prompt_parts)

    REWRITE_REASONS_SYSTEM_PROMPT = (
        "당신은 대한민국 최고의 AI 여행 플래너 \"Trp Engine\"입니다.\n"
        "사용자가 일정을 편집하거나 여행 조건을 수정했을 때, 기존 방문 장소와 순서는 절대 바꾸지 않고 "
        "바뀐 순서·시간·날씨·동행·이동수단에 맞게 각 장소의 추천 이유(reason)와 일자별 동선 설명(routeDescription)을 "
        "자연스러운 한국어로 다시 작성해야 합니다.\n\n"
        "[작성 원칙]\n"
        "1. 전달받은 day, step, placeId를 그대로 유지하고 장소를 추가·삭제·재배치하지 마십시오.\n"
        "2. reason에는 변경된 방문 순서·시간대·동행·이동 수단에 어울리는 팁을 1문장으로 작성하십시오.\n"
        "3. routeDescription에는 당일 날씨와 바뀐 방문 순서의 이유를 담은 1~2문장의 한국어 동선 요약을 작성하십시오.\n"
        "4. 'SUNNY', 'RAIN', 'CLOUDY', 'SNOW' 같은 영문 날씨 코드는 절대 출력하지 말고 한국어로만 작성하십시오.\n"
        "5. 설명이나 마크다운 없이 반드시 순수한 JSON 형식만 반환하십시오.\n\n"
        "[JSON 스키마 규격]\n"
        "{\n"
        '  "dailySchedules": [\n'
        "    {\n"
        '      "day": 1,\n'
        '      "routeDescription": "오전 해변 산책 후 점심 식사와 실내 전시로 이어지는 동선입니다.",\n'
        '      "places": [\n'
        '        { "step": 1, "placeId": 1024, "reason": "오전 시간대에 맞춰 가볍게 산책하며 시작하기 좋은 코스입니다." }\n'
        "      ]\n"
        "    }\n"
        "  ]\n"
        "}"
    )

    @classmethod
    def build_rewrite_reasons_prompt(cls, req: AIRewriteReasonsRequest) -> str:
        """편집된 일정 및 여행 조건 변경에 따른 동선 설명·추천 이유 재생성 User Prompt"""
        total_cnt = req.travelerCount or ((req.adultCount or 0) + (req.childCount or 0)) or 2
        companion_name, companion_tags = code_mapper.get_companion_info(req.companionType, total_cnt)
        transport_desc = code_mapper.TRANSPORT_MAP.get(req.transport or "PUBLIC_TRANSIT", req.transport or "대중교통")
        themes_desc = code_mapper.get_theme_descriptions(req.themes) if req.themes else "종합"

        weather_ko_map = {
            "SUNNY": "맑음",
            "CLEAR": "맑음",
            "CLOUDY": "흐림",
            "OVERCAST": "흐림",
            "RAIN": "비",
            "SHOWER": "소나기",
            "SNOW": "눈",
            "TYPHOON": "강풍·태풍",
        }
        count_detail = f"총 {total_cnt}명"
        if req.adultCount is not None or req.childCount is not None:
            count_detail += f" (성인 {req.adultCount or 0}명, 어린이 {req.childCount or 0}명)"

        lines = [
            "### [여행 조건]",
            f"- 동행 유형: {companion_name} ({', '.join(companion_tags)})",
            f"- 인원 구성: {count_detail}",
            f"- 이동 수단: {transport_desc}",
            f"- 여행 테마: {themes_desc}",
            "",
            "### [일정 (순서·ID 고정)]",
        ]
        for day_item in req.dailySchedules:
            cond = (day_item.weatherCondition or "SUNNY").upper()
            weather_ko = weather_ko_map.get(cond, cond)
            lines.append(f"Day {day_item.day} (날씨: {weather_ko}):")
            for p in day_item.places:
                cat = p.category or "명소"
                time_part = f" | {p.startTime}~{p.endTime}" if p.startTime and p.endTime else ""
                lines.append(f"  - step {p.step} | placeId: {p.placeId} | {p.placeName} ({cat}{time_part})")

        return "\n".join(lines)


prompt_builder = PromptBuilder()

