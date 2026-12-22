"""BT-011 실내외·날씨·계절 태그: tour_db.tour_places의 is_indoor, suitable_weathers, suitable_seasons를 채운다.

    python -m app.cli tour-tag --dry-run   # DB에 쓰지 않고 결과 집계만 출력
    python -m app.cli tour-tag

분류코드(cat, lclsSystm)는 tour_places에 없어서 aidb의 place에서 content_id로 찾는다 (aidb는 읽기만 한다).
값이 달라진 장소만 고치므로 여러 번 돌려도 결과가 같다.
"""
import logging
from collections import Counter
from typing import Any, Dict, Iterable, List, Tuple

from psycopg2.extensions import connection as PgConnection
from psycopg2.extras import execute_values

from app.config import Settings
from app.db import connect, try_job_lock
from app.tagging import PlaceTags, tag_place
from app.tour_db import connect_tour_db, finish_job_log, start_job_log

log = logging.getLogger(__name__)

JOB_ID = "BT-011"
LOCK_NAME = "tp_batch:tour-tag"

Codes = Tuple[Tuple[str, ...], Tuple[str, ...]]  # (lcls 1~3, cat 1~3)

SELECT_CODES = """
SELECT p.content_id,
       COALESCE(d.lcls_systm1, p.lcls_systm1), COALESCE(d.lcls_systm2, p.lcls_systm2),
       COALESCE(d.lcls_systm3, p.lcls_systm3),
       p.cat1, p.cat2, p.cat3
FROM place p
LEFT JOIN place_detail d ON d.content_id = p.content_id
"""

SELECT_PLACES = """
SELECT p.id, p.content_id, p.content_type_id, p.name, p.category,
       p.is_indoor, p.suitable_weathers, p.suitable_seasons, d.event_start_date, d.event_end_date
FROM tour_places p
LEFT JOIN tour_place_details d ON d.place_id = p.id
WHERE p.is_deleted = FALSE
ORDER BY p.id
"""

UPDATE_TAGS = """
UPDATE tour_places p
SET is_indoor = v.is_indoor, suitable_weathers = v.weathers, suitable_seasons = v.seasons, updated_at = now()
FROM (VALUES %s) AS v (id, is_indoor, weathers, seasons)
WHERE p.id = v.id
"""
UPDATE_TEMPLATE = "(%s::bigint, %s::boolean, %s::varchar(10)[], %s::varchar(10)[])"


def load_codes(conn: PgConnection) -> Dict[str, Codes]:
    with conn.cursor() as cur:
        cur.execute(SELECT_CODES)
        rows = cur.fetchall()
    conn.rollback()  # 읽기만 했으므로 트랜잭션을 바로 닫는다
    return {r[0]: (tuple(r[1:4]), tuple(r[4:7])) for r in rows}


def plan_updates(
    places: Iterable[Tuple[Any, ...]], codes: Dict[str, Codes], mixed_is_indoor: bool
) -> Tuple[List[Tuple[int, PlaceTags]], Counter, int]:
    """(고칠 장소, 분류·실내외별 집계, aidb에 없는 장소 수)"""
    updates: List[Tuple[int, PlaceTags]] = []
    counts: Counter = Counter()
    unmatched = 0
    for place_id, content_id, ctype, name, category, indoor, weathers, seasons, start, end in places:
        lcls, cats = codes.get(content_id, ((), ()))
        if content_id not in codes:
            unmatched += 1
        tags = tag_place(ctype, name, lcls, cats, start, end, mixed_is_indoor)
        counts[(category, tags.indoor_type or "판단불가")] += 1
        current = (indoor, sorted(weathers), sorted(seasons))
        if current != (tags.is_indoor, sorted(tags.suitable_weathers), sorted(tags.suitable_seasons)):
            updates.append((place_id, tags))
    return updates, counts, unmatched


def run_tagging(settings: Settings, dry_run: bool = False) -> Dict[str, Any]:
    with connect_tour_db(settings, readonly=dry_run) as conn, connect(settings) as aidb:
        aidb.set_session(readonly=True)
        if not dry_run and not try_job_lock(conn, LOCK_NAME):
            log.warning("[tour-tag] 다른 tour-tag가 실행 중이라 건너뜁니다.")
            return {"skipped": "locked"}

        log_id = None if dry_run else start_job_log(conn, JOB_ID)
        try:
            stats = _tag_all(conn, aidb, settings, dry_run)
        except Exception as exc:
            conn.rollback()
            if log_id is not None:
                finish_job_log(conn, log_id, "FAILED", 0, 0, str(exc)[:2000])
            raise
        if log_id is not None:
            finish_job_log(conn, log_id, "SUCCESS", stats["updated"], 0, None)
    log.info(
        "[tour-tag] %s장소 %s곳 중 실내 %s곳, 바뀐 곳 %s (aidb에 없는 장소 %s)",
        "(dry-run) " if dry_run else "",
        stats["places"],
        stats["indoor"],
        stats["updated"],
        stats["unmatched"],
    )
    return stats


def _tag_all(conn: PgConnection, aidb: PgConnection, settings: Settings, dry_run: bool) -> Dict[str, Any]:
    codes = load_codes(aidb)
    if not codes:
        # 분류코드 없이 이름만으로 다시 판정하면 멀쩡한 태그가 한꺼번에 뒤집힌다
        raise RuntimeError("aidb의 place가 비어 있어 태그를 고치지 않았습니다.")
    with conn.cursor() as cur:
        cur.execute(SELECT_PLACES)
        places = cur.fetchall()
    conn.rollback()

    updates, counts, unmatched = plan_updates(places, codes, settings.mixed_is_indoor)
    if not dry_run:
        size = settings.chunk_size
        for i in range(0, len(updates), size):
            rows = [
                (pid, t.is_indoor, list(t.suitable_weathers), list(t.suitable_seasons))
                for pid, t in updates[i : i + size]
            ]
            with conn.cursor() as cur:
                execute_values(cur, UPDATE_TAGS, rows, template=UPDATE_TEMPLATE, page_size=len(rows))
            conn.commit()
    indoor = sum(n for (_, kind), n in counts.items() if kind == "indoor")
    if settings.mixed_is_indoor:
        indoor += sum(n for (_, kind), n in counts.items() if kind == "mixed")
    return {
        "dry_run": dry_run,
        "places": len(places),
        "indoor": indoor,
        "updated": len(updates),
        "unmatched": unmatched,
        "counts": counts,
    }


def print_counts(stats: Dict[str, Any]) -> None:
    kinds = ("indoor", "mixed", "outdoor", "판단불가")
    table: Dict[str, Counter] = {}
    for (category, kind), n in stats["counts"].items():
        table.setdefault(category, Counter())[kind] += n
    print("{0:<14}{1:>9}{2:>9}{3:>9}{4:>9}".format("분류", "실내", "겸용", "실외", "판단불가"))
    for category in sorted(table):
        print("{0:<16}".format(category) + "".join("{0:>10,}".format(table[category][k]) for k in kinds))
    print(
        "장소 {0:,}곳 중 실내 {1:,}곳, 바뀔 곳 {2:,} (aidb에 없는 장소 {3:,})".format(
            stats["places"], stats["indoor"], stats["updated"], stats["unmatched"]
        )
    )
