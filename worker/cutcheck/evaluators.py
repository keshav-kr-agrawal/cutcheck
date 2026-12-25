"""Observations in, outcomes out.

`evaluate` runs every rule over one cut's observations and returns, for each, what
was decided and at most one kind of finding. Nothing here calls a model, a
database or the network, so every branch can be tested with plain data.

A registry rule names its evaluator; a brief rule uses its kind. Measurements
produce `deterministic` findings and carry the computation that led to them.
Anything resting on interpretation produces a `judgment` finding.
"""

from __future__ import annotations

import re
import statistics
from collections.abc import Callable, Iterable
from dataclasses import dataclass, field, replace
from decimal import Decimal
from typing import Any

from .passes import ClaimFound, CustomResult, LabelFrame, TextFrame, VisualFrame
from .prices import Price, find_prices, money, one_price, same_price
from .textrules import (
    LabelMatch,
    contains_code,
    contains_handle,
    contains_link,
    contains_term,
    find_labels,
    find_refused,
    fold,
    line_of,
    tags_before,
)
from .timing import Run, Sample, compare, find_runs, longest, required_seconds, rule_covers

FIX_PLACES = {"screen": "on screen", "speech": "to what is said", "end_card": "to the end card"}
MISHEARD = " Cutcheck listened to the speech itself and can mishear, so play it before you ask for a change."
END_CARD_S = 5.0


@dataclass(frozen=True)
class Rule:
    id: str
    key: str
    title: str
    evaluator: str
    params: dict
    check_type: str
    severity: str
    version: int | None = None  # registry rules only
    applies_when: dict = field(default_factory=dict)
    basis: str = "product"

    @property
    def from_brief(self) -> bool:
        return self.version is None


@dataclass(frozen=True)
class Segment:
    idx: int
    text: str
    start: float | None = None
    end: float | None = None
    heard: bool = False  # by Cutcheck itself, so it may be misheard


@dataclass
class LiveFacts:
    """What the brand's product page said, or why it could not be read."""

    url: str
    status: str  # ok | not_found | fetch_failed
    selling: Price | None = None
    list_price: Price | None = None
    availability: str | None = None
    fetched_at: str = ""
    note: str = ""


@dataclass
class Observed:
    """Everything known about one cut in one run."""

    platform: str
    deliverable: str
    disclosure: str
    brand: str
    brand_category: str
    creator_virtual: bool
    duration: float
    caption: str
    samples: list[Sample]
    text: dict[str, TextFrame] = field(default_factory=dict)
    labels: dict[str, LabelFrame] = field(default_factory=dict)
    label_missing: set[str] = field(default_factory=set)
    visuals: dict[str, VisualFrame] = field(default_factory=dict)
    contrast: dict[str, float] = field(default_factory=dict)
    segments: list[Segment] = field(default_factory=list)
    silent: bool = False  # listened to, and nobody speaks
    claims: list[ClaimFound] = field(default_factory=list)
    approved: dict[str, list[str]] = field(default_factory=dict)
    claim_links: dict[str, list[dict]] = field(default_factory=dict)
    custom: dict[str, CustomResult] = field(default_factory=dict)
    live: LiveFacts | None = None
    unavailable: dict[str, str] = field(default_factory=dict)  # pass name -> why it did not run

    @property
    def speech_read(self) -> bool:
        return bool(self.segments) or self.silent

    @property
    def misheard(self) -> bool:
        return any(s.heard for s in self.segments)

    @property
    def has_caption(self) -> bool:
        return self.deliverable == "video_with_caption" and bool(self.caption.strip())

    @property
    def ts(self) -> dict[str, float]:
        return {s.label: s.ts for s in self.samples}


@dataclass
class Draft:
    title: str
    observation: str
    why: str
    fix: str
    check_type: str
    severity: str
    start: float | None = None
    end: float | None = None
    text_source: str | None = None
    text_span: tuple[int, int] | None = None
    computation: dict | None = None
    confidence: float | None = None
    frames: list[tuple[str, list[int] | None, str]] = field(default_factory=list)  # frame label, box, text
    observed_key: str = ""
    root: str = ""  # findings with the same root cause are shown once


@dataclass
class Outcome:
    rule: Rule
    outcome: str  # passed | failed | needs_human | not_checked | not_applicable
    note: str
    findings: list[Draft] = field(default_factory=list)
    computation: dict | None = None


def clock(seconds: float) -> str:
    """0:03.1, the way every time is written for people."""
    tenths = round(seconds * 10)
    return f"{tenths // 600}:{tenths % 600 // 10:02d}.{tenths % 10}"


def secs(seconds: float) -> str:
    return f"{seconds:.1f}".rstrip("0").rstrip(".") + " s"


def _quote(text: str, limit: int = 160) -> str:
    text = " ".join(text.split())
    return f'"{text if len(text) <= limit else text[: limit - 1] + "…"}"'


# ---------------------------------------------------------------- disclosure


@dataclass
class ScreenLabel:
    """Where a permitted label was seen, with the frames in doubt kept apart."""

    certain: set[str]
    possible: set[str]
    words: dict[str, LabelMatch]
    boxes: dict[str, list[int]]
    refused: dict[str, LabelMatch]


def screen_label(seen: Observed, params: dict) -> ScreenLabel:
    """Which frames show a label this rule permits. The model copied the wording; the closed list decides."""
    out = ScreenLabel(set(), set(), {}, {}, {})
    for label, frame in seen.labels.items():
        for item in frame.labels:
            hits = [m for m in find_labels(item.text, params) if m.strength == "label"]
            if hits:
                out.certain.add(label)
                out.words[label], out.boxes[label] = hits[0], item.box
            else:
                for m in find_refused(item.text, params)[:1]:
                    out.refused[label] = m
    # The general text pass is a second reader. Where only it saw a label, the frame is in doubt.
    for label, frame in seen.text.items():
        for item in frame.items:
            if item.kind in ("disclosure", "hashtag") and label not in out.certain:
                if any(m.strength == "label" for m in find_labels(item.text, params)):
                    out.possible.add(label)
    out.possible |= out.certain | seen.label_missing
    return out


def caption_labels(seen: Observed, params: dict) -> list[LabelMatch]:
    return find_labels(seen.caption, params) if seen.has_caption else []


def label_params(rule: Rule, rules: Iterable[Rule]) -> dict:
    """The word list a placement or duration rule measures against: its own jurisdiction's label rule."""
    if "labels" in rule.params:
        return rule.params
    family = rule.key.split("_")[0]
    words = [r for r in rules if r.evaluator == "label_word"]
    return next((r for r in words if r.key.split("_")[0] == family), words[0]).params if words else {"labels": []}


