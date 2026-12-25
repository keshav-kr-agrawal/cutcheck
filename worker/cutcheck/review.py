"""One review run: a cut against a confirmed brief, from file to findings."""

from __future__ import annotations

import logging
import tempfile
import uuid
from collections.abc import Callable
from pathlib import Path

import numpy as np
from PIL import Image
from psycopg.types.json import Jsonb

from . import live as live_facts
from . import media, passes, speech
from .config import settings
from .db import audit, one, rows, tx
from .diff import Seen, compare_runs
from .evaluators import EVALUATORS, LiveFacts, Observed, Outcome, Rule, Segment, evaluate, label_params, screen_label
from .model import Model, ModelError
from .storage import storage
from .timing import Sample, compare, edges_to_refine, find_runs, longest, required_seconds, rule_covers, split_gap

log = logging.getLogger("cutcheck.review")
MAX_REFINE_ROUNDS = 3


class ReviewError(Exception):
    """The run cannot go ahead. The message is shown to the reviewer."""


def load_rules(conn, team_id, jurisdictions: list[str]) -> list[Rule]:
    """The newest version of every rule in force: the team's own version of a code wins over the built-in one."""
    found = rows(
        conn,
        "select distinct on (code) * from rule_registry_entry "
        "where (team_id is null or team_id = %s) and effective_from <= now() "
        "order by code, (team_id is not null) desc, version desc",
        team_id,
    )
    order = {"label_word": 0, "caption_placement": 1, "caption_hashtag_group": 2, "label_duration": 3}
    wanted = [r for r in found if r["enabled"] and (r["jurisdiction"] is None or r["jurisdiction"] in jurisdictions)]
    unknown = [r["code"] for r in wanted if r["evaluator"] not in EVALUATORS]
    if unknown:
        raise ReviewError(f"These rules name a check that does not exist: {', '.join(unknown)}.")
    # Where two markets raise the same thing, the finding goes to the campaign's first market.
    market = {code: n for n, code in enumerate(jurisdictions)}
    wanted.sort(key=lambda r: (order.get(r["evaluator"], 9), market.get(r["jurisdiction"], 9), r["code"]))
    return [
        Rule(
            id=str(r["id"]), key=r["code"], title=r["title"], evaluator=r["evaluator"], params=r["params"],
            check_type=r["check_type"], severity=r["severity"], version=r["version"], applies_when=r["applies_when"],
            basis=r["basis"],
        )
        for r in wanted
    ]  # fmt: skip


def load_brief(conn, brief_version_id) -> list[Rule]:
    return [
        Rule(id=str(r["id"]), key=r["rule_key"], title=r["title"], evaluator=r["kind"], params=r["param"],
             check_type=r["check_type"], severity=r["severity"])
        for r in rows(conn, "select * from brief_rule where brief_version_id = %s order by created_at, rule_key", brief_version_id)
    ]  # fmt: skip


