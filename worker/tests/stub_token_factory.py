"""A stand-in for Token Factory, for tests and local interface work. It is not a model.

It speaks the same HTTP: real requests, real base64 frames, schema-shaped
answers. To "see" a frame it compares each element of the demo stories with the
pixels where that element would be drawn. It knows no timestamps, because the
requests carry none, so timing in the results is entirely the worker's work.

    python tests/stub_token_factory.py 8099     # then NEBIUS_BASE_URL=http://localhost:8099/v1/
"""

from __future__ import annotations

import base64
import io
import json
import re
import sys
import threading
from functools import cache
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

sys.path[:0] = [str(Path(__file__).parents[2] / "demo"), str(Path(__file__).parents[1] / "evals")]
from cases import CASES  # noqa: E402
from make_demo_cut import backdrop, box_of, draw_item  # noqa: E402
from story import BRIEF, SCENES, H, Item, W  # noqa: E402

ITEMS = list(dict.fromkeys((i.text, i.kind, i.x, i.y, i.size, i.fill, i.ink, i.pill) for c in CASES for i in c.story.items))


@cache
def template(index: int) -> tuple[tuple[int, int, int, int], np.ndarray]:
    text, kind, x, y, size, fill, ink, pill = ITEMS[index]
    item = Item(text, kind, 0, 1, x, y, size, fill, ink, pill)
    image = backdrop(SCENES[-1])
    draw_item(ImageDraw.Draw(image), item)
    x0, y0, x1, y1 = box_of(item)
    # Stay inside the rounded corners, which show whatever is behind them.
    inset = round(size * 0.2) if pill else 0
    box = (x0 + inset, y0 + inset, x1 - inset, y1 - inset)
    return box, np.asarray(image.crop(box), dtype=float)


