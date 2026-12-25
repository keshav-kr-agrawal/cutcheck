"""Score the configured model on cuts whose right answers are known.

    NEBIUS_API_KEY=... .venv/bin/python evals/run.py            # every case
    .venv/bin/python evals/run.py clean --repeat 3              # one case, three times
    .venv/bin/python evals/run.py --write                       # and record the result in docs/accuracy.md

Uses the test database (TEST_DATABASE_URL), never the app's own.
"""

from __future__ import annotations

import argparse
import os
import sys
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from pathlib import Path

ROOT = Path(__file__).parents[2]
sys.path[:0] = [str(ROOT / "worker"), str(ROOT / "worker" / "tests"), str(ROOT / "demo"), str(Path(__file__).parent)]
os.environ |= {
    "DATABASE_URL": os.environ.get("TEST_DATABASE_URL", "postgres://cutcheck:cutcheck@localhost/cutcheck_test"),
    "STORAGE_DRIVER": "local",
    "STORAGE_DIR": tempfile.mkdtemp(prefix="cutcheck-eval-"),
    "TAVILY_API_KEY": "",
}

from cases import CASES, Case  # noqa: E402
from make_demo_cut import render  # noqa: E402
from story import BRIEF  # noqa: E402
from stub_token_factory import brief as right_brief  # noqa: E402
from world import World  # noqa: E402

from cutcheck import passes  # noqa: E402
from cutcheck.brief import BriefAnswer, read_brief, to_fields  # noqa: E402
from cutcheck.config import settings  # noqa: E402
from cutcheck.db import one, rows, tx  # noqa: E402
from cutcheck.model import Model  # noqa: E402
from cutcheck.review import run_review  # noqa: E402

REAL = "api.tokenfactory.nebius.com" in settings.nebius_base_url


def review(case: Case, video: Path, fields: list[dict]) -> dict:
    world = World(**case.campaign)
    world.brief(fields)
    cut = world.cut(case.story, video)
    with tx() as c:
        run_id = one(
            c, "insert into review_run (cut_id, brief_version_id, caption_snapshot) select id, %s, caption from cut where id = %s returning id",
            world.brief_id, cut,
        )["id"]  # fmt: skip
    started = time.monotonic()
    run_review(run_id)
    seconds = time.monotonic() - started
    with tx() as c:
        run = one(c, "select * from review_run where id = %s", run_id)
        found = rows(c, "select * from finding where review_run_id = %s order by start_s nulls first", run_id)
    return score(case, run, found) | {"seconds": seconds}


def score(case: Case, run: dict, found: list[dict]) -> dict:
    # A note is information, not something a reviewer has to act on, so it cannot be a false alarm.
    raised = {f["rule_key"]: f["title"] for f in found if f["severity"] != "note"}
    missed = [" or ".join(sorted(want)) for want in case.expected if not want & raised.keys()]
    allowed = frozenset().union(*case.expected)
    extra = [f"{key}: {title}" for key, title in raised.items() if key not in allowed]
    shown = [i for i in case.story.items if i.kind == "disclosure"]
    seen = run["observations"]["labelRuns"]
    edges = None
    if shown and seen:
        edges = max(abs(seen[0]["start_s"] - shown[0].start), abs(seen[-1]["end_s"] - shown[-1].end))
    label_right = bool(shown) == bool(seen) and len(seen) <= 1
    return {
        "name": case.story.name, "about": case.about, "wanted": len(case.expected), "missed": missed, "extra": extra,
        "label_right": label_right, "edges": edges, "usage": run["usage"], "cost": run["cost_usd"] or 0.0, "status": run["status"],
        "unavailable": run["observations"]["unavailable"], "contract": run["observations"]["contract"],
    }  # fmt: skip


def score_brief(right: list[dict]) -> dict:
    model = Model()
    got = {f["key"] for f in to_fields(read_brief(model, BRIEF), BRIEF)}
    want = {f["key"] for f in right}
    return {"wanted": len(want), "missed": sorted(want - got), "extra": sorted(got - want), "cost": model.usage.cost_usd}


