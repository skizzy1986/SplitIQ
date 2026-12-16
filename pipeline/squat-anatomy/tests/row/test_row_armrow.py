"""The rowing arm solve (row/model/armrow.py): the signed clearance and its bound, a cost with no shoulder and no
body term, both caps passed, a capped solve refused, the two readout conventions, the shoulder's axial rotation in
Z-X-Y with its measured range (spec-759 errata row 14), the carried chain and the grip's rule (row 15), the hand
closed on the handle (row 16), the forearm's own turn, the two passes with the hold and the row's elbow hinge (#956),
and the committed solve."""
import dataclasses
from types import SimpleNamespace

import numpy as np
import pytest
from scipy.optimize import OptimizeResult
from scipy.special import logsumexp
from scipy.spatial.transform import Rotation as Rot

from core.arm import Arm
from core.geom import inv, rot_about, tpts
from core.skin import group_of_pid
from row import references
from row import thresholds as th
from row.model import armrow, elbowaxis, erg, stroke
from row.stages import armik
from squat.inputs import STL_BUILD


@pytest.fixture(scope='module')
def arm_stroke(shipped, ctx, stroke_cache, need_stl):
    """The solve's inputs, rebuilt from the committed stroke (the arm reads six STLs)."""
    need_stl(STL_BUILD)
    return armik.setup(shipped, ctx, stroke_cache)


@pytest.fixture(scope='module')
def x_squat(paths):
    return np.load(paths.v3 / 'armik4_x.npy')


# ---------------------------------------------------------------- the signed clearance (no data)

def _box(x0, x1, y0, y1, z0, z1):
    return np.array([[x, y, z] for x in (x0, x1) for y in (y0, y1) for z in (z0, z1)], float)


def test_the_trunk_front_is_read_at_the_handle_height_near_the_mid_plane():
    body = np.vstack([_box(0.10, 0.30, 0.72, 0.78, -0.15, 0.15),          # the body at handle height
                      _box(0.10, 0.45, 0.90, 1.00, -0.15, 0.15),          # further forward, but above the band
                      _box(0.10, 0.50, 0.72, 0.78, 0.25, 0.30)])          # and beside it, beyond 0.20 m
    assert armrow.body_front(body, 0.75) == 0.30
    assert armrow.body_front(body, 0.78 + armrow.BAND_Y - 1e-4) == 0.30       # the band's edge still sees the box
    assert armrow.body_front(body, 0.93) == 0.45
    with pytest.raises(ValueError, match='no body vertex'):
        armrow.body_front(body, 0.40)


def test_a_handle_20_mm_inside_a_box_body_reads_minus_20_mm():
    front, r = armrow.body_front(_box(0.10, 0.30, 0.72, 0.78, -0.15, 0.15), 0.75), 0.016
    assert armrow.clearance(front - 0.020 + r, r, front) == pytest.approx(-0.020, abs=1e-15)
    assert armrow.clearance(front + r, r, front) == pytest.approx(0.0, abs=1e-15)          # touching
    assert armrow.clearance(armrow.lower_bound(front, r), r, front) == pytest.approx(armrow.CLEARANCE, abs=1e-15)
    assert armrow.CLEARANCE == 0.005 and (armrow.BAND_Y, armrow.BAND_Z) == (0.04, 0.20)


# ---------------------------------------------------------------- the shoulder's axial rotation (no data)

def _yxy(plane, elev, er):
    """The humerus's frame in the thorax's from ISB angles as core.arm.Arm.isb_angles reads them back: Y(plane),
    X(-elevation), Y(-er)."""
    return Rot.from_euler('YXY', [plane, -elev, -er], degrees=True).as_matrix()


def _isb(R):
    """core.arm.Arm.isb_angles itself, run on a humerus frame R given in the thorax's."""
    return Arm.isb_angles(SimpleNamespace(hum_frame=lambda Th: (R, None, None), TF=np.eye(3)), None)


def _wrap(a):
    return (a + 180) % 360 - 180


def test_the_axial_rotation_is_the_clinical_rotation_with_the_arm_at_the_side():
    """Arm at the side, elbow bent: Z-X-Y's third angle is the forearm's turn from straight ahead, + outward."""
    for phi in (-70.0, -20.0, 0.0, 35.0, 67.0):
        R = Rot.from_euler('y', -phi, degrees=True).as_matrix()       # the anterior axis turned outward by phi
        assert armrow.zxy_axial(R) == pytest.approx(phi, abs=1e-9)
        forearm = R[:, 0]                                               # flexing the elbow swings it onto this
        assert np.degrees(np.arctan2(forearm[2], forearm[0])) == pytest.approx(phi, abs=1e-9)


@pytest.mark.parametrize('elev', [10.0, 60.0, 90.0, 118.9, 170.0])
@pytest.mark.parametrize('er', [-72.2, -41.0, 0.0, 60.0, 113.0])
def test_on_the_sagittal_plane_zxy_is_isb_yxy_less_90_in_flexion_and_plus_90_in_extension(elev, er):
    """The conversion of the source's sagittal-plane figures: exact at any elevation on that plane."""
    for plane, shift in ((90.0, -90.0), (-90.0, 90.0)):
        R = _yxy(plane, elev, er)
        back = _isb(R)
        assert (back['plane'], back['elev'], back['er']) == pytest.approx((plane, elev, er), abs=1e-9)
        assert _wrap(armrow.zxy_axial(R) - (er + shift)) == pytest.approx(0.0, abs=1e-9)
        # and Z-X-Y's first two angles are the flexion (or extension) and no adduction
        assert Rot.from_matrix(R).as_euler('ZXY', degrees=True)[:2] == pytest.approx(
            (elev if plane > 0 else -elev, 0.0), abs=1e-9)


def test_zxy_keeps_one_zero_where_isb_yxy_turns_its_zero_by_180_degrees():
    """The arm swung in the sagittal plane from flexion to extension with no turn about its own axis: Z-X-Y reads
    the same axial rotation all the way, ISB Y-X-Y jumps by 180 degrees where the arm passes the trunk."""
    reads = [(armrow.zxy_axial(R), _isb(R)['er']) for R in (Rot.from_euler('ZXY', [f, 0.0, -25.0], degrees=True)
                                                             .as_matrix() for f in np.arange(119.0, -36.0, -5.0))]
    zxy, yxy = np.array(reads).T
    assert np.abs(zxy - 25.0).max() < 1e-9
    assert _wrap(yxy[0] - yxy[-1]) == pytest.approx(180.0, abs=1e-6) or _wrap(yxy[0] - yxy[-1]) == pytest.approx(
        -180.0, abs=1e-6)


def test_the_axial_range_is_the_sources_measured_figures():
    """External: the arm at the side, where the source's angle is Z-X-Y's. Internal: the sagittal plane at 90
    degrees, from the source's zero there (the forearm level across the body), which Z-X-Y reads as -90."""
    assert armrow.LIMITS['axial'] == armrow.AXIAL == (-131.0, 67)
    assert set(armrow.LIMITS) == {'axial', 'elev', 'plane', 'elbow', 'forearm'}             # forearm: errata row 23
    assert {k: armrow.LIMITS[k] for k in ('elev', 'plane', 'elbow')} == dict(elev=(0, 120), plane=(-100, 110),
                                                                             elbow=(0, 145))
    # the source's zero in the sagittal plane at 90 degrees: the forearm level, pointing across the body
    R = _yxy(90.0, 90.0, 0.0)
    assert R[:, 0] == pytest.approx((0.0, 0.0, -1.0), abs=1e-12)
    assert armrow.zxy_axial(R) == pytest.approx(armrow.AXIAL_SAGITTAL, abs=1e-9)
    q = dict(references.resolve('mccully2005')['quotes'])
    assert q['Table I, active'].startswith('ER 67 ± 17 ') and ' –41 ± 14' in q['Table I, active']
    assert 'only external rotation was assessed with the arm at the side' in q['the arm at the side']


# ---------------------------------------------------------------- the cost and the caps

