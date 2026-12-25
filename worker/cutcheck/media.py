"""ffprobe and ffmpeg: read a file's facts, plan which frames to sample, extract them with exact timestamps."""

from __future__ import annotations

import hashlib
import json
import re
import subprocess
from bisect import bisect_left
from dataclasses import dataclass
from pathlib import Path

HEAD_TAIL_S = 5.0
HEAD_TAIL_STEP = 0.5
# Low on purpose: a false cut costs one extra frame, a missed one costs timing accuracy.
SCENE_THRESHOLD = 0.15
MAX_SCENES = 40
LONG_SIDE = 1280


class MediaError(Exception):
    """The file cannot be reviewed. The message is shown to the reviewer."""


@dataclass(frozen=True)
class Probe:
    duration: float
    width: int
    height: int
    fps: float
    frame_times: tuple[float, ...]


@dataclass(frozen=True)
class Frame:
    ts: float
    reason: str
    path: Path


def sha256(path: Path) -> str:
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def _run(args: list[str], timeout: int) -> subprocess.CompletedProcess[str]:
    try:
        return subprocess.run(args, capture_output=True, text=True, errors="replace", timeout=timeout, check=True)
    except subprocess.TimeoutExpired as e:
        raise MediaError("The video took too long to read.") from e
    except subprocess.CalledProcessError as e:
        tail = (e.stderr or "").strip().splitlines()[-1:] or ["unknown error"]
        raise MediaError(f"The file could not be read as a video ({tail[0][:200]}).") from e


def probe(path: Path) -> Probe:
    out = _run(
        ["ffprobe", "-v", "error", "-protocol_whitelist", "file", "-select_streams", "v:0", "-show_entries",
         "stream=width,height,avg_frame_rate:stream_side_data=rotation:packet=pts_time,duration_time", "-of", "json",
         str(path)],
        120,
    )  # fmt: skip
    data = json.loads(out.stdout)
    if not data.get("streams"):
        raise MediaError("The file has no video track.")
    stream = data["streams"][0]
    packets = [(float(p["pts_time"]), float(p.get("duration_time") or 0)) for p in data["packets"] if "pts_time" in p]
    if not packets:
        raise MediaError("The video has no readable frames.")
    packets.sort()
    origin = packets[0][0]
    times = tuple(round(t - origin, 6) for t, _ in packets)
    num, _, den = stream["avg_frame_rate"].partition("/")
    fps = float(num) / float(den) if float(den or 0) else 0.0
    last_length = packets[-1][1] or (1 / fps if fps else 0.04)
    width, height = stream["width"], stream["height"]
    rotation = next((abs(int(d["rotation"])) for d in stream.get("side_data_list", []) if "rotation" in d), 0)
    if rotation in (90, 270):
        width, height = height, width
    return Probe(times[-1] + last_length, width, height, fps, times)


def scene_changes(path: Path) -> list[float]:
    """Times of the first frame after each hard cut, strongest cuts kept if there are many."""
    out = _run(
        ["ffmpeg", "-hide_banner", "-nostdin", "-protocol_whitelist", "file", "-i", str(path), "-an", "-sn", "-vf",
         f"scale=320:-2,select='gt(scene,{SCENE_THRESHOLD})',metadata=print:file=-", "-f", "null", "-"],
        300,
    )  # fmt: skip
    cuts = re.findall(r"pts_time:([\d.]+)\s+lavfi\.scene_score=([\d.]+)", out.stdout)
    strongest = sorted(cuts, key=lambda c: -float(c[1]))[:MAX_SCENES]
    return sorted(float(t) for t, _ in strongest)


def base_step(duration: float) -> float:
    return 1.5 if duration <= 180 else 2.0


def plan(info: Probe, scenes: list[float]) -> dict[int, str]:
    """Which frame indexes to extract, and why each was chosen.

    A base rate over the body, a denser one in the first and last five seconds
    where labels and end cards live, and both sides of every hard cut, so that
    anything which appears or goes with a cut is timed to the frame.
    """
    times = info.frame_times
    chosen: dict[int, str] = {}

    def take(t: float, reason: str) -> None:
        chosen.setdefault(nearest(times, t), reason)

    take(0, "head")
    take(times[-1], "tail")
    for cut in scenes:
        index = nearest(times, cut)
        chosen.setdefault(index, "scene")
        if index > 0:
            chosen.setdefault(index - 1, "scene")
    for k in range(int(HEAD_TAIL_S / HEAD_TAIL_STEP) + 1):
        if k * HEAD_TAIL_STEP <= times[-1]:
            take(k * HEAD_TAIL_STEP, "head")
            take(times[-1] - k * HEAD_TAIL_STEP, "tail")
    step, k = base_step(info.duration), 0
    while k * step <= times[-1]:
        take(k * step, "base")
        k += 1
    return dict(sorted(chosen.items()))


def nearest(times: tuple[float, ...], t: float) -> int:
    i = bisect_left(times, t)
    if i == 0:
        return 0
    if i == len(times):
        return len(times) - 1
    return i if times[i] - t < t - times[i - 1] else i - 1


def extract(path: Path, info: Probe, chosen: dict[int, str], into: Path, prefix: str = "f") -> list[Frame]:
    """Decode once and write the chosen frames. Timestamps come from the decoded frames, not from the plan."""
    if not chosen:
        return []
    indexes = sorted(chosen)
    # Match on time with half a frame of slack: packet order and decode order can differ.
    slack = min((b - a for a, b in zip(info.frame_times, info.frame_times[1:], strict=False) if b > a), default=0.04) / 2
    wanted = "+".join(f"lt(abs(t-start_t-{info.frame_times[i]:.6f}),{slack:.6f})" for i in indexes)
    scale = f"scale='if(gt(iw,ih),min({LONG_SIDE},iw),-2)':'if(gt(iw,ih),-2,min({LONG_SIDE},ih))'"
    out = _run(
        ["ffmpeg", "-hide_banner", "-nostdin", "-protocol_whitelist", "file", "-i", str(path), "-an", "-sn",
         "-vf", f"select='{wanted}',{scale},showinfo", "-fps_mode", "passthrough", "-q:v", "3", str(into / f"{prefix}%05d.jpg")],
        600,
    )  # fmt: skip
    stamps = [float(t) for t in re.findall(r"Parsed_showinfo.*?pts_time:\s*(-?[\d.]+)", out.stderr)]
    files = sorted(into.glob(f"{prefix}[0-9]*.jpg"))
    if len(stamps) != len(files) or not files:
        raise MediaError(f"Frame extraction was inconsistent ({len(files)} images, {len(stamps)} timestamps).")
    frames = []
    for ts, file in zip(stamps, files, strict=True):
        frames.append(Frame(round(ts, 4), chosen.get(nearest(info.frame_times, ts), "base"), file))
    return frames
