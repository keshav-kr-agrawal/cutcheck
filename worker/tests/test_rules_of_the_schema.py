"""Section 9.2 of the spec: what the database itself refuses."""

import psycopg
import pytest
from story import V1


@pytest.fixture
def reviewed(world, demo_cuts, demo_brief):
    w = world()
    w.brief(demo_brief)
    cut = w.cut(V1, demo_cuts / "acme-glow-v1.mp4")
    run, found = w.review(cut)
    return w, cut, run, found


COLUMNS = "review_run_id, rule_entry_id, brief_rule_id, rule_key, severity, check_type, origin, title, observation, why, fix, computation"


def insert(c, w, run, code=None, brief=None, check="deterministic", origin="code", computation='{"a": 1}'):
    rule = w.one(c, "select id from rule_registry_entry where code = %s and team_id is null", code)["id"] if code else None
    c.execute(
        f"insert into finding ({COLUMNS}) values (%s, %s, %s, 'K', 'fix', %s, %s, 't', 'o', 'w', 'f', %s)",
        (run["id"], rule, brief, check, origin, computation),
    )


def test_the_database_refuses(reviewed):
    w, _, run, found = reviewed
    word, claim = found["ASCI_DISCLOSURE_LABEL_WORD"], found["CLAIM_DRIFT"]
    w.decide(claim, "overridden", "ok")
    refused = {
        "a finding with no rule": lambda c: insert(c, w, run),
        "a finding with two rules": lambda c: insert(c, w, run, "ASCI_DISCLOSURE_LABEL_WORD", found["BRIEF_PRICE_PRICE"]["brief_rule_id"]),
        "a measured finding from the model": lambda c: insert(c, w, run, "ASCI_DISCLOSURE_LABEL_WORD", origin="model"),
        "a measured finding with no working": lambda c: insert(c, w, run, "ASCI_DISCLOSURE_LABEL_WORD", computation=None),
        "a judgment rule stated as measured": lambda c: insert(c, w, run, "CLAIM_DRIFT"),
        "editing a finding": lambda c: c.execute("update finding set title = 'x' where id = %s", (word["id"],)),
        "changing state without a decision": lambda c: c.execute("update finding set state = 'accepted' where id = %s", (word["id"],)),
        "deleting a finding": lambda c: c.execute("delete from finding where id = %s", (word["id"],)),
        "editing a decision": lambda c: c.execute("update finding_decision set reason = 'x' where finding_id = %s", (claim["id"],)),
        "deleting a decision": lambda c: c.execute("delete from finding_decision where finding_id = %s", (claim["id"],)),
        "editing a rule version": lambda c: c.execute("update rule_registry_entry set title = 'x'"),
        "editing a confirmed brief": lambda c: c.execute("update brief_version set source_text = 'x' where id = %s", (w.brief_id,)),
        "editing the audit log": lambda c: c.execute("delete from audit_log"),
        "the same file twice in a campaign": lambda c: c.execute(
            "insert into cut (campaign_id, creator_id, version, file_name, content_hash) select campaign_id, creator_id, 99, 'x', content_hash "
            "from cut where campaign_id = %s", (w.campaign,)),
    }  # fmt: skip
    for what, attempt in refused.items():
        with pytest.raises(psycopg.Error), w.tx() as c:
            attempt(c)
            pytest.fail(f"the database allowed {what}")


def test_deleting_the_video_removes_files_and_keeps_the_record(reviewed):
    from cutcheck.config import settings
    from cutcheck.db import rows
    from cutcheck.retention import delete_video

    w, cut, run, found = reviewed
    folder = settings.storage_dir / "cuts" / str(cut)
    assert (folder / "source").exists() and list(folder.glob("frames/*.jpg"))
    assert delete_video(str(cut), "Asked for by the brand", w.user) > 50
    assert not folder.exists()
    with w.tx() as c:
        assert not rows(c, "select 1 from frame_sample where cut_id = %s", cut)
        assert not rows(c, "select 1 from transcript_segment where cut_id = %s", cut)
        assert len(rows(c, "select 1 from finding where review_run_id = %s", run["id"])) == len(found)
        assert w.one(c, "select storage_key, file_deleted_at from cut where id = %s", cut)["file_deleted_at"]


def test_retention_follows_the_brand(reviewed):
    from cutcheck.retention import sweep

    w, cut, *_ = reviewed
    with w.tx() as c:
        c.execute("update cut set submitted_at = now() - interval '29 days' where id = %s", (cut,))
    sweep()
    with w.tx() as c:
        assert not w.one(c, "select file_deleted_at from cut where id = %s", cut)["file_deleted_at"]
        c.execute("update brand set retention_days = 7 where id = %s", (w.brand,))
    sweep()
    with w.tx() as c:
        assert w.one(c, "select file_deleted_at from cut where id = %s", cut)["file_deleted_at"]


def test_the_record_can_be_exported_before_and_after_deletion(reviewed):
    import io

    from pypdf import PdfReader

    from cutcheck.record import build_pdf
    from cutcheck.retention import delete_video

    w, cut, run, found = reviewed
    w.decide(found["CLAIM_DRIFT"], "overridden", "ब्रांड ने मंज़ूरी दी")
    with w.tx() as c:
        c.execute(
            "insert into cut_verdict (cut_id, review_run_id, user_id, kind) values (%s, %s, %s, 'changes_requested')",
            (cut, run["id"], w.user),
        )
    for _ in range(2):
        text = "\n".join(p.extract_text() for p in PdfReader(io.BytesIO(build_pdf(str(cut)))).pages)
        assert "Changes requested" in text and "ASCI_DISCLOSURE_LABEL_WORD v1" in text and "Overridden by Asha" in text
        assert "compliant" not in text.lower() and "legally approved" not in text.lower()
        delete_video(str(cut), "test")
