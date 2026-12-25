"""Handing the verdict to the tools a team already uses, through Composio.

Cutcheck decides the action and its arguments. Composio holds the sign-ins and
carries out that one call. The session is limited to the four tools below, so
sending a mail is not something this code could do by mistake.
"""

from __future__ import annotations

import logging
from datetime import UTC, datetime

from .config import settings
from .db import audit, one, tx

log = logging.getLogger("cutcheck.handoff")

TOOLS = {
    "slack": ("slack", "SLACK_SEND_MESSAGE", "sent"),
    "sheet": ("googlesheets", "GOOGLESHEETS_SPREADSHEETS_VALUES_APPEND", "sent"),
    "gmail": ("gmail", "GMAIL_CREATE_EMAIL_DRAFT", "drafted"),
    "linear": ("linear", "LINEAR_CREATE_LINEAR_ISSUE", "sent"),
}


class HandoffError(Exception):
    """The message is shown to the reviewer."""


def _session(team: dict):
    if not settings.composio_api_key:
        raise HandoffError("COMPOSIO_API_KEY is not set, so nothing can be sent. Copy the message instead.")
    from composio import Composio

    sessions = Composio(api_key=settings.composio_api_key).sessions
    if team["composio_session_id"]:
        return sessions.use(team["composio_session_id"])
    session = sessions.create(
        user_id=f"cutcheck-team-{team['id']}",
        toolkits=[toolkit for toolkit, _, _ in TOOLS.values()],
        tools={toolkit: {"enable": [tool]} for toolkit, tool, _ in TOOLS.values()},
        sandbox={"enable": False},
        manage_connections=False,
    )
    with tx() as conn:
        conn.execute("update team set composio_session_id = %s where id = %s", (session.session_id, team["id"]))
    return session


def _team(team_id: str) -> dict:
    with tx() as conn:
        team = one(conn, "select * from team where id = %s", team_id)
    if not team:
        raise HandoffError("Unknown team.")
    return team


def connections(team_id: str) -> dict[str, bool]:
    details = _session(_team(team_id)).toolkits()
    active = {t.slug for t in details.items if t.connection and t.connection.is_active}
    return {channel: toolkit in active for channel, (toolkit, _, _) in TOOLS.items()}


def connect_link(team_id: str, channel: str) -> str:
    if channel not in TOOLS:
        raise HandoffError(f"Unknown channel {channel!r}.")
    request = _session(_team(team_id)).authorize(TOOLS[channel][0], callback_url=f"{settings.app_url}/admin/integrations")
    if not request.redirect_url:
        raise HandoffError("Composio returned no sign-in link.")
    return request.redirect_url


def arguments(channel: str, target: str, payload: dict) -> dict:
    """The exact call for a channel. Anything not listed here is never sent."""
    if channel == "slack":
        return {"channel": target, "markdown_text": payload["text"], "unfurl_links": False, "unfurl_media": False}
    if channel == "sheet":
        # RAW, so a creator name or a note that starts with "=" stays text and never becomes a formula.
        return {
            "spreadsheetId": target,
            "range": payload["range"],
            "values": [payload["row"]],
            "valueInputOption": "RAW",
            "insertDataOption": "INSERT_ROWS",
        }
    if channel == "gmail":
        return {"recipient_email": target, "subject": payload["subject"], "body": payload["body"], "is_html": False}
    if channel == "linear":
        return {"team_id": target, "title": payload["title"], "description": payload["body"]}
    raise HandoffError(f"Unknown channel {channel!r}.")


def _external_id(data) -> str | None:
    if isinstance(data, dict):
        for key in ("ts", "id", "draft_id", "identifier", "updatedRange"):
            if isinstance(data.get(key), str):
                return data[key]
        for value in data.values():
            if found := _external_id(value):
                return found
    return None


def deliver(delivery_id: str) -> None:
    with tx() as conn:
        # Claimed first: a job that is retried after a crash must not post the same message twice.
        item = one(
            conn,
            "update delivery set status = 'sending' where id = %s and status = 'queued' returning *",
            delivery_id,
        )
        if not item:
            return
        team = one(
            conn,
            "select t.* from team t join campaign c on c.team_id = t.id join cut on cut.campaign_id = c.id where cut.id = %s",
            item["cut_id"],
        )
    status, error, external = "failed", None, None
    try:
        _, tool, success = TOOLS[item["channel"]]
        result = _session(team).execute(tool, arguments=arguments(item["channel"], item["target"], item["payload"]))
        if result.error or result.result_type != "completed":
            raise HandoffError(str(result.error or f"Composio answered {result.result_type}")[:400])
        status, external = success, _external_id(result.data)
    except HandoffError as e:
        error = str(e)
    except Exception as e:  # the SDK raises many unrelated types; the reviewer needs to know either way
        log.exception("delivery %s failed", delivery_id)
        error = f"Composio could not complete this ({type(e).__name__}). Check that the app is connected."
    with tx() as conn:
        conn.execute(
            "update delivery set status = %s, error = %s, external_id = %s, finished_at = %s where id = %s",
            (status, error, external, datetime.now(UTC), delivery_id),
        )
        audit(conn, team["id"], f"delivery.{status}", "cut", item["cut_id"],
              {"channel": item["channel"], "target": item["target"], "error": error}, item["created_by"])  # fmt: skip
