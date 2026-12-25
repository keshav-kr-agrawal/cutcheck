"""Private file storage: a local directory in development, S3-compatible object storage when deployed."""

from __future__ import annotations

import re
import shutil
import time
from functools import lru_cache
from pathlib import Path
from typing import Protocol

from .config import settings

KEY = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_\-./]*$")


def check_key(key: str) -> str:
    if not KEY.fullmatch(key) or ".." in key:
        raise ValueError(f"bad storage key: {key!r}")
    return key


class Storage(Protocol):
    def put(self, key: str, path: Path, content_type: str) -> None: ...
    def fetch(self, key: str, to: Path) -> None: ...
    def read(self, key: str) -> bytes: ...
    def delete_prefix(self, prefix: str) -> int: ...
    def older_than(self, prefix: str, seconds: float) -> list[str]: ...


class LocalStorage:
    def __init__(self, root: Path):
        self.root = root

    def _path(self, key: str) -> Path:
        return self.root / check_key(key)

    def put(self, key: str, path: Path, content_type: str) -> None:
        target = self._path(key)
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(path, target)

    def fetch(self, key: str, to: Path) -> None:
        shutil.copyfile(self._path(key), to)

    def read(self, key: str) -> bytes:
        return self._path(key).read_bytes()

    def delete_prefix(self, prefix: str) -> int:
        target = self._path(prefix.rstrip("/"))
        if target.is_dir():
            count = sum(1 for p in target.rglob("*") if p.is_file())
            shutil.rmtree(target)
            return count
        if target.exists():
            target.unlink()
            return 1
        return 0

    def older_than(self, prefix: str, seconds: float) -> list[str]:
        limit = time.time() - seconds
        found = self._path(prefix.rstrip("/")).rglob("*")
        return [str(p.relative_to(self.root)) for p in found if p.is_file() and p.stat().st_mtime < limit]


class S3Storage:
    def __init__(self) -> None:
        import boto3
        from botocore.config import Config

        # Newer SDKs add checksums that S3-compatible stores do not all accept.
        plain = Config(request_checksum_calculation="when_required", response_checksum_validation="when_required")
        self.bucket = settings.s3_bucket
        self.client = boto3.client(
            "s3", endpoint_url=settings.s3_endpoint or None, region_name=settings.s3_region, config=plain
        )

    def put(self, key: str, path: Path, content_type: str) -> None:
        self.client.upload_file(str(path), self.bucket, check_key(key), ExtraArgs={"ContentType": content_type})

    def fetch(self, key: str, to: Path) -> None:
        from botocore.exceptions import ClientError

        try:
            self.client.download_file(self.bucket, check_key(key), str(to))
        except ClientError as e:
            if e.response["Error"]["Code"] in ("404", "NoSuchKey"):
                raise FileNotFoundError(key) from e
            raise

    def read(self, key: str) -> bytes:
        return self.client.get_object(Bucket=self.bucket, Key=check_key(key))["Body"].read()

    def delete_prefix(self, prefix: str) -> int:
        count = 0
        for page in self.client.get_paginator("list_objects_v2").paginate(Bucket=self.bucket, Prefix=check_key(prefix)):
            keys = [{"Key": o["Key"]} for o in page.get("Contents", [])]
            if keys:
                result = self.client.delete_objects(Bucket=self.bucket, Delete={"Objects": keys, "Quiet": True})
                if result.get("Errors"):
                    raise RuntimeError(f"could not delete {len(result['Errors'])} object(s) under {prefix}")
                count += len(keys)
        return count

    def older_than(self, prefix: str, seconds: float) -> list[str]:
        limit = time.time() - seconds
        pages = self.client.get_paginator("list_objects_v2").paginate(Bucket=self.bucket, Prefix=check_key(prefix))
        return [o["Key"] for page in pages for o in page.get("Contents", []) if o["LastModified"].timestamp() < limit]


@lru_cache
def storage() -> Storage:
    return S3Storage() if settings.storage_driver == "s3" else LocalStorage(settings.storage_dir)
