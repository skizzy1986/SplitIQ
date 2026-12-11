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


def _two_bones_case(baseline=None):
    """A 10 mm muscle cube between two 40 mm bone cubes along x, its four vertices at x = 36 mm 4 mm inside the
    first (the thorax's) and its four at x = 47 mm 2 mm inside the second (the pelvis's)."""
    Va, Fa = _box([0.0, 0.0, 0.0], [0.04, 0.04, 0.04])
    Vb, Fb = _box([0.045, 0.0, 0.0], [0.085, 0.04, 0.04])
    Vm, Fm = _box([0.036, 0.015, 0.015], [0.047, 0.025, 0.025])
    bones = {'thorax': (Va, Fa, np.zeros(len(Va), int)), 'pelvis': (Vb, Fb, np.zeros(len(Vb), int))}
    ref = judge.Reference(names=['cube'], cm={}, volume={'st': collide.muscle_volumes(Vm, Fm, np.zeros(8, int))},
                          baseline={'st': np.zeros(8, bool) if baseline is None else baseline},
                          watertight={'st': {0: True}}, range={})
    return judge.Body(bones=bones, sets={'st': (Vm, Fm, np.zeros(8, int))}, curve_ends=None), ref


def test_each_muscle_keeps_its_deepest_judged_vertex_in_every_bone_part():
    """#906: per bone part a muscle is inside, the deepest of its judged vertices; the muscle's depth is the deepest
    of them, as before."""
    row = judge.upper(*_two_bones_case(), {})['muscles'][0]
    assert row['parts'] == pytest.approx({'thorax:0': 4.0, 'pelvis:0': 2.0}, abs=1e-9)
    assert row['depth_mm'] == pytest.approx(4.0, abs=1e-9) and row['bone'] == 'thorax:0' and row['deep']
    Vm = _box([0.036, 0.015, 0.015], [0.047, 0.025, 0.025])[0]
    row = judge.upper(*_two_bones_case(baseline=Vm[:, 0] < 0.04), {})['muscles'][0]
    assert row['parts'] == pytest.approx({'pelvis:0': 2.0}, abs=1e-9) and row['bone'] == 'pelvis:0'
    assert row['depth_mm'] == pytest.approx(2.0, abs=1e-9) and not row['deep']
    body, ref = _two_bones_case()
    row = judge.upper(judge.Body(bones={}, sets=body.sets, curve_ends=None), ref, {})['muscles'][0]
    assert (row['depth_mm'], row['bone'], row['parts']) == (0.0, None, {})


def test_a_vertex_already_inside_at_the_squats_sample_0_is_not_judged():
    body, ref = _upper_case(push_mm=4.0, grow=1.0)
    ref = judge.Reference(names=ref.names, cm={}, baseline={'st': np.ones(8, bool)}, volume=ref.volume,
                          watertight=ref.watertight, range={})
    assert judge.upper(body, ref, {})['max_depth_mm'] == 0.0


def _frame():
    """An open part: a 60 mm square plate in z = 0 with a 20 mm square hole in its middle, and a tip up and a tip
    down at two corners so that its bounding box has depth."""
    O = [(0, 0), (0.06, 0), (0.06, 0.06), (0, 0.06)]
    I = [(0.02, 0.02), (0.04, 0.02), (0.04, 0.04), (0.02, 0.04)]
    V = np.array([(*p, 0.0) for p in O + I] + [(-0.01, -0.01, 0.01), (0.07, 0.07, -0.01)])
    F = [f for k in range(4) for f in ((k, (k + 1) % 4, 4 + (k + 1) % 4), (k, 4 + (k + 1) % 4, 4 + k))]
    F += [(0, 8, 1), (2, 9, 3)]
    return V, np.array(F, np.int64), np.zeros(len(V), int)


