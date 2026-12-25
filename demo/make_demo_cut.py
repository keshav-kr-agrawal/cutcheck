"""Draw the demo cuts described in story.py and write them, with captions and transcripts, to demo/out/.

    python demo/make_demo_cut.py            # both versions
    python demo/make_demo_cut.py acme-glow-v1
"""

from __future__ import annotations

import subprocess
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

sys.path.insert(0, str(Path(__file__).parent))
from story import FPS, STORIES, H, Item, Scene, Story, W  # noqa: E402

FONTS = (
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    "/usr/share/fonts/dejavu/DejaVuSans-Bold.ttf",
    "/Library/Fonts/Arial Unicode.ttf",
    "DejaVuSans-Bold.ttf",
)


def font(size: int) -> ImageFont.FreeTypeFont:
    for path in FONTS:
        try:
            return ImageFont.truetype(path, size)
        except OSError:
            continue
    raise SystemExit("No bold font found. Install fonts-dejavu.")


def box_of(item: Item) -> tuple[int, int, int, int]:
    """Pixel box of the drawn element, padding included."""
    left, top, right, bottom = font(item.size).getbbox(item.text)
    pad = round(item.size * 0.45) if item.pill else 0
    width = right - left + 2 * pad
    x = (W - width) // 2 if item.x is None else item.x
    return x, item.y, x + width, item.y + bottom - top + 2 * pad


def bottle(d: ImageDraw.ImageDraw, cx: int, top: int, scale: float, glass: str, label: str) -> None:
    def s(v: float) -> int:
        return round(v * scale)

    d.rounded_rectangle((cx - s(28), top, cx + s(28), top + s(90)), s(16), fill="#22201F")
    d.rectangle((cx - s(46), top + s(84), cx + s(46), top + s(120)), fill="#C9A45C")
    d.rounded_rectangle((cx - s(110), top + s(116), cx + s(110), top + s(470)), s(34), fill=glass)
    d.rectangle((cx - s(110), top + s(220), cx + s(110), top + s(380)), fill=label)
    d.text((cx, top + s(278)), "acme", font=font(s(50)), fill="#1F3D36", anchor="mm")
    d.text((cx, top + s(332)), "glow", font=font(s(30)), fill="#1F3D36", anchor="mm")


def face(d: ImageDraw.ImageDraw, cx: int, cy: int, skin: str) -> None:
    d.ellipse((cx - 190, cy - 270, cx + 190, cy + 120), fill="#2A1A14")
    d.rounded_rectangle((cx - 60, cy + 90, cx + 60, cy + 260), 30, fill=skin)
    d.ellipse((cx - 330, cy + 210, cx + 330, cy + 900), fill="#B4543C")
    d.ellipse((cx - 150, cy - 200, cx + 150, cy + 170), fill=skin)
    for ex in (-58, 58):
        d.ellipse((cx + ex - 13, cy - 30, cx + ex + 13, cy - 2), fill="#2A1A14")
    d.arc((cx - 55, cy + 20, cx + 55, cy + 100), 20, 160, fill="#7A2E22", width=9)


def backdrop(scene: Scene) -> Image.Image:
    image = Image.new("RGB", (W, H), scene.background)
    d = ImageDraw.Draw(image)
    if scene.art == "talk":
        face(d, 360, 560, "#C98F6B")
    elif scene.art == "apply":
        face(d, 300, 560, "#C98F6B")
        d.ellipse((330, 590, 420, 650), fill="#F0E3B5")
        bottle(d, 580, 420, 0.7, "#D98B4A", "#F7F1E1")
        d.rounded_rectangle((400, 600, 560, 650), 25, fill="#B97F5D")
    elif scene.art == "bottle":
        d.ellipse((130, 760, 590, 860), fill="#CDBB80")
        bottle(d, 360, 280, 1.15, "#D98B4A", "#F7F1E1")
    else:
        bottle(d, 360, 220, 1.1, "#D98B4A", "#F7F1E1")
    return image


def draw_item(d: ImageDraw.ImageDraw, item: Item) -> None:
    x0, y0, x1, y1 = box_of(item)
    if item.pill:
        d.rounded_rectangle((x0, y0, x1, y1), round(item.size * 0.35), fill=item.fill)
    left, top, _, _ = font(item.size).getbbox(item.text)
    pad = round(item.size * 0.45) if item.pill else 0
    d.text((x0 + pad - left, y0 + pad - top), item.text, font=font(item.size), fill=item.ink)


def frame_at(story: Story, index: int, cache: dict) -> bytes:
    # Compare whole frames, not floats: an element from 0.4 s starts exactly on frame 10.
    def live(part: Item | Scene) -> bool:
        return round(part.start * FPS) <= index < round(part.end * FPS)

    scene = next(s for s in story.scenes if live(s))
    items = tuple(i for i in story.items if live(i))
    key = (scene, items)
    if key not in cache:
        image = backdrop(scene)
        d = ImageDraw.Draw(image)
        for item in items:
            draw_item(d, item)
        cache[key] = image.tobytes()
    return cache[key]


def render(story: Story, target: Path, preset: str = "veryfast") -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    encoder = subprocess.Popen(
        ["ffmpeg", "-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}", "-r", str(FPS),
         "-i", "-", "-f", "lavfi", "-t", str(story.duration), "-i", "anullsrc=r=44100:cl=mono", "-c:v", "libx264",
         "-preset", preset, "-crf", "20", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "32k", "-shortest",
         "-movflags", "+faststart", str(target)],
        stdin=subprocess.PIPE,
    )  # fmt: skip
    cache: dict = {}
    for index in range(round(story.duration * FPS)):
        encoder.stdin.write(frame_at(story, index, cache))
    encoder.stdin.close()
    if encoder.wait():
        raise SystemExit(f"ffmpeg could not write {target}")


def main() -> None:
    out = Path(__file__).parent / "out"
    for name in sys.argv[1:] or STORIES:
        story = STORIES[name]
        render(story, out / f"{name}.mp4")
        (out / f"{name}.caption.txt").write_text(story.caption)
        (out / f"{name}.vtt").write_text(story.transcript)
        print(out / f"{name}.mp4")


if __name__ == "__main__":
    main()
