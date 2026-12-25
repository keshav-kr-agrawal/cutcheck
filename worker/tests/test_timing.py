import pytest

from cutcheck.timing import (
    Sample,
    compare,
    edges_to_refine,
    find_runs,
    longest,
    required_seconds,
    rule_covers,
    split_gap,
)

LE_15 = {"over_s": 0, "up_to_s": 15, "up_to_inclusive": True, "require": "seconds", "value": 3}
LT_2M = {"over_s": 15, "up_to_s": 120, "up_to_inclusive": False, "require": "fraction", "value": 1 / 3}
GE_2M = {"over_s": 120, "over_inclusive": True, "up_to_s": None, "require": "brand_sections"}


def grid(step, duration):
    return [Sample(f"F{i:04d}", round(i * step, 4)) for i in range(int(duration / step) + 1)]


def visible_between(samples, start, end):
    return {s.label for s in samples if start <= s.ts < end}


@pytest.mark.parametrize("step", [0.25, 0.5, 1.0, 1.5])
@pytest.mark.parametrize("start,end", [(0.4, 3.1), (0.0, 20.0), (7.3, 24.9), (40.0, 47.0)])
def test_bounds_always_contain_the_truth(step, start, end):
    samples = grid(step, 47)
    run = longest(find_runs(samples, visible_between(samples, start, end), 47))
    assert run.lower - 1e-9 <= end - start <= run.upper + 1e-9
    assert abs(run.length - (end - start)) <= step + 1e-9


def test_the_worked_example_from_the_spec():
    samples = grid(0.5, 47)
    run = longest(find_runs(samples, visible_between(samples, 0.4, 3.1), 47))
    required = required_seconds(LT_2M, 47)
    assert required == pytest.approx(15.667, abs=1e-3)
    assert compare(run.lower, run.upper, required) == "fail"


def test_separate_appearances_are_separate_runs():
    samples = grid(1, 30)
    visible = visible_between(samples, 2, 5) | visible_between(samples, 20, 28)
    assert [r.first_seen for r in find_runs(samples, visible, 30)] == [2, 20]


def test_label_on_every_frame_covers_the_whole_video():
    samples = grid(1.5, 12)
    run = longest(find_runs(samples, {s.label for s in samples}, 12))
    assert (run.start, run.upper) == (0, 12)


def test_nothing_visible():
    assert find_runs(grid(1, 10), set(), 10) == []
    assert longest([]) is None


def test_a_frame_id_the_model_made_up_is_refused():
    with pytest.raises(ValueError, match="never sampled"):
        find_runs(grid(1, 10), {"F9999"}, 10)


def test_exactly_one_duration_rule_covers_each_length():
    for duration in (0.5, 14.99, 15, 15.01, 47, 119.99, 120, 600):
        assert sum(rule_covers(r, duration) for r in (LE_15, LT_2M, GE_2M)) == 1
    assert rule_covers(LE_15, 15) and rule_covers(LT_2M, 15.01) and rule_covers(GE_2M, 120)


def test_too_close_to_call_until_the_edges_are_refined():
    samples = grid(1.5, 9)
    true_start, true_end = 0.2, 3.3  # 3.1 s, just over the 3 s rule
    run = longest(find_runs(samples, visible_between(samples, true_start, true_end), 9))
    assert compare(run.lower, run.upper, 3) == "unclear"
    for _ in range(3):
        gaps = edges_to_refine(samples, [run], 9, tolerance=0.04)
        extra = [t for a, b in gaps for t in split_gap(a, b, 5)]
        samples += [Sample(f"R{len(samples) + i}", t) for i, t in enumerate(extra)]
        run = longest(find_runs(samples, visible_between(samples, true_start, true_end), 9))
    assert compare(run.lower, run.upper, 3) == "pass"
    assert run.length == pytest.approx(3.1, abs=0.05)


def test_no_edge_to_refine_at_the_ends_of_the_video():
    samples = grid(1, 5)
    runs = find_runs(samples, {s.label for s in samples}, 5.0)
    assert edges_to_refine(samples, runs, 5.0, 0.05) == []
