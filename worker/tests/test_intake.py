import os
import shutil
import time

import pytest

from cutcheck import intake, retention
from cutcheck.db import enqueue, one, rows, tx
from cutcheck.jobs import run_job, work_once
from cutcheck.storage import storage


@pytest.fixture
def waiting(world, tmp_path):
    """A campaign with cuts whose files have been uploaded but not taken in yet."""
    w = world()
    w.brief([])

    def add(file, name="upload"):
        with tx() as c:
            n = one(c, "select count(*) as n from cut where campaign_id = %s", w.campaign)["n"] + 1
            cut = one(
                c, "insert into cut (campaign_id, creator_id, version, file_name) values (%s, %s, %s, 'cut.mp4') returning id",
                w.campaign, w.creator, n,
            )["id"]  # fmt: skip
            run = one(c, "insert into review_run (cut_id, brief_version_id) values (%s, %s) returning id", cut, w.brief_id)[
                "id"
            ]
            key = f"uploads/{w.team}/{name}-{n}"
            enqueue(c, "ingest_cut", {"cut_id": str(cut), "run_id": str(run), "upload_key": key})
        if file:
            storage().put(key, file, "video/mp4")
        return cut, run, key

    return add


def state(run):
    with tx() as c:
        return one(
            c, "select r.status, r.error, cut.storage_key from review_run r join cut on cut.id = r.cut_id where r.id = %s", run
        )


def test_an_upload_is_taken_in_once_and_cleared_away(waiting, demo_cuts):
    file = demo_cuts / "acme-glow-v1.mp4"
    cut, run, key = waiting(file)
    work_once()
    assert state(run)["storage_key"] == f"cuts/{cut}/source"
    with pytest.raises(FileNotFoundError):
        storage().read(key)
    with tx() as c:
        assert [j["kind"] for j in rows(c, "select kind from job where status = 'queued'")] == ["review"]
        c.execute("delete from job")

    _, again, _ = waiting(file)
    work_once()
    assert state(again)["status"] == "failed" and "Meera's version 1" in state(again)["error"]


def test_version_two_waits_for_version_one(waiting):
    first, first_run, _ = waiting(None)
    second, second_run, _ = waiting(None)
    with tx() as c:
        c.execute("delete from job")
        c.execute("update cut set previous_cut_id = %s where id = %s", (first, second))
    run_job("review", {"run_id": str(second_run)})
    with tx() as c:
        assert one(c, "select payload from job where run_after > now()")["payload"]["run_id"] == str(second_run)
    assert state(second_run)["status"] == "queued"


def test_files_that_are_missing_or_not_video_say_so(waiting, tmp_path):
    (tmp_path / "notes.txt").write_text("not a video")
    _, missing, _ = waiting(None)
    _, wrong, _ = waiting(tmp_path / "notes.txt")
    work_once()
    work_once()
    assert "did not arrive" in state(missing)["error"]
    assert state(wrong)["status"] == "failed" and state(wrong)["error"]


def test_only_uploads_can_be_named_as_uploads(tmp_path):
    with pytest.raises(intake.IntakeError):
        intake.fetch_upload("cuts/someone-else/source", tmp_path / "x")


def test_abandoned_uploads_are_swept(waiting, demo_cuts):
    _, _, old = waiting(demo_cuts / "acme-glow-v1.mp4", "old")
    _, _, new = waiting(demo_cuts / "acme-glow-v1.mp4", "new")
    past = time.time() - retention.ABANDONED_S - 60
    os.utime(storage().root / old, (past, past))
    run_job("retention", {})
    assert not (storage().root / old).exists() and (storage().root / new).exists()
    shutil.rmtree(storage().root / "uploads")


def test_a_backup_keeps_the_record_and_leaves_out_transcripts():
    import subprocess

    run_job("backup", {})
    dump = next((storage().root / "backups").glob("*.dump"))
    listing = subprocess.run(["pg_restore", "--list", dump], capture_output=True, text=True, check=True).stdout
    data = {line.split("TABLE DATA public ")[1].split()[0] for line in listing.splitlines() if "TABLE DATA public" in line}
    assert {"finding", "finding_decision", "audit_log"} <= data
    assert not data & {"transcript_segment", "session", "magic_link"}


def test_the_same_file_taken_in_twice_at_once_leaves_one_copy(waiting, demo_cuts):
    from concurrent.futures import ThreadPoolExecutor

    file = demo_cuts / "acme-glow-v1.mp4"
    both = [waiting(file, "a"), waiting(file, "b")]

    def take_in(item):
        cut, run, key = item
        try:
            intake.ingest_cut(str(cut), str(run), key)
        except Exception as e:  # refused by name, or by the database if both got past the check
            return e

    with ThreadPoolExecutor(2) as pool:
        failed = [bool(e) for e in pool.map(take_in, both)]
    assert sorted(failed) == [False, True]
    kept = [(storage().root / "cuts" / str(cut) / "source").exists() for cut, _, _ in both]
    assert kept == [not f for f in failed]
