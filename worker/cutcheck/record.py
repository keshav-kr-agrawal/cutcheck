"""The verdict record: what was checked, what was found, who decided what, and under which rule versions."""

from __future__ import annotations

import io
import re
from functools import lru_cache
from pathlib import Path
from xml.sax.saxutils import escape

from PIL import Image as Picture
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import HRFlowable, Image, KeepTogether, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

from .db import Row, one, rows, tx
from .evaluators import clock
from .storage import storage

INK, MUTED, LINE = colors.HexColor("#17211F"), colors.HexColor("#5B6663"), colors.HexColor("#D5DBD8")
VERDICTS = {
    "cleared_by_review": "Cleared by review",
    "changes_requested": "Changes requested",
    "needs_legal": "Needs legal",
}
STATES = {
    "open": "Not decided",
    "accepted": "Accepted, fix requested",
    "overridden": "Overridden",
    "not_applicable": "Not applicable",
}
OUTCOMES = {"passed": "Passed", "failed": "Failed", "needs_human": "Needs a person", "not_checked": "Not checked", "not_applicable": "Did not apply"}  # fmt: skip
FONT_DIRS = [Path("/usr/share/fonts/truetype/noto"), Path("/usr/share/fonts/truetype/dejavu"), Path("/usr/share/fonts/noto")]


@lru_cache
def fonts() -> dict[str, str]:
    """Noto where it is installed. Names are looked up so a missing font degrades to one that exists."""

    def register(name: str, *files: str) -> str | None:
        for file in files:
            for folder in FONT_DIRS:
                if (folder / file).exists():
                    pdfmetrics.registerFont(TTFont(name, str(folder / file), shapable=True))
                    return name
        return None

    body = register("Body", "NotoSans-Regular.ttf", "DejaVuSans.ttf") or "Helvetica"
    bold = register("BodyBold", "NotoSans-Bold.ttf", "DejaVuSans-Bold.ttf") or "Helvetica-Bold"
    return {"body": body, "bold": bold, "hindi": register("Hindi", "NotoSansDevanagari-Regular.ttf") or body}


def rich(text: str) -> str:
    """Escaped text, with Devanagari runs set in a font that has the letters and emoji the fonts lack removed."""
    text = escape("".join(c for c in str(text) if ord(c) < 0x1F000 and ord(c) not in (0xFE0F, 0x200D)))
    return re.sub(r"[\u0900-\u097F][\u0900-\u097F\s]*", lambda m: f'<font name="{fonts()["hindi"]}">{m.group(0)}</font>', text)


def styles() -> dict[str, ParagraphStyle]:
    f = fonts()
    base = ParagraphStyle("body", fontName=f["body"], fontSize=9, leading=13, textColor=INK, shaping=1)
    return {
        "body": base,
        "muted": ParagraphStyle("muted", base, textColor=MUTED, fontSize=8, leading=11),
        "title": ParagraphStyle("title", base, fontName=f["bold"], fontSize=18, leading=23),
        "h2": ParagraphStyle("h2", base, fontName=f["bold"], fontSize=12, leading=16, spaceBefore=12, spaceAfter=5),
        "strong": ParagraphStyle("strong", base, fontName=f["bold"], fontSize=9.5, leading=13),
    }


def load(cut_id: str) -> dict:
    with tx() as conn:
        cut = one(
            conn,
            "select cut.*, c.name as campaign, c.team_id, c.platform, c.jurisdictions, b.name as brand, cr.name as creator, t.name as team "
            "from cut join campaign c on c.id = cut.campaign_id join brand b on b.id = c.brand_id "
            "join creator cr on cr.id = cut.creator_id join team t on t.id = c.team_id where cut.id = %s",
            cut_id,
        )
        if not cut:
            raise LookupError("no such cut")
        verdict = one(
            conn,
            "select v.*, u.name from cut_verdict v join app_user u on u.id = v.user_id where cut_id = %s order by v.created_at desc limit 1",
            cut_id,
        )
        run = one(
            conn,
            "select r.*, bv.version as brief_version from review_run r join brief_version bv on bv.id = r.brief_version_id "
            "where r.cut_id = %s and (%s::uuid is null or r.id = %s) and r.status in ('done', 'partial') order by r.created_at desc limit 1",
            cut_id,
            verdict and verdict["review_run_id"],
            verdict and verdict["review_run_id"],
        )
        if not run:
            raise LookupError("this cut has no finished review")
        findings = rows(
            conn,
            "select f.*, re.version as rule_version, re.source_url, re.basis, d.reason, d.created_at as decided_at, u.name as decided_by "
            "from finding f left join rule_registry_entry re on re.id = f.rule_entry_id "
            "left join lateral (select * from finding_decision where finding_id = f.id order by created_at desc limit 1) d on true "
            "left join app_user u on u.id = d.user_id where f.review_run_id = %s "
            "order by f.severity, (f.check_type = 'judgment'), f.start_s nulls first",
            run["id"],
        )
    return {"cut": cut, "verdict": verdict, "run": run, "findings": findings}


def _frame(finding: Row, width: float) -> Image | None:
    for shot in finding["evidence"][:1]:
        with tx() as conn:
            frame = one(conn, "select storage_key from frame_sample where id = %s", shot["frameId"])
        if frame:
            try:
                data = storage().read(frame["storage_key"])
            except Exception:
                return None
            with Picture.open(io.BytesIO(data)) as p:
                w, h = p.size
            height = width * h / w
            if height > 46 * mm:
                width, height = 46 * mm * w / h, 46 * mm
            return Image(io.BytesIO(data), width, height)
    return None