@pytest.mark.stl
def test_the_cost_has_no_shoulder_and_no_body_term(arm_stroke, x_squat):
    assert armrow.TERMS == ('pen', 'snug', 'wrist', 'limits', 'elbow', 'grip', 'knuckle', 'reg', 'thumb')
    p = armrow.problem(arm_stroke, 0, x_squat)
    assert not {f.name for f in dataclasses.fields(p)} & {'body', 'front', 'shoulder'}     # nothing to read them from
    t, info = armrow.terms(x_squat, 0.2, p)
    assert tuple(t) == armrow.TERMS and tuple(info) == armrow.INFO
    assert armrow.cost(np.r_[x_squat, 0.2], p) == pytest.approx(sum(t.values()), rel=1e-15)
    # the elbow's term is the data's angle: 2e2 rad(e - target)^2
    assert t['elbow'] == pytest.approx(2e2 * np.radians(info['elbow'] - p.elbow) ** 2)
    # frozen fingers: 8 unknowns give the same cost as all 22
    assert armrow.cost(np.r_[x_squat[:7], 0.2], p, x_squat[7:]) == armrow.cost(np.r_[x_squat, 0.2], p)
    # the limited axial rotation is Z-X-Y's, read from the arm's own ISB humerus frame
    Th = p.arm.transforms(x_squat)['hum'] @ p.arm.Tcur[0]
    H, _, _ = p.arm.hum_frame(Th)
    assert info['axial'] == armrow.zxy_axial(p.arm.TF.T @ H) == armrow.axial(p.arm, Th)


@pytest.mark.stl
def test_the_grip_and_knuckle_terms_read_the_hands_ulnar_edge_along_the_bent_grip(arm_stroke, x_squat):
    """Spec-759 errata row 23: the grip's half of the handle runs straight from its centre, turned by the published
    10° bend; the hand's ulnar bone edge, along it from the centre, is pulled to the handle's end less the soft
    tissue and is never let past that; the edge is read from each bone's convex hull, which holds its furthest
    point along any line."""
    p = armrow.problem(arm_stroke, 0, x_squat)
    end = 0.495 / 2 / np.cos(np.radians(10.0))
    assert p.bend == pytest.approx(np.radians(10.0)) and p.edge_max == pytest.approx(end)
    assert p.edge_target == pytest.approx(end - 0.010)
    t, info = armrow.terms(x_squat, 0.2, p)
    e = info['edge']
    arm = p.arm
    C = arm.transforms(x_squat)
    c, u = armrow.grip_line(p.T_thorax, 0.2, p.handle_y, p.bend)
    every = max(armrow.along(tpts(C[group_of_pid(int(q))], arm.Pr[arm.pidr == q]), c, u)[0].max()
                for q in np.unique(arm.pidr) if 3 <= q <= 29)
    assert e == pytest.approx(every, abs=1e-12)                                 # the levels read the true edge
    # the cost reads a smooth maximum of the hull points, never more than tau ln(n) above the true edge
    s = np.concatenate([armrow.along(tpts(C[grp], P), c, u)[0] for grp, P in armrow.hand_hull(arm)])
    smooth = armrow.EDGE_TAU * logsumexp(s / armrow.EDGE_TAU)
    assert e <= smooth <= e + armrow.EDGE_TAU * np.log(len(s)) and armrow.EDGE_TAU * np.log(len(s)) < 0.001
    assert t['grip'] == pytest.approx(5e2 * (smooth - p.edge_target) ** 2)
    assert t['knuckle'] == pytest.approx(1e4 * max(0.0, smooth - p.edge_target) ** 2)
    inside = dataclasses.replace(p, edge_target=smooth + 0.01)
    assert armrow.terms(x_squat, 0.2, inside)[0]['knuckle'] == 0.0
    # the grip's line: its centre the handle's, its direction turned toward the rower
    assert np.allclose(p.T_thorax[:3, :3] @ u, [-np.sin(p.bend), 0.0, np.cos(p.bend)], atol=1e-12)


@pytest.mark.stl
def test_the_thumb_term_keeps_the_thumb_under_the_handles_axis(arm_stroke, x_squat):
    """Concept2: "Wrap your fingers comfortably around the handle with your thumbs underneath." The thumb's distal
    phalanx above the axis costs 1e4 per square metre; at or below it, nothing."""
    p = armrow.problem(arm_stroke, 0, x_squat)
    t, info = armrow.terms(x_squat, 0.2, p)
    h = info['thumb']
    C = p.arm.transforms(x_squat)
    tip = tpts(p.T_thorax @ C[group_of_pid(armrow.THUMB_TIP)], p.arm.HV[armrow.THUMB_TIP]).mean(0)
    assert h == pytest.approx(tip[1] - p.handle_y, abs=1e-12)
    assert t['thumb'] == pytest.approx(1e4 * max(0.0, h) ** 2)
    low = dataclasses.replace(p, handle_y=p.handle_y + h + 0.001)
    assert armrow.terms(x_squat, 0.2, low)[0]['thumb'] == 0.0
    quote = dict(references.resolve('concept2Grip')['quotes'])['the grip']
    assert 'thumbs underneath' in quote


@pytest.mark.stl
def test_the_forearms_measure_is_the_radius_own_turn_on_the_ulna(arm_stroke, x_squat):
    """#956: the forearm's turn is x[4] in degrees less PRO_ZERO_DEG whatever the rest of the arm does. It reads the
    radius against the ulna and no landmark of the humerus, so the shoulder and the elbow cannot move it."""
    assert armrow.PRO_ZERO_DEG == 4.12
    arm = arm_stroke.arms[0]
    rng = np.random.default_rng(956)
    for _ in range(5):
        x = x_squat + np.r_[rng.uniform(-1.0, 1.0, 7), np.zeros(14)]
        x[4] = rng.uniform(-3.0, 3.0)                                       # within half a turn of zero either way
        turn = armrow.pronation(arm, arm.transforms(x))
        assert turn == pytest.approx(np.degrees(x[4]) - 4.12, abs=1e-9)
        x[:4] = x_squat[:4] + rng.uniform(-1.0, 1.0, 4)                     # the shoulder and the elbow, nothing else
        assert armrow.pronation(arm, arm.transforms(x)) == pytest.approx(turn, abs=1e-9)


@pytest.mark.stl
def test_the_forearms_zero_is_neutral_by_bodyparts3ds_own_pose(arm_stroke):
    """#956: with each bone where its BodyParts3D STL has it (the anatomical position, the palm forward) the forearm
    reads 83.92 degrees of supination, 1.08 short of Soucie's 85.0 of full supination. The zero's other measure, the
    arm model's own forearm coordinate, is in test_row_elbowaxis.py."""
    arm = arm_stroke.base
    stl = {group: inv(arm.Tcur[part]) for part, group in enumerate(('hum', 'uln', 'rad'))}
    turn = armrow.pronation(arm, stl)
    assert turn == pytest.approx(-83.92, abs=0.05) and armrow.FOREARM[0] < turn


def test_the_forearms_limit_is_soucies_range_on_that_measure():
    """Soucie et al.'s means for men aged 20 to 44 (supination 85.0°, pronation 76.9°), on the radius's own turn."""
    assert armrow.LIMITS['forearm'] == armrow.FOREARM == (-85.0, 76.9)
    q = dict(references.resolve('soucie2011')['quotes'])
    assert '76.9 (75.6 – 78.2)' in q['ages 20 to 44, pronation'] and '85.0 (83.8 – 86.2)' in q['ages 20 to 44, supination']


@pytest.mark.stl
def test_pass_1_leaves_out_the_forearms_upper_wall_and_nothing_else(arm_stroke, x_squat):
    """#956: the forearm's limit weighs 3e3 per square radian past it, as every limit does. With ``forearm_wall``
    False (pass 1) its upper side adds nothing; its lower side and every other term are as they were."""
    assert armrow.WALL == 3e3
    p = armrow.problem(arm_stroke, 0, x_squat)
    lo, hi = armrow.FOREARM
    wall = 3e3 * np.radians(10.0) ** 2
    for turn, left_out in ((hi + 10.0, wall), (lo - 10.0, 0.0), (0.0, 0.0)):
        x = x_squat.copy()
        x[4] = np.radians(turn + armrow.PRO_ZERO_DEG)
        full, free = armrow.terms(x, 0.2, p)[0], armrow.terms(x, 0.2, p, forearm_wall=False)[0]
        assert full['limits'] - free['limits'] == pytest.approx(left_out, rel=1e-9, abs=1e-12)
        assert {k: v for k, v in full.items() if k != 'limits'} == {k: v for k, v in free.items() if k != 'limits'}
        assert armrow.cost(np.r_[x, 0.2], p, None, False) == pytest.approx(sum(free.values()), rel=1e-15)
        if turn < lo:
            assert free['limits'] >= wall * (1 - 1e-9)                      # past full supination the wall stays


