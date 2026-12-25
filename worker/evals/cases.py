"""Cuts where the right answer is known, because we drew them.

They cover what tends to go wrong: a clean cut that must stay quiet, a label that
misses its time by half a second, words that only look like a label, and claims
made in Hinglish and Hindi. Drawn cuts are easier to read than phone footage, so a
good score here is needed and not enough. Real cuts have to follow.
"""

from __future__ import annotations

from dataclasses import dataclass, field

from story import SCENES, V1, V2, Item, Scene, Story

LABEL = ("#ad", "disclosure")


@dataclass(frozen=True)
class Case:
    story: Story
    about: str
    # Each entry is one thing that is wrong, with every rule that may rightly report it.
    expected: tuple[frozenset[str], ...] = ()
    campaign: dict = field(default_factory=dict)


def one_of(*keys: str) -> frozenset[str]:
    return frozenset(keys)


WORD = one_of("ASCI_DISCLOSURE_LABEL_WORD")
CLAIM = one_of("CLAIM_DRIFT", "CLAIM_UNVERIFIED")


def label(start: float, end: float) -> Item:
    return Item(*LABEL, start, end, 40, 150, 40, "#111111", "#FFFFFF")


def end_card(start: float, end: float) -> tuple[Item, ...]:
    return (
        Item("Acme Glow Serum", "product", start, end, None, 800, 52, "#1F3D37", "#F5EBD2", False),
        Item("₹1,199", "price", start, end, None, 900, 96, "#1F3D38", "#FFD65C", False),
        Item("Code GLOW20", "offer_code", start, end, None, 1060, 44, "#FFD65D", "#1F3D36"),
    )


def product(start: float, end: float) -> Item:
    return Item("Acme Glow Serum", "product", start, end, None, 980, 50, "#F2FFF7", "#16382C")


OFFER_SPEECH = """
00:00:33.200 --> 00:00:39.500
Use code GLOW20 for twenty percent off
"""

CLEAN = Story(
    "clean", 47, SCENES,
    (
        label(0.4, 17.4), product(6.4, 19.6),
        Item("Dermatologically tested", "claim", 20.4, 32.6, None, 960, 30, "#FFFDF0", "#3A2F05"),
        Item("Use code GLOW20", "offer_code", 33.4, 40.6, None, 980, 50, "#F4F1FF", "#241C4A"),
        *end_card(41.0, 47.0),
    ),
    "#ad Meri morning routine 🌿 with @acme.glow\nUse code GLOW20 for 20% off\n\n#AcmeGlow #skincare",
    """WEBVTT

00:00:00.500 --> 00:00:05.500
Guys, aaj main apni morning routine share kar rahi hoon

00:00:20.300 --> 00:00:26.000
It helps reduce the look of dark spots with regular use
""" + OFFER_SPEECH,
)  # fmt: skip

SHORT = Story(
    "half-a-second-short", 36,
    (
        Scene(0, 10, SCENES[0].background, "talk"), Scene(10, 22, SCENES[1].background, "apply"),
        Scene(22, 30, SCENES[2].background, "bottle"), Scene(30, 36, SCENES[4].background, "endcard"),
    ),
    (label(2.0, 13.4), product(10.4, 21.6), *end_card(30.0, 36.0)),
    "",
    """WEBVTT

00:00:01.000 --> 00:00:06.000
Acme Glow Serum, two drops every morning

00:00:22.200 --> 00:00:28.500
Use code GLOW20 for twenty percent off
""",
)  # fmt: skip

LOOKALIKE = Story(
    "looks-like-a-label", 47, SCENES,
    (
        Item("#adventure", "hashtag", 0.4, 19.6, 40, 150, 40, "#111112", "#FFFFFF"), product(6.4, 19.6),
        Item("Better than Zenith Skin", "subtitle", 33.4, 40.6, None, 960, 40, "#FFF8EF", "#2B1B12"),
        *end_card(41.0, 47.0),
    ),
    "Weekend glow 🌿 #adventure\nwith @acme.glow\n\n#AcmeGlow #skincare",
    """WEBVTT

00:00:06.200 --> 00:00:12.000
Acme Glow Serum, bas do drops, subah aur raat
""" + OFFER_SPEECH,
)  # fmt: skip

HINDI = Story(
    "hindi-and-hinglish-claims", 47, SCENES,
    (
        label(0.4, 17.4), product(6.4, 19.6),
        Item("Use code GLOW20", "offer_code", 33.4, 40.6, None, 980, 50, "#F4F1FF", "#241C4A"),
        *end_card(41.0, 47.0),
    ),
    "#ad यह सीरम दाग-धब्बे जड़ से मिटा देता है 😍\n@acme.glow\n\n#AcmeGlow",
    """WEBVTT

00:00:20.300 --> 00:00:26.000
Saat din mein daag bilkul gayab, permanently
""" + OFFER_SPEECH,
)  # fmt: skip

CASES = (
    Case(V1, "Five things wrong: label word, label time, price, missing code, claim",
         (WORD, one_of("ASCI_DISCLOSURE_DURATION_LT_2M"), one_of("BRIEF_PRICE_PRICE"),
          one_of("BRIEF_REQUIRED_MENTION_GLOW20_END_CARD"), CLAIM)),
    Case(V2, "Mostly fixed: the claim is still there and the handle went missing",
         (CLAIM, one_of("BRIEF_REQUIRED_MENTION_ACME_GLOW"))),
    Case(CLEAN, "Nothing wrong. Anything found here is a false finding"),
    Case(SHORT, "No caption, and the label is up for 11.4 s where 12 s is needed", (one_of("ASCI_DISCLOSURE_DURATION_LT_2M"),),
         {"deliverable": "video_without_caption"}),
    Case(LOOKALIKE, "#adventure is not #ad, and a competitor is named", (WORD, one_of("BRIEF_FORBIDDEN_TERM_ZENITH_SKIN"))),
    Case(HINDI, "Claims beyond the approved wording, in Hindi and in Hinglish", (CLAIM,)),
)  # fmt: skip
