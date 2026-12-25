"""Bringing a cut in from a link."""

from __future__ import annotations

import ipaddress
import re
import socket
import tempfile
from pathlib import Path
from urllib.parse import parse_qs, urljoin, urlparse

import httpx

from . import media
from .config import settings
from .db import enqueue, one, tx
from .storage import storage


class IntakeError(Exception):
    """The message is shown to the reviewer."""


def direct_url(url: str) -> str:
    """Turn a Drive or Dropbox share link into one that downloads the file itself."""
    parts = urlparse(url)
    host = (parts.hostname or "").lower()
    if host in ("drive.google.com", "docs.google.com"):
        found = re.search(r"/d/([\w-]+)", parts.path)
        file_id = found.group(1) if found else (parse_qs(parts.query).get("id") or [""])[0]
        if not file_id:
            raise IntakeError("That Drive link does not point to a file.")
        return f"https://drive.usercontent.google.com/download?id={file_id}&export=download&confirm=t"
    if host.endswith("dropbox.com"):
        return parts._replace(query="dl=1").geturl()
    return url


def check_public(url: str) -> None:
    """Refuse anything that could reach our own network. Checked again on every redirect."""
    parts = urlparse(url)
    if parts.scheme != "https" or not parts.hostname:
        raise IntakeError("Use an https link.")
    if parts.port not in (None, 443):
        raise IntakeError("Links to a custom port are not allowed.")
    try:
        found = {info[4][0] for info in socket.getaddrinfo(parts.hostname, 443, proto=socket.IPPROTO_TCP)}
    except OSError as e:
        raise IntakeError("That address could not be found.") from e
    if not all(ipaddress.ip_address(ip).is_global for ip in found):
        raise IntakeError("That link points to a private address.")


def download(url: str, to: Path) -> None:
    url = direct_url(url)
    with httpx.Client(timeout=60, follow_redirects=False) as http:
        for _ in range(6):
            check_public(url)
            with http.stream("GET", url) as answer:
                if answer.is_redirect:
                    url = urljoin(url, answer.headers["location"])
                    continue
                if answer.status_code != 200:
                    raise IntakeError(
                        f"The link answered {answer.status_code}. Is the file shared with anyone who has the link?"
                    )
                if "text/html" in answer.headers.get("content-type", ""):
                    raise IntakeError("The link opens a web page, not a video. Share the file with anyone who has the link.")
                size = 0
                with to.open("wb") as f:
                    for chunk in answer.iter_bytes(1 << 20):
                        size += len(chunk)
                        if size > settings.max_video_bytes:
                            raise IntakeError(f"The file is over {settings.max_video_bytes >> 20} MB.")
                        f.write(chunk)
                return
    raise IntakeError("The link redirects too many times.")


def fetch_cut(cut_id: str, run_id: str) -> None:
    """Download a linked cut, store it, and only then queue its review."""
    with tx() as conn:
        cut = one(conn, "select * from cut where id = %s", cut_id)
    with tempfile.TemporaryDirectory(prefix="cutcheck-") as folder:
        path = Path(folder) / "cut.video"
        try:
            download(cut["source_url"], path)
        except httpx.HTTPError as e:
            raise IntakeError(f"The file could not be downloaded ({type(e).__name__}).") from e
        media.probe(path)
        digest = media.sha256(path)
        key = f"cuts/{cut_id}/source"
        with tx() as conn:
            twin = one(
                conn,
                "select version from cut where campaign_id = %s and content_hash = %s and id <> %s",
                cut["campaign_id"], digest, cut_id,
            )  # fmt: skip
        if twin:
            raise IntakeError(
                f"This is the same file as version {twin['version']}. To check a new caption, edit it on that version."
            )
        storage().put(key, path, "video/mp4")
        with tx() as conn:
            conn.execute(
                "update cut set storage_key = %s, content_hash = %s, size_bytes = %s where id = %s",
                (key, digest, path.stat().st_size, cut_id),
            )
            enqueue(conn, "review", {"run_id": run_id})
