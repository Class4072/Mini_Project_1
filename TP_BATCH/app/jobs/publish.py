"""장소 반영: aidb(place, place_detail) → tour_db(tour_places, tour_place_details). BT-001~007, 002, 009.

    python -m app.cli tour-publish --dry-run   # DB에 쓰지 않고 바뀔 건수만 출력
    python -m app.cli tour-publish
    python -m app.cli tour-publish --full      # 수정일시와 상관없이 모두 다시 맞춘다

daily가 TourAPI에서 aidb로 모은 것을 서비스용 tour_db로 옮긴다. TourAPI는 부르지 않는다 (호출 한도를 쓰지 않는다).
  1. 장소: 없거나 TourAPI 수정일시가 더 새로운 것만 넣고 고친다. 실내외·날씨·계절 태그(BT-011)는 건드리지 않는다.
  2. 폐업·비표출: aidb에서 내려간 것으로 표시된 장소를 is_deleted = TRUE로 바꾼다 (지우지 않는다).
  3. 상세: aidb에서 새로 받았거나 다시 해석한 것만 고친다.
"""
import logging
from collections import Counter
from datetime import datetime
from typing import Any, Dict, List, Optional, Tuple

from psycopg2.extensions import connection as PgConnection
from psycopg2.extras import RealDictCursor, execute_values

from app import repository
from app.config import Settings
from app.db import connect, try_job_lock
from app.tour_db import connect_tour_db, finish_job_log, start_job_log
from app.tour_mapping import RegionIndex, TourPlace, to_detail_row, to_tour_place

log = logging.getLogger(__name__)

LOCK_NAME = "tp_batch:tour-publish"
JOB_PLACES, JOB_DETAILS, JOB_DELETED = "BT-001", "BT-002", "BT-009"
# 한 번에 이보다 많이 내려가면 잘못된 자료로 보고 멈춘다
MAX_HIDE_RATIO = 0.05
MIN_HIDE_GUARD = 100

SELECT_PLACES = """
SELECT content_id, content_type_id, title, addr1, addr2, cat3, lcls_systm3, first_image, map_x, map_y,
       source_modified_time, ldong_regn_cd, ldong_signgu_cd, {hidden} AS hidden_modified_time
FROM place
ORDER BY id
"""

SELECT_DETAILS = """
SELECT content_id, overview, use_time_text, rest_date_text, parking_text, open_min, close_min, always_open,
       closed_weekdays, closed_on_holidays, event_start_date, event_end_date,
       intro_raw->>'firstmenu' AS first_menu, intro_fetched_at, common_fetched_at, updated_at
FROM place_detail
WHERE content_id = ANY(%s)
"""

UPSERT_PLACES = """
INSERT INTO tour_places
    (content_id, content_type_id, name, category, region_code, address, latitude, longitude, image_url, source_modified_at)
VALUES %s
ON CONFLICT (content_id) DO UPDATE SET
    content_type_id = EXCLUDED.content_type_id, name = EXCLUDED.name, category = EXCLUDED.category,
    region_code = EXCLUDED.region_code, address = EXCLUDED.address, latitude = EXCLUDED.latitude,
    longitude = EXCLUDED.longitude, image_url = EXCLUDED.image_url,
    source_modified_at = EXCLUDED.source_modified_at, is_deleted = FALSE, updated_at = now()
"""

DETAIL_COLUMNS = (
    "overview", "business_hours", "holiday_info", "open_time", "close_time", "closed_weekdays",
    "closed_on_holidays", "parking_info", "main_menu", "event_start_date", "event_end_date", "fetched_at",
)
UPSERT_DETAILS = """
INSERT INTO tour_place_details (place_id, {cols})
SELECT p.id, {vals}
FROM (VALUES %s) AS v (content_id, {cols})
JOIN tour_places p ON p.content_id = v.content_id
ON CONFLICT (place_id) DO UPDATE SET {sets}, updated_at = now()
""".format(
    cols=", ".join(DETAIL_COLUMNS),
    vals=", ".join("v." + c for c in DETAIL_COLUMNS),
    sets=", ".join("{0} = EXCLUDED.{0}".format(c) for c in DETAIL_COLUMNS),
)
DETAIL_TEMPLATE = (
    "(%s, %s::text, %s::text, %s::text, %s::time, %s::time, %s::varchar(3)[], %s::boolean, "
    "%s::text, %s::varchar(255), %s::date, %s::date, %s::timestamptz)"
)

