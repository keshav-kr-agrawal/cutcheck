"""Frame ids in, seconds out.

The model is never asked for a time. It says which numbered frames contain a
thing; this module turns those frame ids into time ranges. A sampled video can
only bound a duration, so every measurement carries a lower and an upper bound:

    lower  the thing was seen at both ends of this span
    upper  the thing was absent just outside this span

A rule passes when the lower bound meets it, fails when even the upper bound
does not, and is otherwise too close to call until more frames are sampled.
Between two neighbouring frames that both show the thing, it is taken to have
stayed: that is the one assumption, and the sampling interval bounds it.
"""

from __future__ import annotations

from collections.abc import Collection, Sequence
from dataclasses import dataclass
from typing import Literal

Verdict = Literal["pass", "fail", "unclear"]
EPSILON = 1e-6


@dataclass(frozen=True, slots=True)
class Sample:
    label: str
    ts: float


@dataclass(frozen=True, slots=True)
class Run:
    """One unbroken stretch of sampled frames that all contain the thing."""

    labels: tuple[str, ...]
    first_seen: float
    last_seen: float
    absent_before: float
    absent_after: float

    @property
    def lower(self) -> float:
        return self.last_seen - self.first_seen

    @property
    def upper(self) -> float:
        return self.absent_after - self.absent_before

    @property
    def start(self) -> float:
        return (self.absent_before + self.first_seen) / 2

    @property
    def end(self) -> float:
        return (self.last_seen + self.absent_after) / 2

    @property
    def length(self) -> float:
        return self.end - self.start

    def as_dict(self) -> dict:
        return {
            "start_s": round(self.start, 2),
            "end_s": round(self.end, 2),
            "length_s": round(self.length, 2),
            "at_least_s": round(self.lower, 2),
            "at_most_s": round(self.upper, 2),
            "frames": list(self.labels),
        }


def find_runs(samples: Sequence[Sample], visible: Collection[str], duration: float) -> list[Run]:
    """Group the frames that contain the thing into unbroken runs."""
    ordered = sorted(samples, key=lambda s: s.ts)
    unknown = set(visible) - {s.label for s in ordered}
    if unknown:
        raise ValueError(f"frame ids that were never sampled: {sorted(unknown)}")
    runs: list[Run] = []
    i = 0
    while i < len(ordered):
        if ordered[i].label not in visible:
            i += 1
            continue
        j = i
        while j + 1 < len(ordered) and ordered[j + 1].label in visible:
            j += 1
        before = ordered[i - 1].ts if i > 0 else 0.0
        after = ordered[j + 1].ts if j + 1 < len(ordered) else max(duration, ordered[j].ts)
        runs.append(
            Run(tuple(s.label for s in ordered[i : j + 1]), ordered[i].ts, ordered[j].ts, min(before, ordered[i].ts), after)
        )
        i = j + 1
    return runs


def longest(runs: Sequence[Run]) -> Run | None:
    return max(runs, key=lambda r: r.length, default=None)


def compare(lower: float, upper: float, required: float) -> Verdict:
    if lower + EPSILON >= required:
        return "pass"
    if upper + EPSILON < required:
        return "fail"
    return "unclear"


def required_seconds(params: dict, duration: float) -> float:
    """The label time a duration rule asks of a video of this length."""
    if params["require"] == "seconds":
        return float(params["value"])
    if params["require"] == "fraction":
        return float(params["value"]) * duration
    raise ValueError(f"{params['require']!r} is not a fixed amount of time")


def rule_covers(params: dict, duration: float) -> bool:
    """Whether a duration rule is the one for a video of this length."""
    over, up_to = params.get("over_s") or 0, params.get("up_to_s")
    above = duration >= over if params.get("over_inclusive") else duration > over
    if up_to is None:
        return above
    return above and (duration <= up_to if params.get("up_to_inclusive") else duration < up_to)


def edges_to_refine(
    samples: Sequence[Sample], runs: Sequence[Run], duration: float, tolerance: float, limit: int = 8
) -> list[tuple[float, float]]:
    """The gaps in which the thing appeared or went, widest runs first."""
    gaps: list[tuple[float, float]] = []
    first, last = min(s.ts for s in samples), max(s.ts for s in samples)
    for run in sorted(runs, key=lambda r: -r.upper):
        for a, b, is_edge in (
            (run.absent_before, run.first_seen, run.first_seen > first),
            (run.last_seen, run.absent_after, run.last_seen < last),
        ):
            if is_edge and b - a > tolerance and (a, b) not in gaps:
                gaps.append((a, b))
    return gaps[:limit]


def split_gap(a: float, b: float, parts: int) -> list[float]:
    """`parts` evenly spaced times strictly inside a gap."""
    step = (b - a) / (parts + 1)
    return [a + step * k for k in range(1, parts + 1)]