def report(results: list[dict], brief: dict) -> str:
    wanted = sum(r["wanted"] for r in results)
    missed = sum(len(r["missed"]) for r in results)
    extra = sum(len(r["extra"]) for r in results)
    edges = [r["edges"] for r in results if r["edges"] is not None]
    lines = [
        f"- Problems found: **{wanted - missed} of {wanted}**",
        f"- False findings: **{extra}** over {len(results)} reviews",
        f"- Label timing: at most **{max(edges):.2f} s** off at either edge" if edges else "- Label timing: no label was read",
        f"- Brief fields read: **{brief['wanted'] - len(brief['missed'])} of {brief['wanted']}**, {len(brief['extra'])} not asked for",
        f"- Cost of a review: **${sum(r['cost'] for r in results) / len(results):.3f}** on average, at the listed prices",
        "",
        "| Cut | Found | False | Label | Calls | Images | Tokens in | Cached | Tokens out | Cost | Time |",
        "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    ]
    for r in results:
        u = r["usage"]
        lines.append(
            f"| {r['name']} | {r['wanted'] - len(r['missed'])} of {r['wanted']} | {len(r['extra'])} | {'right' if r['label_right'] else 'WRONG'} "
            f"| {u['calls']} | {u['images']} | {u['input_tokens']:,} | {u['cached_tokens']:,} | {u['output_tokens']:,} "
            f"| ${r['cost']:.3f} | {r['seconds']:.0f} s |"
        )
    trouble = [f"- {r['name']}: missed {m}" for r in results for m in r["missed"]]
    trouble += [f"- {r['name']}: false finding, {e}" for r in results for e in r["extra"]]
    trouble += [f"- {r['name']}: {k} pass failed, {v}" for r in results for k, v in r["unavailable"].items() if k != "live"]
    trouble += [f"- {r['name']}: frame ids broken, {r['contract']}" for r in results if any(r["contract"].values())]
    trouble += [f"- brief: missed {k}" for k in brief["missed"]] + [f"- brief: not asked for, {k}" for k in brief["extra"]]
    return "\n".join(
        [*lines, "", "What went wrong:" if trouble else "Nothing went wrong.", *([""] if trouble else []), *trouble]
    )


def main() -> None:
    names = [c.story.name for c in CASES]
    ask = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ask.add_argument("case", nargs="*", help=f"any of: {', '.join(names)}")
    ask.add_argument("--repeat", type=int, default=1)
    ask.add_argument("--write", action="store_true", help="record the result in docs/accuracy.md")
    args = ask.parse_args()
    if unknown := set(args.case) - set(names):
        ask.error(f"no such case: {', '.join(unknown)}")
    if args.write and not REAL:
        ask.error("--write is only for the real model. This run points somewhere else.")
    if not settings.nebius_api_key:
        ask.error("NEBIUS_API_KEY is not set.")
    chosen = [c for c in CASES if not args.case or c.story.name in args.case]

    out = Path(tempfile.mkdtemp(prefix="cutcheck-cuts-"))
    fields = to_fields(BriefAnswer.model_validate(right_brief()), BRIEF)
    with ThreadPoolExecutor(3) as pool:
        list(pool.map(lambda c: render(c.story, out / f"{c.story.name}.mp4", "ultrafast"), chosen))
        brief = pool.submit(score_brief, fields)
        results = list(pool.map(lambda c: review(c, out / f"{c.story.name}.mp4", fields), chosen * args.repeat))
    text = report(results, brief.result())
    print(
        f"{settings.model_id} at {settings.nebius_base_url}\n{'' if REAL else 'NOT THE REAL MODEL: a stand-in answered.'}\n\n{text}"
    )
    if args.write:
        page = ROOT / "docs" / "accuracy.md"
        head = page.read_text().split("## Results")[0]
        page.write_text(
            f"{head}## Results\n\n{datetime.now(UTC):%d %B %Y}, `{settings.model_id}`, prompts {passes.PROMPT_VERSION}.\n\n{text}\n"
        )
    if any(r["missed"] or r["extra"] for r in results):
        sys.exit(1)


if __name__ == "__main__":
    main()
