import fcntl
import hashlib
import os
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import psycopg

ROOT = Path(__file__).parents[2]
sys.path[:0] = [str(ROOT / "demo"), str(Path(__file__).parent)]

# Set before cutcheck is imported: settings are read once.
from stub_token_factory import serve  # noqa: E402


def test_database() -> str:
    """The migrated test database, or a copy of it per process under pytest-xdist: the job queue is shared state."""
    url = os.environ.get("TEST_DATABASE_URL", "postgres://cutcheck:cutcheck@localhost/cutcheck_test")
    process = os.environ.get("PYTEST_XDIST_WORKER")
    if not process:
        return url
    base, _, name = url.rpartition("/")
    with psycopg.connect(f"{base}/postgres", autocommit=True) as c:
        c.execute("select pg_advisory_lock(424202)")  # one copy at a time: a template must have no other users
        c.execute(f'drop database if exists "{name}_{process}"')
        c.execute(f'create database "{name}_{process}" template "{name}"')
    return f"{base}/{name}_{process}"


STUB = serve()
os.environ |= {
    "DATABASE_URL": test_database(),
    "NEBIUS_BASE_URL": f"http://127.0.0.1:{STUB.server_address[1]}/v1/",
    "NEBIUS_API_KEY": "stub",
    "INTERNAL_TOKEN": "test-token",
    "STORAGE_DRIVER": "local",
    "STORAGE_DIR": tempfile.mkdtemp(prefix="cutcheck-test-"),
    "TAVILY_API_KEY": "",
    "COMPOSIO_API_KEY": "",
    "NO_PROXY": "127.0.0.1,localhost",
    "no_proxy": "127.0.0.1,localhost",
}

import pytest  # noqa: E402
from world import World  # noqa: E402


@pytest.fixture
def stub():
    STUB.requests.clear()
    STUB.tamper = None
    yield STUB
    STUB.tamper = None


@pytest.fixture(scope="session")
def demo_cuts():
    """Both demo cuts, rendered once for each version of the story and shared by every test process."""
    from make_demo_cut import render
    from story import STORIES

    sources = [ROOT / "demo" / "story.py", ROOT / "demo" / "make_demo_cut.py"]
    digest = hashlib.sha256(b"".join(p.read_bytes() for p in sources)).hexdigest()[:12]
    out = Path(tempfile.gettempdir()) / f"cutcheck-demo-{digest}"
    out.mkdir(exist_ok=True)
    with (out / "lock").open("w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        if not (out / "done").exists():
            with ThreadPoolExecutor() as pool:
                list(pool.map(lambda s: render(s, out / f"{s.name}.mp4", "ultrafast"), STORIES.values()))
            (out / "done").touch()
    return out


@pytest.fixture
def world(stub):
    from cutcheck.db import tx

    with tx() as c:
        c.execute("delete from job")
    return World


@pytest.fixture(scope="session")
def demo_brief():
    from story import BRIEF
    from stub_token_factory import brief

    from cutcheck.brief import BriefAnswer, to_fields

    return to_fields(BriefAnswer.model_validate(brief()), BRIEF)
