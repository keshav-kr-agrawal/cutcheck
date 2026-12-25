"""Edge cases of the rules, on plain data."""

import json
from pathlib import Path

import pytest

from cutcheck.evaluators import EVALUATORS, LiveFacts, Observed, Review, Rule, evaluate
from cutcheck.passes import ClaimFound, Item, Label, LabelFrame, TextFrame, VisualFrame
from cutcheck.prices import one_price
from cutcheck.timing import Sample

REGISTRY = [
    Rule(
        id=r["code"], key=r["code"], title=r["title"], evaluator=r["evaluator"], params=r["params"], check_type=r["check_type"],
        severity=r["severity"], version=1, applies_when=r["applies_when"], basis=r["basis"],
    )
    for r in json.loads((Path(__file__).parents[2] / "rules" / "registry.json").read_text())["rules"]
]  # fmt: skip
ASCI = [r for r in REGISTRY if r.key.startswith("ASCI")]
OTHER = [r for r in REGISTRY if r.key.startswith(("CLAIM", "LIVE"))]


def seen(duration=60.0, step=0.5, caption="", label=None, label_text="#ad", **more) -> Observed:
    """A cut sampled every `step` seconds, with a label between two times."""
    samples = [Sample(f"F{i:04d}", i * step) for i in range(int(duration / step) + 1) if i * step <= duration]
    start, end = label or (1, 0)
    shown = {s.label for s in samples if start <= s.ts < end}
    labels = {
        s.label: LabelFrame(
            frame_id=s.label,
            labels=[Label(text=label_text, box=[50, 100, 200, 140])] if s.label in shown else [],
            qualification=None,
        )
        for s in samples
    }
    base = dict(
        platform="instagram_reel", deliverable="video_with_caption" if caption else "video_without_caption", disclosure="required",
        brand="Acme Glow", brand_category="general", creator_virtual=False, duration=duration, caption=caption, samples=samples,
        labels=labels, text={s.label: TextFrame(frame_id=s.label, items=[]) for s in samples},
    )  # fmt: skip
    return Observed(**(base | more))


def result(observed, rules, key):
    return next(o for o in evaluate(observed, rules) if o.rule.key == key)


@pytest.mark.parametrize(
    "duration,label,code,expected",
    [
        (15, (0, 4), "LE_15S", "passed"),
        (15, (0, 2), "LE_15S", "failed"),
        (15.5, (0, 4), "LT_2M", "failed"),  # past 15 s the rule is a third, not three seconds
        (60, (0, 21), "LT_2M", "passed"),
        (60, (0, 19), "LT_2M", "failed"),
        (119.5, (0, 41), "LT_2M", "passed"),
    ],
)
def test_duration_thresholds(duration, label, code, expected):
    outcome = result(seen(duration, label=label), ASCI, f"ASCI_DISCLOSURE_DURATION_{code}")
    assert outcome.outcome == expected


def test_a_time_inside_the_margin_is_handed_to_a_person():
    outcome = result(seen(60, step=1.5, label=(0, 20.2)), ASCI, "ASCI_DISCLOSURE_DURATION_LT_2M")
    assert outcome.outcome == "needs_human" and outcome.findings[0].check_type == "judgment"


def test_two_short_appearances_do_not_add_up():
    a = seen(30, label=(0, 6))
    late = {s.label for s in a.samples if 20 <= s.ts < 26}
    for x in late:
        a.labels[x].labels.append(Label(text="#ad", box=[0, 0, 100, 50]))
    assert result(a, ASCI, "ASCI_DISCLOSURE_DURATION_LT_2M").outcome == "failed"


def test_a_good_caption_settles_the_disclosure():
    out = {o.rule.key: o for o in evaluate(seen(60, caption="#ad glow"), ASCI)}
    assert out["ASCI_DISCLOSURE_LABEL_WORD"].outcome == "passed"
    assert out["ASCI_DISCLOSURE_DURATION_LT_2M"].outcome == "not_applicable"
    assert not any(o.findings for o in out.values())