class Review:
    def __init__(self, seen: Observed, rules: list[Rule]):
        self.seen = seen
        self.rules = rules
        self.tag = next((r for r in rules if r.evaluator == "platform_tag"), None)
        self.onscreen_demanded = any(r.evaluator == "onscreen_label" for r in rules)

    # -- applicability

    def onscreen_needed(self, rule: Rule) -> tuple[bool, str]:
        if self.onscreen_demanded:
            return True, "The brief asks for an on-screen label."
        if self.tag:
            return False, "The brief accepts the platform's own paid partnership tag as the disclosure."
        if not self.seen.has_caption:
            return True, "There is no caption to carry the disclosure."
        if any(m.strength == "label" for m in caption_labels(self.seen, label_params(rule, self.rules))):
            return False, "The caption carries a permitted label, so the source sets no on-screen time."
        return True, "The caption does not carry a permitted label, so the on-screen label is the only disclosure."

    def applies(self, rule: Rule) -> tuple[str, str] | None:
        """Why a rule is skipped, as (outcome, note), or None if it runs."""
        seen, when = self.seen, rule.applies_when
        if rule.evaluator.startswith(("label_", "caption_", "virtual_", "qualification_")):
            if seen.disclosure == "not_required":
                return "not_applicable", "This campaign is set to need no disclosure."
        if when.get("caption") == "present" and not seen.has_caption:
            return "not_applicable", "There is no caption."
        if when.get("onscreen_label") == "needed":
            needed, reason = self.onscreen_needed(rule)
            if not needed:
                return "not_applicable", reason
        if "brand_category" in when and seen.brand_category not in when["brand_category"]:
            return "not_applicable", "Only for health, nutrition and finance brands."
        if when.get("creator_virtual") and not seen.creator_virtual:
            return "not_applicable", "The creator is a real person."
        if when.get("transcript") == "present" and not seen.segments:
            if seen.silent:
                return "not_applicable", "Nobody speaks in this cut."
            return "not_checked", seen.unavailable.get("speech", "No transcript was supplied, so speech was not checked.")
        if when.get("product_url") == "present" and seen.live is None:
            if "live" in seen.unavailable:
                return "not_checked", seen.unavailable["live"]
            return "not_applicable", "The brief has no product page."
        for name in NEEDS.get(rule.evaluator, ()):
            if name in seen.unavailable:
                return "not_checked", seen.unavailable[name]
        return None

    # -- helpers

    def runs(self, labels: set[str]) -> list[Run]:
        known = {s.label for s in self.seen.samples}
        return find_runs(self.seen.samples, labels & known, self.seen.duration)

    def shots(self, labels: Iterable[str], boxes: dict | None = None, words: dict | None = None, limit: int = 6):
        """Evidence frames, spread over the range: always the first and the last."""
        ordered = sorted(set(labels), key=lambda x: self.seen.ts[x])
        if len(ordered) > limit:
            step = (len(ordered) - 1) / (limit - 1)
            ordered = [ordered[round(i * step)] for i in range(limit)]
        boxes, words = boxes or {}, words or {}
        return [(x, boxes.get(x), getattr(words.get(x), "text", words.get(x)) or "") for x in ordered]

    def screen_hits(self, test: Callable[[str], Any]) -> dict[str, tuple[str, list[int]]]:
        """Frames whose legible text satisfies a test, as {frame: (text, box)}."""
        hits: dict[str, tuple[str, list[int]]] = {}
        for label, frame in self.seen.text.items():
            for item in frame.items:
                if test(item.text):
                    hits[label] = (item.text, item.box)
                    break
        return hits

    def speech_hits(self, test: Callable[[str], Any]) -> list[Segment]:
        return [s for s in self.seen.segments if test(s.text)]

    # -- disclosure rules

    def label_word(self, rule: Rule) -> Outcome:
        seen, params = self.seen, rule.params
        in_caption = caption_labels(seen, params)
        good = next((m for m in in_caption if m.strength == "label"), None)
        screen = screen_label(seen, params)
        permitted = ", ".join(params["labels"])
        if self.tag:
            return Outcome(
                rule,
                "passed",
                "The brief uses the platform's paid partnership tag. It is not visible in the file: check it when posting.",
            )
        if good:
            comp = {"source": "caption", "found": good.text, "label": good.label, "permitted": params["labels"]}
            return Outcome(rule, "passed", f"The caption uses {_quote(good.text)}.", computation=comp)
        refused = find_refused(seen.caption, params) if seen.has_caption else []
        on_screen = next(iter(sorted(screen.certain, key=seen.ts.get)), None)
        if not seen.has_caption:
            if screen.certain:
                word = screen.words[on_screen].text
                comp = {"source": "screen", "found": word, "permitted": params["labels"]}
                return Outcome(rule, "passed", f"The video shows {_quote(word)}.", computation=comp)
            if screen.possible:
                return self._doubtful_label(rule, screen)
        prose = next(iter(in_caption), None)
        if prose:
            return Outcome(
                rule,
                "needs_human",
                f"{_quote(prose.text)} appears only inside a sentence.",
                [
                    Draft(
                        title="Is this a disclosure?",
                        observation=f"The caption uses the word {_quote(prose.text)} inside a sentence, not as a label.",
                        why="A label has to tell an average viewer that this is an advertisement. Inside a sentence it may not.",
                        fix="Start the caption with #ad so the disclosure is clear.",
                        check_type="judgment",
                        severity=rule.severity,
                        text_source="caption",
                        text_span=(prose.start, prose.end),
                        observed_key=f"prose:{fold(prose.text)}",
                        root="label-word",
                    )
                ],
            )
        near = refused[0] if refused else None
        near_frame = next(iter(sorted(screen.refused, key=seen.ts.get)), None)
        comp = {
            "looked_in": ["caption", "screen"] if seen.has_caption else ["screen"],
            "refused_word": near.text if near else (screen.refused[near_frame].text if near_frame else None),
            "permitted": params["labels"],
        }
        draft = Draft(
            title="No permitted disclosure label",
            observation="",
            why=f"The label has to be one of: {permitted}.",
            fix="Start the caption with #ad." if seen.has_caption else "Add #ad on screen from the first second.",
            check_type="deterministic",
            severity=rule.severity,
            computation=comp,
            root="label-word",
        )
        if near:
            draft.title = f"{_quote(near.text)} is not a permitted label"
            draft.observation = f"The caption says {_quote(near.text)} and has no permitted label."
            draft.fix = f"Replace {_quote(near.text)} with #ad and move it to the very start of the caption."
            draft.text_source, draft.text_span = "caption", (near.start, near.end)
            draft.observed_key = f"refused:{fold(near.text)}"
        elif near_frame and not seen.has_caption:
            word = screen.refused[near_frame].text
            draft.title = f"{_quote(word)} is not a permitted label"
            draft.observation = f"The video shows {_quote(word)} and no permitted label."
            draft.fix = f"Replace {_quote(word)} on screen with #ad."
            draft.start, draft.end = self._span(set(screen.refused))
            draft.frames = self.shots(screen.refused, words=screen.refused)
            draft.observed_key = f"refused:{fold(word)}"
        elif seen.has_caption:
            draft.observation = "The caption has no disclosure label."
            draft.text_source = "caption"
            draft.observed_key = "none"
        else:
            draft.observation = f"No disclosure label is legible in any of the {len(seen.samples)} sampled frames."
            draft.start, draft.end = 0.0, seen.duration
            draft.observed_key = "none"
        if seen.has_caption and screen.certain:
            draft.observation += f" The video itself does show {_quote(screen.words[on_screen].text)}."
        return Outcome(rule, "failed", draft.observation, [draft], comp)

    def _doubtful_label(self, rule: Rule, screen: ScreenLabel) -> Outcome:
        doubt = screen.possible - screen.certain
        start, end = self._span(doubt)
        note = "Two readings of the frames disagree about whether a label is there."
        return Outcome(
            rule,
            "needs_human",
            note,
            [
                Draft(
                    title="Is there a label here?",
                    observation=note,
                    why="Cutcheck will not call a label present or missing when its two readings differ.",
                    fix="Check the frames. If there is no clear label, ask for #ad on screen.",
                    check_type="judgment",
                    severity=rule.severity,
                    start=start,
                    end=end,
                    frames=self.shots(doubt),
                    observed_key="doubt",
                    root="label-word",
                )
            ],
        )

    def _span(self, labels: set[str]) -> tuple[float, float]:
        runs = self.runs(labels)
        return (runs[0].start, runs[-1].end) if runs else (0.0, 0.0)

    def caption_placement(self, rule: Rule) -> Outcome:
        found = [m for m in caption_labels(self.seen, label_params(rule, self.rules)) if m.strength == "label"]
        if not found:
            return Outcome(rule, "not_applicable", "The caption has no permitted label to place.")
        first = found[0]
        line, chars = line_of(self.seen.caption, first.start), first.end
        comp = {
            "line": line,
            "ends_at_character": chars,
            "max_line": rule.params["max_line"],
            "max_chars": rule.params["max_chars"],
        }
        if line <= rule.params["max_line"] and chars <= rule.params["max_chars"]:
            return Outcome(rule, "passed", f"{_quote(first.text)} is on line {line}.", computation=comp)
        where = f"on line {line}" if line > rule.params["max_line"] else f"{chars} characters in"
        observation = f'{_quote(first.text)} is {where} of the caption, behind the "more" tap.'
        draft = Draft(
            title="Label is too far down the caption",
            observation=observation,
            why=f"Cutcheck's reading of the source: a label must sit in the first {rule.params['max_line']} lines and the first {rule.params['max_chars']} characters.",
            fix=f"Move {_quote(first.text)} to the very start of the caption.",
            check_type="deterministic",
            severity=rule.severity,
            text_source="caption",
            text_span=(first.start, first.end),
            computation=comp,
            observed_key="placement",
            root="caption-placement",
        )
        return Outcome(rule, "failed", observation, [draft], comp)

    def caption_hashtag_group(self, rule: Rule) -> Outcome:
        found = [m for m in caption_labels(self.seen, label_params(rule, self.rules)) if m.strength == "label"]
        if not found:
            return Outcome(rule, "not_applicable", "The caption has no permitted label to place.")
        before = min(tags_before(self.seen.caption, m.start) for m in found)
        comp = {"tags_before_label": before, "allowed": rule.params["max_tags_before"]}
        if before <= rule.params["max_tags_before"]:
            return Outcome(rule, "passed", "The label is not buried in hashtags.", computation=comp)
        first = found[0]
        observation = f"{_quote(first.text)} comes after {before} other tags in a row."
        draft = Draft(
            title="Label is buried in hashtags",
            observation=observation,
            why="A label inside a group of hashtags or links is easy to miss.",
            fix=f"Move {_quote(first.text)} out of the hashtags, to the start of the caption.",
            check_type="deterministic",
            severity=rule.severity,
            text_source="caption",
            text_span=(first.start, first.end),
            computation=comp,
            observed_key="buried",
            root="caption-placement",
        )
        return Outcome(rule, "failed", observation, [draft], comp)

    def label_duration(self, rule: Rule) -> Outcome:
        seen, params = self.seen, rule.params
        if not rule_covers(params, seen.duration):
            return Outcome(rule, "not_applicable", f"This cut is {secs(seen.duration)} long.")
        screen = screen_label(seen, label_params(rule, self.rules))
        if params["require"] == "brand_sections":
            return self._brand_sections(rule, screen)
        required = required_seconds(params, seen.duration)
        best, widest = longest(self.runs(screen.certain)), longest(self.runs(screen.possible))
        lower = best.lower if best else 0.0
        upper = max((r.upper for r in self.runs(screen.possible)), default=0.0)
        comp = {
            "video_s": round(seen.duration, 2),
            "required_s": round(required, 2),
            "formula": f"{secs(seen.duration)} × 1/3" if params["require"] == "fraction" and abs(params["value"] - 1 / 3) < 1e-9
            else f"{secs(seen.duration)} × {params['value']}" if params["require"] == "fraction" else "fixed minimum",
            "visible_s": round(best.length, 2) if best else 0,
            "at_least_s": round(lower, 2),
            "at_most_s": round(upper, 2),
            "runs": [r.as_dict() for r in self.runs(screen.certain)],
            "frames_sampled": len(seen.samples),
        }  # fmt: skip
        verdict = compare(lower, upper, required)
        needed_because = self.onscreen_needed(rule)[1]
        if verdict == "pass":
            return Outcome(
                rule, "passed", f"The label stays for {secs(best.length)}; {secs(required)} is needed.", computation=comp
            )
        if not widest:
            observation = f"No permitted label appears on screen. A {secs(seen.duration)} video needs one for {secs(required)}."
            draft = Draft(
                title="No label on screen",
                observation=observation,
                why=needed_because,
                fix=f"Add #ad on screen for at least {secs(required)}.",
                check_type="deterministic",
                severity=rule.severity,
                start=0.0,
                end=seen.duration,
                computation=comp,
                observed_key="absent",
                root="label-word",
            )
            return Outcome(rule, "failed", observation, [draft], comp)
        run = best or widest
        word = next((screen.words[x].text for x in run.labels if x in screen.words), "label")
        alternative = "" if self.onscreen_demanded or not seen.has_caption else " Or start the caption with #ad."
        draft = Draft(
            title=f"On-screen label is up for {secs(run.length)}, needs {secs(required)}",
            observation=f"{_quote(word)} is visible from {clock(run.start)} to {clock(run.end)}, about {secs(run.length)}.",
            why=f"A video of {secs(seen.duration)} needs the label for {secs(required)}. {needed_because}",
            fix=f"Keep {_quote(word)} on screen for at least {secs(required)} in one stretch.{alternative}",
            check_type="deterministic",
            severity=rule.severity,
            start=run.start,
            end=run.end,
            computation=comp,
            frames=self.shots(run.labels, screen.boxes, screen.words),
            observed_key="short",
            root="label-duration",
        )
        if verdict == "unclear":
            draft.check_type = "judgment"
            draft.title = "On-screen label time is too close to call"
            draft.observation = (
                f"{_quote(word)} is on screen for between {secs(lower)} and {secs(upper)}; {secs(required)} is needed."
            )
            draft.fix = f"Check it by hand, or ask for a little more time than {secs(required)}.{alternative}"
            draft.observed_key = "unclear"
            return Outcome(rule, "needs_human", draft.observation, [draft], comp)
        return Outcome(rule, "failed", draft.observation, [draft], comp)

    def _brand_sections(self, rule: Rule, screen: ScreenLabel) -> Outcome:
        """Two minutes and over: the label must cover every stretch in which the brand comes up."""
        seen = self.seen
        brand = {x for x, v in seen.visuals.items() if v.brand_visible}
        terms = [seen.brand]
        for s in seen.segments:
            if s.start is not None and any(contains_term(s.text, t) for t in terms):
                brand |= {f.label for f in seen.samples if s.start <= f.ts <= (s.end or s.start)}
        speech = (
            ""
            if seen.silent or any(s.start is not None for s in seen.segments)
            else " Speech was not checked: there is no timed transcript."
        )
        if not brand:
            note = "No section with the brand was found, so the label time could not be worked out." + speech
            return Outcome(rule, "needs_human", note, [Draft(
                title="Where is the brand section?", observation=note, why=rule.title,
                fix="Check by hand that the label stays up whenever the brand comes up.", check_type="judgment",
                severity=rule.severity, start=0.0, end=seen.duration, observed_key="no-section", root="label-duration")])  # fmt: skip
        # Frames sampled only to time the label were not looked at for the brand.
        looked = [s for s in seen.samples if s.label in seen.visuals or s.label in brand]
        sections = find_runs(looked, brand & {s.label for s in looked}, seen.duration)
        bare = {x for x in brand if x not in screen.possible}
        doubt = {x for x in brand if x in screen.possible and x not in screen.certain}
        comp = {
            "video_s": round(seen.duration, 2),
            "sections": [r.as_dict() for r in sections],
            "brand_frames": len(brand),
            "brand_frames_without_label": len(bare),
            "speech_checked": not speech,
        }
        if not bare and not doubt:
            return Outcome(
                rule, "passed", f"The label is up in all {len(brand)} frames with the brand.{speech}", computation=comp
            )
        gaps = find_runs(looked, (bare or doubt) & {s.label for s in looked}, seen.duration)
        spans = ", ".join(f"{clock(r.start)} to {clock(r.end)}" for r in gaps[:4]) + (" and more" if len(gaps) > 4 else "")
        draft = Draft(
            title="Label is missing while the brand is on",
            observation=f"The brand comes up without a label at {spans}.{speech}",
            why="In a video of 2 minutes or longer the label has to stay for every section about the brand.",
            fix=f"Keep #ad on screen whenever the brand or product comes up: {spans}.",
            check_type="deterministic" if bare else "judgment",
            severity=rule.severity,
            start=gaps[0].start,
            end=gaps[-1].end,
            computation=comp,
            frames=self.shots(bare or doubt),
            observed_key="sections",
            root="label-duration",
        )
        return Outcome(rule, "failed" if bare else "needs_human", draft.observation, [draft], comp)

    def label_prominence(self, rule: Rule) -> Outcome:
        seen, params = self.seen, rule.params
        screen = screen_label(seen, label_params(rule, self.rules))
        run = longest(self.runs(screen.certain))
        if not run:
            return Outcome(rule, "not_applicable", "There is no permitted label on screen to look at.")
        heights = [(b[3] - b[1]) / 1000 for x in run.labels if (b := screen.boxes.get(x)) and len(b) == 4 and b[3] > b[1]]
        contrasts = [seen.contrast[x] for x in run.labels if x in seen.contrast]
        height = statistics.median(heights) if heights else None
        contrast = statistics.median(contrasts) if contrasts else None
        weak = []
        if height is not None and height < params["min_height_fraction"]:
            weak.append(f"small, about {height:.1%} of the frame's height")
        if contrast is not None and contrast < params["min_contrast"]:
            weak.append(f"low in contrast, about {contrast:.1f} to 1")
        if params.get("min_visible_s") and run.upper < params["min_visible_s"]:
            weak.append(f"up for only {secs(run.length)}")
        comp = {
            "height_fraction": height and round(height, 4),
            "contrast": contrast and round(contrast, 2),
            "box_from": "model",
        }
        if not weak:
            return Outcome(rule, "passed", "The label looks large and clear enough.", computation=comp)
        word = screen.words[run.labels[0]].text
        draft = Draft(
            title="On-screen label may be easy to miss",
            observation=f"{_quote(word)} looks {' and '.join(weak)}.",
            why="The label has to stand out to an average viewer. Size and contrast here are estimates, so look at the frame.",
            fix=f"Make {_quote(word)} larger, on a plain background with strong contrast.",
            check_type="judgment",
            severity=rule.severity,
            start=run.start,
            end=run.end,
            computation=comp,
            frames=self.shots(run.labels, screen.boxes, screen.words, 3),
            observed_key="weak",
            root="label-prominence",
        )
        return Outcome(rule, "needs_human", draft.observation, [draft], comp)

    def label_visual_presence(self, rule: Rule) -> Outcome:
        screen = screen_label(self.seen, label_params(rule, self.rules))
        comp = {"frames_with_label": len(screen.certain), "frames_sampled": len(self.seen.samples)}
        if screen.certain:
            return Outcome(rule, "passed", "The video itself shows a disclosure.", computation=comp)
        if screen.possible:
            return self._doubtful_label(rule, screen)
        observation = "The video itself never shows a disclosure."
        draft = Draft(
            title="No disclosure in the video itself",
            observation=observation,
            why="When the endorsement is visual, the disclosure has to be in the picture, not only in the caption.",
            fix="Add #ad on screen from the first second, long enough to read.",
            check_type="deterministic",
            severity=rule.severity,
            start=0.0,
            end=self.seen.duration,
            computation=comp,
            observed_key="absent",
            root="label-visual",
        )
        return Outcome(rule, "failed", observation, [draft], comp)

    def label_audible_presence(self, rule: Rule) -> Outcome:
        params = label_params(rule, self.rules)
        said = self.speech_hits(lambda t: find_labels(t, params) or re.search(r"\b(sponsor|paid|partner|gifted)", fold(t)))
        if said:
            return Outcome(rule, "passed", f"The creator says {_quote(said[0].text)}.")
        note = "The transcript has no spoken disclosure."
        return Outcome(rule, "needs_human", note, [Draft(
            title="No spoken disclosure", observation=note,
            why="If the product is recommended in speech, the disclosure should be spoken too.",
            fix="Say near the start that this is a paid partnership.", check_type="judgment", severity=rule.severity,
            text_source="speech", observed_key="absent", root="label-audible")])  # fmt: skip

    def qualification_shown(self, rule: Rule) -> Outcome:
        advice = [c for c in self.seen.claims if c.kind in ("health", "efficacy")]
        if not advice:
            return Outcome(rule, "not_applicable", "The cut makes no health, efficacy or finance claims.")
        upfront = rule.params["upfront_s"]
        shown = [(x, f.qualification) for x, f in self.seen.labels.items() if f.qualification and self.seen.ts[x] <= upfront]
        if shown:
            return Outcome(rule, "passed", f"The video shows {_quote(shown[0][1])} in the first {upfront} seconds.")
        note = (
            f"The cut gives advice ({_quote(advice[0].quote, 80)}) and shows no qualification in the first {upfront} seconds."
        )
        return Outcome(rule, "needs_human", note, [Draft(
            title="Does this need a qualification on screen?", observation=note,
            why="ASCI asks influencers who give technical health or finance advice to be qualified and to show it upfront. "
            "General information does not need it.",
            fix="Show your qualification or registration number at the start, or keep to general information.",
            check_type="judgment", severity=rule.severity, start=0.0, end=min(upfront, self.seen.duration),
            observed_key="none", root="qualification")])  # fmt: skip

    def virtual_influencer(self, rule: Rule) -> Outcome:
        def says(text: str) -> bool:
            return any(contains_term(text, t) for t in rule.params["terms"])

        if says(self.seen.caption) or self.screen_hits(says) or self.speech_hits(says):
            return Outcome(rule, "passed", "The cut says the creator is virtual.")
        note = "Nothing in the cut says that this creator is virtual."
        return Outcome(rule, "needs_human", note, [Draft(
            title="Virtual creator is not disclosed", observation=note, why=rule.title,
            fix='Add "Virtual influencer" on screen at the start.', check_type="judgment", severity=rule.severity,
            start=0.0, end=self.seen.duration, observed_key="none", root="virtual")])  # fmt: skip

    # -- claims and live facts

    def claim_match(self, rule: Rule) -> Outcome:
        seen, relations, sure = self.seen, rule.params["relations"], rule.params["min_confidence"]
        catches_unsure = "no_match" in relations
        # Wording that is ruled out gets its own finding, so it is not raised a second time as a loose claim.
        banned = [t for r in self.rules if r.evaluator == "forbidden_term" for t in r.params["terms"]]
        claims = [c for c in seen.claims if not any(contains_term(c.quote, t) for t in banned)]
        hits = [
            c
            for c in claims
            if (c.confidence >= sure and c.relation in relations)
            or (catches_unsure and c.confidence < sure and c.relation != "no_match")
            or (catches_unsure and c.relation == "no_match")
        ]
        if not seen.claims:
            return Outcome(rule, "passed", "No claims were found.")
        if not hits:
            return Outcome(rule, "passed", f"{len(seen.claims)} claim(s) checked against {len(seen.approved)} approved.")
        if not seen.approved:
            quotes = "; ".join(_quote(c.quote, 80) for c in hits[:4])
            note = f"The campaign has no approved claims, so {len(hits)} claim(s) could not be compared: {quotes}."
            return Outcome(rule, "needs_human", note, [Draft(
                title=f"{len(hits)} claim(s) with nothing to compare against", observation=note, why=rule.title,
                fix="Ask the brand for its approved claims.", check_type="judgment", severity=rule.severity,
                observed_key="no-approved-set", root="claims-none")])  # fmt: skip
        drafts = [self._claim_group(rule, group) for group in _same_claim(hits)]
        return Outcome(rule, "needs_human", f"{len(drafts)} claim(s) need a look.", drafts)

    def _claim_group(self, rule: Rule, group: list[ClaimFound]) -> Draft:
        """The same claim shown on screen and spoken is one finding that names both places."""
        first = min(group, key=lambda c: ("screen", "speech", "caption").index(c.source.partition(":")[0]))
        draft = self._claim_draft(rule, first)
        for other in group:
            if other is first:
                continue
            place, _, ref = other.source.partition(":")
            segment = next((s for s in self.seen.segments if place == "speech" and str(s.idx) == ref), None)
            at = f" at {clock(segment.start)}" if segment and segment.start is not None else ""
            where = {"caption": "in the caption", "speech": f"in speech{at}", "screen": "on screen"}[place]
            draft.observation += f" It is also {where}: {_quote(other.quote)}."
            draft.fix = draft.fix.rstrip(".") + f", {where} too."
        return draft

    def _claim_draft(self, rule: Rule, claim: ClaimFound) -> Draft:
        approved = self.seen.approved.get(claim.approved_id or "", [])
        source, _, ref = claim.source.partition(":")
        where = {"caption": "The caption says", "speech": "The creator says", "screen": "The video shows"}[source]
        stronger = claim.relation == "stronger" and "stronger" in rule.params["relations"]
        closest = f" The closest approved claim is {_quote(approved[0])}." if approved else ""
        draft = Draft(
            title="Claim goes further than the approved wording" if stronger else "Claim is not in the approved set",
            observation=f"{where} {_quote(claim.quote)}.",
            why=f"{claim.reason.rstrip('.')}.{closest} Cutcheck compares wording. It does not judge whether a claim is true.",
            fix=f"Use the approved wording: {_quote(approved[0])}."
            if approved
            else f"Remove {_quote(claim.quote)}, or get it approved.",
            check_type="judgment",
            severity=rule.severity,
            confidence=round(min(max(claim.confidence, 0), 1), 2),
            text_source=source,
            observed_key=fold(" ".join(claim.quote.split())),
            root=f"claim:{fold(claim.quote)}",
        )
        if links := self.seen.claim_links.get(claim.quote):
            draft.computation = {"links": links}
        if source == "caption" and (span := contains_term(self.seen.caption, claim.quote)):
            draft.text_span = span
        elif source == "speech":
            segment = next((s for s in self.seen.segments if str(s.idx) == ref), None)
            if segment:
                draft.start, draft.end = segment.start, segment.end
        elif source == "screen":
            hits = self.screen_hits(lambda t: fold(claim.quote) in fold(" ".join(t.split())))
            if hits:
                run = longest(self.runs(set(hits)))
                draft.start, draft.end = run.start, run.end
                draft.frames = self.shots(run.labels, {k: v[1] for k, v in hits.items()}, {k: v[0] for k, v in hits.items()}, 3)
        return draft

    def screen_prices(self) -> dict[Decimal, tuple[Price, dict[str, tuple[str, list[int]]]]]:
        """Selling prices written on screen, each with the frames that show it."""
        out: dict[Decimal, tuple[Price, dict]] = {}
        for label, frame in self.seen.text.items():
            for item in frame.items:
                for price in find_prices(item.text, bare_numbers=item.kind == "price"):
                    if price.role == "selling":
                        out.setdefault(price.amount, (price, {}))[1][label] = (item.text, item.box)
        return out

    def _price_outcome(self, rule: Rule, wanted: Price, wanted_from: str, also_ok: list[Price], comp: dict) -> Outcome:
        shown = self.screen_prices()
        in_caption = [p for p in find_prices(self.seen.caption) if p.role == "selling"] if self.seen.has_caption else []
        if not shown and not in_caption:
            return Outcome(rule, "not_applicable", "No price is shown.")
        tolerance = rule.params.get("tolerance", 0)

        def fine(p: Price) -> bool:
            return any(same_price(p, ok, tolerance) for ok in [wanted, *also_ok])

        drafts = []
        for price, frames in shown.values():
            if fine(price):
                continue
            runs = self.runs(set(frames))
            drafts.append(
                Draft(
                    title=f"Price is {money(price)} on screen, {money(wanted)} {wanted_from}",
                    observation=f"The video shows {_quote(price.raw)} from {clock(runs[0].start)} to {clock(runs[-1].end)}.",
                    why=f"The price {wanted_from} is {money(wanted)}.",
                    fix=f"Change the price on screen from {price.raw} to {money(wanted)}.",
                    check_type="deterministic",
                    severity=rule.severity,
                    start=runs[0].start,
                    end=runs[-1].end,
                    computation={**comp, "on_screen": price.raw, "on_screen_value": str(price.amount)},
                    frames=self.shots(frames, {k: v[1] for k, v in frames.items()}, {k: v[0] for k, v in frames.items()}, 3),
                    observed_key=f"price:{price.amount}",
                    root=f"price:{price.amount}",
                )
            )
        for price in in_caption:
            if not fine(price) and price.amount not in shown:
                span = self.seen.caption.find(price.raw)
                drafts.append(
                    Draft(
                        title=f"Price is {money(price)} in the caption, {money(wanted)} {wanted_from}",
                        observation=f"The caption says {_quote(price.raw)}.",
                        why=f"The price {wanted_from} is {money(wanted)}.",
                        fix=f"Change the price in the caption from {price.raw} to {money(wanted)}.",
                        check_type="deterministic",
                        severity=rule.severity,
                        text_source="caption",
                        text_span=(span, span + len(price.raw)) if span >= 0 else None,
                        computation={**comp, "in_caption": price.raw, "in_caption_value": str(price.amount)},
                        observed_key=f"price:{price.amount}",
                        root=f"price:{price.amount}",
                    )
                )
        if drafts:
            return Outcome(rule, "failed", drafts[0].observation, drafts, comp)
        return Outcome(rule, "passed", f"The price shown matches {money(wanted)} {wanted_from}.", computation=comp)

    def live_price(self, rule: Rule) -> Outcome:
        live = self.seen.live
        if live.status != "ok" or live.selling is None:
            # A price we could not read is never a finding.
            return Outcome(rule, "not_checked", live.note or "The live price could not be read.")
        comp = {
            "live": live.selling.raw,
            "live_value": str(live.selling.amount),
            "url": live.url,
            "fetched_at": live.fetched_at,
        }
        return self._price_outcome(rule, live.selling, "on the live page", [], comp)

    def live_availability(self, rule: Rule) -> Outcome:
        live = self.seen.live
        if live.status != "ok":
            return Outcome(rule, "not_checked", live.note or "The product page could not be read.")
        quote = live.availability or ""
        if not any(contains_term(quote, t) for t in rule.params["terms"]):
            return Outcome(rule, "passed", "The product page does not say it is unavailable.")
        note = f"The product page says {_quote(quote)}."
        return Outcome(rule, "needs_human", note, [Draft(
            title="Product may be unavailable", observation=note, why="Checked on the brand's page during this review.",
            fix="Check with the brand before posting.", check_type="judgment", severity=rule.severity,
            computation={"url": live.url, "fetched_at": live.fetched_at}, observed_key="unavailable", root="availability")])  # fmt: skip

    # -- brief rules

    def required_mention(self, rule: Rule) -> Outcome:
        kind, values = rule.params.get("type", "phrase"), [rule.params["value"], *rule.params.get("alternatives", [])]
        where = rule.params.get("where", "anywhere")
        one = {"handle": contains_handle, "hashtag": _has_hashtag, "link": contains_link, "offer_code": contains_code}.get(
            kind, contains_term
        )

        def test(text: str) -> bool:
            return any(one(text, v) for v in values)

        places = {"caption": ["caption"], "screen": ["screen"], "speech": ["speech"], "end_card": ["end_card"]}.get(
            where, ["caption", "screen", "speech"]
        )
        captioned = self.seen.deliverable == "video_with_caption"
        if not captioned:
            places = [p for p in places if p != "caption"]
        if not places:
            return Outcome(rule, "not_applicable", "Posts in this campaign have no caption to put it in.")
        looked, unread = [], []
        for place in places:
            if place == "caption":
                if self.seen.has_caption and test(self.seen.caption):
                    return Outcome(rule, "passed", f"{values[0]} is in the caption.")
                looked.append("the caption")
            elif place == "speech":
                if hits := self.speech_hits(test):
                    return Outcome(rule, "passed", f"The creator says it: {_quote(hits[0].text, 80)}.")
                (looked if self.seen.speech_read else unread).append("speech")
            elif "text" in self.seen.unavailable:
                unread.append("on-screen text")
            else:
                hits = self.screen_hits(test)
                if place == "end_card":
                    hits = {k: v for k, v in hits.items() if self.seen.ts[k] >= self.seen.duration - END_CARD_S}
                if hits:
                    first = min(self.seen.ts[k] for k in hits)
                    return Outcome(rule, "passed", f"{values[0]} is on screen at {clock(first)}.")
                looked.append("the end card" if place == "end_card" else "on-screen text")
        if not looked:
            return Outcome(rule, "not_checked", f"{' and '.join(unread).capitalize()} could not be read.")
        place_names = {"caption": "in the caption", "screen": "on screen", "speech": "in speech", "end_card": "on the end card"}
        there = place_names.get(where, "anywhere in the cut")
        comp = {"looking_for": values, "type": kind, "looked_in": looked, "not_read": unread}
        observation = f"{values[0]} is not {there}." + (f" {unread[0].capitalize()} was not checked." if unread else "")
        maybe_misheard = "speech" in looked and self.seen.misheard
        if maybe_misheard:
            observation += MISHEARD
        end_card = where == "end_card"
        tail = [s.label for s in self.seen.samples if s.ts >= self.seen.duration - END_CARD_S]
        draft = Draft(
            title=f"{values[0]} is missing",
            observation=observation,
            why=f"The brief asks for it: {rule.title}.",
            fix=f"Add {values[0]} {FIX_PLACES.get(where, 'to the caption' if captioned else 'on screen')}.",
            check_type="judgment" if unread or maybe_misheard else "deterministic",
            severity=rule.severity,
            text_source="caption" if where == "caption" else None,
            start=self.seen.duration - END_CARD_S if end_card else None,
            end=self.seen.duration if end_card else None,
            computation=comp,
            frames=self.shots(tail, limit=2) if end_card else [],
            observed_key="missing",
            root=rule.key,
        )
        return Outcome(rule, "needs_human" if unread else "failed", observation, [draft], comp)

    offer = required_mention

    def forbidden_term(self, rule: Rule) -> Outcome:
        drafts = []
        for term in rule.params["terms"]:
            spots, draft_parts = [], {}
            if self.seen.has_caption and (span := contains_term(self.seen.caption, term)):
                spots.append("in the caption")
                draft_parts |= {"text_source": "caption", "text_span": span}
            if hits := self.screen_hits(lambda t, term=term: contains_term(t, term)):
                runs = self.runs(set(hits))
                spots.append(f"on screen at {clock(runs[0].start)}")
                draft_parts |= {"start": runs[0].start, "end": runs[-1].end}
                draft_parts["frames"] = self.shots(
                    hits, {k: v[1] for k, v in hits.items()}, {k: v[0] for k, v in hits.items()}, 3
                )
            if said := self.speech_hits(lambda t, term=term: contains_term(t, term)):
                at = f" at {clock(said[0].start)}" if said[0].start is not None else ""
                spots.append(f"in speech{at}")
                draft_parts.setdefault("start", said[0].start)
                draft_parts.setdefault("end", said[0].end)
            if spots:
                only_heard = len(spots) == 1 and bool(said) and all(s.heard for s in said)
                comp = None if only_heard else {"term": term, "found": spots}
                drafts.append(Draft(
                    title=f"{_quote(term)} must not be used", observation=f"{_quote(term)} appears {', '.join(spots)}.{MISHEARD if only_heard else ''}",
                    why=f"The brief rules it out: {rule.title}.", fix=f"Remove {_quote(term)}.",
                    check_type="judgment" if only_heard else "deterministic",
                    severity=rule.severity, computation=comp, observed_key=f"term:{fold(term)}", root=f"term:{fold(term)}",
                    **draft_parts))  # fmt: skip
        if drafts:
            sure = any(d.check_type == "deterministic" for d in drafts)
            return Outcome(rule, "failed" if sure else "needs_human", drafts[0].observation, drafts)
        unread = [
            n
            for n, gone in (("speech", not self.seen.speech_read), ("on-screen text", "text" in self.seen.unavailable))
            if gone
        ]
        if unread:
            return Outcome(
                rule, "not_checked" if len(unread) == 2 else "passed", f"Not found. Not checked: {' and '.join(unread)}."
            )
        return Outcome(rule, "passed", "Not found in the caption, on screen or in speech.")

    def required_visual(self, rule: Rule) -> Outcome:
        if "visuals" in self.seen.unavailable:
            return Outcome(rule, "not_checked", self.seen.unavailable["visuals"])
        looked = [s for s in self.seen.samples if s.label in self.seen.visuals]
        frames = {x for x, v in self.seen.visuals.items() if rule.key in v.seen}
        runs = find_runs(looked, frames, self.seen.duration)
        needed = float(rule.params.get("min_seconds") or 0)
        lower, upper = sum(r.lower for r in runs), sum(r.upper for r in runs)
        about = sum(r.length for r in runs)
        comp = {"needed_s": needed, "about_s": round(about, 1), "at_least_s": round(lower, 1), "at_most_s": round(upper, 1),
                "runs": [r.as_dict() for r in runs]}  # fmt: skip
        what = rule.params["what"]
        if frames and compare(lower, upper, needed) != "fail" and (needed == 0 or about + 1e-6 >= needed):
            return Outcome(rule, "passed", f"Seen for about {secs(about)}." if needed else "Seen.", computation=comp)
        seen_for = f"for about {secs(about)}; the brief asks for {secs(needed)}" if frames else "in none of the sampled frames"
        draft = Draft(
            title=f"Not enough of this on screen: {what}" if frames else f"Not seen on screen: {what}",
            observation=f"{what[:1].upper()}{what[1:]} was seen {seen_for}.",
            why=f"The brief asks for it: {rule.title}. Recognising it is a judgment, so have a look.",
            fix=f"Show {what}" + (f" for at least {secs(needed)}." if needed else "."),
            check_type="judgment",
            severity=rule.severity,
            start=runs[0].start if runs else None,
            end=runs[-1].end if runs else None,
            computation=comp,
            frames=self.shots(frames, limit=3),
            observed_key="short" if frames else "absent",
            root=rule.key,
        )
        return Outcome(rule, "needs_human", draft.observation, [draft], comp)

    def price(self, rule: Rule) -> Outcome:
        wanted = one_price(rule.params["selling"])
        if wanted is None:
            return Outcome(rule, "not_checked", f"The brief's price ({rule.params['selling']}) could not be read as one price.")
        if "text" in self.seen.unavailable:
            return Outcome(rule, "not_checked", self.seen.unavailable["text"])
        listed = one_price(rule.params.get("list") or "")
        also = [listed] if listed else []
        return self._price_outcome(rule, wanted, "in the brief", also, {"brief": wanted.raw, "brief_value": str(wanted.amount)})

    def duration(self, rule: Rule) -> Outcome:
        low, high, length = rule.params.get("min_s"), rule.params.get("max_s"), self.seen.duration
        comp = {"video_s": round(length, 2), "min_s": low, "max_s": high}
        # Half a second of slack: nobody means to reject 60.04 s.
        if (low is None or length >= low - 0.5) and (high is None or length <= high + 0.5):
            return Outcome(rule, "passed", f"The cut is {secs(length)} long.", computation=comp)
        short = low is not None and length < low
        bound = low if short else high
        draft = Draft(
            title=f"Cut is {'shorter' if short else 'longer'} than the brief allows",
            observation=f"The cut is {secs(length)} long.",
            why=f"The brief asks for {f'at least {secs(low)}' if short else f'at most {secs(high)}'}.",
            fix=f"Bring the cut to {'at least' if short else 'at most'} {secs(bound)}.",
            check_type="deterministic",
            severity=rule.severity,
            start=0.0,
            end=length,
            computation=comp,
            observed_key="short" if short else "long",
            root=rule.key,
        )
        return Outcome(rule, "failed", draft.observation, [draft], comp)

    def onscreen_label(self, rule: Rule) -> Outcome:
        params = label_params(rule, self.rules)
        screen = screen_label(self.seen, params)
        if screen.certain:
            first = min(self.seen.ts[x] for x in screen.certain)
            return Outcome(rule, "passed", f"A label is on screen from {clock(first)}.")
        if screen.possible:
            return self._doubtful_label(rule, screen)
        draft = Draft(
            title="No label on screen", observation="No permitted label appears on screen.",
            why="The brief asks for an on-screen label.", fix="Add #ad on screen from the first second.",
            check_type="deterministic", severity=rule.severity, start=0.0, end=self.seen.duration,
            computation={"frames_sampled": len(self.seen.samples), "frames_with_label": 0},
            observed_key="absent", root="label-word",
        )  # fmt: skip
        return Outcome(rule, "failed", draft.observation, [draft], draft.computation)

    def platform_tag(self, rule: Rule) -> Outcome:
        return Outcome(
            rule, "passed", "The tag is added when posting and is not visible in the file. Check it at posting time."
        )

    def claim(self, rule: Rule) -> Outcome:
        return Outcome(rule, "not_applicable", "Approved claim. Used to compare what the cut says.")

    def custom(self, rule: Rule) -> Outcome:
        got = self.seen.custom.get(rule.key)
        if got is None:
            return Outcome(rule, "not_checked", self.seen.unavailable.get("custom", "The model gave no answer for this one."))
        if got.result == "met":
            return Outcome(rule, "passed", got.reason)
        quote = f" {_quote(got.quote)}." if got.quote else ""
        source = (got.source or "").split(":")[0]
        unsure = got.result == "cannot_tell"
        draft = Draft(
            title=f"Check by hand: {rule.title}" if unsure else f"May break the brief: {rule.title}",
            observation=f"{got.reason.rstrip('.')}.{quote}",
            why="A requirement written in the brief. Reading it is a judgment.",
            fix=rule.params["text"],
            check_type="judgment",
            severity="note" if unsure else rule.severity,
            confidence=None if unsure else round(min(max(got.confidence, 0), 1), 2),
            text_source=source if source in ("caption", "speech", "screen") else None,
            observed_key=got.result,
            root=rule.key,
        )
        return Outcome(rule, "needs_human", draft.observation, [draft])

    # -- the whole list

    def run(self) -> list[Outcome]:
        outcomes = []
        for rule in self.rules:
            skipped = self.applies(rule)
            outcome = Outcome(rule, *skipped) if skipped else getattr(self, rule.evaluator)(rule)
            if self.seen.disclosure == "unclear" and rule.evaluator.startswith(("label_", "caption_")):
                outcome = _soften(outcome)
            outcomes.append(outcome)
        return merge_same_cause(outcomes)


