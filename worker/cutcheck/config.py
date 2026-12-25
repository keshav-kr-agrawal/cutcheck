"""Settings, read once from the environment."""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path


def _env(name: str, default: str = "") -> str:
    return os.environ.get(name, "").strip() or default


@dataclass(frozen=True)
class Settings:
    database_url: str = field(default_factory=lambda: _env("DATABASE_URL"))
    app_url: str = field(default_factory=lambda: _env("APP_URL", "http://localhost:3000"))
    internal_token: str = field(default_factory=lambda: _env("INTERNAL_TOKEN"))

    # Token Factory, called directly. The base URL is overridable only so tests can point at a local stub.
    nebius_api_key: str = field(default_factory=lambda: _env("NEBIUS_API_KEY"))
    nebius_base_url: str = field(default_factory=lambda: _env("NEBIUS_BASE_URL", "https://api.tokenfactory.nebius.com/v1/"))
    model_id: str = field(default_factory=lambda: _env("NEBIUS_MODEL", "nvidia/Nemotron-3.5-Super-VL"))
    reasoning_effort: str = field(default_factory=lambda: _env("NEBIUS_REASONING_EFFORT", "low"))
    # USD per million tokens, from the Nebius model page on 2026-12-25.
    price_input: float = field(default_factory=lambda: float(_env("NEBIUS_PRICE_INPUT", "0.30")))
    price_cached: float = field(default_factory=lambda: float(_env("NEBIUS_PRICE_CACHED", "0.06")))
    price_output: float = field(default_factory=lambda: float(_env("NEBIUS_PRICE_OUTPUT", "0.90")))
    model_concurrency: int = field(default_factory=lambda: int(_env("MODEL_CONCURRENCY", "4")))
    frames_per_call: int = field(default_factory=lambda: int(_env("FRAMES_PER_CALL", "8")))

    tavily_api_key: str = field(default_factory=lambda: _env("TAVILY_API_KEY"))
    composio_api_key: str = field(default_factory=lambda: _env("COMPOSIO_API_KEY"))

    storage_driver: str = field(default_factory=lambda: _env("STORAGE_DRIVER", "local"))
    storage_dir: Path = field(default_factory=lambda: Path(_env("STORAGE_DIR", "./data")).resolve())
    s3_bucket: str = field(default_factory=lambda: _env("S3_BUCKET"))
    s3_endpoint: str = field(default_factory=lambda: _env("S3_ENDPOINT"))
    s3_region: str = field(default_factory=lambda: _env("S3_REGION", "eu-north1"))

    # A Whisper model name such as "large-v3-turbo". Empty means only supplied transcripts are read.
    speech_model: str = field(default_factory=lambda: _env("SPEECH_MODEL"))
    speech_dir: Path = field(default_factory=lambda: Path(_env("SPEECH_DIR", "~/.cache/cutcheck-speech")).expanduser())

    max_video_s: float = field(default_factory=lambda: float(_env("MAX_VIDEO_SECONDS", "900")))
    max_video_bytes: int = field(default_factory=lambda: int(_env("MAX_VIDEO_MB", "500")) * 1024 * 1024)
    nightly_backup: bool = field(default_factory=lambda: _env("NIGHTLY_BACKUP") == "1")
    registry_path: Path = field(
        default_factory=lambda: Path(
            _env("RULE_REGISTRY", str(Path(__file__).resolve().parents[2] / "rules" / "registry.json"))
        )
    )


settings = Settings()
