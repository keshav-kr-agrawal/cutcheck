"""Bringing a cut in, from an upload or a link."""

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


def ingest_cut(cut_id: str, run_id: str, upload_key: str | None = None) -> None:
    """Take in an uploaded or linked file: check it is a video we have not seen, store it, then queue its review."""
    with tx() as conn:
        cut = one(conn, "select * from cut where id = %s", cut_id)
    if not cut:
        raise IntakeError("This cut no longer exists.")
    if cut["storage_key"]:  # a retry after the file was already taken in
        with tx() as conn:
            enqueue(conn, "review", {"run_id": run_id})
        return
    with tempfile.TemporaryDirectory(prefix="cutcheck-") as folder:
        path = Path(folder) / "cut.video"
        if upload_key:
            fetch_upload(upload_key, path)
        else:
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
                "select cut.version, creator.name from cut join creator on creator.id = cut.creator_id "
                "where cut.campaign_id = %s and cut.content_hash = %s and cut.id <> %s",
                cut["campaign_id"], digest, cut_id,
            )  # fmt: skip
        if twin:
            raise IntakeError(
                f"This is the same file as {twin['name']}'s version {twin['version']}. "
                "To check a new caption, edit it on that version."
            )
        with tx() as conn:
            # The row first: if the same file is being taken in twice, the second stops here and leaves no file behind.
            conn.execute(
                "update cut set storage_key = %s, content_hash = %s, size_bytes = %s where id = %s",
                (key, digest, path.stat().st_size, cut_id),
            )
            storage().put(key, path, "video/mp4")
            enqueue(conn, "review", {"run_id": run_id})
    if upload_key:
        storage().delete_prefix(upload_key)


def fetch_upload(key: str, to: Path) -> None:
    if not key.startswith("uploads/"):
        raise IntakeError("That is not an upload.")
    try:
        storage().fetch(key, to)
    except FileNotFoundError as e:
        raise IntakeError("The upload did not arrive. Please send the file again.") from e
    if to.stat().st_size > settings.max_video_bytes:
        raise IntakeError(f"The file is over {settings.max_video_bytes >> 20} MB.")
