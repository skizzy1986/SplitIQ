"""row/model/judge.py on constructed bodies (spec-759 §2.6, D11), and the two things the judge needs of trimesh's
contains(): the points it re-casts at random are counted, and their direction is fixed while it runs."""
import numpy as np
import pytest
import trimesh

from row import thresholds as th
from row.model import collide, judge


def _box(lo, hi):
    m = trimesh.creation.box(bounds=[lo, hi])
    return np.asarray(m.vertices, float), np.asarray(m.faces, np.int64)


def _upper_case(push_mm, grow):
    """A 40 mm bone cube and a 10 mm muscle cube beside it, pushed push_mm into the bone along x and scaled by
    ``grow`` in y (its volume grows by that factor), as one posed body with its reference (the cube unmoved)."""
    Vb, Fb = _box([0.0, 0.0, 0.0], [0.04, 0.04, 0.04])
    Vm, Fm = _box([0.04, 0.015, 0.015], [0.05, 0.025, 0.025])
    Vp = Vm.copy()
    Vp[:, 0] -= push_mm / 1e3
    Vp[:, 1] = 0.02 + (Vp[:, 1] - 0.02) * grow
    bones = {'thorax': (Vb, Fb, np.zeros(len(Vb), int))}
    ref = judge.Reference(names=['cube'], cm={}, baseline={'st': np.zeros(len(Vm), bool)},
                          volume={'st': collide.muscle_volumes(Vm, Fm, np.zeros(len(Vm), int))},
                          watertight={'st': {0: True}}, range={})
    return judge.Body(bones=bones, sets={'st': (Vp, Fm, np.zeros(len(Vm), int))}, curve_ends=None), ref


def test_the_upper_body_is_judged_on_depth_and_on_volume_against_length():
    body, ref = _upper_case(push_mm=4.0, grow=1.0)
    r = judge.upper(body, ref, {})
    assert r['max_depth_mm'] == pytest.approx(4.0, abs=1e-6) and not r['ok']
    row = r['muscles'][0]
    assert row['deep'] and not row['volume'] and row['bone'] == 'thorax:0' and r['recast'] == 0
    assert judge.upper(*_upper_case(push_mm=2.0, grow=1.0), {})['ok']                 # 2 mm: inside the 3 mm rule
    # 25 % more volume: a miss judged raw, inside the rule when the muscle lengthened by 20 %
    body, ref = _upper_case(push_mm=0.0, grow=1.25)
    raw = judge.upper(body, ref, {})
    assert raw['volume_out'] and raw['muscles'][0]['volume_pct'] == pytest.approx(25.0, abs=1e-9)
    assert judge.upper(body, ref, {0: 20.0})['ok'] and not judge.upper(body, ref, {0: 14.0})['ok']
    assert (th.UPPER_MAX_DEPTH_MM, th.VOLUME_BAND_PTS) == (3.0, 10.0)


def test_a_vertex_already_inside_at_the_squats_sample_0_is_not_judged():
    body, ref = _upper_case(push_mm=4.0, grow=1.0)
    ref = judge.Reference(names=ref.names, cm={}, baseline={'st': np.ones(8, bool)}, volume=ref.volume,
                          watertight=ref.watertight, range={})
    assert judge.upper(body, ref, {})['max_depth_mm'] == 0.0


def test_comparisons_use_values_rounded_to_2_dp():
    assert not judge.over(3.004, 3.0) and judge.over(3.006, 3.0)


def test_re_cast_points_are_counted_from_trimeshs_own_record():
    log = trimesh.constants.log
    level, handlers = log.level, list(log.handlers)
    with collide.recasts() as rc:
        log.debug('detected %d broken contains test, attempted to fix', 3)
        log.debug('something else %d', 5)
        log.debug('detected %d broken contains test, attempted to fix', 2)
    assert rc.points == 5 and log.level == level and log.handlers == handlers
    log.debug('detected %d broken contains test, attempted to fix', 7)
    assert rc.points == 5


def test_the_re_cast_direction_is_fixed_while_contains_runs():
    keep = trimesh.util._RANDOM_DEFAULT
    with collide._seeded():
        a = trimesh.util.random_generator().random(3)
    with collide._seeded():
        b = trimesh.util.random_generator().random(3)
    assert np.array_equal(a, b) and np.array_equal(a, np.random.default_rng(collide.RECAST_SEED).random(3))
    assert trimesh.util._RANDOM_DEFAULT is keep
    Vb, Fb = _box([0.0, 0.0, 0.0], [0.04, 0.04, 0.04])
    m = trimesh.Trimesh(Vb, Fb, process=False)
    P = np.array([[0.02, 0.02, 0.02], [0.06, 0.02, 0.02]])
    assert collide.contains(m, P).tolist() == [True, False] == collide.contains(m, P, pairs=None).tolist()
    assert trimesh.util._RANDOM_DEFAULT is keep