Current = Dict[str, Tuple[Optional[datetime], bool]]  # content_id -> (수정일시, is_deleted)


def plan_places(
    rows: List[Dict[str, Any]], current: Current, regions: RegionIndex, full: bool
) -> Tuple[List[TourPlace], List[str], Counter]:
    """(넣거나 고칠 장소, 내릴 content_id, 건수 집계)"""
    upserts: List[TourPlace] = []
    hide: List[str] = []
    counts: Counter = Counter()
    for row in rows:
        content_id = row["content_id"]
        before = current.get(content_id)
        if row.get("hidden_modified_time"):
            if before and not before[1]:
                hide.append(content_id)
            continue
        place, reason = to_tour_place(row, regions)
        if place is None:
            counts["제외: " + str(reason)] += 1
            continue
        if before is None:
            counts["새 장소"] += 1
        elif full or _newer(place.source_modified_at, before[0]):
            counts["수정"] += 1
        else:
            counts["그대로"] += 1
            continue
        upserts.append(place)
    counts["내림"] = len(hide)
    return upserts, hide, counts


def _newer(new: Optional[datetime], old: Optional[datetime]) -> bool:
    if new is None:
        return False
    return old is None or new > old


def run_publish(settings: Settings, dry_run: bool = False, full: bool = False) -> Dict[str, Any]:
    with connect_tour_db(settings, readonly=dry_run) as conn, connect(settings) as aidb:
        aidb.set_session(readonly=True)
        if not dry_run and not try_job_lock(conn, LOCK_NAME):
            log.warning("[tour-publish] 다른 tour-publish가 실행 중이라 건너뜁니다.")
            return {"skipped": "locked"}

        rows = _load_rows(aidb)
        if not rows:
            raise RuntimeError("aidb의 place가 비어 있어 tour_db를 고치지 않았습니다.")
        regions = RegionIndex(_fetch(conn, "SELECT region_code, name, level, parent_code, ldong_regn_cd, ldong_signgu_cd FROM region"))
        current: Current = {
            cid: (modified, deleted)
            for cid, modified, deleted in _fetch(conn, "SELECT content_id, source_modified_at, is_deleted FROM tour_places")
        }
        upserts, hide, counts = plan_places(rows, current, regions, full)
        limit = max(MIN_HIDE_GUARD, int(len(current) * MAX_HIDE_RATIO))
        too_many = len(hide) > limit
        if too_many:
            log.error("[tour-publish] 내릴 장소가 %s곳으로 너무 많아(한도 %s) 내리지 않습니다.", len(hide), limit)

        stats: Dict[str, Any] = {"dry_run": dry_run, "counts": counts, "hide_blocked": too_many}
        will_exist = {cid for cid, (_, deleted) in current.items() if not deleted} | {p.content_id for p in upserts}
        if dry_run:
            stats["details"] = len(_pending_details(conn, aidb, will_exist, full))
            return stats

        size = settings.chunk_size
        _logged(conn, JOB_PLACES, lambda: _save_places(conn, upserts, size))
        if not too_many:
            _logged(conn, JOB_DELETED, lambda: _hide(conn, hide))
        else:
            log_id = start_job_log(conn, JOB_DELETED)
            finish_job_log(conn, log_id, "FAILED", 0, len(hide), "내릴 장소가 너무 많아 멈춤 (한도 {0})".format(limit))
        stats["details"] = _logged(
            conn, JOB_DETAILS, lambda: _save_details(conn, aidb, _pending_details(conn, aidb, will_exist, full), size)
        )
    log.info("[tour-publish] 종료 %s, 상세 %s건", dict(counts), stats["details"])
    return stats


