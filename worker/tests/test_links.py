"""Adding a cut by link: the real download code against a pretend internet."""

import socket

import httpx
import pytest

from cutcheck import intake
from cutcheck.config import settings

VIDEO = {"content-type": "video/mp4"}
PUBLIC = "93.184.215.14"


@pytest.fixture
def internet(monkeypatch):
    """Pages by address, and the names that lead to them. Anything else is a 404."""
    pages: dict[str, httpx.Response] = {}
    names = {"files.example": PUBLIC, "drive.usercontent.google.com": PUBLIC, "inside.example": "10.0.0.5"}
    asked: list[str] = []

    def answer(request):
        asked.append(str(request.url))
        return pages.get(str(request.url), httpx.Response(404))

    def lookup(host, port, **_):
        if host not in names:
            raise OSError("unknown host")
        return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", (names[host], port))]

    real = httpx.Client
    monkeypatch.setattr(intake.httpx, "Client", lambda **k: real(transport=httpx.MockTransport(answer), **k))
    monkeypatch.setattr(intake.socket, "getaddrinfo", lookup)
    return pages, asked


def test_a_drive_link_downloads_the_file(internet, tmp_path):
    pages, _ = internet
    pages["https://drive.usercontent.google.com/download?id=abc&export=download&confirm=t"] = httpx.Response(
        302, headers={"location": "https://files.example/real.mp4"}
    )
    pages["https://files.example/real.mp4"] = httpx.Response(200, headers=VIDEO, content=b"video")
    intake.download("https://drive.google.com/file/d/abc/view", tmp_path / "cut")
    assert (tmp_path / "cut").read_bytes() == b"video"


def test_a_redirect_into_our_own_network_is_refused_before_it_is_followed(internet, tmp_path):
    pages, asked = internet
    pages["https://files.example/a"] = httpx.Response(302, headers={"location": "https://inside.example/secret"})
    with pytest.raises(intake.IntakeError, match="private address"):
        intake.download("https://files.example/a", tmp_path / "cut")
    assert asked == ["https://files.example/a"]


@pytest.mark.parametrize(
    "answer,says",
    [
        (
            httpx.Response(200, headers={"content-type": "text/html; charset=utf-8"}, content=b"sign in"),
            "web page, not a video",
        ),
        (httpx.Response(403), "answered 403"),
        (httpx.Response(302, headers={"location": "/a"}), "too many times"),
        (httpx.Response(200, headers=VIDEO, content=b"x" * 2048), "over 0 MB"),
    ],
)
def test_links_that_are_not_a_video_say_why(internet, tmp_path, monkeypatch, answer, says):
    pages, _ = internet
    pages["https://files.example/a"] = answer
    monkeypatch.setattr(intake, "settings", settings.__class__(**{**settings.__dict__, "max_video_bytes": 1024}))
    with pytest.raises(intake.IntakeError, match=says):
        intake.download("https://files.example/a", tmp_path / "cut")
