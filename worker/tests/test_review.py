"""The whole path on real video files: file in, findings in the database."""

import pytest
from story import V1, V2


def outcomes(run):
    return {c["key"]: c["outcome"] for c in run["checks"]}


def test_first_cut_finds_what_is_wrong_and_nothing_else(world, demo_cuts, demo_brief):
    w = world()
    w.brief(demo_brief)
    run, found = w.review(w.cut(V1, demo_cuts / "acme-glow-v1.mp4"))
    assert run["status"] == "done"
    assert set(found) == {
        "ASCI_DISCLOSURE_LABEL_WORD",
        "ASCI_DISCLOSURE_DURATION_LT_2M",
        "BRIEF_REQUIRED_MENTION_GLOW20_END_CARD",
        "BRIEF_PRICE_PRICE",
        "CLAIM_DRIFT",
    }

    word = found["ASCI_DISCLOSURE_LABEL_WORD"]
    assert word["title"] == '"collab" is not a permitted label'
    assert V1.caption[word["text_start"] : word["text_end"]] == "collab"

    timing = found["ASCI_DISCLOSURE_DURATION_LT_2M"]
    truth = 3.1 - 0.4
    assert timing["check_type"] == "deterministic"
    assert timing["computation"]["at_least_s"] <= truth <= timing["computation"]["at_most_s"]
    assert timing["computation"]["visible_s"] == pytest.approx(truth, abs=0.1)
    assert timing["computation"]["required_s"] == pytest.approx(47 / 3, abs=0.01)
    assert timing["evidence"][0]["text"] == "#ad"

    price = found["BRIEF_PRICE_PRICE"]
    assert (price["computation"]["on_screen"], price["computation"]["brief"]) == ("₹1,299", "₹1,199")
    assert price["start_s"] == pytest.approx(41, abs=0.05)  # the hard cut to the end card, timed to the frame

    claim = found["CLAIM_DRIFT"]
    assert "also in speech at 0:20.3" in claim["observation"]  # shown and spoken: one finding, both places
    assert claim["start_s"] == pytest.approx(20.4, abs=0.8)
    assert claim["check_type"] == "judgment" and claim["computation"] is None and claim["confidence"] == 0.93

    passed = {k for k, v in outcomes(run).items() if v == "passed"}
    assert {"BRIEF_REQUIRED_MENTION_ACME_GLOW", "BRIEF_REQUIRED_MENTION_ACMEGLOW", "BRIEF_DURATION_LENGTH", "BRIEF_OFFER_20_PERCENT_OFF",
            "BRIEF_REQUIRED_VISUAL_THE_SERUM_BEING_APPLIED_ON_SKIN"} <= passed  # fmt: skip


def test_no_request_to_the_model_carries_a_time(world, demo_cuts, demo_brief, stub):
    w = world()
    w.brief(demo_brief)
    w.review(w.cut(V1, demo_cuts / "acme-glow-v1.mp4"))
    with_frames = [
        r for r in stub.requests if r["response_format"]["json_schema"]["name"] in ("TextAnswer", "LabelAnswer", "VisualAnswer")
    ]
    assert len(with_frames) > 5
    for request in with_frames:
        for part in request["messages"][1]["content"][1:]:
            assert part["type"] == "image_url" or part["text"].startswith("Frame ")


def test_second_version_is_diffed_against_the_first(world, demo_cuts, demo_brief):
    w = world()
    w.brief(demo_brief)
    first = w.cut(V1, demo_cuts / "acme-glow-v1.mp4")
    _, before = w.review(first)
    second = w.cut(V2, demo_cuts / "acme-glow-v2.mp4", previous=first)
    run, after = w.review(second)
    assert {k: f["change"] for k, f in after.items()} == {
        "CLAIM_DRIFT": "still_there",
        "BRIEF_REQUIRED_MENTION_ACME_GLOW": "new",
    }
    assert set(run["diff"]["fixed"]) == {str(before[k]["id"]) for k in before if k != "CLAIM_DRIFT"}
    assert outcomes(run)["ASCI_DISCLOSURE_DURATION_LT_2M"] == "not_applicable"  # the caption now carries #ad

    # Put the first caption back: what was fixed returns, and is named as such.
    with w.tx() as c:
        c.execute("update cut set caption = %s where id = %s", (V1.caption, second))
    _, third = w.review(second)
    assert third["ASCI_DISCLOSURE_LABEL_WORD"]["change"] == "came_back"
    # On screen #ad now stays 17 s, so the caption is the only thing wrong with the disclosure.
    assert "ASCI_DISCLOSURE_DURATION_LT_2M" not in third