def contrast_in_box(path: Path, box: list[int]) -> float | None:
    """WCAG contrast between the light and dark halves of a label's box, measured from the pixels."""
    if len(box) != 4:
        return None
    with Image.open(path) as image:
        w, h = image.size
        left, right = sorted((box[0] * w // 1000, box[2] * w // 1000))
        top, bottom = sorted((box[1] * h // 1000, box[3] * h // 1000))
        if right - left < 4 or bottom - top < 4:
            return None
        crop = np.asarray(image.convert("RGB").crop((left, top, right, bottom)), dtype=np.float64) / 255
    linear = np.where(crop <= 0.04045, crop / 12.92, ((crop + 0.055) / 1.055) ** 2.4)
    light = (linear @ np.array([0.2126, 0.7152, 0.0722])).ravel()
    middle = (np.percentile(light, 2) + np.percentile(light, 98)) / 2
    dark_side, light_side = light[light <= middle], light[light > middle]
    if not len(dark_side) or not len(light_side):
        return 1.0
    return float((np.median(light_side) + 0.05) / (np.median(dark_side) + 0.05))


class Runner:
    def __init__(self, run_id: str, work: Path):
        self.run_id = run_id
        self.work = work
        with tx() as conn:
            self.run = one(conn, "select * from review_run where id = %s", run_id)
            if not self.run:
                raise ReviewError("This review no longer exists.")
            self.cut = one(conn, "select * from cut where id = %s", self.run["cut_id"])
            self.campaign = one(conn, "select * from campaign where id = %s", self.cut["campaign_id"])
            self.brand = one(conn, "select * from brand where id = %s", self.campaign["brand_id"])
            self.creator = one(conn, "select * from creator where id = %s", self.cut["creator_id"])
            self.brief = load_brief(conn, self.run["brief_version_id"])
            self.registry = load_rules(conn, self.campaign["team_id"], self.campaign["jurisdictions"])
            self.excluded = {
                r["rule_key"]: r
                for r in rows(
                    conn,
                    "select x.rule_key, x.reason, u.name from campaign_rule_exclusion x join app_user u on u.id = x.created_by "
                    "where x.campaign_id = %s and x.lifted_at is null",
                    self.campaign["id"],
                )
            }
            self.segments = [
                Segment(r["idx"], r["text"], r["start_s"], r["end_s"], r["source"] == "self_hosted_asr")
                for r in rows(conn, "select * from transcript_segment where cut_id = %s order by idx", self.cut["id"])
            ]
        self.rules = [r for r in self.registry + self.brief if r.key not in self.excluded]
        self.silent = False
        self.unavailable: dict[str, str] = {}
        self.breach = passes.ContractBreach()
        self.paths: dict[str, Path] = {}
        self.frame_ids: dict[str, str] = {}
        self.main: list[Sample] = []
        self.refined: list[Sample] = []
        try:
            self.model: Model | None = Model()
        except ModelError as e:
            self.model = None
            self.no_model = str(e)

    def step(self, text: str) -> None:
        with tx() as conn:
            conn.execute("update review_run set step = %s where id = %s", (text, self.run_id))

    def attempt[T](self, name: str, work: Callable[[], T], default: T) -> T:
        """Run one pass. If the model cannot answer, the checks that needed it say so instead of guessing."""
        if self.model is None:
            self.unavailable[name] = self.no_model
            return default
        try:
            return work()
        except ModelError as e:
            log.warning("run %s: %s pass failed: %s", self.run_id, name, e)
            self.unavailable[name] = str(e)
            return default

    # -- frames

    def open_video(self) -> None:
        if not self.cut["storage_key"] or self.cut["file_deleted_at"]:
            raise ReviewError("The video file has been deleted, so this cut can no longer be reviewed.")
        self.video = self.work / "cut.video"
        storage().fetch(self.cut["storage_key"], self.video)
        self.info = media.probe(self.video)
        if self.info.duration > settings.max_video_s:
            raise ReviewError(f"Cuts can be at most {settings.max_video_s / 60:g} minutes long.")
        with tx() as conn:
            conn.execute(
                "update cut set duration_s = %s, width = %s, height = %s, fps = %s where id = %s",
                (self.info.duration, self.info.width, self.info.height, self.info.fps, self.cut["id"]),
            )

    def load_frames(self) -> None:
        with tx() as conn:
            known = rows(conn, "select * from frame_sample where cut_id = %s order by ts", self.cut["id"])
        if known:
            # A second look at the same file uses the same frames, so earlier evidence stays valid.
            for r in known:
                path = self.work / f"{r['label']}.jpg"
                storage().fetch(r["storage_key"], path)
                self._keep(r["label"], str(r["id"]), r["ts"], path, r["reason"])
            return
        scenes = media.scene_changes(self.video)
        folder = self.work / "main"
        folder.mkdir()
        self._save(media.extract(self.video, self.info, media.plan(self.info, scenes), folder), "F")

    def hear(self) -> None:
        """Listen for ourselves when nobody supplied a transcript. The words are kept, so a second review does not listen again."""
        if self.segments or not settings.speech_model:
            return
        self.step("Listening to what is said")
        try:
            found = speech.listen(self.video)
        except speech.SpeechError as e:
            self.unavailable["speech"] = str(e)
            return
        self.silent = not found
        with tx() as conn:
            for n, part in enumerate(found):
                conn.execute(
                    "insert into transcript_segment (cut_id, idx, start_s, end_s, text, source) values (%s, %s, %s, %s, %s, 'self_hosted_asr')",
                    (self.cut["id"], n, part.start, part.end, part.text),
                )
        self.segments = [Segment(n, p.text, p.start, p.end, True) for n, p in enumerate(found)]

    def _keep(self, label: str, frame_id: str, ts: float, path: Path, reason: str) -> None:
        self.paths[label], self.frame_ids[label] = path, frame_id
        (self.refined if reason == "refine" else self.main).append(Sample(label, ts))

    def _save(self, frames: list[media.Frame], prefix: str) -> list[str]:
        base = len(self.refined) if prefix == "R" else 0
        labels = []
        with tx() as conn:
            for n, frame in enumerate(frames, base + 1):
                label = f"{prefix}{n:04d}"
                key = f"cuts/{self.cut['id']}/frames/{label}.jpg"
                storage().put(key, frame.path, "image/jpeg")
                saved = one(
                    conn,
                    "insert into frame_sample (cut_id, label, ts, reason, storage_key) values (%s, %s, %s, %s, %s) returning id",
                    self.cut["id"], label, frame.ts, frame.reason, key,
                )  # fmt: skip
                self._keep(label, str(saved["id"]), frame.ts, frame.path, frame.reason)
                labels.append(label)
        return labels

    def refs(self, labels) -> list[passes.FrameRef]:
        return [(x, self.paths[x]) for x in labels]

    # -- the passes

    def observe(self) -> Observed:
        seen = Observed(
            platform=self.campaign["platform"],
            deliverable=self.campaign["deliverable"],
            disclosure=self.campaign["disclosure"],
            brand=self.brand["name"],
            brand_category=self.brand["category"],
            creator_virtual=self.creator["is_virtual"],
            duration=self.info.duration,
            caption=self.run["caption_snapshot"],
            samples=[*self.main, *self.refined],
            segments=self.segments,
            silent=self.silent,
            approved={r.key: [r.params["text"], *r.params.get("variants", [])] for r in self.brief if r.evaluator == "claim"},
            unavailable=self.unavailable,
        )
        order = [s.label for s in self.main]
        self.step(f"Reading on-screen text in {len(order)} frames")
        seen.text = self.attempt("text", lambda: passes.read_text(self.model, self.refs(order), self.breach), {})
        self.step("Looking for the disclosure label")
        self.attempt("labels", lambda: self.label_pass(seen), None)
        self.visual_pass(seen, order)
        self.claim_pass(seen)
        self.live_pass(seen)
        for label, frame in seen.labels.items():
            if frame.labels and (value := contrast_in_box(self.paths[label], frame.labels[0].box)) is not None:
                seen.contrast[label] = value
        return seen

    def label_pass(self, seen: Observed) -> None:
        """Every frame in the first five seconds, every frame with text in it, then closer at the label's edges."""
        ask = [
            s.label for s in self.main if s.ts <= media.HEAD_TAIL_S or s.label not in seen.text or seen.text[s.label].items
        ] + [s.label for s in self.refined]
        seen.labels = passes.read_labels(self.model, self.refs(ask), self.breach)
        seen.label_missing = {x for x in ask if x not in seen.labels}
        words = [r for r in self.rules if r.evaluator == "label_word"]
        if not words:
            return
        # A label can count under one rule's word list and not another's, so follow every list's edges.
        for round_number in range(MAX_REFINE_ROUNDS):
            gaps: list[tuple[float, float]] = []
            for rule in words:
                runs = find_runs(seen.samples, screen_label(seen, rule.params).certain, seen.duration)
                settled = self._settled(seen)
                tolerance = 0.25 if settled else max(1.5 / (self.info.fps or 25), 0.05)
                gaps += [g for g in edges_to_refine(seen.samples, runs, seen.duration, tolerance) if g not in gaps]
            if not gaps:
                return
            self.step(f"Timing the label's edges, round {round_number + 1}")
            taken = {media.nearest(self.info.frame_times, s.ts) for s in seen.samples}
            chosen = {
                i: "refine"
                for a, b in gaps
                for t in split_gap(a, b, 5)
                if (i := media.nearest(self.info.frame_times, t)) not in taken
            }
            if not chosen:
                return
            folder = self.work / f"refine{round_number}"
            folder.mkdir()
            labels = self._save(media.extract(self.video, self.info, chosen, folder), "R")
            seen.samples = [*self.main, *self.refined]
            answers = passes.read_labels(self.model, self.refs(labels), self.breach)
            seen.labels |= answers
            seen.label_missing |= {x for x in labels if x not in answers}

    def _settled(self, seen: Observed) -> bool:
        """Whether every fixed duration rule for this length already has a clear answer."""
        for rule in self.rules:
            if rule.evaluator != "label_duration" or not rule_covers(rule.params, seen.duration):
                continue
            if rule.params["require"] == "brand_sections":
                continue
            screen = screen_label(seen, label_params(rule, self.rules))
            best = longest(find_runs(seen.samples, screen.certain, seen.duration))
            widest = max((r.upper for r in find_runs(seen.samples, screen.possible, seen.duration)), default=0.0)
            if compare(best.lower if best else 0.0, widest, required_seconds(rule.params, seen.duration)) == "unclear":
                return False
        return True

    def visual_pass(self, seen: Observed, order: list[str]) -> None:
        wanted = {r.key: r.params["what"] for r in self.rules if r.evaluator == "required_visual"}
        sections = any(
            r.evaluator == "label_duration" and r.params["require"] == "brand_sections" and rule_covers(r.params, seen.duration)
            for r in self.rules
        )
        if not wanted and not sections:
            return
        self.step("Checking what the brief asks to see")
        seen.visuals = self.attempt(
            "visuals", lambda: passes.look_for(self.model, self.refs(order), seen.brand, wanted, self.breach), {}
        )

    def claim_pass(self, seen: Observed) -> None:
        lines: dict[str, str] = {}
        if seen.has_caption:
            lines["caption:0"] = seen.caption
        lines |= {f"speech:{s.idx}": s.text for s in seen.segments}
        written = dict.fromkeys(
            " ".join(i.text.split())
            for f in seen.text.values()
            for i in f.items
            if i.kind not in ("disclosure", "hashtag", "handle", "price", "offer_code", "logo")
        )
        lines |= {f"screen:{n}": text for n, text in enumerate(written)}
        if lines:
            self.step("Comparing claims with the approved set")
            found = self.attempt("claims", lambda: passes.find_claims(self.model, seen.brand, lines, seen.approved), [])
            seen.claims = grounded(found, lines, seen.approved)
            for claim in seen.claims:
                if claim.kind in ("award_or_certification", "comparison") and claim.relation not in ("same", "weaker"):
                    if settings.tavily_api_key and (links := live_facts.claim_sources(claim.quote, seen.brand)):
                        seen.claim_links[claim.quote] = links
        custom = {r.key: r.params["text"] for r in self.rules if r.evaluator == "custom"}
        if custom:
            self.step("Checking the brief's own requirements")
            all_lines = lines | {f"screen:p{n}": t for n, t in enumerate(self._other_text(seen))}
            results = self.attempt("custom", lambda: passes.judge_custom(self.model, custom, all_lines), [])
            seen.custom = {r.key: r for r in results}

    @staticmethod
    def _other_text(seen: Observed) -> list[str]:
        kinds = ("disclosure", "hashtag", "handle", "price", "offer_code", "logo")
        return list(dict.fromkeys(i.text for f in seen.text.values() for i in f.items if i.kind in kinds))

    def live_pass(self, seen: Observed) -> None:
        price = next((r for r in self.brief if r.evaluator == "price" and r.params.get("product_url")), None)
        if not price:
            return
        self.step("Reading the live product page")
        try:
            seen.live = live_facts.product_facts(
                self.campaign["team_id"], price.params["product_url"], price.params.get("product") or seen.brand, self.model
            )
        except live_facts.LiveError as e:
            self.unavailable["live"] = str(e)

    # -- writing it down

    def save(self, seen: Observed, outcomes: list[Outcome]) -> None:
        by_id = {}
        for outcome in outcomes:
            for draft in outcome.findings:
                by_id[str(uuid.uuid4())] = (outcome, draft)
        new = [Seen(i, o.rule.key, d.observed_key, d.start, d.end) for i, (o, d) in by_id.items()]
        checks = [
            {
                "key": o.rule.key, "title": o.rule.title, "checkType": o.rule.check_type, "outcome": o.outcome, "note": o.note,
                **({"briefRuleId": o.rule.id} if o.rule.from_brief else {"ruleEntryId": o.rule.id, "ruleVersion": o.rule.version}),
                **({"computation": o.computation} if o.computation else {}),
            }
            for o in outcomes
        ]  # fmt: skip
        titles = {r.key: r for r in self.registry + self.brief}
        for key, why in self.excluded.items():
            if key in titles:
                checks.append({"key": key, "title": titles[key].title, "checkType": titles[key].check_type,
                               "outcome": "not_applicable", "note": f"Switched off for this campaign by {why['name']}: {why['reason']}"})  # fmt: skip
        with tx() as conn:
            chain = self._earlier_runs(conn)
            not_checked = {c["key"] for c in checks if c["outcome"] == "not_checked"}
            diff = compare_runs(new, chain[0] if chain else None, chain[1:], not_checked)
            for finding_id, (outcome, d) in by_id.items():
                rule = outcome.rule
                conn.execute(
                    "insert into finding (id, review_run_id, rule_entry_id, brief_rule_id, rule_key, severity, check_type, origin, title, "
                    "start_s, end_s, text_source, text_start, text_end, observation, why, fix, computation, confidence, evidence, "
                    "observed_key, previous_finding_id, change) values "
                    "(%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)",
                    (
                        finding_id, self.run_id, None if rule.from_brief else rule.id, rule.id if rule.from_brief else None,
                        rule.key, d.severity, d.check_type, "code" if d.check_type == "deterministic" else "model", d.title,
                        d.start, d.end, d.text_source, *(d.text_span or (None, None)), d.observation, d.why, d.fix,
                        Jsonb(d.computation) if d.computation else None,
                        d.confidence if d.check_type == "judgment" else None,
                        Jsonb([
                            {"frameId": self.frame_ids[x], "label": x, "ts": seen.ts[x], **({"box": b} if b else {}), **({"text": t} if t else {})}
                            for x, b, t in d.frames
                        ]),
                        d.observed_key, diff.previous.get(finding_id), diff.change[finding_id],
                    ),
                )  # fmt: skip
            self._carry_decisions(conn, by_id, diff.previous)
            usage = self.model.usage if self.model else None
            conn.execute(
                "update review_run set status = %s, step = null, checks = %s, observations = %s, diff = %s, usage = %s, cost_usd = %s, "
                "model_id = %s, prompt_version = %s, rule_versions = %s, finished_at = now() where id = %s",
                (
                    "partial" if self.unavailable.keys() - {"live", "speech"} else "done",
                    Jsonb(checks),
                    Jsonb(self._observations(seen)),
                    Jsonb({"fixed": diff.fixed, "notRechecked": diff.not_rechecked}),
                    Jsonb(usage.as_dict() if usage else {}),
                    usage.cost_usd if usage else None,
                    settings.model_id if self.model else None,
                    passes.PROMPT_VERSION,
                    Jsonb({r.key: str(r.version) for r in self.registry}),
                    self.run_id,
                ),
            )
            audit(conn, self.campaign["team_id"], "review.finished", "cut", self.cut["id"],
                  {"run": str(self.run_id), "findings": len(by_id), "not_checked": sorted(not_checked)})  # fmt: skip

    def _earlier_runs(self, conn) -> list[list[Seen]]:
        """Finished runs before this one, newest first, back through this cut and the versions it replaced."""
        found = rows(
            conn,
            "with recursive chain as (select id, previous_cut_id, 0 as depth from cut where id = %s "
            "  union all select c.id, c.previous_cut_id, chain.depth + 1 from cut c join chain on c.id = chain.previous_cut_id) "
            "select r.id from review_run r join chain on chain.id = r.cut_id "
            "where r.id <> %s and r.status in ('done', 'partial') order by chain.depth, r.created_at desc",
            self.cut["id"], self.run_id,
        )  # fmt: skip
        if found:
            conn.execute("update review_run set previous_run_id = %s where id = %s", (found[0]["id"], self.run_id))
        return [
            [Seen(str(f["id"]), f["rule_key"], f["observed_key"], f["start_s"], f["end_s"])
             for f in rows(conn, "select * from finding where review_run_id = %s", r["id"])]
            for r in found
        ]  # fmt: skip

    @staticmethod
    def _carry_decisions(conn, new: dict, previous: dict[str, str]) -> None:
        """An override sticks when the same thing is found again. If what was seen has changed, it is asked afresh."""
        for finding_id, old_id in previous.items():
            old = one(conn, "select state, observed_key, check_type from finding where id = %s", old_id)
            draft = new[finding_id][1]
            if old["state"] not in ("overridden", "not_applicable"):
                continue
            if old["observed_key"] != draft.observed_key or old["check_type"] != draft.check_type:
                continue
            last = one(conn, "select * from finding_decision where finding_id = %s order by created_at desc limit 1", old_id)
            conn.execute(
                "insert into finding_decision (finding_id, user_id, action, reason, carried_from) values (%s, %s, %s, %s, %s)",
                (finding_id, last["user_id"], last["action"], last["reason"], last["id"]),
            )

    def _observations(self, seen: Observed) -> dict:
        """What the player draws: label runs, on-screen text with times, and how the model behaved."""
        lanes: dict[tuple[str, str], set[str]] = {}
        for label, frame in seen.text.items():
            for item in frame.items:
                lanes.setdefault((item.kind, " ".join(item.text.split())), set()).add(label)
        looked = [s for s in seen.samples if s.label in seen.text]
        text = [
            {"kind": kind, "text": words, "runs": [[round(r.start, 2), round(r.end, 2)] for r in find_runs(looked, labels, seen.duration)]}
            for (kind, words), labels in lanes.items()
        ]  # fmt: skip
        label_rule = next((r for r in self.rules if r.evaluator == "label_word"), None)
        label_runs = []
        if label_rule:
            screen = screen_label(seen, label_rule.params)
            for r in find_runs(seen.samples, screen.certain, seen.duration):
                label_runs.append(r.as_dict() | {"text": screen.words[r.labels[0]].text})
        live = seen.live
        return {
            "frames": len(seen.samples),
            "refinedFrames": len(self.refined),
            "labelRuns": label_runs,
            "text": sorted(text, key=lambda t: t["runs"][0][0] if t["runs"] else 0),
            "live": live and _live_json(live),
            "contract": self.breach.model_dump(),
            "unavailable": self.unavailable,
        }


def _live_json(live: LiveFacts) -> dict:
    return {
        "url": live.url, "status": live.status, "selling": live.selling and live.selling.raw,
        "list": live.list_price and live.list_price.raw, "fetchedAt": live.fetched_at, "note": live.note,
    }  # fmt: skip


def grounded(found: list[passes.ClaimFound], lines: dict[str, str], approved: dict) -> list[passes.ClaimFound]:
    """Keep only claims whose quote really is in the line it is said to come from, once each."""
    kept: dict[str, passes.ClaimFound] = {}

    def bare(text: str) -> str:
        return " ".join(text.lower().split()).strip(" .\"'!")

    for claim in found:
        if claim.source not in lines or bare(claim.quote) not in bare(lines[claim.source]) or not bare(claim.quote):
            continue
        if claim.approved_id not in approved:
            claim = claim.model_copy(update={"approved_id": None, "relation": "no_match"})
        exact = next((k for k, texts in approved.items() if bare(claim.quote) in {bare(t) for t in texts}), None)
        if exact:  # the approved words themselves need no model's opinion
            claim = claim.model_copy(update={"approved_id": exact, "relation": "same", "confidence": 1.0})
        kept.setdefault(bare(claim.quote), claim)
    return list(kept.values())


def earlier_version_pending(run_id: str) -> bool:
    with tx() as conn:
        return bool(
            one(
                conn,
                "with recursive chain as (select c.previous_cut_id as id from cut c join review_run r on r.cut_id = c.id where r.id = %s "
                "  union all select c.previous_cut_id from cut c join chain on c.id = chain.id) "
                "select 1 from review_run r join chain on chain.id = r.cut_id where r.status in ('queued', 'running') limit 1",
                run_id,
            )
        )


def run_review(run_id: str) -> None:
    with tx() as conn:
        conn.execute(
            "update review_run set status = 'running', started_at = now(), step = 'Opening the video', error = null where id = %s",
            (run_id,),
        )
    with tempfile.TemporaryDirectory(prefix="cutcheck-") as folder:
        runner = Runner(run_id, Path(folder))
        runner.open_video()
        runner.step("Sampling frames")
        runner.load_frames()
        runner.hear()
        seen = runner.observe()
        runner.step("Writing up the findings")
        runner.save(seen, evaluate(seen, runner.rules))


def fail_run(run_id: str, message: str) -> None:
    with tx() as conn:
        conn.execute(
            "update review_run set status = 'failed', step = null, error = %s, finished_at = now() where id = %s",
            (message, run_id),
        )
