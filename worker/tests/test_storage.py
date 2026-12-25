"""Object storage, against a local server that speaks S3."""

import dataclasses
import time
import uuid

import pytest

from cutcheck import storage as module
from cutcheck.config import settings


@pytest.fixture
def s3(monkeypatch):
    server = pytest.importorskip("moto.server").ThreadedMotoServer(ip_address="127.0.0.1", port=0)
    server.start()
    host, port = server.get_host_and_port()
    monkeypatch.setenv("AWS_ACCESS_KEY_ID", "test")
    monkeypatch.setenv("AWS_SECRET_ACCESS_KEY", "test")
    bucket = f"cuts-{uuid.uuid4()}"  # every server in one process shares its buckets
    changed = dataclasses.replace(settings, s3_bucket=bucket, s3_endpoint=f"http://{host}:{port}", s3_region="eu-north1")
    monkeypatch.setattr(module, "settings", changed)
    store = module.S3Storage()
    store.client.create_bucket(Bucket=bucket, CreateBucketConfiguration={"LocationConstraint": "eu-north1"})
    yield store
    server.stop()


def test_files_go_in_come_back_and_are_really_deleted(s3, tmp_path):
    (tmp_path / "a").write_bytes(b"frame")
    for key in ("cuts/1/source", "cuts/1/frames/F0001.jpg", "cuts/2/source"):
        s3.put(key, tmp_path / "a", "video/mp4")
    s3.fetch("cuts/1/source", tmp_path / "b")
    assert (tmp_path / "b").read_bytes() == s3.read("cuts/2/source") == b"frame"
    assert s3.delete_prefix("cuts/1/") == 2
    with pytest.raises(FileNotFoundError):
        s3.fetch("cuts/1/source", tmp_path / "c")
    assert s3.read("cuts/2/source") == b"frame"


def test_old_files_are_found_by_age(s3, tmp_path, monkeypatch):
    (tmp_path / "a").write_bytes(b"x")
    s3.put("uploads/t/1", tmp_path / "a", "video/mp4")
    assert s3.older_than("uploads/", 60) == []
    now = time.time()
    monkeypatch.setattr(module.time, "time", lambda: now + 120)
    assert s3.older_than("uploads/", 60) == ["uploads/t/1"]


@pytest.mark.parametrize("key", ["../etc/passwd", "cuts/../x", "/cuts/1", "", "cuts/1\n"])
def test_odd_keys_are_refused(key):
    with pytest.raises(ValueError):
        module.check_key(key)