@pytest.mark.stl
def test_the_rows_arm_takes_the_hinge_it_is_given_and_the_squats_arm_is_not_changed(ctx, need_stl):
    """#956: with a hinge, arm_at returns the same Arm class with its elbow turning about that hinge; without one,
    and in the squat's own arm either way, nothing changes."""
    need_stl(STL_BUILD)
    gp0 = np.load(ctx.paths.require('v3/girdle_p.npy', 'fixed'))
    squat = ctx.arm
    before = [np.array(v, float).tobytes() for v in squat.ELB]
    same = armrow.arm_at(squat, ctx.girdle, gp0, 5.0, 0.016)
    row = armrow.arm_at(squat, ctx.girdle, gp0, 5.0, 0.016, elb=elbowaxis.ROW_ELB)
    assert type(row) is type(same) is type(squat) is Arm and same.ELB is squat.ELB
    assert row.ELB[0] is elbowaxis.ROW_ELB[0] and row.ELB[1] is elbowaxis.ROW_ELB[1] and row.ELB[2] == squat.ELB[2]
    assert [np.array(v, float).tobytes() for v in squat.ELB] == before
    x = np.zeros(squat.NV)
    at_rest = same.transforms(x), row.transforms(x)
    assert all(np.array_equal(at_rest[0][g], at_rest[1][g]) for g in at_rest[0])    # a hinge matters once it turns
    x[3] = np.radians(-40.0)
    for arm in (same, row):
        C = arm.transforms(x)
        assert np.abs(inv(C['hum']) @ C['uln'] - rot_about(arm.ELB[0], x[3], arm.ELB[1])).max() < 1e-12
    assert np.abs(same.transforms(x)['uln'] - row.transforms(x)['uln']).max() > 1e-3


@pytest.mark.stl
@pytest.mark.parametrize('stage, options', [('grip', dict(maxfun=100000, maxiter=5000)),
                                            ('sample', dict(maxfun=20000, maxiter=2000))])
def test_both_caps_are_passed_to_every_solve(arm_stroke, x_squat, monkeypatch, stage, options):
    seen, walls = [], []

    def spy(fun, z0, args, method, bounds, options):
        seen.append((method, dict(options), len(z0), bounds[-1]))
        walls.append(args[-1])
        return OptimizeResult(x=np.asarray(z0, float), fun=fun(z0, *args), status=0, nfev=1, nit=0)
    monkeypatch.setattr(armrow, 'minimize', spy)
    assert armrow.GRIP_OPTIONS == dict(maxfun=100000, maxiter=5000)
    assert armrow.SAMPLE_OPTIONS == dict(maxfun=20000, maxiter=2000)
    p = armrow.problem(arm_stroke, 0, x_squat)
    hb = armrow.handle_bounds(arm_stroke, 0)
    if stage == 'grip':
        armrow.grip(p, x_squat, arm_stroke.base, hb, float(arm_stroke.elbow_sd[0]), log=lambda *a: None)
        assert len(seen) == 10 and all(n == 22 for _, _, n, _ in seen)              # each start twice: in, then out
        assert armrow.CARRY_IN == 0.020
    else:
        armrow._solve(np.r_[x_squat[:7], 0.2], p, [(None, None)] * 7 + [hb], armrow.SAMPLE_OPTIONS, x_squat[7:])
        assert len(seen) == 1 and seen[0][2] == 8
    assert all(m == 'L-BFGS-B' and o == options and b == hb for m, o, _, b in seen)
    assert all(wall is False for wall in walls)             # #956: each is pass 1, the forearm's upper wall left out
    assert hb[0] == pytest.approx(arm_stroke.front[0] + arm_stroke.handle_r + 0.005)


@pytest.mark.parametrize('second, move, reproduced', [(0, 0.5, False), (2, 0.5, False), (2, 0.0, True),
                                                      (2, armrow.SAME_POINT, True), (1, 0.0, False)])
def test_a_line_search_that_gives_up_is_restarted_once_from_where_it_stopped(monkeypatch, second, move, reproduced):
    """L-BFGS-B's status 2 (its line search gives up; not a cap): the solve is run once more from where it stopped,
    both runs' counts added, and what the restart ends on stands. It reproduces the failure when it too ends on
    status 2 within SAME_POINT of where it began (errata row 27); only then may a status 2 stand."""
    calls = []

    def fake(fun, z0, args, method, bounds, options):
        calls.append(np.asarray(z0, float).copy())
        first = len(calls) == 1
        return OptimizeResult(x=np.asarray(z0, float) + (1.0 if first else move), fun=0.0,
                              status=armrow.ABNORMAL if first else second, nfev=10, nit=3)
    monkeypatch.setattr(armrow, 'minimize', fake)
    monkeypatch.setattr(armrow, 'terms', lambda x, hx, p, forearm_wall: ({}, {}))
    r, _, _ = armrow._solve(np.zeros(8), None, [(None, None)] * 7 + [(-1.0, 1.0)], dict(maxfun=5, maxiter=5),
                            np.zeros(14))
    assert armrow.ABNORMAL == 2 and armrow.SAME_POINT == 1e-6
    assert len(calls) == 2 and np.array_equal(calls[1], calls[0] + 1.0) and (r.nfev, r.nit) == (20, 6)
    assert r.status == second and r.reproduced is reproduced
    assert armrow.accepted(r) == (second == 0 or reproduced)


@pytest.mark.stl
def test_a_solve_forced_onto_its_evaluation_cap_is_refused(arm_stroke, x_squat):
    lines = []
    with pytest.raises(armrow.IkNotConverged) as e:
        armrow.solve(arm_stroke, x_squat, stroke.DRIVE, log=lines.append, grip_options=dict(maxfun=20, maxiter=5000))
    assert e.value.sample == 0 and e.value.found['status'] == 1
    assert str(e.value).startswith('the arm solve did not converge at sample 0: status 1, penetration ')
    for word in (' snug ', ' elbow ', ' against ', ' ulnar edge ', ' thumb '):
        assert word in str(e.value)
    assert e.value.partial['grip_runs'].shape == (5, 6) and (e.value.partial['grip_runs'][:, 0] == 1).all()
    assert len([ln for ln in lines if ln.startswith('  grip start')]) == 5


def _fake_grips(costs, met=None):
    """Five grip-stage results with the given costs; ``met`` names the starts that meet every level at the catch."""
    met = range(len(costs)) if met is None else met
    out = []
    for i, c in enumerate(costs):
        t = dict(pen=0.0, snug=0.0 if i in met else 1.0)
        out.append((OptimizeResult(x=np.full(22, float(i)), fun=c, status=0, nfev=1, nit=1), t,
                    dict(elbow=7.7, knuckle=0.19, edge=0.24, thumb=-0.02)))
    return out


def test_the_grip_is_the_lowest_cost_start_that_can_be_carried_all_the_way_round(monkeypatch):
    """Errata row 15's rule, fixed before any stroke was solved: of the starts meeting every level at the catch,
    lowest cost first, the first whose chain goes round. A start that misses a level at the catch is never
    carried."""
    st = SimpleNamespace(elbow=np.full(49, 7.7), elbow_sd=np.full(49, 23.0), front=np.zeros(49), base=None,
                         handle_r=0.016, hip_x=np.zeros(49), arms=[None] * 49, thorax=np.zeros((49, 4, 4)),
                         handle_y=0.75)
    tried = []

    def chain(st_, g, p0, drive, options, log):
        i = int(g[0].x[0])
        tried.append(i + 1)
        if i in fail:
            raise armrow.IkNotConverged(13, dict(status=0, pen=0.2, snug=1.0, elbow=60.0, target=40.0, edge=0.24,
                                                 edge_max=0.2513, thumb=-0.02))
        return dict(x=np.zeros((49, 21)))
    monkeypatch.setattr(armrow, '_chain', chain)
    monkeypatch.setattr(armrow, 'problem', lambda st_, k, ref: SimpleNamespace(elbow=7.7, edge_max=0.2513))
    lines = []
    costs = [3.9, 2.9, 1.7, 2.4, 2.3]
    for met, fail, picked, order in ((None, (), 3, [3]), (None, (2, 4), 4, [3, 5, 4]), ((0, 1), (), 2, [2])):
        tried.clear()
        monkeypatch.setattr(armrow, 'grip', lambda *a, _m=met, **k: _fake_grips(costs, _m))
        out = armrow.solve(st, np.zeros(21), stroke.DRIVE, log=lines.append)
        assert out['grip_start'] == picked and tried == order
        assert out['grip_runs'].shape == (5, 6) and out['grip_x'][0] == picked - 1
    tried.clear()
    monkeypatch.setattr(armrow, 'grip', lambda *a, **k: _fake_grips(costs))
    fail = (0, 1, 2, 3, 4)
    with pytest.raises(armrow.IkNotConverged) as e:
        armrow.solve(st, np.zeros(21), stroke.DRIVE, log=lines.append)
    assert tried == [3, 5, 4, 2, 1] and e.value.sample == 13 and e.value.partial['grip_runs'].shape == (5, 6)


