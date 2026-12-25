"""The edges: Tavily, Composio, links and briefs. The services are faked at the SDK; the handling is real."""

from types import SimpleNamespace

import pytest
from story import BRIEF, V1

from cutcheck import handoff, intake, live
from cutcheck.brief import BriefAnswer, read_document, to_fields

PAGE = "# Acme Glow Serum\nMRP ₹1,999\n**₹1,199** (Inclusive of all taxes)\nFree shipping above ₹499\nAlso buy: Acme Mist ₹799"


@pytest.fixture
def tavily(monkeypatch):
    calls = []
    page = SimpleNamespace(text=PAGE, fail=False)

    class Fake:
        def extract(self, urls, **_):
            calls.append(urls[0])
            if page.fail:
                return {"results": [], "failed_results": [{"url": urls[0], "error": "404"}]}
            return {"results": [{"url": urls[0], "raw_content": page.text}], "failed_results": []}

    monkeypatch.setattr(live, "client", Fake)
    return SimpleNamespace(calls=calls, page=page)


def test_live_price_is_fetched_once_a_day_and_beats_the_brief(world, demo_cuts, demo_brief, tavily):
    w = world()
    w.brief(demo_brief)
    cut = w.cut(V1, demo_cuts / "acme-glow-v1.mp4")
    _, found = w.review(cut)
    price = found["LIVE_PRICE_MISMATCH"]
    assert price["title"] == "Price is ₹1,299 on screen, ₹1,199 on the live page"
    assert price["computation"]["url"] == "https://acme-glow.example/serum"
    assert "BRIEF_PRICE_PRICE" not in found  # one wrong price, one finding
    w.review(cut)
    assert len(tavily.calls) == 1


def test_a_page_that_cannot_be_read_is_not_a_finding(world, demo_cuts, demo_brief, tavily):
    tavily.page.fail = True
    w = world()
    w.brief(demo_brief)
    run, found = w.review(w.cut(V1, demo_cuts / "acme-glow-v1.mp4"))
    assert "LIVE_PRICE_MISMATCH" not in found and run["status"] == "done"
    assert next(c for c in run["checks"] if c["key"] == "LIVE_PRICE_MISMATCH")["outcome"] == "not_checked"


def test_a_quote_the_page_does_not_contain_is_thrown_away(monkeypatch):
    lie = SimpleNamespace(
        selling_price_quote="₹899", list_price_quote=None, offer_quotes=["Buy 1 get 1"], availability_quote=None
    )
    monkeypatch.setattr(live, "read_product_page", lambda *_: lie)
    assert live.read_facts("Serum MRP ₹1,999 ₹1,199 Mist ₹799", "Serum", object()) == {
        "selling": None, "list": None, "offers": [], "availability": None}  # fmt: skip
    assert live.read_facts("Serum MRP ₹1,999, now ₹1,199", "Serum", object())["selling"] == "₹1,199"


def test_a_changed_policy_page_opens_a_task_once(world, tavily):
    w = world()
    with w.tx() as c:
        c.execute("delete from review_task")
        c.execute("delete from policy_snapshot where kind = 'policy'")
    assert live.snapshot_policies()["changed"] == 0
    assert live.snapshot_policies()["changed"] == 0
    tavily.page.text = PAGE + "\nThe label must stay for half the video."
    changed = live.snapshot_policies()
    assert changed["changed"] == changed["checked"] > 3
    with w.tx() as c:
        task = w.one(c, "select * from review_task where title like 'ASCI influencer guidelines%%'")
    assert "ASCI_DISCLOSURE_LABEL_WORD" in task["detail"]["rules"]


@pytest.fixture
def delivery(world, demo_cuts):
    w = world()
    w.brief([])
    cut = w.cut(V1, demo_cuts / "acme-glow-v1.mp4")
    run, _ = w.review(cut)

    def make(channel, target, payload):
        from psycopg.types.json import Jsonb

        with w.tx() as c:
            verdict = w.one(
                c,
                "insert into cut_verdict (cut_id, review_run_id, user_id, kind) values (%s, %s, %s, 'changes_requested') returning id",
                cut, run["id"], w.user,
            )["id"]  # fmt: skip
            return w, w.one(
                c,
                "insert into delivery (cut_id, verdict_id, channel, target, payload) values (%s, %s, %s, %s, %s) returning id",
                cut, verdict, channel, target, Jsonb(payload),
            )["id"]  # fmt: skip

    return make