def test_the_parietal_bone_is_judged_on_a_stricter_normal_side():
    """Errata row 21: near thoraxR part 30, an open part, a vertex is inside only when its offset lies within 60
    degrees of the inward normal; every other open part keeps the bare sign. A vertex over the hole, 1 mm to the
    inside of the plate's plane, is 10 mm from the hole's edge along the plate: inside by the bare sign, not by the
    stricter one. One 2 mm to the inside under the plate itself is inside by both."""
    V, F, pid = _frame()
    parts = collide.bone_parts({'thoraxR': (V, F, pid + 30), 'thorax': (V, F, pid + 30)})
    assert [(n, wt) for n, _, wt in parts] == [('thoraxR:30', False), ('thorax:30', False)]
    assert collide.STRICT_SIDE == {'thoraxR:30'} and collide.STRICT_SIDE_DEG == 60.0
    inward = -np.sign(parts[0][1].face_normals[0, 2])                  # the plate's inside, as bone_parts left it
    P = np.array([[0.03, 0.03, 0.001 * inward], [0.01, 0.03, 0.002 * inward]])
    strict, _ = collide.depth(P, parts[:1])
    bare, _ = collide.depth(P, parts[1:])
    assert strict[0] == 0.0 and bare[0] == pytest.approx(np.hypot(0.01, 0.001), abs=1e-9)
    assert strict[1] == pytest.approx(0.002, abs=1e-12) and bare[1] == pytest.approx(0.002, abs=1e-12)
    # #906, measured and not applied: every open part on the stricter side, found by the edge test
    assert judge.strict_side(parts, False) == collide.STRICT_SIDE
    assert judge.strict_side(parts, True) == {'thoraxR:30', 'thorax:30'} == collide.open_parts(parts)
    both, _ = collide.depth(P, parts[1:], strict=judge.strict_side(parts, True))
    assert np.array_equal(both, strict)
    # and through the judge: a muscle with a corner over the hole of an open part other than STRICT_SIDE's reads
    # deep by the bare sign (the default, as every pin is set) and not at all with every_open
    c = np.array([0.03, 0.03, 0.001 * inward])
    Vm, Fm = _box(c - [0.0, 0.0, 0.001 * (inward < 0)], c + [0.001, 0.001, 0.001 * (inward > 0)])
    ref = judge.Reference(names=['cube'], cm={}, volume={'st': collide.muscle_volumes(Vm, Fm, np.zeros(8, int))},
                          baseline={'st': np.zeros(8, bool)}, watertight={'st': {0: True}}, range={})
    body = judge.Body(bones={'thorax': (V, F, pid + 30)}, sets={'st': (Vm, Fm, np.zeros(8, int))}, curve_ends=None)
    assert judge.upper(body, ref, {})['muscles'][0]['depth_mm'] > 3.0
    assert judge.upper(body, ref, {}, every_open=True)['muscles'][0]['depth_mm'] == 0.0


def test_the_squats_own_upper_body_reads_2_99_mm_at_its_sample_19_not_33_61(shipped):
    """The squat's own control read a trapezius vertex 33.61 mm inside the parietal bone at sample 19 only; it was
    beside the bone, its offset 88 degrees from the face's normal."""
    r = judge.upper(judge.squat_body(shipped, 19, ('st', 'lb')), judge.reference(shipped, ('st', 'lb')), {})
    assert round(r['max_depth_mm'], 2) == 2.99 < th.UPPER_MAX_DEPTH_MM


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


def test_a_thigh_row_leaves_its_part_out_of_the_muscles_depth_and_holds_every_other_part():
    """#906: at a thigh row's samples its femur part is left out of that muscle's 3.0 mm test (the stage passes the
    rows of the sample as ``skip``); every other part is judged, and the per-part record keeps the part left out."""
    body, ref = _two_bones_case()
    row = judge.upper(body, ref, {}, skip={0: {'thorax:0'}})['muscles'][0]
    assert row['depth_mm'] == pytest.approx(2.0, abs=1e-9) and row['bone'] == 'pelvis:0' and not row['deep']
    assert row['parts'] == pytest.approx({'thorax:0': 4.0, 'pelvis:0': 2.0}, abs=1e-9)
    for skip in ({0: {'pelvis:0'}}, {0: {'femur_r:0'}}, {1: {'thorax:0'}}, {}):
        row = judge.upper(body, ref, {}, skip=skip)['muscles'][0]
        assert row['depth_mm'] == pytest.approx(4.0, abs=1e-9) and row['bone'] == 'thorax:0' and row['deep']
    assert judge.upper(body, ref, {}, skip={0: {'thorax:0', 'pelvis:0'}})['muscles'][0]['bone'] is None


