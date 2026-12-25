"""Turns a take from record.cjs into the video: camera moves, pointer, captions and voice.

python demo/compose.py demo/out/take demo/out/rehearsal.mp4
"""

import json
import subprocess
import sys
from bisect import bisect_right
from functools import lru_cache
from multiprocessing import Pool
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

W, H, FPS = 1920, 1080, 30
WINDOW = (160, 36, 1600, 900)  # the product, above the captions so that they never cover it
STAGE = (16, 22, 20)
MOVE_S, FADE_S = 0.9, 0.22
TRAVEL_S = 0.8  # how long the pointer takes to reach a button


def ease(x: float) -> float:
    x = min(max(x, 0.0), 1.0)
    return x * x * x * (x * (6 * x - 15) + 10)


def last(times: list[float], t: float) -> int:
    return max(bisect_right(times, t) - 1, 0)


class Film:
    def __init__(self, take: Path):
        self.take = take
        self.plan = plan = json.loads((take / "take.json").read_text())
        self.shot_t = [s["t"] for s in plan["shots"]]
        self.views = plan["views"]
        self.view_t = [v["t"] for v in self.views]
        w, h = WINDOW[2:]
        self.mask = Image.new("L", (w * 2, h * 2), 0)
        ImageDraw.Draw(self.mask).rounded_rectangle((0, 0, w * 2 - 1, h * 2 - 1), 28, fill=255)
        self.mask = self.mask.resize((w, h), Image.Resampling.LANCZOS)
        size = 4
        arrow = Image.new("RGBA", (40 * size, 40 * size))
        points = [(6, 4), (6, 29), (12.5, 23.5), (17, 33), (21.5, 31), (17.2, 21.8), (25.5, 21.2)]
        ImageDraw.Draw(arrow).polygon(
            [(a * size, b * size) for a, b in points], fill=(23, 33, 31, 255), outline="white", width=2 * size
        )
        self.arrow = arrow.resize((52, 52), Image.Resampling.LANCZOS)

    @lru_cache(maxsize=3)  # noqa: B019
    def picture(self, file: str) -> Image.Image:
        return Image.open(self.take / file).convert("RGB")

    @lru_cache(maxsize=2)  # noqa: B019
    def line(self, file: str) -> Image.Image:
        return Image.open(self.take / file).convert("RGBA")

    def camera(self, t: float) -> tuple[float, float, float]:
        """Moves from wherever it was when the last instruction came, so that a quick change never jumps."""

        def at(i: int, t: float) -> tuple[float, float, float]:
            goal = self.views[i]
            goal = (goal["x"], goal["y"], goal["w"])
            if i == 0 or t >= self.view_t[i] + MOVE_S:
                return goal
            before = at(i - 1, self.view_t[i])
            k = ease((t - self.view_t[i]) / MOVE_S)
            return tuple(a + (b - a) * k for a, b in zip(before, goal, strict=True))

        return at(last(self.view_t, t), t)

    def screen(self, i: int, view: tuple[float, float, float]) -> Image.Image:
        """One shot as the camera sees it, or a card, which fills the frame."""
        shot = self.plan["shots"][i]
        picture = self.picture(shot["file"])
        if shot["card"]:
            return picture
        x, y, w = (v * self.plan["scale"] for v in view)
        wx, wy, ww, wh = WINDOW
        seen = picture.resize((ww, wh), Image.Resampling.LANCZOS, box=(x, y, x + w, y + w * 9 / 16), reducing_gap=2)
        frame = Image.new("RGB", (W, H), STAGE)
        frame.paste(seen, (wx, wy), self.mask)
        return frame

    def state(self, n: int) -> tuple:
        """Everything that decides how frame n looks. Two frames with the same state are the same picture."""
        t = n / FPS
        i = last(self.shot_t, t)
        fade = ease((t - self.shot_t[i]) / FADE_S) if i else 1.0
        shot = self.plan["shots"][i]
        before = self.plan["shots"][i - 1]
        if shot["card"] and before["card"] and t < 3:
            fade = 1.0  # the opening bar is an animation of its own
        view = self.camera(t)
        pointer = None
        for c in self.plan["clicks"]:
            if c["t"] - TRAVEL_S <= t <= c["t"] + 0.7 and not shot["card"]:
                k = ease((t - c["t"] + TRAVEL_S) / TRAVEL_S)
                pointer = (c["x"] + 150 * (1 - k), c["y"] + 90 * (1 - k), round(t - c["t"], 3) if t >= c["t"] else None)
        line = next((c["file"] for c in self.plan["lines"] if c["start"] - 0.05 <= t < c["end"]), None)
        end = self.plan["total"]
        dim = round(min(ease(t / 0.4), ease((end - t) / 0.7)), 3)
        return i, round(fade, 3), tuple(round(v, 2) for v in view), pointer, line, dim

    def draw(self, state: tuple) -> bytes:
        i, fade, view, pointer, line, dim = state
        frame = self.screen(i, view)
        if fade < 1:
            frame = Image.blend(self.screen(i - 1, view), frame, fade)
        elif self.plan["shots"][i]["card"]:
            frame = frame.copy()
        if pointer:
            px, py, since = pointer
            zoom = WINDOW[2] / view[2]
            x, y = WINDOW[0] + (px - view[0]) * zoom, WINDOW[1] + (py - view[1]) * zoom
            if since is not None and since < 0.45:
                ring = Image.new("RGBA", (W, H))
                r, a = 14 + 60 * since, int(200 * (1 - since / 0.45))
                ImageDraw.Draw(ring).ellipse((x - r, y - r, x + r, y + r), outline=(13, 97, 88, a), width=5)
                frame.paste(ring, (0, 0), ring)
            frame.paste(self.arrow, (round(x) - 8, round(y) - 5), self.arrow)
        if line:
            words = self.line(line)
            frame.paste(words, (0, 954), words)
        if self.plan["rehearsal"]:
            ImageDraw.Draw(frame).text(
                (W - 28, H - 14), "Rehearsal, not the real model", (120, 134, 129), ImageFont.load_default(20), "rs"
            )
        if dim < 1:
            frame = Image.blend(Image.new("RGB", (W, H), STAGE), frame, dim)
        return frame.tobytes()


