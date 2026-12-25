import subprocess

import pytest
from story import V1

from cutcheck.media import MediaError, extract, plan, probe, scene_changes


def test_probe_and_scene_cuts_match_the_story(demo_cuts):
    path = demo_cuts / "acme-glow-v1.mp4"
    info = probe(path)
    assert info.duration == pytest.approx(47, abs=0.05)
    assert (info.width, info.height, info.fps) == (720, 1280, 25)
    assert scene_changes(path) == pytest.approx([s.start for s in V1.scenes[1:]], abs=0.001)


def test_plan_is_dense_where_labels_live_and_brackets_every_cut(demo_cuts):
    info = probe(demo_cuts / "acme-glow-v1.mp4")
    times = [info.frame_times[i] for i in plan(info, [6.0, 20.0, 33.0, 41.0])]
    gaps = list(zip(times, times[1:], strict=False))
    assert times[0] == 0 and times[-1] == info.frame_times[-1]
    assert max(b - a for a, b in gaps) <= 1.5 + 0.04 + 1e-6
    assert max(b - a for a, b in gaps if b <= 5 or a >= 42) <= 0.5 + 0.04 + 1e-6
    assert all((round(c - 0.04, 2), c) in [(round(a, 2), b) for a, b in gaps] for c in (6.0, 20.0, 33.0, 41.0))


def test_extracted_timestamps_are_the_frames_own(demo_cuts, tmp_path):
    path = demo_cuts / "acme-glow-v1.mp4"
    info = probe(path)
    chosen = plan(info, scene_changes(path))
    frames = extract(path, info, chosen, tmp_path)
    assert [f.ts for f in frames] == pytest.approx([info.frame_times[i] for i in chosen], abs=1e-3)
    assert all(f.path.stat().st_size > 1000 for f in frames)


def test_a_file_with_an_offset_start_still_starts_at_zero(demo_cuts, tmp_path):
    shifted = tmp_path / "shifted.ts"
    subprocess.run(["ffmpeg", "-loglevel", "error", "-ss", "38", "-i", demo_cuts / "acme-glow-v1.mp4",
                    "-output_ts_offset", "7", "-c:v", "libx264", "-preset", "ultrafast", "-an", shifted], check=True)  # fmt: skip
    info = probe(shifted)
    assert info.frame_times[0] == 0 and info.duration == pytest.approx(9, abs=0.1)
    frames = extract(shifted, info, {0: "head", 100: "base"}, tmp_path)
    assert [f.ts for f in frames] == pytest.approx([0, 4.0], abs=0.01)


def test_a_file_that_is_not_a_video(tmp_path):
    fake = tmp_path / "x.mp4"
    fake.write_text("not a video")
    with pytest.raises(MediaError):
        probe(fake)