def test_a_muscle_the_row_holds_rigid_reads_0_against_its_rest_volume():
    """#906: a muscle whose vertices ride one frame, or frames equal at every pose (the thorax and L1), keeps its
    rest shape; judged against its own rest volume it reads 0.00, against the shipped squat's it reads the gap
    between the two."""
    from types import SimpleNamespace

    from row.model import upper
    from row.model.squatdata import TRUNK
    V, F = _box([0.0, 0.0, 0.0], [0.01, 0.02, 0.03])
    turn = np.eye(4)
    turn[:3, :3] = [[0, -1, 0], [1, 0, 0], [0, 0, 1]]
    turn[:3, 3] = [0.1, 0.2, 0.3]
    other = np.eye(4)
    other[:3, 3] = [0.0, 0.05, 0.0]
    poses = [{n: np.eye(4) for n in TRUNK + upper.ST_FRAMES},
             {**{n: np.eye(4) for n in TRUNK + upper.ST_FRAMES}, 'L1': turn, 'thorax': turn, 'L2': other,
              'humerus_r': other}]
    lbW = np.zeros((32, len(TRUNK)))
    lbW[:8, [TRUNK.index('L1'), TRUNK.index('thorax')]] = [0.3, 0.7]      # muscle 0: L1 and the thorax
    lbW[8:16, [TRUNK.index('L2'), TRUNK.index('L1')]] = [0.5, 0.5]       # muscle 1: L2 and L1
    lbW[16:24, TRUNK.index('pelvis_rest')] = 1.0                         # muscle 2: one frame
    lbW[24:, [TRUNK.index('L1'), TRUNK.index('thorax')]] = [1.0, 0.0]    # muscle 3: L1 alone
    stW = np.zeros((16, len(upper.ST_FRAMES)))
    stW[:8, 0] = 1.0                                                     # muscle 4: the thorax alone
    stW[8:, [0, upper.ST_FRAMES.index('humerus_r')]] = [0.5, 0.5]        # muscle 5: thorax and humerus
    rig = SimpleNamespace(st_W=stW, st_mid=np.repeat([4, 5], 8), lb_W=lbW, lb_frames=TRUNK,
                          lb_mid=np.repeat([0, 1, 2, 3], 8))
    found = upper.rigid(rig, poses)
    assert found == {0: ('lb', ('L1', 'thorax')), 2: ('lb', ('pelvis_rest',)), 3: ('lb', ('L1',)),
                     4: ('st', ('thorax',))}
    # muscle 0 posed: the box turned and moved as one; the squat's reference volume is 10 % larger than its rest
    v_rest = collide.muscle_volumes(V, F, np.zeros(8, int))[0]
    ref = judge.Reference(names=['box'], cm={}, baseline={'lb': np.zeros(8, bool)}, volume={'lb': {0: 1.1 * v_rest}},
                          watertight={'lb': {0: True}}, range={})
    posed = judge.apply(turn, V)
    body = judge.Body(bones={}, sets={'lb': (posed, F, np.zeros(8, int))}, curve_ends=None)
    assert round(judge.upper(body, ref, {})['muscles'][0]['volume_pct'], 2) == -9.09
    held = judge.rest_reference(ref, {'lb': (V, F, np.zeros(8, int))}, {0: 'lb'})
    assert round(judge.upper(body, held, {})['muscles'][0]['volume_pct'], 2) == 0.0
    assert ref.volume['lb'][0] == 1.1 * v_rest and held.volume['lb'][0] == v_rest
