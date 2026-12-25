"""The worker process: queue threads plus a few internal endpoints for the web app."""

from __future__ import annotations

import hmac
import logging
import os
import threading
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI, Header, HTTPException, Response
from pydantic import BaseModel

from . import handoff, record
from .config import settings
from .db import one, pool, tx
from .jobs import loop
from .model import Model, ModelError
from .passes import translate

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
for name in ("httpx", "httpx2"):  # one line per model call otherwise
    logging.getLogger(name).setLevel(logging.WARNING)


@asynccontextmanager
async def lifespan(_: FastAPI):
    pool()  # opened here, so the threads do not race to open one each
    stop = threading.Event()
    threads = [
        threading.Thread(target=loop, args=(stop,), daemon=True) for _ in range(int(os.environ.get("WORKER_THREADS", "2")))
    ]
    for t in threads:
        t.start()
    yield
    stop.set()


app = FastAPI(title="Cutcheck worker", lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)


def internal(authorization: str = Header("")) -> None:
    if not settings.internal_token:
        raise HTTPException(503, "INTERNAL_TOKEN is not set")
    if not hmac.compare_digest(authorization.encode(), f"Bearer {settings.internal_token}".encode()):
        raise HTTPException(401, "not allowed")


@app.get("/health")
def health() -> dict:
    with tx() as conn:
        queued = one(conn, "select count(*) as n from job where status = 'queued'")
    return {
        "ok": True,
        "queued": queued["n"],
        "model": bool(settings.nebius_api_key),
        "tavily": bool(settings.tavily_api_key),
        "composio": bool(settings.composio_api_key),
    }


@app.get("/record/{cut_id}", dependencies=[Depends(internal)])
def record_pdf(cut_id: str) -> Response:
    try:
        return Response(record.build_pdf(cut_id), media_type="application/pdf")
    except LookupError as e:
        raise HTTPException(404, str(e)) from e


class TranslateIn(BaseModel):
    text: str
    language: str


@app.post("/translate", dependencies=[Depends(internal)])
def translate_message(body: TranslateIn) -> dict:
    try:
        return {"text": translate(Model(), body.text, body.language)}
    except ModelError as e:
        raise HTTPException(502, str(e)) from e


@app.get("/integrations/{team_id}", dependencies=[Depends(internal)])
def integrations(team_id: str) -> dict:
    try:
        return {"configured": True, "connected": handoff.connections(team_id)}
    except handoff.HandoffError as e:
        return {"configured": False, "connected": {}, "message": str(e)}
    except Exception as e:
        raise HTTPException(502, f"Composio could not be reached ({type(e).__name__}).") from e


@app.post("/integrations/{team_id}/{channel}", dependencies=[Depends(internal)])
def connect(team_id: str, channel: str) -> dict:
    try:
        return {"url": handoff.connect_link(team_id, channel)}
    except handoff.HandoffError as e:
        raise HTTPException(400, str(e)) from e
    except Exception as e:
        raise HTTPException(502, f"Composio could not be reached ({type(e).__name__}).") from e
