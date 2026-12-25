"""What the web app does around a review, in a few lines: shared by the tests and the accuracy check."""

import json

from psycopg.types.json import Jsonb


class World:
    """A fresh team, brand, campaign and creator, and shortcuts for what the web app does."""

    def __init__(self, **campaign):
        from cutcheck.db import one, tx

        self.one, self.tx = one, tx
        with tx() as c:
            self.team = one(c, "insert into team (name) values ('Test team') returning id")["id"]
            self.user = one(
                c, "insert into app_user (team_id, email, name, role) values (%s, gen_random_uuid() || '@example.com', 'Asha', 'reviewer') returning id", self.team
            )["id"]  # fmt: skip
            self.brand = one(c, "insert into brand (team_id, name) values (%s, 'Acme Glow') returning id", self.team)["id"]
            values = {
                "platform": "instagram_reel",
                "deliverable": "video_with_caption",
                "jurisdictions": ["IN"],
                "disclosure": "required",
            } | campaign
            self.campaign = one(
                c,
                "insert into campaign (team_id, brand_id, name, platform, deliverable, jurisdictions, disclosure) "
                "values (%s, %s, 'December drop', %s, %s, %s, %s) returning id",
                self.team, self.brand, values["platform"], values["deliverable"], values["jurisdictions"], values["disclosure"],
            )["id"]  # fmt: skip
            self.creator = one(c, "insert into creator (team_id, name) values (%s, 'Meera') returning id", self.team)["id"]
        self.brief_id = None

    def brief(self, fields: list[dict]):
        judged = {"required_visual", "custom", "claim"}
        with self.tx() as c:
            n = self.one(c, "select count(*) as n from brief_version where campaign_id = %s", self.campaign)["n"]
            self.brief_id = self.one(
                c, "insert into brief_version (campaign_id, version, source_kind) values (%s, %s, 'form') returning id", self.campaign, n + 1
            )["id"]  # fmt: skip
            for f in fields:
                c.execute(
                    "insert into brief_rule (brief_version_id, rule_key, kind, check_type, severity, title, param) values (%s, %s, %s, %s, 'fix', %s, %s)",
                    (
                        self.brief_id,
                        f["key"],
                        f["kind"],
                        "judgment" if f["kind"] in judged else "deterministic",
                        f["key"],
                        Jsonb(f["param"]),
                    ),
                )
            c.execute("update brief_version set confirmed_at = now() where id = %s", (self.brief_id,))

    def cut(self, story, path, previous=None, caption=None, transcript=True):
        from cutcheck.media import sha256
        from cutcheck.storage import storage

        with self.tx() as c:
            version = self.one(c, "select count(*) as n from cut where campaign_id = %s", self.campaign)["n"] + 1
            cut = self.one(
                c,
                "insert into cut (campaign_id, creator_id, version, previous_cut_id, file_name, content_hash, caption) "
                "values (%s, %s, %s, %s, %s, %s, %s) returning id",
                self.campaign, self.creator, version, previous, path.name, sha256(path), story.caption if caption is None else caption,
            )["id"]  # fmt: skip
            storage().put(f"cuts/{cut}/source", path, "video/mp4")
            c.execute("update cut set storage_key = %s where id = %s", (f"cuts/{cut}/source", cut))
            if transcript:
                for i, block in enumerate(story.transcript.split("\n\n")[1:]):
                    times, text = block.strip().split("\n", 1)
                    start, end = (
                        sum(float(p) * 60**k for k, p in enumerate(reversed(t.split(":")))) for t in times.split(" --> ")
                    )
                    c.execute(
                        "insert into transcript_segment (cut_id, idx, start_s, end_s, text, source) values (%s, %s, %s, %s, %s, 'caption_file')",
                        (cut, i, start, end, text),
                    )
        return cut

    def review(self, cut) -> tuple[dict, dict[str, dict]]:
        """Queue a review, let the worker take it, and return the run and its findings by rule."""
        from cutcheck.db import enqueue, rows
        from cutcheck.jobs import work_once

        with self.tx() as c:
            run = self.one(
                c,
                "insert into review_run (cut_id, brief_version_id, caption_snapshot) select id, %s, caption from cut where id = %s returning id",
                self.brief_id, cut,
            )["id"]  # fmt: skip
            enqueue(c, "review", {"run_id": str(run)})
        while work_once():
            pass
        with self.tx() as c:
            result = self.one(c, "select * from review_run where id = %s", run)
            found = rows(c, "select * from finding where review_run_id = %s order by start_s", run)
        assert result["status"] in ("done", "partial"), json.dumps(result, default=str)[:800]
        return result, {f["rule_key"]: f for f in found}

    def decide(self, finding, action, reason=None):
        with self.tx() as c:
            c.execute(
                "insert into finding_decision (finding_id, user_id, action, reason) values (%s, %s, %s, %s)",
                (finding["id"], self.user, action, reason),
            )