def look(image: Image.Image) -> list[tuple[str, str, list[int]]]:
    best: dict[int, tuple[tuple[float, int], tuple]] = {}
    for index, (text, kind, _, y, *_) in enumerate(ITEMS):
        box, wanted = template(index)
        off = np.abs(np.asarray(image.crop(box), dtype=float) - wanted).mean()
        x0, y0, x1, y1 = box
        found = (text, kind, [x0 * 1000 // W, y0 * 1000 // H, x1 * 1000 // W, y1 * 1000 // H])
        # Two texts drawn in one place ("1,199" and "1,299") differ by one glyph: the closer one wins.
        # "#ad" also matches the start of "#adventure", so between equals the longer one wins.
        rank = (round(off), x0 - x1)
        if off < 9 and (y not in best or rank < best[y][0]):
            best[y] = (rank, found)
    return [found for _, found in best.values()]


def frames_in(parts: list[dict]) -> list[tuple[str, Image.Image]]:
    out, label = [], None
    for part in parts:
        if part["type"] == "text" and (m := re.fullmatch(r"Frame (\w+)", part["text"])):
            label = m.group(1)
        elif part["type"] == "image_url":
            data = base64.b64decode(part["image_url"]["url"].split(",", 1)[1])
            out.append((label, Image.open(io.BytesIO(data)).convert("RGB").resize((W, H))))
    return out


def scene_of(image: Image.Image) -> str:
    corner = np.asarray(image.getpixel((8, 8)), dtype=float)
    colour = lambda s: np.array([int(s.background[i : i + 2], 16) for i in (1, 3, 5)], dtype=float)  # noqa: E731
    return min(SCENES, key=lambda s: np.abs(colour(s) - corner).sum()).art


CLAIMS = {
    r"clinically proven to fade dark spots( in seven days)?": (
        "stronger",
        '"Clinically proven" and "fade" promise more than "helps reduce the look of"',
    ),
    r"दाग-धब्बे जड़ से मिटा देता है": ("stronger", "Removing spots from the root promises more than reducing their look"),
    r"saat din mein daag bilkul gayab": ("stronger", "Gone in seven days promises more than reducing their look"),
    r"dermatologically tested|helps reduce the look of dark spots with regular use": ("same", "The approved wording"),
}


def claims(text: str) -> dict:
    lines = json.loads(text.split("Source lines:\n", 1)[1])
    approved = json.loads(text.split("Approved claims:\n", 1)[1].split("\nSource lines:", 1)[0])
    spots = next((k for k, v in approved.items() if "dark spots" in v[0]), None)
    out = []
    for source, line in lines.items():
        for pattern, (relation, reason) in CLAIMS.items():
            if m := re.search(pattern, line, re.I):
                out.append({
                    "quote": m.group(0), "source": source, "kind": "efficacy", "approved_id": spots,
                    "relation": relation if spots else "no_match", "confidence": 0.93, "reason": reason,
                })  # fmt: skip
    return {"claims": out}


def brief() -> dict:
    return {
        "mentions": [
            {"type": "handle", "value": "@acme.glow", "where": "caption", "quote": "Tag @acme.glow in the caption"},
            {"type": "hashtag", "value": "#AcmeGlow", "where": "caption", "quote": "use #AcmeGlow"},
        ],
        "offer": {"code": "GLOW20", "phrases": ["20 percent off", "20% off", "twenty percent off"], "code_on_end_card": True,
                  "quote": "Mention the 20 percent offer with code GLOW20, and put the code on the end card."},
        "forbidden": [
            {"terms": ["Zenith Skin", "Zenith"], "reason": "competitor", "quote": "Do not mention Zenith Skin or any other brand."},
            {"terms": ["cure", "treatment"], "reason": "medical claims", "quote": 'do not say "cure" or "treatment"'},
        ],
        "visuals": [
            {"what": "the serum being applied on skin", "min_seconds": 5, "quote": "Show the serum being applied on skin for at least 5 seconds."},
            {"what": "an end card with the product name", "min_seconds": None, "quote": "Finish on the end card with the product name."},
        ],
        "approved_claims": [
            {"text": "Helps reduce the look of dark spots with regular use", "quote": "Helps reduce the look of dark spots with regular use"},
            {"text": "Dermatologically tested", "quote": "Dermatologically tested"},
        ],
        "price": {"product": "Acme Glow Serum", "selling": "₹1,199", "list": "₹1,999", "product_url": "https://acme-glow.example/serum",
                  "quote": "Selling price is ₹1,199 (MRP ₹1,999)."},
        "duration": {"min_s": 30, "max_s": 60, "quote": "Keep it between 30 and 60 seconds."},
        "disclosure": None,
        "other_requirements": [],
    }  # fmt: skip


def answer(body: dict) -> dict:
    wanted = body["response_format"]["json_schema"]["name"]
    parts = body["messages"][1]["content"]
    text = "\n".join(p["text"] for p in parts if p["type"] == "text")
    if wanted == "TextAnswer":
        return {
            "frames": [
                {"frame_id": f, "items": [{"text": t, "kind": k, "box": b} for t, k, b in look(i)]} for f, i in frames_in(parts)
            ]
        }
    if wanted == "LabelAnswer":
        return {"frames": [{"frame_id": f, "labels": [{"text": t, "box": b} for t, k, b in look(i) if k == "disclosure"], "qualification": None}
                           for f, i in frames_in(parts)]}  # fmt: skip
    if wanted == "VisualAnswer":
        keys = re.findall(r"^- (\w+): (.+)$", text, re.M)
        shows = {"apply": "applied on skin", "endcard": "end card"}
        return {"frames": [
            {"frame_id": f, "brand_visible": scene_of(i) != "talk", "seen": [k for k, what in keys if shows.get(scene_of(i), "\0") in what]}
            for f, i in frames_in(parts)
        ]}  # fmt: skip
    if wanted == "ClaimAnswer":
        return claims(text)
    if wanted == "CustomAnswer":
        keys = json.loads(text.split("Requirements:\n", 1)[1].split("\nSource lines:", 1)[0])
        return {"results": [{"key": k, "result": "cannot_tell", "quote": None, "source": None, "confidence": 0.5,
                             "reason": "The text and speech do not settle this"} for k in keys]}  # fmt: skip
    if wanted == "BriefAnswer":
        return brief()
    if wanted == "PageFacts":
        m = re.search(r"₹1,199", text)
        return {
            "selling_price_quote": m and m.group(0),
            "list_price_quote": "MRP ₹1,999",
            "offer_quotes": [],
            "availability_quote": None,
        }
    if wanted == "Translation":
        return {"text": text}
    raise ValueError(wanted)


class Handler(BaseHTTPRequestHandler):
    def do_POST(self) -> None:
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        self.server.requests.append(body)
        change = getattr(self.server, "tamper", None)
        reply = answer(body)
        if change:
            reply = change(body, reply)
        images = json.dumps(body["messages"]).count('"image_url": {"url"')
        payload = json.dumps({
            "id": "stub", "object": "chat.completion", "created": 0, "model": body["model"],
            "choices": [{"index": 0, "finish_reason": "stop", "message": {"role": "assistant", "content": json.dumps(reply, ensure_ascii=False)}}],
            "usage": {"prompt_tokens": 900 + 1200 * images, "completion_tokens": 250, "total_tokens": 1150 + 1200 * images,
                      "prompt_tokens_details": {"cached_tokens": 512}},
        }).encode()  # fmt: skip
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def log_message(self, *_) -> None:
        pass


def serve(port: int = 0) -> ThreadingHTTPServer:
    server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    server.requests = []
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


if __name__ == "__main__":
    assert BRIEF
    print("Stub Token Factory (not a model) on", serve(int(sys.argv[1])).server_address)
    threading.Event().wait()