def _fetch(conn: PgConnection, sql: str) -> List[Tuple[Any, ...]]:
    with conn.cursor() as cur:
        cur.execute(sql)
        rows = cur.fetchall()
    conn.rollback()  # 읽기만 했으므로 트랜잭션을 바로 닫는다
    return rows


def _load_rows(aidb: PgConnection) -> List[Dict[str, Any]]:
    has_hidden = repository.column_exists(aidb, "place", "hidden_modified_time")
    with aidb.cursor(cursor_factory=RealDictCursor) as cur:
        cur.execute(SELECT_PLACES.format(hidden="hidden_modified_time" if has_hidden else "NULL"))
        rows = [dict(r) for r in cur.fetchall()]
    aidb.rollback()
    return rows


def _logged(conn: PgConnection, job_id: str, fn) -> int:
    log_id = start_job_log(conn, job_id)
    try:
        saved = fn()
    except Exception as exc:
        conn.rollback()
        finish_job_log(conn, log_id, "FAILED", 0, 0, str(exc)[:2000])
        raise
    finish_job_log(conn, log_id, "SUCCESS", saved, 0, None)
    return saved


def _save_places(conn: PgConnection, places: List[TourPlace], size: int) -> int:
    for i in range(0, len(places), size):
        rows = [
            (
                p.content_id, p.content_type_id, p.name, p.category, p.region_code, p.address,
                p.latitude, p.longitude, p.image_url, p.source_modified_at,
            )
            for p in places[i : i + size]
        ]
        with conn.cursor() as cur:
            execute_values(cur, UPSERT_PLACES, rows, page_size=len(rows))
        conn.commit()
    return len(places)


def _hide(conn: PgConnection, content_ids: List[str]) -> int:
    with conn.cursor() as cur:
        cur.execute(
            "UPDATE tour_places SET is_deleted = TRUE, updated_at = now() "
            "WHERE content_id = ANY(%s) AND is_deleted = FALSE",
            (content_ids,),
        )
        hidden = cur.rowcount
    conn.commit()
    return hidden


def _pending_details(conn: PgConnection, aidb: PgConnection, content_ids, full: bool) -> List[str]:
    """tour_db에 없거나 aidb 쪽이 더 새로운 상세. 두 DB는 같은 서버라 시각을 바로 비교할 수 있다."""
    saved = dict(
        _fetch(
            conn,
            "SELECT p.content_id, d.updated_at FROM tour_place_details d JOIN tour_places p ON p.id = d.place_id",
        )
    )
    return [
        cid
        for cid, updated in _fetch(aidb, "SELECT content_id, updated_at FROM place_detail ORDER BY content_id")
        if cid in content_ids and (full or cid not in saved or updated > saved[cid])
    ]


def _save_details(conn: PgConnection, aidb: PgConnection, content_ids: List[str], size: int) -> int:
    for i in range(0, len(content_ids), size):
        with aidb.cursor(cursor_factory=RealDictCursor) as cur:
            cur.execute(SELECT_DETAILS, (content_ids[i : i + size],))
            rows = [to_detail_row(dict(r)) for r in cur.fetchall()]
        aidb.rollback()
        if not rows:
            continue
        with conn.cursor() as cur:
            execute_values(cur, UPSERT_DETAILS, rows, template=DETAIL_TEMPLATE, page_size=len(rows))
        conn.commit()
    return len(content_ids)


def print_stats(stats: Dict[str, Any]) -> None:
    for key, n in sorted(stats["counts"].items()):
        print("{0:<28}{1:>9,}".format(key, n))
    print("{0:<28}{1:>9,}".format("상세(넣거나 고칠 것)", stats["details"]))
    if stats["hide_blocked"]:
        print("내릴 장소가 너무 많아 실제 실행에서는 내리지 않습니다.")
