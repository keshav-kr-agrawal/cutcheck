"""Finding disclosure labels, handles, links and terms in captions and on-screen text.

Closed lists and exact positions: nothing here asks a model. Matching works on
Hinglish and Devanagari text and on the decorative Unicode letters creators
paste into captions.
"""

from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass
from functools import lru_cache
from typing import Literal

Strength = Literal["label", "prose"]


@dataclass(frozen=True, slots=True)
class LabelMatch:
    label: str  # the permitted label it stands for, or the refused word
    text: str  # as written
    start: int
    end: int
    strength: Strength
    permitted: bool


def fold(text: str) -> str:
    """Lower case and plain letters, one character out per character in, so offsets survive."""
    out = []
    for ch in text:
        plain = unicodedata.normalize("NFKC", ch).lower()
        out.append(plain if len(plain) == 1 else ch)
    return "".join(out)


def _word_char(ch: str) -> bool:
    return ch == "_" or unicodedata.category(ch)[0] in "LNM"


def _standalone(text: str, start: int, end: int) -> bool:
    return (start == 0 or not _word_char(text[start - 1])) and (end == len(text) or not _word_char(text[end]))


@lru_cache(maxsize=2048)
def _pattern(term: str) -> re.Pattern[str]:
    words = [re.escape(w) for w in re.split(r"[\s_-]+", fold(term).strip())]
    return re.compile(r"#?" + r"[\s_-]*".join(words) if len(words) > 1 else r"#?" + words[0])


def _strength(text: str, start: int, end: int) -> Strength:
    """A label stands on its own; the same word inside a sentence may not be one."""
    if text[start] == "#":
        return "label"
    line_start = text.rfind("\n", 0, start) + 1
    line_end = text.find("\n", end)
    line_end = len(text) if line_end < 0 else line_end
    before, after = text[line_start:start], text[end:line_end]
    if before.rstrip()[-1:] in ("[", "(", "{", "【", "|") and after.lstrip()[:1] in ("]", ")", "}", "】", "|"):
        return "label"
    if re.search(r"\bpaid\s*$", before):
        return "label"
    leads = not any(_word_char(c) for c in before)
    follows = after.strip()
    if leads and (not any(_word_char(c) for c in follows) or re.match(r"\s*[:|\-–—•·.,!/]", after)):
        return "label"
    if re.match(r"\s+(with|by|w/|ft\.?|x)\b", after) or re.match(r"\s+@", after):
        return "label"
    if leads and re.match(r"\s+(post|content|video|reel|story)\b", after):
        return "label"
    return "prose"


def _find(text: str, folded: str, term: str, label: str, permitted: bool) -> list[LabelMatch]:
    found = []
    for m in _pattern(term).finditer(folded):
        if _standalone(folded, m.start(), m.end()):
            strength = _strength(folded, m.start(), m.end())
            found.append(LabelMatch(label, text[m.start() : m.end()], m.start(), m.end(), strength, permitted))
    return found


def find_labels(text: str, params: dict) -> list[LabelMatch]:
    """Every permitted label in the text, in order. Longer forms win over the words inside them."""
    folded = fold(text)
    terms = [(label, label) for label in params["labels"]]
    terms += list(params.get("aliases", {}).items())
    terms += [(t, label) for label, ts in params.get("translations", {}).items() for t in ts]
    return _longest([m for term, label in terms for m in _find(text, folded, term, label, True)])


def find_refused(text: str, params: dict) -> list[LabelMatch]:
    """Words creators use in place of a label, such as "collab" or "#sp"."""
    folded = fold(text)
    found = [m for term in params.get("not_permitted", []) for m in _find(text, folded, term, term, False)]
    for term in params.get("not_permitted_as_tag", []):
        found += [m for m in _find(text, folded, term, term, False) if m.text.startswith("#")]
    return _longest(found)


def _longest(matches: list[LabelMatch]) -> list[LabelMatch]:
    kept: list[LabelMatch] = []
    for m in sorted(matches, key=lambda m: (-(m.end - m.start), m.start)):
        if all(m.end <= k.start or m.start >= k.end for k in kept):
            kept.append(m)
    return sorted(kept, key=lambda m: m.start)


def line_of(text: str, offset: int) -> int:
    """1-based line number of a position, counting the caption's own line breaks."""
    return text.count("\n", 0, offset) + 1


TAG = re.compile(r"(?:https?://\S+|www\.\S+|[#@][^\s#@]+)")


def tags_before(text: str, start: int) -> int:
    """How many hashtags, handles or links sit directly before a position with nothing but space between."""
    tags = [m for m in TAG.finditer(text) if m.end() <= start]
    count, edge = 0, start
    for m in reversed(tags):
        if any(not c.isspace() and c not in ",|·•" for c in text[m.end() : edge]):
            break
        count, edge = count + 1, m.start()
    return count


def normal_handle(handle: str) -> str:
    handle = re.sub(r"^https?://(www\.)?[^/]+/", "", handle.strip())
    return handle.strip("/").lstrip("@").split("?")[0].lower()


def contains_term(text: str, term: str) -> tuple[int, int] | None:
    """A whole-word occurrence of a term, ignoring case, spacing style and decorative letters."""
    folded = fold(text)
    for m in _pattern(term.lstrip("#")).finditer(folded):
        if _standalone(folded, m.start(), m.end()):
            return m.start(), m.end()
    return None


def contains_handle(text: str, handle: str) -> bool:
    wanted = normal_handle(handle)
    return any(m.group(1).lower().rstrip(".") == wanted for m in re.finditer(r"@([\w.]+)", text))


def contains_link(text: str, link: str) -> bool:
    def bare(s: str) -> str:
        return re.sub(r"^(https?://)?(www\.)?", "", s.strip().lower()).rstrip("/")

    return bare(link) in text.lower()


def contains_code(text: str, code: str) -> bool:
    return re.search(rf"(?<![A-Za-z0-9]){re.escape(code)}(?![A-Za-z0-9])", text, re.IGNORECASE) is not None
