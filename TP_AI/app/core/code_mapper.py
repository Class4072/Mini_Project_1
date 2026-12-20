from typing import List, Dict, Tuple, Optional, Any


class CodeMapper:
    """02_요청 데이터 명세 초안.md 코드값 매핑 및 유틸리티"""

    # 1. 지역 코드 (TourAPI 지역코드 <-> 한글 지역명)
    REGION_MAP: Dict[str, str] = {
        "1": "서울",
        "2": "인천",
        "3": "대전",
        "4": "대구",
        "5": "전남광주",
        "6": "부산",
        "7": "울산",
        "8": "세종",
        "31": "경기도",
        "32": "강원",
        "33": "충청북도",
        "34": "충청남도",
        "35": "경상북도",
        "36": "경상남도",
        "37": "전북",
        "38": "전남광주",
        "39": "제주",
    }

    # 영문/한글 별칭 지원
    REGION_ALIAS_MAP: Dict[str, str] = {
        "SEOUL": "서울",
        "BUSAN": "부산",
        "PUSAN": "부산",
        "JEJU": "제주",
        "GANGNEUNG": "강릉",
        "GANGWON": "강원도",
        "INCHEON": "인천",
        "DAEGU": "대구",
        "DAEJEON": "대전",
        "GWANGJU": "광주",
    }

    # 2. 동행 코드 (companionType)
    COMPANION_MAP: Dict[str, Dict[str, Any]] = {
        "SOLO": {"name": "혼자", "tags": ["혼자", "1인"]},
        "COUPLE": {"name": "연인·부부", "tags": ["커플", "데이트"]},
        "FRIENDS": {"name": "친구", "tags": ["친구"]},
        "FAMILY_WITH_KIDS": {"name": "아이와 함께", "tags": ["가족", "키즈", "어린이"]},
        "FAMILY_WITH_PARENTS": {"name": "부모님과 함께", "tags": ["가족", "부모님", "효도"]},
        "GROUP": {"name": "단체", "tags": ["단체", "모임"]},
    }

    # 3. 이동 수단 (transport)
    TRANSPORT_MAP: Dict[str, str] = {
        "CAR": "자동차 자가용 (주차 편의 고려)",
        "PUBLIC_TRANSIT": "대중교통 (지하철/버스 정류장 접근성 고려)",
        "WALK": "도보 위주 (밀집 도보 이동 고려)",
        "자동차": "자동차 자가용 (주차 편의 고려)",
        "대중교통": "대중교통 (지하철/버스 정류장 접근성 고려)",
        "도보": "도보 위주 (밀집 도보 이동 고려)",
    }


    # 4. 취향 테마 (themes)
    THEME_MAP: Dict[str, str] = {
        "NATURE": "자연·풍경 (자연/전망)",
        "HISTORY_CULTURE": "역사·문화 (문화시설/역사)",
        "FOOD": "미식·맛집",
        "CAFE": "감성 카페·디저트",
        "ACTIVITY": "체험·액티비티 (레포츠)",
        "SHOPPING": "쇼핑",
        "FESTIVAL": "축제·공연",
        "HEALING": "휴식·힐링 (휴양/스파)",
    }

    # 5. 하루 장소 수 (placesPerDay) - 화면 문구(RELAXED: 2~3, NORMAL: 4~5, PACKED: 6 이상)와 일치
    PLACES_PER_DAY_MAP: Dict[str, int] = {
        "RELAXED": 3,  # 2~3곳 여유롭게
        "NORMAL": 4,   # 4~5곳 적당히 (기본)
        "PACKED": 6,   # 6곳 이상 알차게
    }

    PLACES_PER_DAY_RANGE: Dict[str, tuple[int, int]] = {
        "RELAXED": (2, 3),
        "NORMAL": (4, 5),
        "PACKED": (6, 7),
    }

    THEME_TITLE_MAP: Dict[str, str] = {
        "NATURE": "자연",
        "HISTORY_CULTURE": "역사·문화",
        "FOOD": "미식",
        "CAFE": "카페",
        "ACTIVITY": "액티비티",
        "SHOPPING": "쇼핑",
        "FESTIVAL": "축제",
        "HEALING": "힐링",
    }

    @classmethod
    def build_trip_title(
        cls,
        region_codes: Optional[List[str]],
        region_code: Optional[str],
        themes: Optional[List[str]],
        theme: Optional[str],
        days_count: int,
    ) -> str:
        """일정 제목을 '{지역} {핵심 테마} {N}일 코스' 형식으로 통일한다 (이슈 #101)."""
        raw_region = (region_codes[0] if region_codes else None) or region_code or "부산"
        region_name = cls.resolve_region_name(raw_region)
        core_theme = "맞춤"
        if themes:
            first_code = themes[0].strip().upper()
            core_theme = cls.THEME_TITLE_MAP.get(first_code, themes[0].strip())
        elif theme and theme.strip():
            core_theme = theme.strip().split(",")[0].strip()
        return f"{region_name} {core_theme} {max(1, days_count)}일 코스"

    @classmethod
    def get_places_per_day_range(cls, places_per_day: Optional[str]) -> tuple[int, int]:
        if not places_per_day:
            return cls.PLACES_PER_DAY_RANGE["NORMAL"]
        return cls.PLACES_PER_DAY_RANGE.get(places_per_day.strip().upper(), cls.PLACES_PER_DAY_RANGE["NORMAL"])

    # 6. 시작 시간 (startTime)
    START_TIME_MAP: Dict[str, str] = {
        "EARLY": "08:00",
        "NORMAL": "10:00",
        "LATE": "11:00",
    }

    @classmethod
    def resolve_region_name(cls, region_input: str) -> str:
        """지역 코드('6'), 영문('BUSAN'), 한글('부산')을 표준 한글명으로 정규화"""
        clean = region_input.strip()
        if clean in cls.REGION_MAP:
            return cls.REGION_MAP[clean]
        upper = clean.upper()
        if upper in cls.REGION_ALIAS_MAP:
            return cls.REGION_ALIAS_MAP[upper]
        return clean

    @classmethod
    def resolve_region_names(cls, region_inputs: Optional[List[str]]) -> List[str]:
        """복수 지역 코드 배열(['6', '7'])을 표준 한글명 목록(['부산', '울산'])으로 정규화"""
        if not region_inputs:
            return ["부산"]
        resolved = []
        for r in region_inputs:
            name = cls.resolve_region_name(str(r))
            if name and name not in resolved:
                resolved.append(name)
        return resolved or ["부산"]


    @classmethod
    def get_companion_info(cls, companion_code: Optional[str], traveler_count: int = 1) -> Tuple[str, List[str]]:
        """동행 유형 코드 해석 (영문 코드 'FRIENDS' 및 한글 '친구' 둘 다 완벽 지원)"""
        if companion_code:
            clean = companion_code.strip()
            upper_code = clean.upper()
            if upper_code in cls.COMPANION_MAP:
                info = cls.COMPANION_MAP[upper_code]
                return info["name"], info["tags"]
            for k, info in cls.COMPANION_MAP.items():
                if clean in info["name"] or any(t in clean for t in info["tags"]):
                    return info["name"], info["tags"]

        # 코드가 없거나 맞지 않으면 인원수로 추론

        if traveler_count == 1:
            return "혼자", ["혼자"]
        elif traveler_count == 2:
            return "연인/친구", ["커플", "친구"]
        else:
            return "친구/가족", ["친구", "가족"]

    @classmethod
    def get_theme_descriptions(cls, theme_codes: Optional[List[str]]) -> str:
        """취향 코드 배열을 자연어 테마 문자열로 변환"""
        if not theme_codes:
            return "다양한 매력을 골고루 즐기는 종합 여행"
        descs = [cls.THEME_MAP.get(code, code) for code in theme_codes]
        return ", ".join(descs)

    @classmethod
    def get_spots_per_day(cls, code: Optional[str]) -> int:
        if not code:
            return 4
        return cls.PLACES_PER_DAY_MAP.get(code.upper(), 4)

    @classmethod
    def get_start_time_hour(cls, code: Optional[str]) -> int:
        """startTime 코드('EARLY', 'NORMAL', 'LATE') 또는 직접 입력된 시각('09:00', '10:30') 모두 지원"""
        if not code:
            return 10
        clean = str(code).strip().upper()
        if clean == "EARLY":
            return 8
        elif clean == "LATE":
            return 11
        elif clean == "NORMAL":
            return 10
        
        # '09:00' 또는 '10:30' 형태의 직접 시간 문자열 지원
        if ":" in clean:
            try:
                hour = int(clean.split(":")[0])
                return max(6, min(22, hour))
            except ValueError:
                pass
        return 10

    # 7. 날씨 코드 -> 자연어 한국어 매핑 (이슈 #31)
    WEATHER_ADJECTIVE_MAP: Dict[str, str] = {
        "SUNNY": "맑은",
        "CLEAR": "맑은",
        "CLOUDY": "흐린",
        "PARTLY_CLOUDY": "구름 많은",
        "OVERCAST": "흐린",
        "RAIN": "비 오는",
        "RAINY": "비 오는",
        "SHOWER": "소나기가 내리는",
        "SNOW": "눈 오는",
        "SNOWY": "눈 오는",
        "TYPHOON": "강풍이 부는",
    }

    WEATHER_NOUN_MAP: Dict[str, str] = {
        "SUNNY": "맑음",
        "CLEAR": "맑음",
        "CLOUDY": "흐림",
        "PARTLY_CLOUDY": "구름 많음",
        "OVERCAST": "흐림",
        "RAIN": "비",
        "RAINY": "비",
        "SHOWER": "소나기",
        "SNOW": "눈",
        "SNOWY": "눈",
        "TYPHOON": "강풍·태풍",
    }

    CATEGORY_KOREAN_MAP: Dict[str, str] = {
        "TOUR_SPOT": "관광 명소",
        "CULTURE": "문화·전시 공간",
        "FESTIVAL": "축제·행사",
        "LEISURE": "레저·체험",
        "ACCOMMODATION": "숙소",
        "SHOPPING": "쇼핑 스팟",
        "RESTAURANT": "맛집",
        "CAFE": "카페·디저트",
    }

    @classmethod
    def get_weather_korean(cls, condition: Optional[str], as_adjective: bool = True) -> str:
        """영문 날씨 코드('SUNNY', 'RAIN' 등)를 자연스러운 한국어 표현으로 변환"""
        if not condition:
            return "맑은" if as_adjective else "맑음"
        clean = str(condition).strip()
        upper = clean.upper()
        mapping = cls.WEATHER_ADJECTIVE_MAP if as_adjective else cls.WEATHER_NOUN_MAP
        if upper in mapping:
            return mapping[upper]
        for code, ko in mapping.items():
            if code in upper:
                return ko
        return clean

    @classmethod
    def get_category_korean(cls, category: Optional[str]) -> str:
        """카테고리 코드('RESTAURANT', 'CAFE' 등)를 한국어 표현으로 변환"""
        if not category:
            return "명소"
        clean = str(category).strip()
        return cls.CATEGORY_KOREAN_MAP.get(clean.upper(), clean)

    @classmethod
    def sanitize_korean_text(cls, text: Optional[str]) -> str:
        """문장 내에 남아있는 영문 날씨 코드(SUNNY, RAIN 등)를 한국어 표현으로 치환"""
        if not text:
            return ""
        import re

        pattern = re.compile(
            r"\b(" + "|".join(sorted(cls.WEATHER_ADJECTIVE_MAP.keys(), key=len, reverse=True)) + r")\b",
            re.IGNORECASE,
        )
        return pattern.sub(lambda m: cls.WEATHER_ADJECTIVE_MAP[m.group(1).upper()], text)


code_mapper = CodeMapper()
