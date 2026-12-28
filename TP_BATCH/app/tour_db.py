"""tour_db 접근 (DATABASE.md가 정한 공용 테이블).

다른 잡은 아직 aidb에 쓰지만, 공용 테이블은 tour_db에 tp_batch 계정으로 쓴다.
테이블은 백엔드 Flyway(db/migration)가 만들므로 여기서는 만들지 않는다.
"""
import logging
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import date
from typing import Dict, Iterator, List, Optional, Sequence

import psycopg2
from psycopg2.extensions import connection as PgConnection
from psycopg2.extras import execute_values

from app.config import Settings
from app.weather import DailyWeather

log = logging.getLogger(__name__)


@contextmanager
def connect_tour_db(settings: Settings, readonly: bool = False) -> Iterator[PgConnection]:
    conn = psycopg2.connect(
        host=settings.tour_db_host,
        port=settings.tour_db_port,
        dbname=settings.tour_db_name,
        user=settings.tour_db_user,
        password=settings.tour_db_password or None,
        connect_timeout=10,
        application_name="tp_batch",
    )
    try:
        if readonly:
            conn.set_session(readonly=True)
        yield conn
    finally:
        conn.close()


@dataclass(frozen=True)
class WeatherRegion:
    region_code: str
    name: str
    nx: int
    ny: int


def load_weather_regions(
    conn: PgConnection, level: str, region_codes: Optional[Sequence[str]] = None
) -> List[WeatherRegion]:
    """예보를 받을 지역. level=SIDO면 시도만, ALL이면 시군구까지. 격자가 없는 지역은 뺀다."""
    sql = "SELECT region_code, name, kma_nx, kma_ny FROM region WHERE kma_nx IS NOT NULL AND kma_ny IS NOT NULL"
    params: list = []
    if level != "ALL":
        sql += " AND level = %s"
        params.append(level)
    if region_codes:
        sql += " AND region_code = ANY(%s)"
        params.append(list(region_codes))
    sql += " ORDER BY region_code"
    with conn.cursor() as cur:
        cur.execute(sql, params)
        rows = cur.fetchall()
    conn.commit()
    return [WeatherRegion(code, name, int(nx), int(ny)) for code, name, nx, ny in rows]


UPSERT_FORECAST_SQL = """
INSERT INTO weather_forecast
    (region_code, forecast_date, condition_code, temperature, precipitation_prob, source)
VALUES %s
ON CONFLICT (region_code, forecast_date) DO UPDATE SET
    condition_code     = EXCLUDED.condition_code,
    temperature        = EXCLUDED.temperature,
    precipitation_prob = EXCLUDED.precipitation_prob,
    source             = EXCLUDED.source,
    updated_at         = now()
"""


def upsert_forecasts(conn: PgConnection, region_code: str, days: Sequence[DailyWeather], source: str) -> int:
    """같은 지역·날짜가 있으면 새 예보로 덮어쓴다. 커밋은 호출하는 쪽이 한다."""
    rows = [(region_code, d.date, d.condition, d.temperature, d.precipitation_prob, source) for d in days]
    with conn.cursor() as cur:
        execute_values(cur, UPSERT_FORECAST_SQL, rows)
    return len(rows)


@dataclass(frozen=True)
class MidRegion:
    region_code: str
    name: str
    mid_reg_id: str


def fill_mid_reg_ids(conn: PgConnection, codes: Dict[str, str]) -> int:
    """region.kma_mid_reg_id가 비어 있는 지역만 채운다 (이미 정한 값은 바꾸지 않는다)."""
    with conn.cursor() as cur:
        cur.execute(
            "UPDATE region r SET kma_mid_reg_id = v.reg_id "
            "FROM unnest(%s::text[], %s::text[]) AS v (region_code, reg_id) "
            "WHERE r.region_code = v.region_code AND r.kma_mid_reg_id IS NULL",
            (list(codes), list(codes.values())),
        )
        filled = cur.rowcount
    conn.commit()
    return filled


def load_mid_regions(
    conn: PgConnection, level: str, defaults: Dict[str, str], region_codes: Optional[Sequence[str]] = None
) -> List[MidRegion]:
    """중기예보를 받을 지역. 시군구는 상위 시도의 구역을 쓰고, 구역을 모르는 지역은 뺀다."""
    sql = (
        "SELECT r.region_code, r.name, r.kma_mid_reg_id, p.kma_mid_reg_id, r.parent_code "
        "FROM region r LEFT JOIN region p ON p.region_code = r.parent_code WHERE TRUE"
    )
    params: list = []
    if level != "ALL":
        sql += " AND r.level = %s"
        params.append(level)
    if region_codes:
        sql += " AND r.region_code = ANY(%s)"
        params.append(list(region_codes))
    sql += " ORDER BY r.region_code"
    with conn.cursor() as cur:
        cur.execute(sql, params)
        rows = cur.fetchall()
    conn.commit()
    regions = []
    for code, name, own, parent_reg, parent_code in rows:
        reg_id = own or defaults.get(code) or parent_reg or defaults.get(parent_code or "")
        if reg_id:
            regions.append(MidRegion(code, name, reg_id))
    return regions


def upsert_mid_forecasts(conn: PgConnection, region_code: str, days: Sequence[DailyWeather]) -> int:
    """중기예보를 저장한다. 같은 날짜에 단기예보(SHORT)가 있으면 더 정확하므로 그대로 둔다."""
    if not days:
        return 0
    rows = [(region_code, d.date, d.condition, d.temperature, d.precipitation_prob, "MID") for d in days]
    sql = UPSERT_FORECAST_SQL + "WHERE weather_forecast.source = 'MID'\nRETURNING 1"
    with conn.cursor() as cur:
        return len(execute_values(cur, sql, rows, fetch=True))


def delete_forecasts_before(conn: PgConnection, before: date) -> int:
    """지난 예보 정리. 일정에는 만들 때의 날씨가 복사돼 있어서 지난 예보는 쓰지 않는다."""
    with conn.cursor() as cur:
        cur.execute("DELETE FROM weather_forecast WHERE forecast_date < %s", (before,))
        deleted = cur.rowcount
    conn.commit()
    return deleted


def start_job_log(conn: PgConnection, job_id: str) -> int:
    with conn.cursor() as cur:
        cur.execute(
            "INSERT INTO batch_job_log (job_id, status) VALUES (%s, 'RUNNING') RETURNING id", (job_id,)
        )
        log_id = cur.fetchone()[0]
    conn.commit()
    return int(log_id)


def finish_job_log(
    conn: PgConnection,
    log_id: int,
    status: str,
    processed_count: int,
    failed_count: int,
    error_message: Optional[str],
) -> None:
    with conn.cursor() as cur:
        cur.execute(
            "UPDATE batch_job_log SET finished_at = now(), status = %s, processed_count = %s, "
            "failed_count = %s, error_message = %s WHERE id = %s",
            (status, processed_count, failed_count, error_message, log_id),
        )
    conn.commit()
