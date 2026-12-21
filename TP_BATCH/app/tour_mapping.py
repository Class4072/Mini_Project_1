"""aidb(place, place_detail) -> tour_db(tour_places, tour_place_details) 값 변환 (DATABASE.md 3장, 4.1~4.3).

2026-11에 tour_db를 처음 채울 때와 같은 규칙이다. 규칙을 바꾸면 기존 행과 어긋나므로 tour-publish --full로 다시 맞춘다.
DB나 네트워크를 쓰지 않는 순수 함수만 둔다 (테스트하기 쉽게).
"""
from dataclasses import dataclass
from datetime import datetime, time
from typing import Any, Dict, Iterable, Optional, Tuple

from app.quota import KST

CATEGORY_BY_TYPE = {
    "12": "TOUR_SPOT",
    "14": "CULTURE",
    "15": "FESTIVAL",
    "28": "LEISURE",
    "32": "ACCOMMODATION",
    "38": "SHOPPING",
    "39": "RESTAURANT",
}
CAFE_CAT3 = "A05020900"
CAFE_LCLS3 = "FD050100"

# 주소 첫 단어 -> 법정동 시도 코드. 법정동 코드가 없는 장소에만 쓴다 (광주·전남은 통합된 12)
SIDO_ALIAS = {
    "서울": "11", "부산": "26", "대구": "27", "인천": "28", "대전": "30", "울산": "31", "세종": "36110",
    "경기": "41", "충북": "43", "충청북": "43", "충남": "44", "충청남": "44", "경북": "47", "경상북": "47",
    "경남": "48", "경상남": "48", "제주": "50", "강원": "51", "전북": "52", "전라북": "52",
    "광주": "12", "전남": "12", "전라남": "12",
}

# 건너뛴 이유
NO_CATEGORY = "분류표에 없는 관광타입"
NO_COORD = "좌표 없음"
OUT_OF_KOREA = "좌표가 한국 범위 밖"
NO_NAME = "이름 없음"
NO_REGION = "지역을 찾지 못함"


def blank(value: Any) -> Optional[str]:
    text = str(value).strip() if value is not None else ""
    return text or None


def sido_of_address(addr1: Optional[str]) -> Optional[str]:
    first = (addr1 or "").strip().split(" ")[0]
    for alias in sorted(SIDO_ALIAS, key=len, reverse=True):
        if first.startswith(alias):
            return SIDO_ALIAS[alias]
    return None


def sigungu_name(addr1: Optional[str]) -> Optional[str]:
    """'경기도 수원시 팔달구 ...' -> '수원시 팔달구', '강원특별자치도 강릉시 ...' -> '강릉시'"""
    tokens = (addr1 or "").split()
    if len(tokens) < 2:
        return None
    if len(tokens) >= 3 and tokens[1].endswith("시") and tokens[2].endswith("구"):
        return "{0} {1}".format(tokens[1], tokens[2])
    return tokens[1]


class RegionIndex:
    """region 테이블로 장소의 region_code를 찾는다. 시군구가 없는 시도(세종)는 시도에 바로 붙인다."""

    def __init__(self, rows: Iterable[Tuple[str, str, str, Optional[str], Optional[str], Optional[str]]]):
        """rows: (region_code, name, level, parent_code, ldong_regn_cd, ldong_signgu_cd)"""
        rows = list(rows)
        parents = {parent for _, _, level, parent, _, _ in rows if level == "SIGUNGU"}
        self._known = set()
        self._single: Dict[str, str] = {}
        self._by_ldong: Dict[Tuple[str, str], str] = {}
        self._by_name: Dict[Tuple[str, str], str] = {}
        for code, name, level, _, regn, signgu in rows:
            if not regn:
                continue
            if level == "SIDO":
                self._known.add(regn)
                if code not in parents:
                    self._single[regn] = code
            else:
                if signgu:
                    self._by_ldong[(regn, signgu)] = code
                self._by_name[(regn, name)] = code

    def resolve(self, regn: Optional[str], signgu: Optional[str], addr1: Optional[str]) -> Optional[str]:
        regn, signgu = blank(regn), blank(signgu)
        if regn in self._known and signgu:
            return self._single.get(regn) or self._by_ldong.get((regn, signgu))
        regn = sido_of_address(addr1)
        if regn is None:
            return None
        return self._single.get(regn) or self._by_name.get((regn, sigungu_name(addr1) or ""))