NEEDS = {
    "label_word": ("labels",),
    "label_duration": ("labels",),
    "label_prominence": ("labels",),
    "label_visual_presence": ("labels",),
    "onscreen_label": ("labels",),
    "qualification_shown": ("labels", "claims"),
    "claim_match": ("claims",),
    "live_price": ("text",),
    "virtual_influencer": ("text",),
}
EVALUATORS = frozenset(
    "label_word caption_placement caption_hashtag_group label_duration label_prominence label_visual_presence "
    "label_audible_presence qualification_shown virtual_influencer claim_match live_price live_availability "
    "required_mention offer forbidden_term required_visual price duration onscreen_label platform_tag claim custom".split()
)


def _same_claim(claims: list[ClaimFound]) -> list[list[ClaimFound]]:
    """Group claims where one quote contains another."""
    groups: list[list[ClaimFound]] = []
    for claim in sorted(claims, key=lambda c: -len(c.quote)):
        words = fold(" ".join(claim.quote.split()))
        home = next((g for g in groups if words in fold(" ".join(g[0].quote.split()))), None)
        if home:
            home.append(claim)
        else:
            groups.append([claim])
    return groups


def _has_hashtag(text: str, tag: str) -> bool:
    wanted = fold(tag).lstrip("#")
    return any(fold(m) == wanted for m in re.findall(r"#([^\s#@.,!?;:)]+)", text))


