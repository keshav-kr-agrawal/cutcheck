"""Deleting pre-launch video for good, while keeping the record of what was decided."""

from __future__ import annotations

from .db import audit, one, rows, tx
from .storage import storage

ABANDONED_S = 24 * 3600


def delete_video(cut_id: str, reason: str, user_id=None) -> int:
    """Remove the file, every derived frame and the transcript. Findings and decisions stay."""
    with tx() as conn:
        cut = one(
            conn,
            "select cut.*, c.team_id from cut join campaign c on c.id = cut.campaign_id where cut.id = %s for update of cut",
            cut_id,
        )
        if not cut or cut["file_deleted_at"]:
            return 0
        busy = one(conn, "select 1 from review_run where cut_id = %s and status in ('queued', 'running')", cut_id)
        if busy:
            raise RuntimeError("a review of this cut is still running")
        # Files first. If storage fails, the transaction rolls back and the row still says the file exists.
        removed = storage().delete_prefix(f"cuts/{cut_id}/")
        conn.execute("delete from frame_sample where cut_id = %s", (cut_id,))
        conn.execute("delete from transcript_segment where cut_id = %s", (cut_id,))
        conn.execute(
            "update cut set file_deleted_at = now(), file_deleted_reason = %s, storage_key = null, source_url = null where id = %s",
            (reason, cut_id),
        )
        audit(conn, cut["team_id"], "video.deleted", "cut", cut_id, {"reason": reason, "files": removed}, user_id)
    return removed


def sweep() -> int:
    """Delete every video older than its brand's retention period, and uploads nobody finished sending."""
    for key in storage().older_than("uploads/", ABANDONED_S):
        storage().delete_prefix(key)
    with tx() as conn:
        due = rows(
            conn,
            "select cut.id, b.retention_days from cut join campaign c on c.id = cut.campaign_id join brand b on b.id = c.brand_id "
            "where cut.file_deleted_at is null and cut.submitted_at < now() - make_interval(days => b.retention_days) "
            "and not exists (select 1 from review_run r where r.cut_id = cut.id and r.status in ('queued', 'running'))",
        )
    for cut in due:
        delete_video(str(cut["id"]), f"Retention: {cut['retention_days']} days")
    return len(due)