@dataclass(frozen=True)
class TourPlace:
    content_id: str
    content_type_id: str
    name: str
    category: str
    region_code: str
    address: Optional[str]
    latitude: float
    longitude: float
    image_url: Optional[str]
    source_modified_at: Optional[datetime]


def parse_modified(value: Any) -> Optional[datetime]:
    text = blank(value)
    if not text or len(text) != 14 or not text.isdigit():
        return None
    try:
        return datetime.strptime(text, "%Y%m%d%H%M%S").replace(tzinfo=KST)
    except ValueError:
        return None


def to_tour_place(row: Dict[str, Any], regions: RegionIndex) -> Tuple[Optional[TourPlace], Optional[str]]:
    """(장소, None) 또는 (None, 건너뛴 이유)"""
    ctype = blank(row.get("content_type_id"))
    category = CATEGORY_BY_TYPE.get(ctype or "")
    if category is None:
        return None, NO_CATEGORY
    try:
        lng, lat = float(row["map_x"]), float(row["map_y"])
    except (KeyError, TypeError, ValueError):
        return None, NO_COORD
    if lng == 0 or lat == 0:
        return None, NO_COORD
    if not (33 <= lat <= 39 and 124 <= lng <= 132):
        return None, OUT_OF_KOREA
    name = blank(row.get("title"))
    if name is None:
        return None, NO_NAME
    region_code = regions.resolve(row.get("ldong_regn_cd"), row.get("ldong_signgu_cd"), row.get("addr1"))
    if region_code is None:
        return None, NO_REGION
    if ctype == "39" and (row.get("cat3") == CAFE_CAT3 or row.get("lcls_systm3") == CAFE_LCLS3):
        category = "CAFE"
    address = " ".join(x for x in (blank(row.get("addr1")), blank(row.get("addr2"))) if x)
    return (
        TourPlace(
            content_id=row["content_id"],
            content_type_id=ctype,
            name=name[:255],
            category=category,
            region_code=region_code,
            address=address[:255] or None,
            latitude=lat,
            longitude=lng,
            image_url=(blank(row.get("first_image")) or "")[:1000] or None,
            source_modified_at=parse_modified(row.get("source_modified_time")),
        ),
        None,
    )


def minutes_to_time(minutes: Optional[int]) -> Optional[time]:
    """하루를 넘는 폐장 시각(24:00 이상)은 23:59:59로 둔다."""
    if minutes is None:
        return None
    if minutes >= 1440:
        return time(23, 59, 59)
    return time(minutes // 60, minutes % 60) if minutes >= 0 else None


def to_detail_row(d: Dict[str, Any]) -> Tuple[Any, ...]:
    """tour_place_details 값. 순서는 app.jobs.publish의 DETAIL_COLUMNS와 같다."""
    always = bool(d.get("always_open"))
    return (
        d["content_id"],
        blank(d.get("overview")),
        blank(d.get("use_time_text")),
        blank(d.get("rest_date_text")),
        time(0, 0) if always else minutes_to_time(d.get("open_min")),
        time(23, 59, 59) if always else minutes_to_time(d.get("close_min")),
        list(d.get("closed_weekdays") or []),
        bool(d.get("closed_on_holidays")),
        blank(d.get("parking_text")),
        (blank(d.get("first_menu")) or "")[:255] or None,
        d.get("event_start_date"),
        d.get("event_end_date"),
        d.get("intro_fetched_at") or d.get("common_fetched_at") or d["updated_at"],
    )