def piece(job: tuple[str, int, int, str]) -> str:
    take, first, stop, out = job
    film = Film(Path(take))
    encoder = subprocess.Popen(
        ["ffmpeg", "-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}", "-r", str(FPS), "-i", "-",
         "-c:v", "libx264", "-preset", "fast", "-crf", "16", "-pix_fmt", "yuv420p", "-threads", "2", out], stdin=subprocess.PIPE,
    )  # fmt: skip
    known, data = None, b""
    for n in range(first, stop):
        state = film.state(n)
        if state != known:
            known, data = state, film.draw(state)
        encoder.stdin.write(data)
    encoder.stdin.close()
    if encoder.wait():
        raise RuntimeError("ffmpeg could not write the picture")
    return out


def main(take: Path, video: Path, workers: int = 3) -> None:
    plan = json.loads((take / "take.json").read_text())
    frames = round(plan["total"] * FPS)
    size = 10 * FPS
    jobs = [(str(take), a, min(a + size, frames), str(take / f"piece-{a:06}.mp4")) for a in range(0, frames, size)]
    with Pool(workers) as pool:
        pieces = pool.map(piece, jobs, chunksize=1)
    listing = take / "pieces.txt"
    listing.write_text("".join(f"file '{Path(p).name}'\n" for p in pieces))
    voice, sound = [], []
    for i, v in enumerate(plan["voice"]):
        voice += ["-i", v["audio"]]
        ms = round(v["start"] * 1000)
        sound.append(f"[{i + 1}:a]aresample=48000,aformat=channel_layouts=stereo,adelay={ms}|{ms}[v{i}]")
    names = "".join(f"[v{i}]" for i in range(len(sound)))
    # -16 LUFS is what people expect from speech on the web.
    mix = (
        ";".join(sound)
        + f";{names}amix=inputs={len(sound)}:normalize=0,loudnorm=I=-16:TP=-1.5:LRA=11,aresample=48000,apad[out]"
    )
    subprocess.run(
        ["ffmpeg", "-y", "-loglevel", "error", "-f", "concat", "-i", str(listing), *voice, "-filter_complex", mix, "-map", "0:v", "-map",
         "[out]", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-t", str(plan["total"]), "-movflags", "+faststart", str(video)], check=True,
    )  # fmt: skip


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]))