def _soften(outcome: Outcome) -> Outcome:
    """The campaign has not settled whether a disclosure is owed, so nothing here may read as a breach."""
    if not outcome.findings:
        return outcome
    note = "It is not yet clear whether this campaign needs a disclosure. "
    drafts = [replace(d, check_type="judgment", why=note + d.why) for d in outcome.findings]
    return replace(outcome, outcome="needs_human", findings=drafts)


RANK = {"blocker": 0, "fix": 1, "note": 2}


def merge_same_cause(outcomes: list[Outcome]) -> list[Outcome]:
    """One cause, one finding. The first rule to raise it keeps it and names the others."""
    first: dict[str, tuple[Rule, Draft]] = {}
    for outcome in outcomes:
        kept = []
        for draft in outcome.findings:
            earlier = first.get(draft.root)
            if draft.root and earlier and earlier[0] is not outcome.rule:
                rule, kept_draft = earlier
                kept_draft.why += f" Also covers: {outcome.rule.title} ({outcome.rule.key})."
                if RANK[draft.severity] < RANK[kept_draft.severity]:
                    kept_draft.severity = draft.severity
                outcome.note += f" Reported under {rule.key}."
            else:
                first.setdefault(draft.root, (outcome.rule, draft))
                kept.append(draft)
        outcome.findings = kept
    return outcomes


def evaluate(seen: Observed, rules: list[Rule]) -> list[Outcome]:
    return Review(seen, rules).run()
