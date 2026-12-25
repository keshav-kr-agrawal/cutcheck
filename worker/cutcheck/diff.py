"""What changed since the last look, anchored on findings and not on frames.

The same rule at roughly the same place is the same finding. A re-cut moves
things and a model words things differently each time, so this is approximate
and the interface says so.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from difflib import SequenceMatcher

NEAR_S = 3.0


@dataclass(frozen=True)
class Seen:
    """A finding as the diff needs it."""

    id: str
    rule_key: str
    observed_key: str
    start: float | None
    end: float | None


def _alike(a: Seen, b: Seen) -> float:
    """0 when these cannot be the same finding, higher the more they look alike."""
    if a.rule_key != b.rule_key:
        return 0
    if a.observed_key == b.observed_key:
        return 3
    if a.rule_key.startswith("CLAIM_"):
        ratio = SequenceMatcher(None, a.observed_key, b.observed_key).ratio()
        return ratio if ratio >= 0.6 else 0
    if ":" in a.observed_key and ":" in b.observed_key and a.observed_key.startswith("term:"):
        return 0  # two different forbidden words are two findings
    if a.start is None or b.start is None:
        return 1 if a.start is b.start else 0.5
    gap = max(a.start - (b.end or b.start), b.start - (a.end or a.start), 0)
    return 2 - gap / NEAR_S if gap <= NEAR_S else 0


def match(new: list[Seen], old: list[Seen]) -> dict[str, Seen]:
    """Pair each new finding with at most one old one, best pairs first."""
    pairs = sorted(((_alike(n, o), n, o) for n in new for o in old), key=lambda p: -p[0])
    used: set[str] = set()
    out: dict[str, Seen] = {}
    for score, n, o in pairs:
        if score > 0 and n.id not in out and o.id not in used:
            out[n.id] = o
            used.add(o.id)
    return out


@dataclass
class Diff:
    change: dict[str, str] = field(default_factory=dict)  # new finding id -> first | new | still_there | came_back
    previous: dict[str, str] = field(default_factory=dict)  # new finding id -> old finding id
    fixed: list[str] = field(default_factory=list)  # old finding ids
    not_rechecked: list[str] = field(default_factory=list)


def compare_runs(new: list[Seen], last: list[Seen] | None, earlier: list[list[Seen]], not_checked: set[str]) -> Diff:
    """`last` is the previous run, or None on a first review; `earlier` are the runs before it, newest first."""
    out = Diff()
    if last is None:
        out.change = {n.id: "first" for n in new}
        return out
    paired = match(new, last)
    for n in new:
        if n.id in paired:
            out.change[n.id], out.previous[n.id] = "still_there", paired[n.id].id
            continue
        out.change[n.id] = "new"
        for run in earlier:
            if back := match([n], run):
                out.change[n.id], out.previous[n.id] = "came_back", back[n.id].id
                break
    kept = {o.id for o in paired.values()}
    for old in last:
        if old.id not in kept:
            (out.not_rechecked if old.rule_key in not_checked else out.fixed).append(old.id)
    return out
