"""BT-010 중기예보: 기상청 중기예보(약 4~10일 뒤) → tour_db.weather_forecast (source=MID).

    python -m app.cli weather-mid --dry-run
    python -m app.cli weather-mid

단기예보(SHORT)가 이미 있는 날짜는 건드리지 않는다. 육상예보 구역은 여러 시도가 같이 쓰므로 한 번만 부른다.
공공데이터포털에서는 '기상청_중기예보 조회서비스'를 따로 활용신청해야 한다 (키는 단기예보와 같다).
결과는 tour_db.batch_job_log에 job_id BT-010-MID로 남는다.
"""
import logging
from datetime import datetime
from typing import Any, Callable, Dict, List, Optional, Sequence, Tuple

from app.config import Settings
from app.db import try_job_lock
from app.kma import NO_DATA_CODE, KmaApiError, KmaClient, latest_mid_time, previous_mid_time
from app.mid_weather import SIDO_MID_REG_ID, land_reg_id, mid_daily
from app.quota import KST, DailyQuota, QuotaExhausted
from app.tour_db import (
    MidRegion,
    connect_tour_db,
    fill_mid_reg_ids,
    finish_job_log,
    load_mid_regions,
    start_job_log,
    upsert_mid_forecasts,
)
from app.weather import DailyWeather

log = logging.getLogger(__name__)

JOB_ID = "BT-010-MID"
LOCK_NAME = "tp_batch:weather-mid"


class MidForecasts:
    """발표 한 번의 중기예보. 같은 구역은 한 번만 부르고, 아직 자료가 없으면 한 번 앞 발표분을 쓴다."""

    def __init__(self, client: KmaClient, now: datetime):
        self.client = client
        self.latest = latest_mid_time(now)
        self.today = now.date()
        self._cache: Dict[Tuple[str, str, datetime], Dict[str, Any]] = {}

    def days(self, region: MidRegion) -> Tuple[datetime, List[DailyWeather]]:
        land_id = land_reg_id(region.mid_reg_id)
        if land_id is None:
            raise RuntimeError("육상예보 구역을 모르는 코드입니다: {0}".format(region.mid_reg_id))
        # 육상예보와 기온은 같은 발표분이어야 날짜가 맞는다
        for base in (self.latest, previous_mid_time(self.latest)):
            try:
                land = self._get("land", land_id, base, self.client.fetch_mid_land)
                temp = self._get("temp", region.mid_reg_id, base, self.client.fetch_mid_temperature)
            except KmaApiError as exc:
                if exc.result_code != NO_DATA_CODE or base != self.latest:
                    raise
                continue
            days = [d for d in mid_daily(land, temp, base.date()) if d.date > self.today]
            if not days:
                raise RuntimeError("중기예보에 쓸 수 있는 날짜가 없습니다 ({0})".format(region.mid_reg_id))
            return base, days
        raise AssertionError("unreachable")

    def _get(
        self, kind: str, reg_id: str, base: datetime, fetch: Callable[[datetime, str], Dict[str, Any]]
    ) -> Dict[str, Any]:
        key = (kind, reg_id, base)
        if key not in self._cache:
            self._cache[key] = fetch(base, reg_id)
        return self._cache[key]


def run_weather_mid(
    settings: Settings,
    region_codes: Optional[Sequence[str]] = None,
    dry_run: bool = False,
    now: Optional[datetime] = None,
) -> Dict[str, Any]:
    now = now or datetime.now(KST)
    with connect_tour_db(settings, readonly=dry_run) as conn:
        regions = load_mid_regions(conn, settings.weather_region_level, SIDO_MID_REG_ID, region_codes)
        if not regions:
            raise RuntimeError("중기예보를 받을 지역이 없습니다. region의 kma_mid_reg_id를 확인하세요.")
        if dry_run:
            return _dry_run(settings, regions, now)

        if not try_job_lock(conn, LOCK_NAME):
            log.warning("[weather-mid] 다른 weather-mid가 실행 중이라 건너뜁니다.")
            return {"skipped": "locked"}
        log_id = start_job_log(conn, JOB_ID)
        with connect_tour_db(settings) as quota_conn:
            client = _client(settings, DailyQuota(quota_conn, settings.kma_daily_limit))
            try:
                filled = fill_mid_reg_ids(conn, SIDO_MID_REG_ID)
                stats = _update_all(conn, MidForecasts(client, now), regions)
                stats["filled"] = filled
            except Exception as exc:
                conn.rollback()
                finish_job_log(conn, log_id, "FAILED", 0, len(regions), str(exc)[:2000])
                raise
            finally:
                client.close()
        finish_job_log(
            conn,
            log_id,
            stats["status"],
            stats["saved_rows"],
            len(stats["failed"]),
            "\n".join(stats["failed"])[:2000] or None,
        )
    log.info(
        "[weather-mid] 종료 (%s) 지역 %s곳, %s행 저장, 실패 %s곳",
        stats["status"],
        len(regions),
        stats["saved_rows"],
        len(stats["failed"]),
    )
    return stats


def _client(settings: Settings, quota: Optional[DailyQuota] = None) -> KmaClient:
    return KmaClient(
        settings.kma_mid_base_url, settings.kma_service_key, settings.request_timeout_sec, quota=quota
    )


def _update_all(conn, forecasts: MidForecasts, regions: List[MidRegion]) -> Dict[str, Any]:
    saved_rows = 0
    saved_regions = 0
    failed: List[str] = []
    for index, region in enumerate(regions):
        try:
            base, days = forecasts.days(region)
            saved_rows += upsert_mid_forecasts(conn, region.region_code, days)
            conn.commit()
            saved_regions += 1
            log.info("[weather-mid] %s: %s일치 (발표 %s)", region.region_code, len(days), base.strftime("%m-%d %H시"))
        except QuotaExhausted as exc:
            conn.rollback()
            log.warning("[weather-mid] %s", exc)
            failed.extend("{0}: 호출 한도".format(r.region_code) for r in regions[index:])
            break
        except Exception as exc:
            conn.rollback()
            log.warning("[weather-mid] %s 실패: %s", region.region_code, exc)
            failed.append("{0}: {1}".format(region.region_code, exc))
    status = "SUCCESS" if not failed else ("FAILED" if saved_regions == 0 else "PARTIAL")
    return {"status": status, "saved_regions": saved_regions, "saved_rows": saved_rows, "failed": failed}


def _dry_run(settings: Settings, regions: List[MidRegion], now: datetime) -> Dict[str, Any]:
    """DB에 쓰지 않고 결과만 출력한다 (키·활용신청·구역코드 확인용)."""
    client = _client(settings)
    failed: List[str] = []
    try:
        forecasts = MidForecasts(client, now)
        for region in regions:
            try:
                base, days = forecasts.days(region)
            except QuotaExhausted:
                raise
            except Exception as exc:
                failed.append("{0}: {1}".format(region.region_code, exc))
                print("{0:<16} {1} 실패: {2}".format(region.region_code, region.mid_reg_id, exc))
                continue
            print("{0:<16} {1} (구역 {2} / 발표 {3})".format(
                region.region_code, region.name, region.mid_reg_id, base.strftime("%m-%d %H시")))
            for d in days:
                print("    {0}  {1:<6} {2:>5}℃  강수확률 {3}%".format(
                    d.date,
                    d.condition,
                    "-" if d.temperature is None else "{0:.1f}".format(d.temperature),
                    "-" if d.precipitation_prob is None else d.precipitation_prob,
                ))
    finally:
        client.close()
    return {"dry_run": True, "regions": len(regions), "failed": failed}