def test_no_label_anywhere_is_one_finding():
    found = [d for o in evaluate(seen(60, caption="Loved it"), ASCI) for d in o.findings]
    assert len(found) == 1 and "ASCI_DISCLOSURE_DURATION_LT_2M" in found[0].why


def test_two_markets_with_the_same_problem_is_one_finding():
    rules = [r for r in REGISTRY if r.evaluator == "label_word"]
    found = [d for o in evaluate(seen(60, caption="Loved this collab"), rules) for d in o.findings]
    assert len(found) == 1


def test_label_word_below_the_fold():
    outcome = result(seen(60, caption="Glow\nglow\nglow\n#ad"), ASCI, "ASCI_DISCLOSURE_PLACEMENT")
    assert outcome.outcome == "failed" and outcome.computation["line"] == 4


def test_on_screen_collab_is_refused_when_there_is_no_caption():
    outcome = result(seen(20, label=(0, 20), label_text="#collab"), ASCI, "ASCI_DISCLOSURE_LABEL_WORD")
    assert outcome.outcome == "failed" and '"#collab"' in outcome.findings[0].title


def test_readings_that_disagree_become_a_question():
    a = seen(20)
    for s in a.samples[:20]:
        a.text[s.label].items.append(Item(text="#ad", kind="disclosure", box=[0, 0, 100, 50]))
    outcome = result(a, ASCI, "ASCI_DISCLOSURE_LABEL_WORD")
    assert outcome.outcome == "needs_human" and outcome.findings[0].check_type == "judgment"


def test_two_minutes_and_over_follows_the_brand_sections():
    a = seen(150, step=2, label=(10, 40))
    a.visuals = {s.label: VisualFrame(frame_id=s.label, brand_visible=10 <= s.ts < 40, seen=[]) for s in a.samples}
    key = "ASCI_DISCLOSURE_DURATION_GE_2M"
    assert result(a, ASCI, key).outcome == "passed"
    for s in a.samples:
        a.visuals[s.label].brand_visible |= 100 <= s.ts < 110
    outcome = result(a, ASCI, key)
    assert outcome.outcome == "failed" and 98 <= outcome.findings[0].start <= 100


def test_an_unsettled_obligation_is_never_stated_as_a_breach():
    for outcome in evaluate(seen(60, caption="Loved this collab", disclosure="unclear"), ASCI):
        assert all(d.check_type == "judgment" for d in outcome.findings)
    assert not any(o.findings for o in evaluate(seen(60, disclosure="not_required"), ASCI))


def test_platform_tag_counts_only_when_the_brief_says_so():
    tag = Rule("t", "BRIEF_TAG", "Tag", "platform_tag", {}, "deterministic", "note")
    assert not any(o.findings for o in evaluate(seen(60, caption="Glow"), [*ASCI, tag]))


def claim(relation, confidence, quote="Clinically proven"):
    return ClaimFound(
        quote=quote, source="caption:0", kind="efficacy", approved_id="A", relation=relation, confidence=confidence, reason="x"
    )


@pytest.mark.parametrize(
    "relation,confidence,key",
    [
        ("stronger", 0.9, "CLAIM_DRIFT"),
        ("stronger", 0.4, "CLAIM_UNVERIFIED"),
        ("same", 0.4, "CLAIM_UNVERIFIED"),
        ("different", 0.9, "CLAIM_UNVERIFIED"),
        ("same", 0.9, None),
        ("weaker", 0.9, None),
    ],
)
def test_each_claim_lands_in_at_most_one_rule(relation, confidence, key):
    a = seen(60, caption="Clinically proven", claims=[claim(relation, confidence)], approved={"A": ["Helps"]})
    raised = [o.rule.key for o in evaluate(a, OTHER) if o.findings]
    assert raised == ([key] if key else [])


def test_wording_legal_ruled_out_is_raised_once():
    ban = Rule(id="b", key="BAN", title="Ban", evaluator="forbidden_term", params={"terms": ["clinically proven"], "reason": "Legal"},
               check_type="deterministic", severity="blocker")  # fmt: skip
    a = seen(60, caption="Clinically proven", claims=[claim("stronger", 0.9)], approved={"A": ["Helps"]})
    assert [o.rule.key for o in evaluate(a, [*OTHER, ban]) if o.findings] == ["BAN"]


