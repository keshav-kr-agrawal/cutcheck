"""Speech to text around the model: what is kept, and that nothing misheard is called measured."""

import subprocess
from types import SimpleNamespace as Part

import numpy as np
import pytest
from story import V1

from cutcheck import review, speech


@pytest.fixture
def whisper(monkeypatch):
    """A stand-in for Whisper that hears what the test says it hears."""
    said: list[Part] = []
    calls = []

    def transcribe(path, **options):
        calls.append(options)
        return iter(said), None

    monkeypatch.setattr(speech, "_model", lambda: Part(transcribe=transcribe))
    changed = review.settings.__class__(**{**review.settings.__dict__, "speech_model": "test"})
    monkeypatch.setattr(review, "settings", changed)
    return Part(said=said, calls=calls)


def part(text, start=33.2, end=36.0, no_speech_prob=0.1, avg_logprob=-0.3):
    return Part(text=text, start=start, end=end, no_speech_prob=no_speech_prob, avg_logprob=avg_logprob)


BAN = {"key": "BRIEF_BAN", "kind": "forbidden_term", "param": {"terms": ["Zenith"], "reason": "competitor"}}


def test_what_is_heard_is_kept_with_its_time_and_is_never_measured(world, demo_cuts, whisper):
    whisper.said += [
        part(" Zenith se   better hai "),
        part("Thanks for watching!", 40, 41, no_speech_prob=0.9, avg_logprob=-1.4),
    ]
    w = world()
    w.brief([BAN])
    cut = w.cut(V1, demo_cuts / "acme-glow-v1.mp4", transcript=False)
    run, found = w.review(cut)
    ban = found["BRIEF_BAN"]
    assert (ban["check_type"], ban["computation"], ban["start_s"]) == ("judgment", None, 33.2)
    assert "can mishear" in ban["observation"]
    assert {c["key"]: c["outcome"] for c in run["checks"]}["BRIEF_BAN"] == "needs_human"
    with w.tx() as c:
        kept = w.one(
            c, "select count(*) as n, min(text) as text, min(source) as source from transcript_segment where cut_id = %s", cut
        )
    assert (kept["n"], kept["text"], kept["source"]) == (1, "Zenith se better hai", "self_hosted_asr")
    w.review(cut)
    assert len(whisper.calls) == 1 and whisper.calls[0]["vad_filter"]


def test_the_same_word_on_screen_or_in_a_supplied_transcript_stays_measured(world, demo_cuts, whisper):
    w = world()
    w.brief([{"key": "BRIEF_BAN", "kind": "forbidden_term", "param": {"terms": ["clinically proven"], "reason": "claim"}}])
    _, found = w.review(w.cut(V1, demo_cuts / "acme-glow-v1.mp4"))
    assert found["BRIEF_BAN"]["check_type"] == "deterministic" and not whisper.calls


def test_a_word_not_heard_is_a_question_and_not_a_measurement(world, demo_cuts, whisper):
    whisper.said.append(part("Use code glow twenty"))
    w = world()
    w.brief(
        [
            {
                "key": "BRIEF_CODE",
                "kind": "required_mention",
                "param": {"type": "offer_code", "value": "SUN50", "where": "speech"},
            }
        ]
    )
    _, found = w.review(w.cut(V1, demo_cuts / "acme-glow-v1.mp4", transcript=False))
    assert found["BRIEF_CODE"]["check_type"] == "judgment"


def test_silence_counts_as_checked_and_failure_does_not(world, demo_cuts, whisper, monkeypatch):
    w = world()
    w.brief([BAN])
    cut = w.cut(V1, demo_cuts / "acme-glow-v1.mp4", transcript=False)
    run, _ = w.review(cut)
    note = {c["key"]: c["note"] for c in run["checks"]}
    assert note["BRIEF_BAN"] == "Not found in the caption, on screen or in speech."

    def broken():
        raise speech.SpeechError("Cutcheck could not listen to the sound (OSError).")

    monkeypatch.setattr(speech, "_model", broken)
    run, _ = w.review(cut)
    assert run["status"] == "done"  # the rest of the review stands
    assert run["observations"]["unavailable"]["speech"].startswith("Cutcheck could not listen")
    assert {c["key"]: c["note"] for c in run["checks"]}["BRIEF_BAN"] == "Not found. Not checked: speech."


def test_the_sound_is_read_at_the_rate_whisper_expects(tmp_path):
    tone = tmp_path / "tone.mp4"
    subprocess.run(["ffmpeg", "-loglevel", "error", "-f", "lavfi", "-i", "color=c=red:s=64x64:d=2", "-f", "lavfi", "-i",
                    "sine=frequency=440:sample_rate=44100:duration=2", str(tone)], check=True)  # fmt: skip
    sound = speech.sound_of(tone)
    assert len(sound) == pytest.approx(2 * 16_000, rel=0.05) and 0.05 < abs(sound).max() <= 1
    assert abs(np.fft.rfft(sound[:16_000])).argmax() == pytest.approx(440, abs=2)


def test_a_video_without_a_sound_track_is_silent(tmp_path):
    mute = tmp_path / "mute.mp4"
    subprocess.run(["ffmpeg", "-loglevel", "error", "-f", "lavfi", "-i", "color=c=red:s=64x64:d=1", str(mute)], check=True)
    assert speech.listen(mute) == []
