"""The queue: a Postgres table and SELECT ... FOR UPDATE SKIP LOCKED."""

from __future__ import annotations

import logging
import threading

from . import brief, handoff, intake, live, media, retention, review
from .config import settings
from .db import enqueue, one, rows, tx

log = logging.getLogger("cutcheck.jobs")
MAX_ATTEMPTS = 3
STALE = "30 minutes"


def run_job(kind: str, payload: dict) -> None:
    if kind == "review":
        if review.earlier_version_pending(payload["run_id"]):
            # What changed since version 1 can only be said once version 1 has been reviewed.
            with tx() as conn:
                enqueue(conn, "review", payload, delay_s=5)
            return
        review.run_review(payload["run_id"])
    elif kind == "ingest_cut":
        intake.ingest_cut(payload["cut_id"], payload["run_id"], payload.get("upload_key"))
    elif kind == "extract_brief":
        brief.extract_brief(payload["brief_version_id"])
    elif kind == "deliver":
        handoff.deliver(payload["delivery_id"])
    elif kind == "delete_video":
        retention.delete_video(payload["cut_id"], payload["reason"], payload.get("user_id"))
    elif kind == "retention":
        log.info("retention: %d video(s) deleted", retention.sweep())
    elif kind == "backup":
        log.info("backup: wrote %s", retention.backup())
    elif kind == "policy_snapshots":
        log.info("policy pages: %s", live.snapshot_policies())
    else:
        raise ValueError(f"unknown job kind {kind!r}")


EXPECTED = (review.ReviewError, media.MediaError, intake.IntakeError)


def work_once() -> bool:
    """Take one job and finish it. Returns False when the queue is empty."""
    with tx() as conn:
        job = one(
            conn,
            "update job set status = 'running', locked_at = now(), attempts = attempts + 1 where id = ("
            "  select id from job where (status = 'queued' and run_after <= now()) "
            f"  or (status = 'running' and locked_at < now() - interval '{STALE}') "
            "  order by run_after, created_at for update skip locked limit 1) returning *",
        )
    if not job:
        return False
    run_id = job["payload"].get("run_id")
    try:
        run_job(job["kind"], job["payload"])
    except EXPECTED as e:
        # Trying again would give the same answer, so tell the reviewer now.
        _finish(job, "failed", str(e))
        if run_id:
            review.fail_run(run_id, str(e))
    except Exception as e:
        log.exception("job %s (%s) failed on attempt %d", job["id"], job["kind"], job["attempts"])
        if job["attempts"] < MAX_ATTEMPTS:
            with tx() as conn:
                conn.execute(
                    "update job set status = 'queued', error = %s, run_after = now() + make_interval(secs => %s) where id = %s",
                    (repr(e)[:500], 10 * 3 ** job["attempts"], job["id"]),
                )
        else:
            _finish(job, "failed", repr(e)[:500])
            if run_id:
                review.fail_run(run_id, "Something went wrong while reviewing this cut. Try again, or tell your administrator.")
    else:
        _finish(job, "done", None)
    return True


def _finish(job: dict, status: str, error: str | None) -> None:
    with tx() as conn:
        conn.execute("update job set status = %s, error = %s, finished_at = now() where id = %s", (status, error, job["id"]))


def schedule_daily() -> None:
    """Queue the daily jobs once a day, however many workers are running."""
    with tx() as conn:
        conn.execute("select pg_advisory_xact_lock(424201)")
        recent = {r["kind"] for r in rows(conn, "select distinct kind from job where created_at > now() - interval '23 hours'")}
        for kind in ("retention", "policy_snapshots", "backup"):
            if kind == "backup" and not settings.nightly_backup:
                continue
            if kind == "policy_snapshots" and not settings.tavily_api_key:
                continue
            if kind not in recent:
                enqueue(conn, kind, {})


def loop(stop: threading.Event) -> None:
    ticks = 0
    while not stop.is_set():
        try:
            if ticks % 600 == 0:
                schedule_daily()
            ticks += 1
            busy = work_once()
        except Exception:
            log.exception("the queue could not be read")
            busy = False
            stop.wait(5)
        if not busy:
            stop.wait(1)
