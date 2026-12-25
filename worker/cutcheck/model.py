"""The Token Factory client: structured output only, validated, with every token counted."""

from __future__ import annotations

import base64
import json
import threading
import time
from collections.abc import Sequence
from dataclasses import dataclass, field
from pathlib import Path

import openai
from pydantic import BaseModel, ValidationError

from .config import settings


class ModelError(Exception):
    """The model could not be used. The message is shown to the reviewer."""


@dataclass
class Usage:
    """Token counts as reported by the API's own usage field, never estimated."""

    calls: int = 0
    input_tokens: int = 0
    cached_tokens: int = 0
    output_tokens: int = 0
    images: int = 0
    seconds: float = 0.0
    _lock: threading.Lock = field(default_factory=threading.Lock, repr=False)

    def add(self, usage, images: int, seconds: float) -> None:
        details = getattr(usage, "prompt_tokens_details", None)
        with self._lock:
            self.calls += 1
            self.images += images
            self.seconds += seconds
            if usage:
                self.input_tokens += usage.prompt_tokens
                self.output_tokens += usage.completion_tokens
                self.cached_tokens += getattr(details, "cached_tokens", None) or 0

    @property
    def cost_usd(self) -> float:
        fresh = self.input_tokens - self.cached_tokens
        return (
            fresh * settings.price_input
            + self.cached_tokens * settings.price_cached
            + self.output_tokens * settings.price_output
        ) / 1_000_000

    def as_dict(self) -> dict:
        return {
            "calls": self.calls,
            "images": self.images,
            "input_tokens": self.input_tokens,
            "cached_tokens": self.cached_tokens,
            "output_tokens": self.output_tokens,
            "model_seconds": round(self.seconds, 1),
        }


def image_part(path: Path) -> dict:
    """Frames always travel as base64 from our own storage, so no image host can refuse the fetch."""
    data = base64.b64encode(path.read_bytes()).decode()
    return {"type": "image_url", "image_url": {"url": f"data:image/jpeg;base64,{data}"}}


def _strict(schema: dict) -> dict:
    """JSON Schema with every property required and no extras, which constrained decoding needs."""
    if isinstance(schema, dict):
        if schema.get("type") == "object" and "properties" in schema:
            schema["additionalProperties"] = False
            schema["required"] = list(schema["properties"])
        for value in schema.values():
            if isinstance(value, dict):
                _strict(value)
            elif isinstance(value, list):
                for v in value:
                    if isinstance(v, dict):
                        _strict(v)
    return schema


class Model:
    def __init__(self) -> None:
        if not settings.nebius_api_key:
            raise ModelError("NEBIUS_API_KEY is not set, so no model pass can run.")
        self.usage = Usage()
        self.client = openai.OpenAI(
            base_url=settings.nebius_base_url, api_key=settings.nebius_api_key, max_retries=4, timeout=180
        )

    def ask[T: BaseModel](self, answer: type[T], system: str, content: str | Sequence[dict]) -> T:
        """One question, one validated object. A malformed answer gets one repair attempt."""
        parts = [{"type": "text", "text": content}] if isinstance(content, str) else list(content)
        messages: list[dict] = [{"role": "system", "content": system}, {"role": "user", "content": parts}]
        images = sum(p["type"] == "image_url" for p in parts)
        limit, problem = 8_000, ""
        for _ in range(2):
            started = time.monotonic()
            try:
                reply = self.client.chat.completions.create(
                    model=settings.model_id,
                    messages=messages,
                    temperature=0,
                    max_tokens=limit,
                    reasoning_effort=settings.reasoning_effort,
                    response_format={
                        "type": "json_schema",
                        "json_schema": {
                            "name": answer.__name__,
                            "schema": _strict(answer.model_json_schema()),
                            "strict": True,
                        },
                    },
                )
            except openai.AuthenticationError as e:
                raise ModelError("Token Factory refused the API key.") from e
            except openai.APIStatusError as e:
                raise ModelError(f"Token Factory answered {e.status_code}: {e.message[:300]}") from e
            except openai.APIError as e:
                raise ModelError(f"Token Factory could not be reached ({type(e).__name__}).") from e
            self.usage.add(reply.usage, images, time.monotonic() - started)
            choice = reply.choices[0]
            text = choice.message.content or ""
            if choice.finish_reason == "length":
                problem, limit = "the answer was cut off", limit * 2
                continue
            try:
                return answer.model_validate_json(_unfence(text))
            except ValidationError as e:
                problem = f"the answer did not match the schema ({e.error_count()} errors)"
                messages += [
                    {"role": "assistant", "content": text},
                    {"role": "user", "content": f"That did not match the schema: {_brief(e)}. Send the corrected JSON."},
                ]
        raise ModelError(f"The model gave no usable answer: {problem}.")


def _unfence(text: str) -> str:
    text = text.strip()
    if text.startswith("```"):
        text = text.split("\n", 1)[-1].rsplit("```", 1)[0]
    return text


def _brief(error: ValidationError) -> str:
    return json.dumps([{"at": list(e["loc"]), "problem": e["msg"]} for e in error.errors()[:5]])
