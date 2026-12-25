"""Reading prices out of text: "Rs 1,299", "₹1,299" and "1299/-" are one price; "MRP ₹1,999, now ₹1,299" is two."""

from __future__ import annotations

import re
from dataclasses import dataclass
from decimal import Decimal
from typing import Literal

Role = Literal["selling", "list", "discount", "other"]

CURRENCIES = {"₹": "INR", "rs": "INR", "inr": "INR", "$": "USD", "us$": "USD", "usd": "USD", "€": "EUR", "eur": "EUR",
              "£": "GBP", "gbp": "GBP"}  # fmt: skip
_AMOUNT = r"\d{1,3}(?:,\d{2,3})+(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?"
PRICE = re.compile(
    rf"(?P<pre>us\$|₹|\$|€|£|\b(?:rs|inr|usd|eur|gbp)\b\.?)?\s*(?P<num>{_AMOUNT})(?P<post>\s*(?:/-|[₹€£](?!\s*\d)|\b(?:rs|inr|usd|eur|gbp|rupees)\b(?!\.?\s*\d)))?",
    re.IGNORECASE,
)
LIST_BEFORE = re.compile(r"(?:m\.?r\.?p\.?|was|regular(?: price)?|list(?: price)?|original(?:ly)?)[\s:;,.-]*$|~~$", re.I)
OFF_BEFORE = re.compile(r"(?:save|flat|extra|upto|up to|cashback(?: of)?|discount(?: of)?)[\s:]*$", re.I)
OFF_AFTER = re.compile(r"^\s*(?:%|percent|off\b|cashback|discount|savings?)", re.I)
UNIT_AFTER = re.compile(
    r"^\s*(?:/\s*(?!-)|per\b|x\b|days?\b|ml\b|gm?\b|kg\b|mg\b|pcs?\b|hrs?\b|months?\b|ratings?\b|reviews?\b)", re.I
)
ORDER_BEFORE = re.compile(r"(?:above|over|orders? (?:of|above)|minimum|min\.?|emi(?: from)?|starting)[\s:]*$", re.I)


@dataclass(frozen=True, slots=True)
class Price:
    amount: Decimal
    currency: str | None
    role: Role
    raw: str


def find_prices(text: str, bare_numbers: bool = False) -> list[Price]:
    """Prices in reading order. `bare_numbers` accepts "1299" with no currency, for text already known to be a price."""
    found = []
    for m in PRICE.finditer(text):
        pre, post = (m["pre"] or "").lower().rstrip("."), (m["post"] or "").strip().lower()
        marked = pre or post
        before, after = text[: m.start()], text[m.end() :]
        amount = Decimal(m["num"].replace(",", ""))
        if OFF_AFTER.match(after) or (marked and OFF_BEFORE.search(before)):
            role: Role = "discount"
        elif not marked and (not bare_numbers or UNIT_AFTER.match(after) or before[-1:].isalpha() or after[:1].isalpha()):
            continue
        elif LIST_BEFORE.search(before) or after.startswith("~~"):
            role = "list"
        elif ORDER_BEFORE.search(before) or UNIT_AFTER.match(after):
            role = "other"
        else:
            role = "selling"
        currency = CURRENCIES.get(pre) or CURRENCIES.get(post) or ("INR" if post in ("/-", "rupees") else None)
        found.append(Price(amount, currency, role, m.group(0).strip()))
    return found


def one_price(text: str) -> Price | None:
    """The single price a short quote states, or None if it is not exactly one."""
    prices = [p for p in find_prices(text, bare_numbers=True) if p.role != "discount"]
    amounts = {p.amount for p in prices}
    return prices[0] if len(amounts) == 1 else None


def same_price(a: Price, b: Price, tolerance: float = 0) -> bool:
    if a.currency and b.currency and a.currency != b.currency:
        return False
    return abs(a.amount - b.amount) <= Decimal(str(tolerance))


def money(p: Price) -> str:
    symbol = {"INR": "₹", "USD": "$", "EUR": "€", "GBP": "£"}.get(p.currency or "", "")
    return f"{symbol}{p.amount:,f}"