def test_an_override_sticks_until_what_was_seen_changes(world, demo_cuts, demo_brief):
    w = world()
    w.brief(demo_brief)
    cut = w.cut(V1, demo_cuts / "acme-glow-v1.mp4")
    _, before = w.review(cut)
    w.decide(before["CLAIM_DRIFT"], "overridden", "Brand approved this wording by mail")
    w.decide(before["ASCI_DISCLOSURE_LABEL_WORD"], "accepted")
    _, after = w.review(cut)
    assert after["CLAIM_DRIFT"]["state"] == "overridden"
    assert after["ASCI_DISCLOSURE_LABEL_WORD"]["state"] == "open"  # a fix was asked for and has not happened
    with w.tx() as c:
        row = w.one(c, "select * from finding_decision where finding_id = %s", after["CLAIM_DRIFT"]["id"])
    assert row["carried_from"] and row["reason"] == "Brand approved this wording by mail"


def test_us_campaign_needs_the_disclosure_in_the_video(world, demo_cuts):
    w = world(jurisdictions=["US"])
    w.brief([])
    run, found = w.review(w.cut(V1, demo_cuts / "acme-glow-v1.mp4", caption="#ad new serum day"))
    assert outcomes(run)["FTC_CC_VISUAL_PRESENCE"] == "passed"
    assert outcomes(run)["FTC_CC_AUDIBLE_PRESENCE"] == "needs_human"
    assert not any(k.startswith("ASCI") for k in outcomes(run))


def test_a_brief_can_demand_the_on_screen_label_even_with_a_good_caption(world, demo_cuts):
    w = world()
    w.brief([{"key": "BRIEF_ONSCREEN_LABEL", "kind": "onscreen_label", "param": {}}])
    run, found = w.review(w.cut(V1, demo_cuts / "acme-glow-v1.mp4", caption="#ad new serum day"))
    assert outcomes(run)["ASCI_DISCLOSURE_LABEL_WORD"] == "passed"
    assert "ASCI_DISCLOSURE_DURATION_LT_2M" in found
    assert "caption" not in found["ASCI_DISCLOSURE_DURATION_LT_2M"]["fix"]


def test_frames_the_model_skips_or_invents(world, demo_cuts, stub):
    """Unknown ids are dropped, skipped frames are asked for again, and what stays missing is doubt and not absence."""

    def tamper(body, reply):
        if body["response_format"]["json_schema"]["name"] == "LabelAnswer":
            reply["frames"] = [f for f in reply["frames"] if f["frame_id"] != "F0004"]
            reply["frames"].append(
                {"frame_id": "F9999", "labels": [{"text": "#ad", "box": [0, 0, 9, 9]}], "qualification": None}
            )
        return reply

    stub.tamper = tamper
    w = world()
    w.brief([])
    run, found = w.review(w.cut(V1, demo_cuts / "acme-glow-v1.mp4"))
    assert run["observations"]["contract"]["missing_ids"] == ["F0004"]
    assert "F9999" in run["observations"]["contract"]["unknown_ids"]
    timing = found["ASCI_DISCLOSURE_DURATION_LT_2M"]["computation"]
    assert timing["at_least_s"] <= 2.7 <= timing["at_most_s"]


def test_without_a_model_the_caption_is_still_checked_and_the_rest_says_so(world, demo_cuts, demo_brief, stub):
    stub.tamper = lambda body, reply: {"nonsense": True}
    w = world()
    w.brief(demo_brief)
    run, found = w.review(w.cut(V1, demo_cuts / "acme-glow-v1.mp4"))
    assert run["status"] == "partial"
    assert outcomes(run)["CLAIM_DRIFT"] == "not_checked" and outcomes(run)["ASCI_DISCLOSURE_DURATION_LT_2M"] == "not_checked"
    assert not any(f["check_type"] == "deterministic" and f["start_s"] is not None for f in found.values())


def test_usage_and_cost_are_counted_from_the_api(world, demo_cuts, demo_brief, stub):
    w = world()
    w.brief(demo_brief)
    run, _ = w.review(w.cut(V1, demo_cuts / "acme-glow-v1.mp4"))
    u = run["usage"]
    assert u["calls"] == len(stub.requests)
    assert u["cached_tokens"] == 512 * u["calls"]
    fresh = u["input_tokens"] - u["cached_tokens"]
    assert run["cost_usd"] == pytest.approx((fresh * 0.30 + u["cached_tokens"] * 0.06 + u["output_tokens"] * 0.90) / 1e6)
