import json
from decimal import Decimal
from pathlib import Path

import pytest

from cutcheck.prices import find_prices, one_price, same_price
from cutcheck.textrules import (
    contains_code,
    contains_handle,
    contains_link,
    contains_term,
    find_labels,
    find_refused,
    line_of,
    tags_before,
)

RULES = json.loads((Path(__file__).parents[2] / "rules" / "registry.json").read_text())["rules"]
ASCI = next(r["params"] for r in RULES if r["code"] == "ASCI_DISCLOSURE_LABEL_WORD")


def labels(text):
    return [(m.label, m.strength) for m in find_labels(text, ASCI)]


@pytest.mark.parametrize(
    "caption,label",
    [
        ("#ad Loving this serum", "Ad"),
        ("#Ad\nLoving this serum", "Ad"),
        ("AD | yeh serum toh kamaal hai", "Ad"),
        ("Yaar ye serum try karo #ad", "Ad"),
        ("[Ad] naya video", "Ad"),
        ("Sponsored by Acme", "Sponsored"),
        ("Paid partnership with Acme", "Partnership"),
        ("In collaboration with @acme", "Collaboration"),
        ("#Collaboration @acme", "Collaboration"),
        ("#FreeGift from Acme", "Free gift"),
        ("#free_gift from Acme", "Free gift"),
        ("विज्ञापन: यह सीरम बहुत अच्छा है", "Advertisement"),
        ("#विज्ञापन यह सीरम", "Advertisement"),
        ("#𝐀𝐝 new video", "Ad"),
        ("Sponsored", "Sponsored"),
    ],
)
def test_permitted_labels(caption, label):
    assert (label, "label") in labels(caption)


@pytest.mark.parametrize(
    "caption",
    [
        "#adidas shoes haul",
        "#collab with @acme",
        "Collab with Acme",
        "#sp @acme",
        "Badhiya product, add to cart",
        "#AdorableOutfits",
        "Thanks to Acme for this",
        "mera naya radio show",
        "",
    ],
)
def test_words_that_are_not_labels(caption):
    assert labels(caption) == []


def test_a_label_word_inside_a_sentence_is_only_prose():
    assert labels("Skip this ad if you like dry skin") == [("Ad", "prose")]
    assert labels("My employee discount finally works") == [("Employee", "prose")]


@pytest.mark.parametrize(
    "caption,word", [("Loved this collab with @acme", "collab"), ("#sp glow", "sp"), ("Thanks to Acme!", "thanks to")]
)
def test_refused_words_are_named(caption, word):
    assert [m.label for m in find_refused(caption, ASCI)] == [word]


def test_offsets_point_into_the_original_text():
    caption = "🔥 Naya look 🔥\n\nlink in bio\n#𝐀𝐝"
    match = find_labels(caption, ASCI)[0]
    assert caption[match.start : match.end] == "#𝐀𝐝"
    assert line_of(caption, match.start) == 4


def test_label_buried_in_a_group_of_hashtags():
    buried = "Glow! #skincare #glow @acme #ad"
    assert tags_before(buried, buried.index("#ad")) == 3
    fine = "#ad #skincare #glow"
    assert tags_before(fine, 0) == 0
    split = "#skincare #glow and now a word #ad"
    assert tags_before(split, split.index("#ad")) == 0


def test_mentions():
    text = "Use code GLOW20 at https://www.acme.in/serum @Acme.India. Better than Zenith!"
    assert contains_handle(text, "@acme.india") and not contains_handle(text, "@acme")
    assert contains_handle(text, "https://www.instagram.com/Acme.India/?hl=en")
    assert contains_link(text, "acme.in/serum/")
    assert contains_code(text, "glow20") and not contains_code(text, "GLOW2")
    assert contains_term(text, "zenith") and not contains_term(text, "zen")


@pytest.mark.parametrize("text", ["Rs 1,299", "₹1,299", "Rs. 1299", "1299/-", "₹ 1,299.00", "INR 1,299"])
def test_one_price_many_spellings(text):
    price = one_price(text)
    assert same_price(price, one_price("₹1,299")) and price.currency == "INR"


def test_two_prices_two_roles():
    assert [(p.amount, p.role) for p in find_prices("MRP ₹1,999, now ₹1,299")] == [
        (Decimal(1999), "list"),
        (Decimal(1299), "selling"),
    ]
    assert [(p.amount, p.role) for p in find_prices("~~₹1,999~~ ₹1,299")] == [
        (Decimal(1999), "list"),
        (Decimal(1299), "selling"),
    ]


def test_numbers_that_are_not_selling_prices():
    assert [p.role for p in find_prices("Flat ₹500 off")] == ["discount"]
    assert [p.role for p in find_prices("40% off")] == ["discount"]
    assert find_prices("30 ml bottle, 4.5 stars") == []
    assert [p.role for p in find_prices("Free delivery on orders above ₹499")] == ["other"]
    assert one_price("MRP ₹1,999, now ₹1,299") is None


def test_lakh_grouping_and_other_currencies():
    assert find_prices("₹1,25,000")[0].amount == Decimal(125000)
    assert not same_price(one_price("$1,299"), one_price("₹1,299"))


@pytest.mark.parametrize("text", ["MRP ₹1,999 ₹1,199", "MRP Rs 1999 Rs 1199", "₹1,199 MRP ₹1,999", "MRP: ₹1,999 | Now: ₹1,199"])
def test_a_symbol_belongs_to_the_number_after_it(text):
    assert {(p.amount, p.role) for p in find_prices(text)} == {(Decimal(1999), "list"), (Decimal(1199), "selling")}