def test_no_approved_set_is_one_question_and_not_ten():
    a = seen(60, caption="x", claims=[claim("no_match", 0.9, f"Claim {i}") for i in range(10)])
    assert sum(len(o.findings) for o in evaluate(a, OTHER)) == 1


def priced(*texts, live="₹1,199", caption="Glow", **more):
    a = seen(60, caption=caption, **more)
    for s in a.samples[-10:]:
        a.text[s.label].items += [Item(text=t, kind="price", box=[0, 0, 10, 10]) for t in texts]
    selling = one_price(live) if live else None
    a.live = LiveFacts("https://acme.example", "ok" if selling else "not_found", selling, note="No clear price.")
    return a


@pytest.mark.parametrize(
    "texts,live,expected",
    [
        (["₹1,199"], "Rs. 1199", "passed"),
        (["MRP ₹1,999", "₹1,199"], "₹1,199", "passed"),
        (["MRP ₹1,999, now ₹1,199"], "₹1,199", "passed"),
        (["₹1,299"], "₹1,199", "failed"),
        (["Flat ₹200 off"], "₹1,199", "not_applicable"),
        ([], "₹1,199", "not_applicable"),
        (["₹1,299"], None, "not_checked"),  # a missing live price must not become a finding
    ],
)
def test_live_price(texts, live, expected):
    outcome = result(priced(*texts, live=live), OTHER, "LIVE_PRICE_MISMATCH")
    assert outcome.outcome == expected and bool(outcome.findings) == (expected == "failed")


def test_the_same_wrong_price_is_reported_once():
    brief = Rule("b", "BRIEF_PRICE", "Price", "price", {"selling": "₹1,199"}, "deterministic", "fix")
    found = [d for o in evaluate(priced("₹1,299"), [*OTHER, brief]) for d in o.findings]
    assert len(found) == 1 and "BRIEF_PRICE" in found[0].why


def test_the_live_price_moved_after_the_brief_was_written():
    brief = Rule("b", "BRIEF_PRICE", "Price", "price", {"selling": "₹1,199"}, "deterministic", "fix")
    out = {o.rule.key: o.outcome for o in evaluate(priced("₹1,199", live="₹999"), [*OTHER, brief])}
    assert out["LIVE_PRICE_MISMATCH"] == "failed" and out["BRIEF_PRICE"] == "passed"


def test_every_evaluator_named_in_the_registry_exists():
    assert {r.evaluator for r in REGISTRY} <= EVALUATORS
    assert all(callable(getattr(Review, name)) for name in EVALUATORS)


def test_a_missing_transcript_is_said_and_not_guessed():
    rule = Rule(
        "m",
        "M",
        "Offer",
        "required_mention",
        {"type": "phrase", "value": "20% off", "where": "anywhere"},
        "deterministic",
        "fix",
    )
    outcome = result(seen(60, caption="#ad"), [rule], "M")
    assert outcome.outcome == "needs_human" and "Speech was not checked" in outcome.findings[0].observation


def test_forbidden_terms_match_whole_words():
    rule = Rule("f", "F", "No cure", "forbidden_term", {"terms": ["cure"]}, "deterministic", "blocker")
    assert not result(seen(60, caption="So secure and manicured"), [rule], "F").findings
    assert result(seen(60, caption="It can CURE acne"), [rule], "F").findings


def test_a_post_without_a_caption_is_not_asked_for_things_in_the_caption():
    def mention(where):
        return Rule(id="m", key="M", title="M", evaluator="required_mention", check_type="deterministic", severity="fix",
                    params={"type": "handle", "value": "@acme.glow", "where": where})  # fmt: skip

    a = seen(60)
    assert result(a, [mention("caption")], "M").outcome == "not_applicable"
    anywhere = result(a, [mention("anywhere")], "M")
    assert anywhere.outcome != "passed" and anywhere.findings[0].fix == "Add @acme.glow on screen."
    captioned = seen(60, deliverable="video_with_caption")  # a caption is due and was not supplied
    assert result(captioned, [mention("caption")], "M").findings