@pytest.mark.stl
def test_a_carry_steps_the_trunk_so_the_handle_moves_at_most_5_mm_against_the_hand(arm_stroke, armik_cache,
                                                                                   monkeypatch):
    """Errata row 15: the number of steps from the handle's miss at the next sample's trunk, everything moved a
    fraction of the way at each step, and the last step the per-sample solve, pulled toward the sample before."""
    seen = []

    def solve(z0, p, bounds, options, fingers=None):
        seen.append((p, bounds))
        return (OptimizeResult(x=np.asarray(z0, float), status=0, nfev=1, nit=0, fun=0.0), dict(pen=0.0, snug=0.0),
                dict(elbow=p.elbow, knuckle=0.19, edge=0.24, thumb=-0.02))
    monkeypatch.setattr(armrow, '_solve', solve)
    st, a, b = arm_stroke, 12, 13
    za = np.r_[armik_cache['x'][a, :7], armik_cache['handle_x'][a]]
    fingers = armik_cache['grip']
    miss = abs(armrow._implied(st.thorax[a], za[-1], st.thorax[b], st.handle_y)[1] - st.handle_y)
    z, r, t, info, p, n, band = armrow.carry(st, a, b, za, fingers)
    assert not band
    assert armrow.STEP == 0.005 and n == len(seen) == max(1, int(np.ceil(miss / armrow.STEP))) and n > 1
    turn = [np.arctan2(q.T_thorax[1, 0], q.T_thorax[0, 0]) for q, _ in seen]
    ta, tb = (np.arctan2(T[1, 0], T[0, 0]) for T in (st.thorax[a], st.thorax[b]))
    assert turn[:-1] == pytest.approx([ta + (s + 1) / n * (tb - ta) for s in range(n - 1)], abs=1e-12)
    assert [q.elbow for q, _ in seen[:-1]] == pytest.approx(
        [st.elbow[a] + (s + 1) / n * (st.elbow[b] - st.elbow[a]) for s in range(n - 1)], abs=1e-12)
    last, bounds = seen[-1]
    assert np.array_equal(last.T_thorax, st.thorax[b]) and last.elbow == st.elbow[b] and last.arm is st.arms[b]
    assert np.array_equal(last.ref, np.r_[za[:7], fingers]) and bounds[-1] == armrow.handle_bounds(st, b)


def test_the_elbow_band_is_used_only_where_the_handle_ends_on_its_bound_with_a_level_missed(monkeypatch):
    """Errata row 17: the per-sample solve run again with the elbow term flat inside one SD, from the same start,
    only when it ended with the handle on its trunk bound and a level missed; never on its own."""
    st = SimpleNamespace(thorax=np.repeat(np.eye(4)[None], 49, 0), handle_y=0.75, arms=[None] * 49, front=np.zeros(49),
                         hip_x=np.zeros(49), handle_r=0.016, bend=0.0, edge_target=0.24, edge_max=0.25,
                         elbow=np.full(49, 120.0), elbow_sd=np.full(49, 24.0))
    lo = armrow.handle_bounds(st, 19)[0]
    calls = []

    def solve(z0, p, bounds, options, fingers=None):
        calls.append((z0.copy(), p))
        on, missed = plan[len(calls) - 1]
        x = np.r_[np.full(7, len(calls)), lo + (0.0 if on else 0.01)]
        return (OptimizeResult(x=x, status=0, nfev=1, nit=1, fun=0.0), dict(pen=0.2 if missed else 0.0, snug=0.0),
                dict(elbow=p.elbow, knuckle=0.19, edge=0.24, thumb=-0.02))
    monkeypatch.setattr(armrow, '_solve', solve)
    for plan, used in (([(True, True), (False, False)], True), ([(True, False)], False), ([(False, True)], False)):
        calls.clear()
        z, r, t, info, p, n, band = armrow.carry(st, 18, 19, np.r_[np.zeros(7), lo], np.zeros(14))
        assert n == 1 and band is used and len(calls) == (2 if used else 1)
        assert [c.band for _, c in calls] == ([0.0, 24.0] if used else [0.0]) and p.band == (24.0 if used else 0.0)
        assert z[0] == len(calls)                                   # the result kept is the last solve's
        if used:
            assert np.array_equal(calls[0][0], calls[1][0])         # both from the same start
    assert armrow.ON_BOUND == 1e-6 and armrow.IK_ELBOW_SD == 1.0


def _ended(status, reproduced):
    r = OptimizeResult(x=np.r_[np.zeros(7), 0.3], status=status, nfev=1, nit=1, fun=0.0)
    r.reproduced = reproduced
    return r


def test_a_carried_step_ending_on_status_2_stands_only_reproduced_with_every_level_met(monkeypatch):
    """Errata row 27 at every solve of a carry: a step that ends on status 2 stands only when its restart reproduced
    it and every level is met, the elbow judged against the step's own target and the SD carried the same fraction
    of the way; one that misses a level, or was not reproduced, is refused at once, and so is a cap. A step that
    stops on a tolerance stands as before (the sample's levels are judged at the sample)."""
    Tb = np.eye(4)
    Tb[1, 3] = 0.012                                                    # the handle misses by 12 mm: three steps
    st = SimpleNamespace(thorax=np.stack([np.eye(4), Tb]), handle_y=0.75, arms=[None, None], front=np.zeros(2),
                         hip_x=np.zeros(2), handle_r=0.016, bend=0.0, edge_target=0.24, edge_max=0.25,
                         elbow=np.array([100.0, 130.0]), elbow_sd=np.array([20.0, 26.0]), girdle=np.zeros(2),
                         base=None, girdle_model=None, gp0=None, elb=None)
    monkeypatch.setattr(armrow, 'arm_at', lambda *a: None)
    seen, plan, lines = [], [], []

    def solve(z0, p, bounds, options, fingers=None):
        status, reproduced, off = plan[len(seen)]
        seen.append(p)
        return (_ended(status, reproduced), dict(pen=0.0, snug=0.0),
                dict(elbow=p.elbow + off, knuckle=0.19, edge=0.24, thumb=-0.02))
    monkeypatch.setattr(armrow, '_solve', solve)
    # the second step's elbow target is 120 and its SD 24, both two thirds of the way
    for second, ok in (((2, True, 23.9), True), ((2, True, -23.9), True), ((2, True, 24.1), False),
                       ((2, False, 0.0), False), ((1, False, 0.0), False), ((0, False, 50.0), True)):
        seen.clear()
        plan[:] = [(0, False, 0.0), second, (0, False, 0.0)]
        if ok:
            n = armrow.carry(st, 0, 1, np.r_[np.zeros(7), 0.3], np.zeros(14), log=lines.append)[5]
            assert n == 3 and len(seen) == 3
        else:
            with pytest.raises(armrow.IkNotConverged) as e:
                armrow.carry(st, 0, 1, np.r_[np.zeros(7), 0.3], np.zeros(14), log=lines.append)
            assert e.value.sample == 1 and e.value.found['status'] == second[0] and len(seen) == 2
        assert seen[1].elbow == pytest.approx(120.0)
    assert len(lines) == 2 and all(ln.startswith('  sample 1, step 2 of 3: status 2, reproduced by its restart, '
                                                 'every level met (errata row 27); penetration ') for ln in lines)
    assert '(SD 24.0)' in lines[0]


