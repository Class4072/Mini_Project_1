"""기상청 중기예보(약 4~10일 뒤)를 하루 한 줄 날씨로 바꾼다 (BT-010, DATABASE.md 4.6 source=MID).

- 날씨·강수확률: 중기육상예보(getMidLandFcst). 오전·오후로 나뉜 날은 나쁜 쪽과 큰 값을 쓴다.
- 기온: 중기기온(getMidTa)의 최고기온.
- 며칠 뒤부터 주는지는 발표마다 다르므로(단기예보가 늘면서 바뀌었다) 응답에 값이 있는 날만 쓴다.

DB나 네트워크를 쓰지 않는 순수 함수만 둔다 (테스트하기 쉽게).
"""
from datetime import date, timedelta
from typing import Any, Dict, List, Optional

from app.weather import SEVERITY, DailyWeather

# 시도 -> 중기기온 예보구역 (도는 대표 도시). region.kma_mid_reg_id가 비어 있으면 이 값으로 채운다.
SIDO_MID_REG_ID: Dict[str, str] = {
    "SEOUL": "11B10101",
    "INCHEON": "11B20201",
    "GYEONGGI": "11B20601",  # 수원
    "GANGWON": "11D10301",  # 춘천
    "CHUNGBUK": "11C10301",  # 청주
    "CHUNGNAM": "11C20101",  # 서산
    "DAEJEON": "11C20401",
    "SEJONG": "11C20404",
    "JEONBUK": "11F10201",  # 전주
    "JEONNAM_GWANGJU": "11F20501",  # 광주
    "GYEONGBUK": "11H10501",  # 안동
    "DAEGU": "11H10701",
    "GYEONGNAM": "11H20301",  # 창원
    "PUSAN": "11H20201",
    "ULSAN": "11H20101",
    "JEJU": "11G00201",
}

# 중기기온 구역의 앞자리 -> 중기육상예보 구역 (육상예보는 더 넓은 단위로 나온다)
LAND_REG_ID: Dict[str, str] = {
    "1B": "11B00000",  # 서울·인천·경기
    "1C1": "11C10000",  # 충북
    "1C2": "11C20000",  # 대전·세종·충남
    "1D1": "11D10000",  # 강원 영서
    "1D2": "11D20000",  # 강원 영동
    "1F1": "11F10000",  # 전북
    "1F2": "11F20000",  # 광주·전남
    "1G": "11G00000",  # 제주
    "1H1": "11H10000",  # 대구·경북
    "1H2": "11H20000",  # 부산·울산·경남
}

FIRST_DAY, LAST_DAY = 3, 10


def land_reg_id(temp_reg_id: str) -> Optional[str]:
    """11H20201(부산) -> 11H20000(부산·울산·경남). 21F...(목포·군산)도 같은 규칙이다."""
    tail = (temp_reg_id or "")[1:]
    for length in (3, 2):
        if tail[:length] in LAND_REG_ID:
            return LAND_REG_ID[tail[:length]]
    return None


def wf_condition(text: Any) -> Optional[str]:
    """'구름많고 비/눈' 같은 예보 문구 -> 날씨 코드. '비/눈'은 단기예보(PTY 2)와 같이 RAIN으로 본다."""
    wf = str(text or "").strip()
    if not wf:
        return None
    if "비" in wf or "소나기" in wf:
        return "RAIN"
    if "눈" in wf:
        return "SNOW"
    if "맑음" in wf:
        return "SUNNY"
    if "구름" in wf or "흐" in wf:
        return "CLOUDY"
    return None


def mid_daily(land: Dict[str, Any], temp: Dict[str, Any], base: date) -> List[DailyWeather]:
    """발표일 base 기준 중기예보 응답 두 개를 날짜별 한 줄로 합친다."""
    result: List[DailyWeather] = []
    for n in range(FIRST_DAY, LAST_DAY + 1):
        suffixes = ("{0}Am".format(n), "{0}Pm".format(n), str(n))
        conditions = [c for c in (wf_condition(land.get("wf" + s)) for s in suffixes) if c]
        if not conditions:
            continue
        pops = [p for p in (_int(land.get("rnSt" + s)) for s in suffixes) if p is not None and 0 <= p <= 100]
        top = _int(temp.get("taMax{0}".format(n)))
        result.append(
            DailyWeather(
                date=base + timedelta(days=n),
                condition=max(conditions, key=SEVERITY.__getitem__),
                temperature=float(top) if top is not None and -90 < top < 90 else None,
                precipitation_prob=max(pops) if pops else None,
            )
        )
    return result


def _int(value: Any) -> Optional[int]:
    try:
        return int(float(str(value).strip()))
    except (TypeError, ValueError):
        return None
