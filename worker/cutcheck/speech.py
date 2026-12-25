"""Speech to text on our own machine, for cuts that come without a transcript. Off unless SPEECH_MODEL is set.

It runs inside the worker with an open Whisper model, so the sound never goes to a
transcription service. What it hears can be wrong, so findings that rest on it alone
are shown as judgment and never as measured.
"""

from __future__ import annotations

import logging
import subprocess
import threading
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

import numpy as np

from .config import settings
from .media import _run

RATE = 16_000
log = logging.getLogger("cutcheck.speech")
_one_at_a_time = threading.Lock()  # one model in memory, and it uses every core it is given


class SpeechError(Exception):
    """The sound could not be read. The message is shown to the reviewer."""


@dataclass(frozen=True)
class Heard:
    text: str
    start: float
    end: float


@lru_cache(maxsize=1)
def _model():
    try:
        from faster_whisper import WhisperModel
    except ImportError as e:
        raise SpeechError("Speech to text is switched on but not installed. Install the worker with its speech extra.") from e
    return WhisperModel(settings.speech_model, device="cpu", compute_type="int8", download_root=str(settings.speech_dir))


def sound_of(video: Path) -> np.ndarray | None:
    """The sound as Whisper wants it, or None when there is no sound track. Our own ffmpeg does this, because the
    library's decoder breaks with newer releases of the package it depends on."""
    tracks = _run(["ffprobe", "-v", "error", "-protocol_whitelist", "file", "-select_streams", "a", "-show_entries", "stream=index",
                   "-of", "csv=p=0", str(video)], 60)  # fmt: skip
    if not tracks.stdout.strip():
        return None
    try:
        raw = subprocess.run(
            ["ffmpeg", "-v", "error", "-protocol_whitelist", "file,pipe", "-i", str(video), "-vn", "-ac", "1", "-ar", str(RATE),
             "-f", "f32le", "-"], capture_output=True, timeout=300, check=True,
        ).stdout  # fmt: skip
    except (subprocess.CalledProcessError, subprocess.TimeoutExpired) as e:
        raise SpeechError("The sound in this file could not be read.") from e
    return np.frombuffer(raw, dtype=np.float32)


def listen(video: Path) -> list[Heard]:
    """What is said in the video, with times. An empty list means nobody speaks."""
    sound = sound_of(video)
    if sound is None or not len(sound):
        return []
    try:
        with _one_at_a_time:
            # The voice filter matters: on music or silence Whisper otherwise invents sentences.
            parts, _ = _model().transcribe(sound, vad_filter=True, condition_on_previous_text=False)
            found = [p for p in parts if p.text.strip() and not (p.no_speech_prob > 0.6 and p.avg_logprob < -1)]
    except SpeechError:
        raise
    except Exception as e:  # model download, decoding and memory all fail in their own ways
        log.exception("speech to text failed")
        raise SpeechError(f"Cutcheck could not listen to the sound ({type(e).__name__}).") from e
    return [Heard(" ".join(p.text.split()), round(p.start, 2), round(p.end, 2)) for p in found]