def test_a_grip_start_whose_first_solve_ends_on_status_2_goes_on_only_reproduced_with_every_level_met(monkeypatch):
    """Errata row 27 at the grip stage's first solve (CARRY_IN further in): a status 2 its restart reproduced, with
    every level met against the catch's elbow SD, lets the start go on; a level missed, or a restart that moved,
    keeps its status for the start, which is then never converged."""
    p = armrow.Problem(arm=None, T_thorax=np.eye(4), handle_y=0.75, bend=0.0, edge_target=0.2413, edge_max=0.2513,
                       elbow=7.7, ref=np.zeros(21))
    monkeypatch.setattr(armrow, 'overhand_starts', lambda *a, **k: [np.zeros(23)] * 4)
    firsts = [(2, True, 23.0), (2, True, 23.2), (2, False, 0.0), (0, False, 0.0)]
    calls, lines = [], []

    def solve(z0, q, bounds, options, fingers=None):
        calls.append(q)
        status, reproduced, off = firsts[len(calls) // 2] if len(calls) % 2 else (0, False, 0.0)
        return (_ended(status, reproduced), dict(pen=0.0, snug=0.0),
                dict(elbow=q.elbow + off, knuckle=0.19, edge=q.edge_target, thumb=-0.02))
    monkeypatch.setattr(armrow, '_solve', solve)
    out = armrow.grip(p, np.zeros(22), None, (0.0, 1.0), 23.1, log=lines.append)
    assert [q.edge_target for q in calls] == pytest.approx([0.2213, 0.2413] * 4)
    assert [(r.status, r.reproduced) for r, _, _ in out] == [(0, False), (2, False), (2, False), (0, False)]
    assert [armrow.converged(armrow.found(*g, p), 23.1) for g in out] == [True, False, False, True]
    stalls = [ln for ln in lines if ', its solve 20 mm in: status 2, ' in ln]
    assert len(stalls) == 3 and 'reproduced by its restart' in stalls[0] and 'not reproduced' in stalls[2]


@pytest.mark.stl
def test_the_elbow_term_is_flat_inside_its_band_and_as_written_without_one(arm_stroke, x_squat):
    p = armrow.problem(arm_stroke, 0, x_squat)
    t, info = armrow.terms(x_squat, 0.2, p)
    e = info['elbow'] - p.elbow
    assert p.band == 0.0 and t['elbow'] == 2e2 * np.radians(e) ** 2
    inside = armrow.terms(x_squat, 0.2, dataclasses.replace(p, band=abs(e) + 1.0))[0]
    assert inside['elbow'] == 0.0
    beyond = armrow.terms(x_squat, 0.2, dataclasses.replace(p, band=abs(e) - 1.0))[0]
    assert beyond['elbow'] == pytest.approx(2e2 * np.radians(1.0) ** 2, rel=1e-9)
    assert {k: v for k, v in inside.items() if k != 'elbow'} == {k: v for k, v in t.items() if k != 'elbow'}


# ---------------------------------------------------------------- converged

def test_converged_means_status_penetration_snug_elbow_the_whole_hand_on_the_grip_and_the_thumb_underneath():
    ok = dict(status=0, pen=th.IK_PEN_OK, snug=th.IK_SNUG_OK, elbow=100.0, target=124.0, edge=0.2513,
              edge_max=0.2513, thumb=0.0, reproduced=False)
    assert armrow.converged(ok, 24.0)
    for change in (dict(status=1), dict(status=2), dict(pen=th.IK_PEN_OK + 1e-6), dict(snug=th.IK_SNUG_OK + 1e-6),
                   dict(elbow=99.9), dict(edge=0.2514), dict(thumb=1e-6)):
        assert not armrow.converged({**ok, **change}, 24.0), change
    # spec-759 errata row 27: a line search that gave up (status 2, not a cap) stands when a restart from that point
    # reproduced it and every level is met; a restart that moved, a level missed, or a cap never stands
    stalled = {**ok, 'status': armrow.ABNORMAL, 'reproduced': True}
    assert armrow.converged(stalled, 24.0)
    assert not armrow.converged({**stalled, 'reproduced': False}, 24.0)
    for change in (dict(pen=th.IK_PEN_OK + 1e-6), dict(snug=th.IK_SNUG_OK + 1e-6), dict(elbow=99.9),
                   dict(edge=0.2514), dict(thumb=1e-6), dict(status=1)):
        assert not armrow.converged({**stalled, **change}, 24.0), change
    assert (th.IK_PEN_OK, th.IK_ELBOW_SD) == (0.01, 1.0)


@pytest.mark.stl
def test_the_snug_level_is_the_squats_own_hand_on_its_bar(ctx, x_squat, need_stl):
    """Errata row 16's default: /squat's own hand on its bar, through the same expression (core.arm.cost3)."""
    need_stl(STL_BUILD)
    _, parts, _ = ctx.arm.cost3(x_squat, True)
    assert th.IK_SNUG_OK == 0.0453 == round(parts['snug'], 4)


@pytest.mark.stl
def test_the_bound_keeps_the_handle_out_of_the_body(arm_stroke, armik_cache):
    """The finish, started from the committed solution, with a body whose front stands 30 mm ahead of where the
    handle was solved: the solve cannot return a handle inside it, converged or not."""
    k = stroke.DRIVE
    x, hx = armik_cache['x'][k], armik_cache['handle_x'][k]
    front = hx + 0.030
    lo = armrow.lower_bound(front, arm_stroke.handle_r)
    p = armrow.problem(arm_stroke, k, x)
    r, t, info = armrow._solve(np.r_[x[:7], hx], p, [(None, None)] * 7 + [(lo, hx + 1.0)], dict(maxfun=400, maxiter=40),
                               x[7:])
    assert r.x[-1] >= lo
    assert armrow.clearance(r.x[-1], arm_stroke.handle_r, front) >= armrow.CLEARANCE - 1e-12
    assert armrow.clearance(hx, arm_stroke.handle_r, front) < 0            # where it was is now inside the body


# ---------------------------------------------------------------- the hold (#956; no data)

def _toy_terms(x, hx, p, forearm_wall=True):
    """A toy arm whose angles are its unknowns, in degrees: elevation, plane, axial rotation, elbow, forearm, wrist
    deviation, wrist flexion. Its hand sits snugly only with the forearm turned: the snug term is at its level 10
    degrees short of ``p.needs``, less 2 for each degree of elbow past the data's angle. A strong term pulls the wrist
    to 30 degrees of extension, outside its flat range; a weak one pulls everything toward ``p.ref``."""
    deg = np.degrees(x[:7])
    turn, e = deg[4] - armrow.PRO_ZERO_DEG, deg[3] - p.elbow
    over = max(0.0, np.radians(turn - armrow.FOREARM[1])) if forearm_wall else 0.0
    t = dict(pen=p.pen * th.IK_PEN_OK, snug=th.IK_SNUG_OK * (p.needs - turn - 2.0 * e) / 10.0,
             wrist=50.0 * np.radians(deg[6] + 30.0) ** 2, limits=armrow.WALL * over ** 2,
             elbow=2e2 * np.radians(e) ** 2, grip=0.0, knuckle=0.0,
             reg=1e-3 * float(np.sum((np.r_[x[:7], hx] - p.ref) ** 2)), thumb=0.0)
    return t, dict(elbow=deg[3], shoulder=0.0, plane=deg[1], elev=deg[0], axial=deg[2], wrist_dev=deg[5],
                   wrist_flex=deg[6], knuckle=0.19, forearm=turn, edge=0.24, thumb=-0.02)


def _toy_hold(monkeypatch, pen=0.0, **moved):
    """The toy where a pass 1 might leave it: every level met, the forearm at 100 degrees, the elbow 1 degree past
    the data's 80. ``moved``: unknowns set elsewhere (deg). Returns the start, the problem, the bounds and the calls."""
    start = dict(elev=30.0, plane=20.0, axial=-10.0, elbow=81.0, forearm=100.0 + armrow.PRO_ZERO_DEG, dev=0.0, flex=-5.0)
    z = np.r_[np.radians([{**start, **moved}[k] for k in start]), 0.3]
    p = SimpleNamespace(elbow=80.0, edge_max=0.2513, needs=100.0, pen=pen, ref=z.copy())
    calls = []

    def terms(x, hx, q, forearm_wall=True):
        calls.append(forearm_wall)
        return _toy_terms(x, hx, q, forearm_wall)
    monkeypatch.setattr(armrow, 'terms', terms)
    return z, p, [(None, None)] * 7 + [(0.0, 1.0)], calls


def test_the_holds_constraints_are_the_levels_the_flat_wrist_and_every_limit_but_the_forearms_upper_one():
    """#956: 19 of them, each read as the room left inside it, in its own unit: a fraction of the level for the
    penetration and the snug fit, mm for the ulnar edge and the thumb, degrees for the angles. The elbow is held
    against the data's angle (data+, data-) and inside its own limit (elbow+, elbow-); the forearm has no upper one."""
    t = dict(pen=0.25 * th.IK_PEN_OK, snug=0.5 * th.IK_SNUG_OK)
    info = dict(elbow=101.0, edge=0.2493, thumb=-0.003, wrist_dev=-2.0, wrist_flex=-11.0, forearm=-80.0, axial=60.0,
                elev=119.0, plane=-90.0)
    room = armrow.room(t, info, SimpleNamespace(elbow=100.0, edge_max=0.2513), 1.5)
    assert dict(zip(armrow.HOLD, room)) == pytest.approx({
        'pen': 0.75, 'snug': 0.5, 'data+': 0.5, 'data-': 2.5, 'edge': 2.0, 'thumb': 3.0, 'dev+': 8.0, 'dev-': 4.0,
        'flex+': 16.0, 'flex-': 4.0, 'forearm-': 5.0, 'axial+': 7.0, 'axial-': 191.0, 'elev+': 1.0, 'elev-': 119.0,
        'plane+': 200.0, 'plane-': 10.0, 'elbow+': 44.0, 'elbow-': 101.0}, abs=1e-9)
    assert len(armrow.HOLD) == len(room) == len(armrow.HOLD_UNIT) == 19 and 'forearm+' not in armrow.HOLD
    assert (armrow.WRIST_DEV, armrow.WRIST_FLEX) == (6.0, (-15.0, 5.0))
    assert (armrow.HOLD_MARGIN, armrow.HOLD_ELBOW, armrow.HOLD_SCALE, armrow.HOLD_STEP) == (0.01, 0.1, 1e-2, 1e-7)


def test_the_hold_turns_the_forearm_back_only_as_far_as_the_levels_and_limits_allow(monkeypatch):
    """#956: the forearm's wall pulls it back from 100 degrees toward its 76.9. The snug level stops it; the elbow
    gives the 0.1 degree it may (2 degrees of forearm for each degree) and no more; the wrist stays in its flat
    range. Each ends one margin inside: snug at 0.99 of its level, the elbow 1.09 past the data, the wrist at
    -14.99, so the forearm at 100 - 9.9 - 2 x 1.09 = 87.92."""
    z, p, bounds, calls = _toy_hold(monkeypatch)
    h, t, info = armrow.hold(z, p, bounds, np.zeros(14), 20.0, 81.0, 16)
    assert h.status == 0
    assert (info['forearm'], info['elbow'], info['wrist_flex']) == pytest.approx((87.92, 81.09, -14.99), abs=1e-4)
    assert [name for name, room in zip(armrow.HOLD, h.room) if room <= 2 * armrow.HOLD_MARGIN] == [
        'snug', 'data+', 'flex-']
    assert h.room[[1, 2, 9]] == pytest.approx(armrow.HOLD_MARGIN, abs=1e-6) and h.room.min() > 0.0
    assert t['snug'] == pytest.approx(0.99 * th.IK_SNUG_OK, rel=1e-6)
    # what comes back is the pose itself: its terms and angles, the cost (not the scaled objective), every evaluation
    assert (t, info) == _toy_terms(np.r_[h.x[:7], np.zeros(14)], h.x[-1], p) and h.fun == sum(t.values())
    assert h.nfev == len(calls) - 1 and all(calls)                  # the forearm's wall is in every one of them


def test_the_holds_slopes_come_from_one_set_of_forward_differences(monkeypatch):
    """#956: SLSQP is given the cost times HOLD_SCALE and the 19 constraints, each one margin inside and the angles
    in tens of degrees; one evaluation gives both values at a point, and eight more, one unknown moved 1e-7 each,
    give the objective's gradient and the constraints' Jacobian together."""
    z, p, bounds, calls = _toy_hold(monkeypatch)
    seen = {}

    def spy(fun, x0, jac, method, bounds, options, constraints):
        (con,) = constraints
        f0, c0 = fun(x0), con['fun'](x0)
        assert len(calls) == 1
        g, J = jac(x0), con['jac'](x0)
        assert len(calls) == 9 and fun(x0) == f0 and np.array_equal(jac(x0), g) and len(calls) == 9
        seen.update(method=method, options=dict(options), bounds=bounds, kind=con['type'], f0=f0, c0=c0, g=g, J=J)
        return OptimizeResult(x=x0, status=0, nit=1, nfev=1, fun=f0)
    monkeypatch.setattr(armrow, 'minimize', spy)
    h, t, info = armrow.hold(z, p, bounds, np.zeros(14), 20.0, 81.0, 16)
    assert (seen['method'], seen['kind'], seen['options']) == ('SLSQP', 'ineq', dict(maxiter=500, ftol=1e-9))
    assert seen['bounds'] == bounds and h.nfev == 9 and np.array_equal(h.x, z)
    t0, info0 = _toy_terms(np.r_[z[:7], np.zeros(14)], z[-1], p)
    assert seen['f0'] == 1e-2 * sum(t0.values())
    assert np.array_equal(seen['c0'], (armrow.room(t0, info0, p, 1.0 + 0.1) - 0.01) * armrow.HOLD_UNIT)
    assert np.array_equal(armrow.HOLD_UNIT, [1, 1, 0.1, 0.1, 1, 1] + [0.1] * 13)
    assert seen['g'].shape == (8,) and seen['J'].shape == (19, 8)
    for j in range(8):
        moved = z.copy()
        moved[j] += 1e-7
        t1, info1 = _toy_terms(np.r_[moved[:7], np.zeros(14)], moved[-1], p)
        assert seen['g'][j] == (1e-2 * sum(t1.values()) - seen['f0']) / 1e-7
    per_rad = np.degrees(1.0)
    snug, over, flex = (armrow.HOLD.index(k) for k in ('snug', 'data+', 'flex-'))
    assert seen['J'][snug, [3, 4]] == pytest.approx([0.2 * per_rad, 0.1 * per_rad], rel=1e-5)
    assert seen['J'][over, 3] == pytest.approx(-0.1 * per_rad, rel=1e-5) and seen['J'][flex, 6] == pytest.approx(
        0.1 * per_rad, rel=1e-5)


@pytest.mark.parametrize('status, moved, stands', [
    (0, {}, True),
    (9, {}, False),                             # the iteration limit, wherever it ended
    (8, {}, False),                             # a line search that gave up: only a tolerance stands
    (0, dict(forearm=60.0), False),             # the snug level missed
    (0, dict(elev=120.02), False),              # past the elevation's limit, every level met
    (0, dict(elbow=82.2), False),               # the elbow further from the data than pass 1 left it, inside its SD
    (0, dict(flex=-15.02), False)])             # the wrist outside its flat range
def test_a_hold_stands_only_on_a_tolerance_with_every_level_met_and_nothing_past_its_limit(monkeypatch, status,
                                                                                           moved, stands):
    z, p, bounds, _ = _toy_hold(monkeypatch)
    end = _toy_hold(monkeypatch, **moved)[0]
    monkeypatch.setattr(armrow, 'minimize', lambda fun, x0, **k: OptimizeResult(x=end, status=status, nit=3, nfev=4,
                                                                                 fun=0.0))
    if stands:
        h, t, info = armrow.hold(z, p, bounds, np.zeros(14), 20.0, 81.0, 16)
        assert h.status == 0 and h.room.min() >= 0.0 and info['forearm'] == pytest.approx(100.0, abs=1e-9)
        return
    with pytest.raises(armrow.IkNotConverged) as e:
        armrow.hold(z, p, bounds, np.zeros(14), 20.0, 81.0, 16)
    assert e.value.sample == 16 and e.value.found['status'] == status
    assert str(e.value).startswith('the hold did not stand at sample 16: SLSQP status %d after 3 iterations; '
                                   'penetration ' % status) and '; the least room is ' in str(e.value)
    assert '\n' not in str(e.value)


def test_a_hold_whose_levels_cannot_be_met_is_refused(monkeypatch):
    """SLSQP itself, on a hand 1.5 times its penetration level wherever the arm goes: no status it ends on stands."""
    z, p, bounds, _ = _toy_hold(monkeypatch, pen=1.5)
    with pytest.raises(armrow.IkNotConverged) as e:
        armrow.hold(z, p, bounds, np.zeros(14), 20.0, 81.0, 7)
    assert e.value.sample == 7 and e.value.found['pen'] == pytest.approx(1.5 * th.IK_PEN_OK)
    assert str(e.value).startswith('the hold did not stand at sample 7: SLSQP status ')
    assert str(e.value).endswith("the least room is pen's, -0.5")


def _held_chain(monkeypatch, refuse_carry=None, refuse_hold=None):
    """A stroke of four samples and the closing copy, the finish at 2, with a carry and a hold that only record:
    pass 1 ends sample b at 8 x [b], the hold at 8 x [b + 0.5]."""
    st = SimpleNamespace(arms=[None] * 5, elbow_sd=np.array([20.0, 21.0, 22.0, 23.0, 20.0]), front=np.zeros(5),
                         hip_x=np.zeros(5), handle_r=0.016)
    carries, holds = [], []

    def carry(st_, a, b, za, fingers, options, log):
        carries.append((a, b, za.copy()))
        if b == refuse_carry:
            raise armrow.IkNotConverged(b, dict(status=1, pen=0.0, snug=0.0, elbow=0.0, target=0.0, edge=0.0,
                                                edge_max=0.0, thumb=0.0))
        return (np.full(8, float(b)), OptimizeResult(x=np.full(8, float(b)), status=0, nfev=11 * (b + 1), nit=3), {},
                dict(elbow=40.0 + b, forearm=90.0 + b), SimpleNamespace(tag=b), 2, b == 3)

    def hold(z, p, bounds, fingers, elbow_sd, elbow_free, sample):
        holds.append((sample, z.copy(), p, bounds, fingers, elbow_sd, elbow_free))
        if sample == refuse_hold:
            raise armrow.IkNotConverged(sample, {}, 'the hold did not stand at sample %d' % sample)
        h = OptimizeResult(x=np.full(8, sample + 0.5), status=0, nit=7, nfev=70 + sample)
        h.room = np.where(np.arange(19) == sample, 0.02, np.where(np.arange(19) == 18, 0.0201, 1.0))
        return h, {k: float(sample) for k in armrow.TERMS}, {k: 100.0 + sample for k in armrow.INFO}
    monkeypatch.setattr(armrow, 'carry', carry)
    monkeypatch.setattr(armrow, 'hold', hold)
    g = (OptimizeResult(x=np.r_[np.arange(21.0), 0.3], status=0, nfev=5, nit=2, fun=1.0), {},
         dict(elbow=7.5, forearm=80.0))
    return st, g, SimpleNamespace(tag='catch'), carries, holds


def test_the_chain_holds_the_catch_and_every_carried_sample_and_keeps_the_holds(monkeypatch):
    """#956: the grip's catch is held before the drive starts, with the grip stage's problem and its elbow. Then
    each sample is carried (pass 1) from the held sample before it and held from where pass 1 ended, with that
    step's problem, the sample's bounds and elbow SD, and pass 1's elbow. What is kept, carried on and read for the
    lap's closure is the hold's; pass 1's turn and elbow, the hold's counts and the constraints it ended within two
    margins of are kept beside it."""
    st, g, p0, carries, holds = _held_chain(monkeypatch)
    lines = []
    out = armrow._chain(st, g, p0, 2, armrow.SAMPLE_OPTIONS, lines.append)
    fingers = np.arange(7.0, 21.0)
    assert [(a, b) for a, b, _ in carries] == [(0, 1), (1, 2), (2, 3), (3, 0), (0, 1), (1, 2)]
    assert all(np.array_equal(za, np.full(8, a + 0.5)) for a, _, za in carries)         # each from the held sample
    assert [h[0] for h in holds] == [0, 1, 2, 3, 0, 1, 2]
    sample, z, p, bounds, f, sd, free = holds[0]                                        # the catch, before the drive
    assert np.array_equal(z, np.r_[np.arange(7.0), 0.3]) and p is p0 and (sd, free) == (20.0, 7.5)
    assert bounds == [(None, None)] * 7 + [armrow.handle_bounds(st, 0)] and np.array_equal(f, fingers)
    for sample, z, p, bounds, f, sd, free in holds[1:]:
        assert np.array_equal(z, np.full(8, float(sample))) and p.tag == sample and np.array_equal(f, fingers)
        assert bounds == [(None, None)] * 7 + [armrow.handle_bounds(st, sample)]
        assert (sd, free) == (st.elbow_sd[sample], 40.0 + sample)
    for b in range(4):
        assert np.array_equal(out['x'][b], np.r_[np.full(7, b + 0.5), fingers]) and out['handle_x'][b] == b + 0.5
        assert (out['terms'][b] == b).all() and (out['info'][b] == 100.0 + b).all()
        assert (out['nfev'][b], out['nit'][b], out['status'][b], out['steps'][b]) == (11 * (b + 1), 3, 0, 2)
        assert (out['forearm_free'][b], out['elbow_free'][b]) == (90.0 + b, 40.0 + b)
        assert out['hold'][b].tolist() == [0, 7, 70 + b]
        assert np.flatnonzero(out['on_limit'][b]).tolist() == [b]                       # 0.02 is on; 0.0201 is not
    assert out['band'].tolist() == [False, False, False, True, False]
    assert out['on_limit'].shape == (5, 19) and out['on_limit'].dtype == bool and out['hold'].shape == (5, 3)
    for key in ('x', 'handle_x', 'terms', 'info', 'nfev', 'nit', 'status', 'steps', 'band', 'forearm_free',
                'elbow_free', 'hold', 'on_limit'):
        assert np.array_equal(out[key][4], out[key][0]), key
    assert out['lap_change'].tolist() == [0.0] and out['solves'] == 12                  # the held finish came back


def test_a_refused_carry_or_hold_refuses_the_chain_with_what_was_held_so_far(monkeypatch):
    st, g, p0, carries, holds = _held_chain(monkeypatch, refuse_carry=1)
    with pytest.raises(armrow.IkNotConverged) as e:
        armrow._chain(st, g, p0, 2, armrow.SAMPLE_OPTIONS, lambda *a: None)
    part = e.value.partial                                                              # the catch, held, and no more
    assert e.value.sample == 1 and np.array_equal(part['x'][0, :7], np.full(7, 0.5)) and part['steps'][0] == 0
    assert (part['forearm_free'][0], part['elbow_free'][0], part['nfev'][0]) == (80.0, 7.5, 5)
    assert part['hold'][0].tolist() == [0, 7, 70] and not part['x'][1:].any()
    st, g, p0, carries, holds = _held_chain(monkeypatch, refuse_hold=2)
    with pytest.raises(armrow.IkNotConverged) as e:
        armrow._chain(st, g, p0, 2, armrow.SAMPLE_OPTIONS, lambda *a: None)
    part = e.value.partial
    assert e.value.sample == 2 and str(e.value) == 'the hold did not stand at sample 2'
    assert part['x'][1, 0] == 1.5 and not part['x'][2:].any() and len(carries) == 2


@pytest.mark.stl
def test_a_carrys_in_between_arms_turn_about_the_strokes_hinge(arm_stroke, armik_cache, monkeypatch):
    """#956: the arms a carry builds between two samples are given the hinge the stroke's own arms were given; with
    none they keep the squat's."""
    seen = []

    def solve(z0, p, bounds, options, fingers=None):
        seen.append(p.arm)
        return (OptimizeResult(x=np.asarray(z0, float), status=0, nfev=1, nit=0, fun=0.0), dict(pen=0.0, snug=0.0),
                dict(elbow=p.elbow, knuckle=0.19, edge=0.24, thumb=-0.02))
    monkeypatch.setattr(armrow, '_solve', solve)
    a, b = 12, 13
    za = np.r_[armik_cache['x'][a, :7], armik_cache['handle_x'][a]]
    for hinge in (None, elbowaxis.ROW_ELB):
        seen.clear()
        st = dataclasses.replace(arm_stroke, elb=hinge)
        n = armrow.carry(st, a, b, za, armik_cache['grip'])[5]
        assert n == len(seen) > 2 and seen[-1] is st.arms[b]
        for arm in seen[:-1]:
            assert type(arm) is Arm and arm.ELB[2] == st.base.ELB[2]
            if hinge is None:
                assert arm.ELB is st.base.ELB
            else:
                assert arm.ELB[0] is hinge[0] and arm.ELB[1] is hinge[1]


# ---------------------------------------------------------------- the readouts

def _humerus_along(arm, direction):
    """Arm transforms with the humerus's long axis (shoulder centre to elbow centre) turned onto ``direction``
    (thorax rest space) about the shoulder centre."""
    from core.geom import rot_about
    C = arm.transforms(np.zeros(arm.NV))
    gh, ec, _, _ = arm.hframe(C['hum'] @ arm.Tcur[0])
    d = (ec - gh) / np.linalg.norm(ec - gh)
    axis = np.cross(d, direction)
    angle = np.arctan2(np.linalg.norm(axis), d @ direction)
    C['hum'] = rot_about(axis, angle, gh) @ C['hum']
    assert Rot.from_matrix(C['hum'][:3, :3]).magnitude() < np.pi
    return C


@pytest.mark.stl
def test_the_shoulder_readout_is_zero_along_the_trunk_and_positive_forward(arm_stroke):
    arm = arm_stroke.arms[0]
    fwd, up = arm.TF[:, 0], arm.TF[:, 1]
    assert abs(fwd[2]) < 1e-12 and abs(up[2]) < 1e-12                       # the thorax frame is sagittal
    assert armrow.shoulder(arm, _humerus_along(arm, -up)) == pytest.approx(0.0, abs=1e-9)
    assert armrow.shoulder(arm, _humerus_along(arm, fwd)) == pytest.approx(90.0, abs=1e-9)
    a = np.radians(30)
    assert armrow.shoulder(arm, _humerus_along(arm, np.sin(a) * fwd - np.cos(a) * up)) == pytest.approx(30.0, abs=1e-9)
    assert armrow.shoulder(arm, _humerus_along(arm, -np.sin(a) * fwd - np.cos(a) * up)) == pytest.approx(-30.0, abs=1e-9)


@pytest.mark.stl
def test_the_elbow_readout_is_the_arms_own_flexion_angle(arm_stroke, x_squat):
    arm = arm_stroke.arms[0]
    C = arm.transforms(x_squat)
    assert armrow.elbow(arm, C) == arm.elbow_flex(C)
    # the angle between the upper arm and the forearm: turning the elbow's hinge by 20 degrees moves it by about that
    x = x_squat.copy()
    x[3] += np.radians(20)
    moved = armrow.elbow(arm, arm.transforms(x)) - armrow.elbow(arm, C)
    assert abs(abs(moved) - 20) < 1.5


# ---------------------------------------------------------------- the committed solve

def test_the_committed_solve_converged_at_every_sample(armik_cache, stroke_cache):
    z, s = armik_cache, stroke_cache
    value = dict(zip(erg.ERG, s['erg']))
    assert z['x'].shape == (49, 21) and z['handle_x'].shape == (49,) and z['grip'].shape == (14,)
    # stopped on a tolerance, or (errata row 27) on a line-search failure its restart reproduced; never on a cap
    assert np.isin(z['status'], (0, armrow.ABNORMAL)).all() and (z['nfev'] < 2 * armrow.SAMPLE_OPTIONS['maxfun']).all()
    assert (z['nit'] < 2 * armrow.SAMPLE_OPTIONS['maxiter']).all()             # a restart's run counted in
    t = dict(zip(armrow.TERMS, z['terms'].T))
    info = dict(zip(armrow.INFO, z['info'].T))
    assert t['pen'].max() <= th.IK_PEN_OK and t['snug'].max() <= th.IK_SNUG_OK
    elbow = s['targets'][:, stroke.TARGETS.index('elbow')]
    assert (np.abs(info['elbow'] - elbow) <= th.IK_ELBOW_SD * s['elbow_sd']).all()
    end = value['handle_len'] / 2 / np.cos(np.radians(value['handle_bend']))
    assert (info['edge'] <= end).all() and (info['thumb'] <= 0.0).all()          # the whole hand on, thumbs underneath
    lo, hi = armrow.AXIAL
    assert (info['axial'] >= lo).all() and (info['axial'] <= hi).all()
    lo, hi = armrow.FOREARM
    assert (info['forearm'] >= lo - 0.5).all() and (info['forearm'] <= hi + 0.5).all()
    # the handle is in front of the trunk at every sample, by the bound's 5 mm at least
    clear = armrow.clearance(z['handle_x'], value['handle_r'], z['front'])
    assert clear.min() >= armrow.CLEARANCE - 1e-12
    # the grip is one grip, the girdle is the stroke's schedule, and the cycle closes
    assert (z['x'][:, 7:] == z['grip']).all() and np.array_equal(z['girdle'], s['girdle'])
    for key in ('x', 'handle_x', 'terms', 'info', 'nfev', 'nit', 'status', 'steps', 'elbow_band', 'front', 'C'):
        assert np.array_equal(z[key][48], z[key][0]), key
    # errata row 17's band: never at the catch, and where used the elbow is inside its one SD (checked above)
    assert z['elbow_band'].dtype == bool and not z['elbow_band'][0]
    assert z['lap_change'][-1] < armrow.LAP_RAD and 1 <= len(z['lap_change']) <= armrow.MAX_LAPS
    # in the closing lap every sample, the catch too, was carried in steps; the grip taken met every level
    assert (z['steps'][:48] >= 1).all()
    g = int(z['grip_start'])
    runs = z['grip_runs']
    assert 1 <= g <= 5 and runs.shape == (5, 6) and runs[g - 1, 0] in (0, armrow.ABNORMAL)
    assert runs[g - 1, 4] <= th.IK_PEN_OK and runs[g - 1, 5] <= th.IK_SNUG_OK
    # the grip stage's pose starts the chain and gives the fingers; the catch kept is the closing lap's (§2.8)
    assert z['grip_x'].shape == (22,) and np.array_equal(z['grip_x'][7:21], z['grip'])


def test_the_cached_trunk_front_is_the_posed_trunks(armik_cache, stroke_cache, shipped):
    """No STL: the front is read from the shipped squat's own vertices at the stroke's frames."""
    value = dict(zip(erg.ERG, stroke_cache['erg']))
    tr = armrow.trunk(shipped)
    assert len(tr.lb) > 500 and len(tr.thorax) > 5000
    for k in (0, 10, stroke.DRIVE, 34):
        P = armrow.trunk_points(tr, armik.frames_at(stroke_cache, k))
        assert armrow.body_front(P, value['handle_y'], np.radians(value['handle_bend'])) == pytest.approx(
            armik_cache['front'][k], abs=1e-12)


@pytest.mark.stl
def test_the_cached_transforms_are_the_arms_at_the_cached_angles(armik_cache, arm_stroke, ctx):
    z = armik_cache
    C = armik.transforms(arm_stroke, ctx.skin.gk, z['x'])
    assert C.shape == (49, 21, 4, 4) and np.abs(C - z['C']).max() < 1e-12
    assert np.array_equal(z['C'][:, 0], np.repeat(np.eye(4)[None], 49, 0))          # the thorax group does not move
    hand = ctx.skin.gk.index('hand')
    rel = np.einsum('kij,kgjl->kgil', np.linalg.inv(z['C'][:, hand]), z['C'][:, hand + 1:])
    assert np.abs(rel - rel[0]).max() < 1e-12                                       # the fingers ride the hand, frozen
    for k in (0, stroke.DRIVE):
        t, info = armrow.terms(z['x'][k], z['handle_x'][k], armrow.problem(arm_stroke, k, z['x'][k]))
        assert info['elbow'] == pytest.approx(z['info'][k, 0], abs=1e-9)
        assert t['pen'] == pytest.approx(z['terms'][k, 0], abs=1e-12)
