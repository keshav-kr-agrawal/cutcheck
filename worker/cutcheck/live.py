"""Live facts through Tavily: the brand's product page, regulator and platform pages, and sources for claims."""

from __future__ import annotations

import hashlib
import json
import re
from datetime import UTC, datetime

from psycopg.types.json import Jsonb

from .config import settings
from .db import one, rows, tx
from .evaluators import LiveFacts
from .model import Model, ModelError
from .passes import read_product_page
from .prices import find_prices, one_price


class LiveError(Exception):
    """A live lookup could not be made. The message is shown to the reviewer."""


def client():
    if not settings.tavily_api_key:
        raise LiveError("TAVILY_API_KEY is not set, so live prices were not checked.")
    from tavily import TavilyClient

    return TavilyClient(api_key=settings.tavily_api_key)


def extract_page(url: str) -> str:
    """The page's text, or LiveError. Tavily does the fetching, so our own network is never pointed at a pasted link."""
    try:
        answer = client().extract(urls=[url], extract_depth="advanced", format="markdown", timeout=30)
    except LiveError:
        raise
    except Exception as e:  # the SDK raises many unrelated types
        raise LiveError(f"Tavily could not fetch the page ({type(e).__name__}).") from e
    results = answer.get("results") or []
    text = (results[0].get("raw_content") or "").strip() if results else ""
    if not text:
        failed = (answer.get("failed_results") or [{}])[0].get("error", "the page had no text")
        raise LiveError(f"The product page could not be read ({str(failed)[:160]}).")
    return text


def _squash(text: str) -> str:
    return re.sub(r"[\s*_~\\]+", "", text).lower()


def read_facts(page: str, product: str, model: Model | None) -> dict:
    """Quotes from the page. A quote the page does not contain is thrown away, whoever proposed it."""
    facts: dict = {"selling": None, "list": None, "offers": [], "availability": None}
    if model:
        got = read_product_page(model, product, page)
        squashed = _squash(page)
        there = lambda q: q if q and _squash(q) in squashed else None  # noqa: E731
        facts = {
            "selling": there(got.selling_price_quote),
            "list": there(got.list_price_quote),
            "offers": [q for q in got.offer_quotes if there(q)][:5],
            "availability": there(got.availability_quote),
        }
    if not facts["selling"]:
        # Without a usable quote, only a page that states exactly one selling price is unambiguous.
        amounts = {p.amount: p for p in find_prices(page) if p.role == "selling"}
        if len(amounts) == 1:
            facts["selling"] = next(iter(amounts.values())).raw
    return facts


def product_facts(team_id, url: str, product: str, model: Model | None) -> LiveFacts:
    """Today's facts for a product page. One fetch a day per page, however many cuts a campaign has."""
    with tx() as conn:
        cached = one(
            conn,
            "select * from policy_snapshot where kind = 'price' and url = %s and team_id = %s and status = 'ok' "
            "and extracted->>'product' = %s and fetched_at > now() - interval '24 hours' order by fetched_at desc limit 1",
            url, team_id, product,
        )  # fmt: skip
    if cached:
        facts, fetched = cached["extracted"], cached["fetched_at"]
        status = "ok"
    else:
        page = extract_page(url)
        try:
            facts = read_facts(page, product, model)
        except ModelError:
            facts = read_facts(page, product, None)
        facts["product"] = product
        status = "ok" if facts["selling"] else "not_found"
        fetched = datetime.now(UTC)
        with tx() as conn:
            conn.execute(
                "insert into policy_snapshot (team_id, kind, url, fetched_at, content_hash, extracted, tavily_operation, status) "
                "values (%s, 'price', %s, %s, %s, %s, 'extract', %s)",
                (team_id, url, fetched, hashlib.sha256(page.encode()).hexdigest(), Jsonb(facts), status),
            )
    selling = one_price(facts["selling"] or "")
    return LiveFacts(
        url=url,
        status="ok" if selling else "not_found",
        selling=selling,
        list_price=one_price(facts.get("list") or ""),
        availability=facts.get("availability"),
        fetched_at=fetched.isoformat(timespec="seconds"),
        note="" if selling else "The product page was read, but it does not clearly state one price.",
    )


def claim_sources(quote: str, brand: str) -> list[dict]:
    """Links a person could check a claim against. This never decides whether the claim is true."""
    try:
        found = client().search(query=f"{brand} {quote}"[:380], search_depth="basic", max_results=3)
    except Exception:  # a missing link is not worth failing a review over
        return []
    return [{"title": r["title"][:140], "url": r["url"]} for r in found.get("results", []) if r["url"].startswith("https://")]


def _policy_text(text: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"\]\([^)]*\)|https?://\S+", "", text)).strip().lower()


def snapshot_policies() -> dict:
    """Hash each regulator and platform page and open a review task when one has changed."""
    sources = json.loads(settings.registry_path.read_text())["policy_sources"]
    report = {"checked": 0, "changed": 0, "failed": 0}
    for source in sources:
        try:
            text = _policy_text(extract_page(source["url"]))
        except LiveError as e:
            report["failed"] += 1
            with tx() as conn:
                conn.execute(
                    "insert into policy_snapshot (kind, url, extracted, tavily_operation, status) values ('policy', %s, %s, 'extract', 'fetch_failed')",
                    (source["url"], Jsonb({"name": source["name"], "error": str(e)})),
                )
            continue
        digest = hashlib.sha256(text.encode()).hexdigest()
        report["checked"] += 1
        with tx() as conn:
            before = one(
                conn,
                "select content_hash, fetched_at from policy_snapshot where kind = 'policy' and url = %s and status = 'ok' "
                "order by fetched_at desc limit 1",
                source["url"],
            )
            conn.execute(
                "insert into policy_snapshot (kind, url, content_hash, extracted, tavily_operation, status) "
                "values ('policy', %s, %s, %s, 'extract', 'ok')",
                (source["url"], digest, Jsonb({"name": source["name"], "characters": len(text), "start": text[:400]})),
            )
            if before and before["content_hash"] != digest:
                report["changed"] += 1
                affected = rows(
                    conn, "select distinct code from rule_registry_entry where source_url = %s order by code", source["url"]
                )
                conn.execute(
                    "insert into review_task (kind, title, detail) values ('policy_changed', %s, %s)",
                    (
                        f"{source['name']} has changed",
                        Jsonb(
                            {
                                "url": source["url"],
                                "last_read": before["fetched_at"].isoformat(),
                                "rules": [r["code"] for r in affected],
                            }
                        ),
                    ),
                )
    return report
