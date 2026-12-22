"""장소의 실내 여부와 어울리는 날씨·계절을 정한다 (BT-011, DATABASE.md 4.2).

- is_indoor: app.indoor 판정이 실내(indoor)인 곳. 겸용(mixed: 시장·동굴 등)은 팀 합의 7번이 정해질 때까지
  실내로 치지 않는다 (설정 MIXED_IS_INDOOR로 바꾼다).
- suitable_weathers: 실내는 모든 날씨, 실외·겸용은 맑음·흐림. 판단하지 못하면 비워 둔다.
- suitable_seasons: 축제는 개최 기간, 그 밖에는 이름으로 확실한 것만. 비어 있으면 사계절이다.

DB나 네트워크를 쓰지 않는 순수 함수만 둔다 (테스트하기 쉽게).
"""
from dataclasses import dataclass
from datetime import date
from typing import Dict, Optional, Sequence, Tuple

from app.indoor import INDOOR, MIXED, OUTDOOR, classify_indoor

ALL_WEATHERS = ("SUNNY", "CLOUDY", "RAIN", "SNOW")
FAIR_WEATHERS = ("SUNNY", "CLOUDY")
SEASONS = ("SPRING", "SUMMER", "AUTUMN", "WINTER")

# 이름으로 계절을 정하는 관광타입: 관광지·축제·레포츠. 음식점·숙소 이름('계곡가든')은 보지 않는다.
SEASON_KEYWORD_TYPES = ("12", "15", "28")
SEASON_KEYWORDS: Dict[str, Tuple[str, ...]] = {
    "SPRING": ("벚꽃", "철쭉", "유채", "매화", "튤립"),
    "SUMMER": ("해수욕장", "물놀이", "워터파크", "계곡"),
    "AUTUMN": ("단풍", "억새", "갈대", "코스모스", "국화"),
    "WINTER": ("스키장", "스키리조트", "눈썰매", "눈꽃", "빙어", "송어축제", "산천어"),
}


@dataclass(frozen=True)
class PlaceTags:
    is_indoor: bool
    suitable_weathers: Tuple[str, ...]
    suitable_seasons: Tuple[str, ...]
    indoor_type: Optional[str]  # indoor / outdoor / mixed / None(판단 불가). 저장하지 않고 집계에만 쓴다


def season_of(month: int) -> str:
    return SEASONS[(month % 12) // 3 - 1]


def seasons_between(start: date, end: date) -> Tuple[str, ...]:
    """기간에 걸친 계절. 네 계절을 다 지나면 사계절이라 비운다."""
    if end < start:
        return ()
    months = min((end.year - start.year) * 12 + end.month - start.month, 11)
    found = {season_of((start.month - 1 + i) % 12 + 1) for i in range(months + 1)}
    return () if len(found) == len(SEASONS) else tuple(s for s in SEASONS if s in found)


def _seasons(
    content_type_id: str, name: Optional[str], event_start: Optional[date], event_end: Optional[date]
) -> Tuple[str, ...]:
    if content_type_id == "15" and event_start:
        return seasons_between(event_start, event_end or event_start)
    if content_type_id not in SEASON_KEYWORD_TYPES or not name:
        return ()
    return tuple(s for s in SEASONS if any(k in name for k in SEASON_KEYWORDS[s]))


def tag_place(
    content_type_id: Optional[str],
    name: Optional[str],
    lcls_codes: Sequence[Optional[str]] = (),
    cat_codes: Sequence[Optional[str]] = (),
    event_start: Optional[date] = None,
    event_end: Optional[date] = None,
    mixed_is_indoor: bool = False,
) -> PlaceTags:
    ctype = str(content_type_id or "")
    indoor_type, _ = classify_indoor(ctype, lcls_codes, cat_codes, name)
    is_indoor = indoor_type == INDOOR or (indoor_type == MIXED and mixed_is_indoor)
    if is_indoor:
        weathers: Tuple[str, ...] = ALL_WEATHERS
    elif indoor_type in (OUTDOOR, MIXED):
        weathers = FAIR_WEATHERS
    else:
        weathers = ()
    return PlaceTags(is_indoor, weathers, _seasons(ctype, name, event_start, event_end), indoor_type)
