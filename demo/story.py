"""The demo cuts, as data: what is on screen, where, and from when to when.

"Acme Glow" is made up and everything drawn here is our own, so the cut can be
shown in public. Because every time is known, the same story is the ground
truth for the tests.
"""

from __future__ import annotations

from dataclasses import dataclass

W, H, FPS = 720, 1280, 25


@dataclass(frozen=True)
class Item:
    text: str
    kind: str  # the kinds in cutcheck.passes.TEXT_KINDS
    start: float
    end: float
    x: int | None  # None centres it
    y: int
    size: int
    fill: str
    ink: str
    pill: bool = True


@dataclass(frozen=True)
class Scene:
    start: float
    end: float
    background: str
    art: str  # talk | bottle | apply | endcard


@dataclass(frozen=True)
class Story:
    name: str
    duration: float
    scenes: tuple[Scene, ...]
    items: tuple[Item, ...]
    caption: str
    transcript: str


SCENES = (
    Scene(0, 6, "#E9C6B0", "talk"),
    Scene(6, 20, "#BFD3C6", "apply"),
    Scene(20, 33, "#E8D9A8", "bottle"),
    Scene(33, 41, "#C9C3E0", "talk"),
    Scene(41, 47, "#1F3D36", "endcard"),
)

TRANSCRIPT = """WEBVTT

00:00:00.500 --> 00:00:05.500
Guys, maine ye serum thirty days tak use kiya

00:00:06.200 --> 00:00:12.000
Acme Glow Serum, bas do drops, subah aur raat

00:00:20.300 --> 00:00:26.000
It is clinically proven to fade dark spots in seven days

00:00:33.200 --> 00:00:39.500
Use code GLOW20 for twenty percent off
"""


def _items(label_end: float, price: str, end_code: bool) -> tuple[Item, ...]:
    items = [
        Item("#ad", "disclosure", 0.4, label_end, 40, 150, 40, "#111111", "#FFFFFF"),
        Item("30 din, ek serum", "subtitle", 0.6, 5.6, None, 960, 50, "#FFF8EE", "#2B1B12"),
        Item("Acme Glow Serum", "product", 6.4, 19.6, None, 980, 50, "#F2FFF7", "#16382C"),
        Item("Clinically proven to fade dark spots", "claim", 20.4, 32.6, None, 960, 30, "#FFFDF0", "#3A2F05"),
        Item("Use code GLOW20", "offer_code", 33.4, 40.6, None, 980, 50, "#F4F1FF", "#241C4A"),
        Item("Acme Glow Serum", "product", 41.0, 47.0, None, 800, 52, "#1F3D37", "#F5EBD2", False),
        Item(price, "price", 41.0, 47.0, None, 900, 96, "#1F3D38", "#FFD65C", False),
    ]
    if end_code:
        items.append(Item("Code GLOW20", "offer_code", 41.0, 47.0, None, 1060, 44, "#FFD65D", "#1F3D36"))
    return tuple(items)


V1 = Story(
    "acme-glow-v1",
    47,
    SCENES,
    _items(3.1, "₹1,299", False),
    "30 din, ek serum, aur glow asli 🌟\nLoved this collab with @acme.glow\n\n#AcmeGlow #skincare #glowup",
    TRANSCRIPT,
)

V2 = Story(
    "acme-glow-v2",
    47,
    SCENES,
    _items(17.4, "₹1,199", True),
    "#ad 30 din, ek serum, aur glow asli 🌟\nUse code GLOW20\n\n#AcmeGlow #skincare #glowup",
    TRANSCRIPT,
)

STORIES = {s.name: s for s in (V1, V2)}

BRIEF = """Acme Glow Serum x creators, December drop (Instagram Reels)

Every video must carry a disclosure. Tag @acme.glow in the caption and use #AcmeGlow.
Mention the 20 percent offer with code GLOW20, and put the code on the end card.
Selling price is ₹1,199 (MRP ₹1,999). Product page: https://acme-glow.example/serum
Show the serum being applied on skin for at least 5 seconds. Finish on the end card with the product name.
Keep it between 30 and 60 seconds.
Do not mention Zenith Skin or any other brand. No medical claims, do not say "cure" or "treatment".

Approved claims:
- Helps reduce the look of dark spots with regular use
- Dermatologically tested
"""