def _measured(computation: dict | None) -> str:
    if not computation:
        return ""
    plain = {k: v for k, v in computation.items() if not isinstance(v, (list, dict)) and v is not None}
    return "; ".join(f"{k.replace('_', ' ')}: {v}" for k, v in plain.items())


def build_pdf(cut_id: str) -> bytes:
    data = load(cut_id)
    cut, verdict, run, findings = data["cut"], data["verdict"], data["run"], data["findings"]
    s = styles()
    width = A4[0] - 36 * mm
    p = lambda text, style="body": Paragraph(rich(text), s[style])  # noqa: E731
    stamp = lambda t: t.strftime("%d %b %Y, %H:%M UTC")  # noqa: E731

    story = [
        p(f"{cut['campaign']}: {cut['creator']}, version {cut['version']}", "title"),
        p(f"{cut['brand']}. Reviewed by {cut['team']}.", "muted"),
        Spacer(0, 8),
    ]
    if verdict:
        note = f" {verdict['note']}" if verdict["note"] else ""
        story += [
            p(f"Verdict: {VERDICTS[verdict['kind']]}", "h2"),
            p(f"By {verdict['name']} on {stamp(verdict['created_at'])}.{note}"),
        ]
    else:
        story += [p("Verdict: none yet", "h2"), p("No one has given a verdict on this review.")]
    facts = [
        ("File", f"{cut['file_name']}, {cut['duration_s'] or 0:.1f} s, SHA-256 {(cut['content_hash'] or '')[:16]}…"),
        ("Platform and market", f"{cut['platform'].replace('_', ' ')}, {', '.join(cut['jurisdictions'])}"),
        ("Caption reviewed", run["caption_snapshot"] or "None"),
        ("Brief", f"Version {run['brief_version']}"),
        (
            "Review",
            f"{stamp(run['finished_at'])}, model {run['model_id'] or 'not used'}, {run['observations'].get('frames', 0)} frames",
        ),
    ]
    table = Table([[p(k, "muted"), p(v)] for k, v in facts], colWidths=[34 * mm, width - 34 * mm])
    table.setStyle(
        TableStyle(
            [
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("LINEBELOW", (0, 0), (-1, -1), 0.4, LINE),
                ("LEFTPADDING", (0, 0), (0, -1), 0),
            ]
        )
    )
    story += [Spacer(0, 8), table, p(f"What was found ({len(findings)})", "h2")]
    if not findings:
        story.append(p("Nothing was found by the checks listed below."))
    for f in findings:
        when = (
            f"{clock(f['start_s'])} to {clock(f['end_s'])}"
            if f["start_s"] is not None and f["end_s"] is not None
            else (f["text_source"] or "whole cut")
        )
        kind = "Measured" if f["check_type"] == "deterministic" else "Judgment"
        rule = f["rule_key"] + (f" v{f['rule_version']}" if f["rule_version"] else f", brief v{run['brief_version']}")
        decided = STATES[f["state"]]
        if f["decided_by"]:
            decided += f" by {f['decided_by']} on {stamp(f['decided_at'])}" + (f": {f['reason']}" if f["reason"] else "")
        text = [p(f["title"], "strong"), p(f"{when}. {kind}. Rule {rule}.", "muted"), p(f["observation"]), p(f["why"], "muted")]
        if measured := _measured(f["computation"]):
            text.append(p(f"Measured: {measured}", "muted"))
        text += [p(f"Fix: {f['fix']}"), p(f"Decision: {decided}")]
        picture = _frame(f, 28 * mm)
        block = Table([[text, picture or ""]], colWidths=[width - 32 * mm, 32 * mm])
        block.setStyle(
            TableStyle(
                [("VALIGN", (0, 0), (-1, -1), "TOP"), ("LEFTPADDING", (0, 0), (0, -1), 0), ("ALIGN", (1, 0), (1, 0), "RIGHT")]
            )
        )
        story.append(KeepTogether([block, HRFlowable(width="100%", color=LINE, thickness=0.4), Spacer(0, 4)]))

    story.append(p(f"What was checked ({len(run['checks'])})", "h2"))
    lines = [[p("Rule", "muted"), p("Result", "muted"), p("Detail", "muted")]]
    for c in run["checks"]:
        version = f" v{c['ruleVersion']}" if c.get("ruleVersion") else ""
        lines.append([p(f"{c['title']} ({c['key']}{version})"), p(OUTCOMES[c["outcome"]]), p(c["note"])])
    checks = Table(lines, colWidths=[62 * mm, 26 * mm, width - 88 * mm], repeatRows=1)
    checks.setStyle(
        TableStyle(
            [
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("LINEBELOW", (0, 0), (-1, -1), 0.4, LINE),
                ("LEFTPADDING", (0, 0), (0, -1), 0),
            ]
        )
    )
    story += [
        checks,
        Spacer(0, 10),
        p(
            "This record shows a first-pass review and a person's decision on it. It is not legal advice and does not say that the "
            "video complies with any law or code. Whether a claim is true was not checked.",
            "muted",
        ),
    ]

    out = io.BytesIO()

    def footer(canvas, doc):
        canvas.setFont(fonts()["body"], 7.5)
        canvas.setFillColor(MUTED)
        canvas.drawString(18 * mm, 10 * mm, f"Cutcheck review record {str(run['id'])[:8]}")
        canvas.drawRightString(A4[0] - 18 * mm, 10 * mm, f"Page {doc.page}")

    SimpleDocTemplate(
        out, pagesize=A4, leftMargin=18 * mm, rightMargin=18 * mm, topMargin=16 * mm, bottomMargin=18 * mm,
        title=f"Review record: {cut['campaign']}, {cut['creator']} v{cut['version']}", author=cut["team"],
    ).build(story, onFirstPage=footer, onLaterPages=footer)  # fmt: skip
    return out.getvalue()