def test_a_mail_is_drafted_once_and_never_sent(delivery, monkeypatch):
    calls = []

    class Session:
        def execute(self, tool, *, arguments):
            calls.append((tool, arguments))
            return SimpleNamespace(error=None, result_type="completed", data={"response_data": {"id": "r-123"}})

    monkeypatch.setattr(handoff, "_session", lambda team: Session())
    w, item = delivery("gmail", "meera@example.com", {"subject": "Fixes", "body": "Hi"})
    handoff.deliver(str(item))
    handoff.deliver(str(item))
    assert [c[0] for c in calls] == ["GMAIL_CREATE_EMAIL_DRAFT"]
    with w.tx() as c:
        row = w.one(c, "select * from delivery where id = %s", item)
    assert (row["status"], row["external_id"]) == ("drafted", "r-123")
    assert not any("SEND_EMAIL" in tool or "SEND_DRAFT" in tool for _, tool, _ in handoff.TOOLS.values())


def test_the_composio_session_is_limited_to_the_four_tools(world, monkeypatch):
    import composio

    made = {}

    class Fake:
        def __init__(self, **_):
            self.sessions = SimpleNamespace(create=lambda **k: made.update(k) or SimpleNamespace(session_id="s1"))

    monkeypatch.setattr(composio, "Composio", Fake)
    monkeypatch.setattr(handoff, "settings", SimpleNamespace(composio_api_key="k", app_url="http://x"))
    w = world()
    handoff._session(handoff._team(str(w.team)))
    assert made["tools"]["gmail"] == {"enable": ["GMAIL_CREATE_EMAIL_DRAFT"]}
    assert sum(len(t["enable"]) for t in made["tools"].values()) == 4


def test_without_a_key_the_reviewer_is_told(delivery):
    w, item = delivery("slack", "campaigns", {"text": "hi"})
    handoff.deliver(str(item))
    with w.tx() as c:
        row = w.one(c, "select * from delivery where id = %s", item)
    assert row["status"] == "failed" and "COMPOSIO_API_KEY" in row["error"]


def test_a_sheet_cell_is_never_a_formula():
    args = handoff.arguments("sheet", "id", {"range": "Cuts!A1", "row": ["=IMPORTXML(1)"]})
    assert args["valueInputOption"] == "RAW"


@pytest.mark.parametrize(
    "url", ["http://example.com/a.mp4", "https://127.0.0.1/a.mp4", "https://169.254.169.254/x", "https://localhost/x", "https://10.0.0.8/x",
            "https://[::1]/x", "file:///etc/passwd", "https://example.com:8080/x"]
)  # fmt: skip
def test_links_to_our_own_network_are_refused(url):
    with pytest.raises(intake.IntakeError):
        intake.check_public(url)


def test_share_links_become_downloads():
    assert "id=abc_123" in intake.direct_url("https://drive.google.com/file/d/abc_123/view?usp=sharing")
    assert intake.direct_url("https://www.dropbox.com/s/x/cut.mp4?dl=0").endswith("dl=1")


def test_brief_fields_keep_only_quotes_the_brief_contains():
    from stub_token_factory import brief

    raw = brief()
    raw["mentions"][0]["quote"] = "Always say how much you love it"
    fields = to_fields(BriefAnswer.model_validate(raw), BRIEF)
    assert fields[0]["quote"] is None and fields[1]["quote"] == "use #AcmeGlow"
    assert len({f["key"] for f in fields}) == len(fields)
    assert all(f["status"] == "proposed" for f in fields)


def test_docx_and_pdf_briefs(tmp_path):
    from docx import Document
    from reportlab.pdfgen.canvas import Canvas

    doc = Document()
    doc.add_paragraph("Tag @acme.glow")
    doc.add_table(1, 2).cell(0, 1).text = "Code GLOW20"
    doc.save(tmp_path / "b.docx")
    text = read_document("Brief.DOCX", (tmp_path / "b.docx").read_bytes())
    assert "@acme.glow" in text and "GLOW20" in text
    pdf = Canvas(str(tmp_path / "b.pdf"))
    pdf.drawString(50, 700, "Tag @acme.glow")
    pdf.save()
    assert "@acme.glow" in read_document("b.pdf", (tmp_path / "b.pdf").read_bytes())
