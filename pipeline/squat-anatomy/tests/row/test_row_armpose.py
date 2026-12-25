"""The committed rowing arm's pose (pipeline/row/armik.npz, #956): the solved stroke read back through this file's own
readers, which the solve does not use, against every limit; its grip, its handle line, its steps, its gate figures,
its finish, its drive scored against measured rowers, the straight arm's anchor, the fixed point and the three
starts. Each test has a posture with a known answer. The rule's and the order's own tests are in test_row_armrow.py,
the recorded grip's in test_row_catchgrip.py. Tests that re-solve more than a few samples are slow. T-1 to T-13 are
the numbered tests of #956's acceptance list."""
import dataclasses
import math

import numpy as np
import pytest

from core.geom import tpts
from row import evidence
from row.model import armrow, catchgrip, erg, ertelgraphs, rowarm, stroke
from row.stages import armik

N = stroke.NS - 1           # the samples solved; the cache's last row is the closing copy of the first
DEG = math.pi / 180
# Sample: how far apart its two poses were (deg), where the tie rule decided (armrow.three_starts)
TWINS = {7: 0.199, 8: 0.250, 29: 0.063, 30: 0.050}
# The grip the solve committed before #956 (the 14 hinges, deg): its thumb stood away from the fingers
GRIP_BEFORE = (12.04, -15.76, -2.71, -8.14, -5.31, -3.09, -17.42, -4.23, -2.01, -15.88, -1.98, 7.99, 1.9, -5.03)
# Where the finish's route ends when the steering device is read at the paper's own finish, on the path where every
# stage stands (the last test of this file): the 23 angles (rad) and the handle's place (m)
FLARE_LOST = (
    1.0141220012687853, 1.782854009674896, -0.6466222103172495, -0.048289059747541885, 1.4138912270319444,
    0.20740099436297887, 0.20181458620972192, 0.17004773213218577, -0.29515219689611255, -0.11938268289669016,
    0.022375806516434508, 0.0742215382597269, -0.718270576784149, 0.11216734103718502, -0.0377310200576821,
    -0.2852555359633737, 0.15152576030515014, 0.06104632459752326, -0.3291197461063955, -0.4873125464737001,
    0.008619917521488845, 0.4749863617286084, -0.757418621755284, -0.7868571881728906,
)


def _unit(a):
    return a / np.linalg.norm(a)


def _readings(arm, v):
    """The arm's angles at the pose v (deg), from where its transforms put the bones' landmarks."""
    C = arm.transforms(v[:23])
    Th = C['hum'] @ arm.Tcur[0]
    gh, em, el = (tpts(Th, q[None])[0] for q in (arm.GH0, arm.EPI_M, arm.EPI_L))
    rs = tpts(C['rad'] @ arm.Tcur[2], arm.RS_[None])[0]
    us = tpts(C['uln'] @ arm.Tcur[1], arm.US_[None])[0]
    ec, wr = (em + el) / 2, (rs + us) / 2
    d = arm.TF.T @ _unit(ec - gh)               # the upper arm in the thorax frame: x forward, y up, z to the right
    y = _unit(gh - ec)
    x = _unit(np.cross(y, el - em))
    R = arm.TF.T @ np.c_[x, y, np.cross(x, y)]  # the humerus's ISB frame in the thorax's
    f = _unit(wr - ec)
    rd = _unit((rs - us) - ((rs - us) @ f) * f)
    mc3 = tpts(C['hand'] @ arm.Tcur[13], arm.MC3_0)
    h = _unit(mc3[np.argmin(arm.MC3_0[:, 2])] - tpts(C['hand'] @ arm.Tcur[9], arm.CAP0).mean(0))
    return dict(plane=math.atan2(d[0], d[2]) / DEG, elev=math.atan2(math.hypot(d[0], d[2]), -d[1]) / DEG,
                out=math.asin(d[2]) / DEG, ante=math.atan2(d[0], -d[1]) / DEG,
                axial=math.atan2(R[2, 0], R[2, 2]) / DEG, elbow=math.acos(np.clip(_unit(ec - gh) @ f, -1, 1)) / DEG,
                forearm=v[4] / DEG - armrow.PRO_ZERO_DEG, tilt=math.atan2(h @ rd, h @ f) / DEG,
                bend=math.atan2(h @ np.cross(rd, f), h @ f) / DEG)


def _joints(arm):
    """(the child's group, the parent's) of the 14 finger and thumb hinges, in rowarm.JOINTS' order."""
    out = []
    for _, p1, p2, p3 in arm.CH.values():
        out += [(f'ph{p1}', 'hand'), (f'ph{p2}', f'ph{p1}'), (f'ph{p3}', f'ph{p2}')]
    return out + [('ph28', 'mc1'), ('ph29', 'ph28')]


def _fingers(arm, v, grip):
    """Each of the 14 joints from where the transforms put its two bones: its flexion (deg), and how far its hinge
    is turned from the catch grip's (deg, + closing)."""
    C = arm.transforms(v[:23])
    flex, turned = [], []
    for j, (hinge, (child, parent)) in enumerate(zip(arm.hand.hinges, _joints(arm))):
        between = C[parent][:3, :3].T @ C[child][:3, :3]
        b = between @ hinge.child
        flex.append(math.atan2(b @ hinge.palmar, b @ hinge.parent) / DEG)
        w = np.array([between[2, 1] - between[1, 2], between[0, 2] - between[2, 0], between[1, 0] - between[0, 1]])
        turn = math.atan2(w @ _unit(hinge.axis) / 2, (np.trace(between) - 1) / 2)
        closing = np.sign(rowarm.flexion(hinge, grip.x[j] + 0.01) - rowarm.flexion(hinge, grip.x[j]))
        turned.append((turn - grip.x[j]) * closing / DEG)
    return np.array(flex), np.array(turned)


def _thumb_base(arm, v):
    """The thumb's first bone against the index finger's (deg): the angle between them, its part in the plane of the
    third metacarpal and the palm's radial direction (by cross and dot), its part out of the palm's own plane."""
    h, C = arm.hand, arm.transforms(v[:23])
    a1 = (np.linalg.inv(C['hand']) @ C['mc1'])[:3, :3] @ h.mc1
    n = np.cross(h.mc3, h.radial)
    p1, p2 = a1 - (a1 @ n) * n, h.mc2 - (h.mc2 @ n) * n
    return (math.acos(np.clip(a1 @ h.mc2, -1, 1)) / DEG, math.atan2(np.cross(p2, p1) @ n, p2 @ p1) / DEG,
            (math.acos(h.mc2 @ h.normal) - math.acos(a1 @ h.normal)) / DEG)


def _past(st, grip, k, v):
    """The limits the pose v at sample k is past, by this file's readers: their names, none if it is inside all."""
    arm, r = st.arms[k], _readings(st.arms[k], v)
    out = [q for q in ('axial', 'elev', 'plane', 'elbow', 'forearm')
           if not armrow.LIMITS[q][0] <= r[q] <= armrow.LIMITS[q][1]]
    out += ['tilt'] if abs(r['tilt']) > armrow.TILT_RULE else []
    out += ['bend'] if not -armrow.WRIST_PIN <= r['bend'] <= max(armrow.WRIST_PIN, st.steer[k][4]) else []
    out += ['band'] if abs(r['elbow'] - st.elbow[k]) > armrow.ELBOW_BAND else []
    flex, turned = _fingers(arm, v, grip)
    lim = rowarm.FINGER_LIMITS
    out += [rowarm.JOINTS[j] for j in range(14) if not -lim[j, 1] <= flex[j] <= lim[j, 0]]
    total, radial, palmar = _thumb_base(arm, v)
    B = rowarm.THUMB_BASE
    out += ['thumb base'] if (total < B['least'] or radial > B['radial'] or palmar > B['palmar']
                              or radial < -rowarm.THUMB_FAR) else []
    base = np.abs(v[21:23] - grip.x[14:]).max() / DEG
    out += ['closed'] if turned.max() > 1e-9 else []
    out += ['opened'] if turned.min() < -armrow.OPEN_MAX - 1e-9 or base > armrow.OPEN_MAX + 1e-9 else []
    return out


def _solved_for(read, v, unknowns, wanted):
    """v with ``unknowns`` moved until ``read(v)`` is ``wanted``: Newton on forward differences."""
    v = np.array(v, float)
    for _ in range(12):
        r0 = np.array(read(v))
        Jm = np.zeros((len(wanted), len(unknowns)))
        for i, u in enumerate(unknowns):
            w = v.copy()
            w[u] += 1e-6
            Jm[:, i] = (np.array(read(w)) - r0) / 1e-6
        v[list(unknowns)] += np.linalg.solve(Jm, np.array(wanted) - r0)
    assert np.array(read(v)) == pytest.approx(wanted, abs=1e-6)
    return v


def _grip_distances(st, k, v):
    """The grip at the pose v of sample k, bone vertex by bone vertex (m): the thumb's end bone to the index's and to
    the middle finger's end bones; the least distance from a thumb bone to a finger bone; how far the middle half of
    each finger bone stands off its flesh allowance on the handle (12: each finger's first, middle and end bone)."""
    arm = st.arms[k]
    C = arm.transforms(v[:23])
    P = {q: tpts(arm.bone_T(C, q), arm.HV[q]) for q in arm.HP}
    chains = list(arm.CH.values())

    def least(A, B):
        return float(np.sqrt(((A[:, None] - B[None]) ** 2).sum(2)).min())
    reach = [least(P[armrow.THUMB_TIP], P[ch[3]]) for ch in chains[:2]]
    clear = min(least(P[q], P[b]) for q in rowarm.THUMB_PARTS for ch in chains for b in ch[1:])
    hx = v[23]
    (xc, yc), (xf, yf) = st.line
    centre = np.linalg.inv(st.thorax[k]) @ np.array([hx, yc + (yf - yc) * (xc - hx) / (xc - xf), 0.0, 1.0])
    u = np.linalg.inv(st.thorax[k])[:3, :3] @ np.array([-math.sin(st.bend), 0.0, math.cos(st.bend)])
    off = []
    for ch in chains:
        for q in ch[1:]:
            D = P[q][arm.hand.mid[q]] - centre[:3]
            off.append(float(np.linalg.norm(D - (D @ u)[:, None] * u, axis=1).min() - arm.RB - arm.MARG[q]))
    return np.array(reach), clear, np.array(off)


def _device_at_the_papers_finish(st):
    """The stroke with the steering device's targets at the finish read at the paper's own finish (50 % of its
    cycle), not at the elbow's phase."""
    a = ertelgraphs.at(50.0)
    steer = st.steer.copy()
    steer[st.finish] = [*a['out'], *a['ante'], a['bend'][0]]
    return dataclasses.replace(st, steer=steer)


@pytest.fixture(scope='module')
def pose(armik_cache):
    """The committed stroke's 48 poses, as the solve holds them: 23 angles and the handle's place."""
    z = armik_cache
    return np.c_[z['x'], z['thumb_base'], z['handle_x']][:N].copy()


@pytest.fixture(scope='module')
def read(arm_stroke, pose):
    """This file's readings of the 48 poses: name -> (48,)."""
    R = [_readings(arm_stroke.arms[k], pose[k]) for k in range(N)]
    return {q: np.array([r[q] for r in R]) for q in R[0]}


# ---------------------------------------------------------------- the cache

def test_the_cache_holds_the_stages_arrays_and_closes_on_its_first_sample(armik_cache):
    z = armik_cache
    assert list(z) == [f.name for f in dataclasses.fields(armik.Result)]
    shapes = dict(x=(49, 21), handle_x=(49,), grip=(14,), girdle=(49,), terms=(49, len(armrow.TERMS)), nfev=(49,),
                  status=(49,), info=(49, len(armrow.INFO)), nit=(49,), front=(49,), C=(49, 21, 4, 4), grip_x=(24,),
                  thumb_base=(49, 2), thumb_mc=(49, 3), handle_y=(49,), slip=(49,), mc1=(49, 4, 4),
                  room=(49, len(armrow.HOLD)), margin=(49, 14), opening=(49, 16), forearm_target=(49,), starts=(49, 3),
                  rounds=(5, 3), grip_turn=(), line=(2, 2), elbow_past=(49,), twin=(49,))
    assert {k: a.shape for k, a in z.items()} == shapes
    assert all(np.array_equal(a[N], a[0]) for k, a in z.items() if a.shape[:1] == (49,))
    # the catch is the recorded grip, and every other sample is solved from it
    assert np.array_equal(z['grip_x'], np.array(catchgrip.POSE)) and np.array_equal(z['grip'], z['grip_x'][7:21])
    assert np.array_equal(z['x'][0, 7:21], z['grip']) and np.array_equal(z['thumb_base'][0], z['grip_x'][21:23])
    # on the stroke's line, 0.3 mm above the level handle the grip is recorded on, the hand sits 0.8 degrees round
    assert np.array_equal(z['opening'][0], np.zeros(16)) and z['slip'][0] == pytest.approx(-0.77, abs=0.01)
    # every sample's last solve stopped on a tolerance, inside every level and limit, on the elbow's flexing side
    assert not z['status'].any() and z['nit'].min() >= 1 and z['nfev'].min() >= 1
    assert z['room'].min() >= armrow.HOLD_MARGIN - 1e-6 and z['margin'].min() >= armrow.HOLD_MARGIN
    assert z['elbow_past'].min() == pytest.approx(7.146, abs=0.01)
    # the rounds: the objective falls but for the probe's round, which is not judged
    total = z['rounds'][:, 0]
    assert np.allclose(z['rounds'][:, 1] + z['rounds'][:, 2], total, atol=1e-9)
    assert total == pytest.approx([51.84583, 51.60576, 51.26612, 51.26586, 51.26379], abs=2e-5)
    assert all(total[i + 1] <= total[i] + armrow.ROUND_RISE for i in range(len(total) - 1))


@pytest.mark.stl
def test_the_rule_at_the_committed_poses_is_what_the_cache_holds(arm_stroke, catch_grip, armik_cache, pose):
    """Each sample read once more against its neighbours as they ended (armrow.final): the cache's terms, readings,
    rooms, margins and transforms are this code's at the committed poses, and the stroke's objective its last
    round's."""
    st, grip, z = arm_stroke, catch_grip, armik_cache
    fore = z['info'][:N, armrow.INFO.index('forearm')]
    gk = ['thx', 'cla', 'sca', 'hum', 'uln', 'rad', 'hand'] + [f'ph{q}' for q in range(16, 30)]
    for k in range(N):
        p = armrow.problem(st, k, grip, armrow.near_of(pose, fore, k))
        _, rm, t, info = armrow.rule(pose[k], p)
        assert [t.get(q, 0.0) for q in armrow.TERMS] == pytest.approx(z['terms'][k], abs=1e-9)
        assert [info[q] for q in armrow.INFO] == pytest.approx(z['info'][k], abs=1e-9)
        assert rm == pytest.approx(z['room'][k], abs=1e-7) and info['opening'] == pytest.approx(z['opening'][k], abs=1e-9)
        assert rowarm.finger_margins(p.arm, pose[k]) == pytest.approx(z['margin'][k], abs=1e-9)
        assert armrow.slip(info['turn'], float(z['grip_turn'])) == pytest.approx(z['slip'][k], abs=1e-9)
        C = p.arm.transforms(pose[k][:23])
        assert np.allclose([C.get(g, np.eye(4)) for g in gk], z['C'][k], atol=1e-12)
        assert np.allclose(C['mc1'], z['mc1'][k], atol=1e-12)
    assert armrow.objective(st, pose, grip) == pytest.approx(z['rounds'][-1], abs=1e-7)
    assert np.allclose(z['line'], st.line) and np.allclose(z['front'], st.front)


# ---------------------------------------------------------------- the limits, at all 48 samples

@pytest.mark.stl
def test_this_files_readers_read_what_the_solve_read(arm_stroke, armik_cache, pose, read):
    z, name = armik_cache, dict(tilt='wrist_dev', bend='wrist_flex')
    for q, mine in read.items():
        assert mine == pytest.approx(z['info'][:N, armrow.INFO.index(name.get(q, q))], abs=1e-9), q
    for k in (0, 12, 19, 33):
        arm = arm_stroke.arms[k]
        flex, _ = _fingers(arm, pose[k], armrow.Grip(x=z['grip_x'][7:23], flexion=None, turn=0.0, v=z['grip_x']))
        assert flex == pytest.approx(rowarm.finger_angles(arm, pose[k]), abs=1e-9)
        assert _thumb_base(arm, pose[k]) == pytest.approx(z['thumb_mc'][k], abs=1e-9)


@pytest.mark.stl
def test_every_limit_holds_at_all_48_samples_and_five_poses_past_one_are_caught(arm_stroke, catch_grip, pose, read):
    """#956 T-1. The known answers, each a committed pose moved past one limit: the forearm turned to 80 degrees;
    the wrist tilted 21 degrees toward the little finger; the thumb's first bone 20 degrees to the far side of the
    index finger's (and 15: past its bound there and nothing else); a grip joint closed a degree past the catch grip;
    one opened 21 degrees."""
    st, grip = arm_stroke, catch_grip
    assert [(k, _past(st, grip, k, pose[k])) for k in range(N) if _past(st, grip, k, pose[k])] == []
    # how near the stroke comes to each (deg), by the same readers
    assert read['forearm'].max() == pytest.approx(71.43, abs=0.02)
    assert read['tilt'].min() == pytest.approx(-19.99, abs=0.01)
    assert read['bend'].min() == pytest.approx(-0.09, abs=0.005) and read['elbow'].max() == pytest.approx(136.77, abs=0.02)
    assert read['axial'].min() == pytest.approx(-82.39, abs=0.02) and read['elev'].max() == pytest.approx(123.85, abs=0.02)
    k = 30
    arm, v = st.arms[k], pose[k]
    wrist = lambda w: [_readings(arm, w)[q] for q in ('tilt', 'bend')]
    # the forearm carries the wrist's zero with it, so the wrist is put back where it read
    turned = _solved_for(wrist, np.r_[v[:4], (80.0 + armrow.PRO_ZERO_DEG) * DEG, v[5:]], (5, 6),
                         (read['tilt'][k], read['bend'][k]))
    assert _past(st, grip, k, turned) == ['forearm'] and _readings(arm, turned)['forearm'] == pytest.approx(80.0)
    assert _past(st, grip, k, _solved_for(wrist, v, (5, 6), (-21.0, read['bend'][k]))) == ['tilt']
    # 20 degrees to the far side is also more than a base turn may move from the catch grip; 15 is past the one bound
    far = lambda by: _solved_for(lambda w: [_thumb_base(arm, w)[1]], v, (22,), (-by,))
    assert _past(st, grip, k, far(20.0)) == ['thumb base', 'opened'] and _past(st, grip, k, far(15.0)) == ['thumb base']
    assert _past(st, grip, k, far(rowarm.THUMB_FAR - 0.1)) == []
    j = rowarm.JOINTS.index('index middle')
    closing = np.sign(rowarm.flexion(arm.hand.hinges[j], grip.x[j] + 0.01) - rowarm.flexion(arm.hand.hinges[j], grip.x[j]))
    turned = lambda by: np.r_[v[:7 + j], grip.x[j] + closing * by * DEG, v[8 + j:]]
    assert _past(st, grip, k, turned(1.0)) == ['closed'] and _past(st, grip, k, turned(-21.0)) == ['opened']
    assert _past(st, grip, k, turned(0.0)) == [] and _past(st, grip, k, turned(-19.9)) == []


# ---------------------------------------------------------------- the grip

@pytest.mark.stl
def test_the_thumb_stays_by_the_two_fingers_and_the_fingers_on_the_handle_at_every_sample(arm_stroke, pose):
    """#956 T-2 (the recorded grip's own figures are test_row_catchgrip.py's). The known answer: the grip the
    solve committed before #956, whose thumb stood 30 and 52 mm from the two fingers' end bones."""
    st = arm_stroke
    D = [_grip_distances(st, k, pose[k]) for k in range(N)]
    reach, clear, off = (np.array([d[i] for d in D]) for i in range(3))
    assert reach[0] == pytest.approx(armrow.THUMB_GAP, abs=1e-5)
    assert reach.max() <= armrow.THUMB_REACH and reach.max() == pytest.approx(6.49e-3, abs=2e-5)
    assert clear.min() >= armrow.THUMB_CLEAR and clear.min() == pytest.approx(4.465e-3, abs=2e-5)
    held = [3 * f + b for f in range(4) for b in (1, 2)]            # each finger's middle and end bones
    assert off[:, held].max() <= armrow.BONE_OFF and off[:, held].max() == pytest.approx(0.99e-3, abs=2e-5)
    before = np.r_[pose[0][:7], np.array(GRIP_BEFORE) * DEG, 0.0, 0.0, pose[0][23]]
    assert _grip_distances(st, 0, before)[0] == pytest.approx([30.1e-3, 51.8e-3], abs=5e-4)


# ---------------------------------------------------------------- the handle's line

def test_the_handle_rides_one_line_from_the_catchs_height_to_the_finishs(armik_cache):
    """#956 T-3. The known answer: the profile the line replaced, the handle rising with the elbow's bend, is
    42 mm under the line at sample 12, where the elbow has hardly begun to bend (13 degrees, 8 at the catch)."""
    z = armik_cache
    (xc, yc), (xf, yf) = z['line']
    assert (xc, yc, xf, yf) == pytest.approx((0.579305, 0.74857, -0.786957, 0.82855), abs=5e-6)
    assert math.atan((yf - yc) / (xc - xf)) / DEG == pytest.approx(3.350, abs=0.005)
    x, y = z['handle_x'], z['handle_y']
    assert np.abs(y - (yc + (yf - yc) * (xc - x) / (xc - xf))).max() <= 1e-6
    assert (x[0], x[stroke.DRIVE]) == pytest.approx((xc, xf + armrow.STOP_ON), abs=1e-5)
    assert (int(np.argmax(x)), int(np.argmin(x))) == (1, stroke.DRIVE) and x[1] == pytest.approx(0.5795, abs=1e-4)
    assert y[stroke.DRIVE] == pytest.approx(yf, abs=1e-5)
    assert yf - y[0] == pytest.approx(0.0800, abs=1e-4)
    elbow = z['info'][:N, armrow.INFO.index('elbow')]
    rise = erg.v(erg.HANDLE_LINE, 'handle_rise')
    rising = (yf - rise) + rise * ertelgraphs.progress(elbow)
    assert (rising - y[:N])[12] == pytest.approx(-0.042, abs=0.002)
    assert (elbow[0], elbow[12]) == pytest.approx((7.95, 13.38), abs=0.05)


# ---------------------------------------------------------------- the steps between samples

@pytest.mark.stl
def test_no_step_of_the_forearm_the_slip_or_the_upper_arms_turn_passes_the_ceiling(arm_stroke, armik_cache, pose, read):
    """#956 T-4. The shoulder's axial reading is reported beside the three and not held: it moves 18.3 degrees
    between samples 16 and 17, where the upper arm itself turns 7.2. The known answer: a stroke with the steps of an
    earlier pass of the design (30.0 degrees of forearm turn and 17.1 of slip from sample 15 to 16) is past it."""
    st, z = arm_stroke, armik_cache
    f = armik.figures(st, pose, float(z['grip_turn']))
    assert {q: (round(s, 2), k) for q, (s, k) in f['largest'].items()} == dict(
        forearm=(12.55, 24), slip=(11.72, 16), turn=(9.64, 15), axial=(18.30, 16))
    assert armik.ceiling(f) is None and f['largest']['axial'][0] > armik.STEP_CEILING
    assert (abs(f['steps']['axial'][16]), abs(f['steps']['turn'][16])) == pytest.approx((18.30, 7.23), abs=0.02)
    # the forearm's and the slip's steps, from the unknowns and the cached slip
    assert f['steps']['forearm'] == pytest.approx(np.roll(read['forearm'], -1) - read['forearm'], abs=1e-9)
    assert f['steps']['slip'] == pytest.approx(np.roll(z['slip'][:N], -1) - z['slip'][:N], abs=1e-9)
    assert f['slip'] == pytest.approx(z['slip'][:N], abs=1e-9)
    earlier = dict(largest=dict(f['largest'], forearm=(30.0, 15), slip=(17.1, 15)))
    assert armik.ceiling(earlier) == ('the forearm\'s turn', 30.0, 15)
    assert armik.ceiling(dict(largest=dict(f['largest'], slip=(17.1, 15)))) == (
        'the hand\'s slip round the handle', 17.1, 15)
    assert armik.ceiling(dict(largest=dict(f['largest'], turn=(15.01, 3))))[0] == (
        'the upper arm\'s turn about its own length')
    assert armik.ceiling(dict(largest=dict(f['largest'], axial=(40.0, 16)))) is None


@pytest.mark.stl
def test_the_stage_refuses_a_solved_stroke_with_a_step_past_the_ceiling(arm_stroke, armik_cache, stroke_cache, ctx,
                                                                         monkeypatch):
    """The committed stroke with sample 24's forearm turned 20 degrees further: the stage writes nothing and says
    which step."""
    z = armik_cache
    v = np.c_[z['x'], z['thumb_base'], z['handle_x']].copy()
    v[24, 4] += 20 * DEG
    solved = dict(z, v=v)
    monkeypatch.setattr(armik, 'setup', lambda sh, ctx, z, x_squat: arm_stroke)
    monkeypatch.setattr(armrow, 'solve', lambda st, log, keep: solved)
    lines = []
    with pytest.raises(armrow.IkNotConverged, match=r'^the forearm\'s turn moves 32\.55 deg from sample 24 to the next, '
                       r'past the ceiling of 15 deg$') as e:
        armik.compute(None, ctx, stroke_cache, lines.append)
    assert e.value.sample == 24 and e.value.partial is solved
    assert any(ln.startswith('largest steps between neighbouring samples (deg; ceiling 15 on the first three): forearm '
                             '32.55 at 24-25') for ln in lines)


# ---------------------------------------------------------------- the gate's figures, the finish, the drive

def test_the_stroke_length_and_the_elbows_ends_are_the_gates_figures(armik_cache, stroke_cache):
    """#956 T-6, from the cache alone."""
    z = armik_cache
    x, elbow = z['handle_x'][:N], z['info'][:N, armrow.INFO.index('elbow')]
    assert 1.35 <= x.max() - x.min() <= 1.60 and x.max() - x.min() == pytest.approx(1.3664, abs=5e-4)
    assert elbow[0] == pytest.approx(7.95, abs=0.05) and elbow[0] <= 10.0
    assert elbow[stroke.DRIVE] == pytest.approx(136.77, abs=0.1)
    assert elbow.max() - elbow.min() == pytest.approx(129.29, abs=0.1)
    target = stroke_cache['targets'][:N, stroke.TARGETS.index('elbow')]
    assert np.abs(elbow - target).max() < armrow.ELBOW_BAND
    assert np.abs(elbow - target).max() == pytest.approx(12.1, abs=0.2)


@pytest.mark.stl
def test_the_finish_is_the_approved_one_with_the_handle_on_the_trunks_stop(arm_stroke, armik_cache, pose, read):
    """#956 T-7: the elbow out to the side, the wrist tilted toward the little finger and not bent, the forearm
    palm-down, the hand slipped round the handle, the handle on the stop. Its known answer is the next test."""
    st, z, k = arm_stroke, armik_cache, arm_stroke.finish
    assert k == stroke.DRIVE == 19
    assert read['out'][k] == pytest.approx(27.3, abs=1.0) and read['tilt'][k] == pytest.approx(-19.2, abs=1.0)
    assert read['forearm'][k] == pytest.approx(68.9, abs=1.0) and z['slip'][k] == pytest.approx(32.7, abs=1.0)
    assert abs(read['bend'][k]) <= 0.2 and read['axial'][k] == pytest.approx(18.7, abs=1.0)
    off = pose[k, 23] - armrow.lower_bound(st.front[k], st.handle_r)
    assert 0.0 <= off <= armrow.STOP_ON + 1e-9 and off == pytest.approx(1e-4, abs=1e-7)
    assert armrow.problem(st, k, None).anchor == 0.0


@pytest.mark.stl
def test_the_device_read_at_the_papers_own_finish_scores_the_approved_finish_above_a_pose_without_its_flare(
        arm_stroke, catch_grip, pose):
    """#956 T-7's known answer, nothing solved: two poses that both stand at the finish, the approved one and
    FLARE_LOST (elbow-out -4.4 degrees, the wrist tilted toward the thumb, the forearm on its limit), scored by the
    rule under two readings of the steering device. Read at the elbow's phase, as built (elbow-out 71 +- 19), the
    approved finish is the lower: 15.22 against 19.62. Read at the paper's own finish (53 +- 28) it is the higher,
    11.10 against 8.41: that reading gives the flare up to bring the elbow back toward the data's angle (6.9 degrees
    over it, where the approved finish is 12.1 over)."""
    st, grip, k = arm_stroke, catch_grip, arm_stroke.finish
    moved = _device_at_the_papers_finish(st)
    assert st.steer[k] == pytest.approx([71.0, 19.0, -13.0, 25.0, 26.0], abs=0.05)
    assert moved.steer[k] == pytest.approx([53.0, 28.0, 2.0, 35.0, 24.0], abs=0.05)
    score, over = {}, {}
    for device, s in (('built', st), ('moved', moved)):
        p, b = armrow.problem(s, k, grip), armrow.bounds(s, k, grip)
        for name, v in (('approved', pose[k]), ('lost', np.array(FLARE_LOST))):
            J, room, _, info = armrow.rule(v, p)
            assert room.min() >= 0.0 and rowarm.finger_margins(p.arm, v).min() >= 0.0
            assert armrow.outside_bounds(v, b).max() <= armrow.BOUND_TOL
            score[name, device], over[name] = J, info['elbow'] - p.elbow
    assert (over['approved'], over['lost']) == pytest.approx((12.12, 6.87), abs=0.05)
    assert (score['approved', 'built'], score['lost', 'built']) == pytest.approx((15.218, 19.623), abs=2e-3)
    assert (score['approved', 'moved'], score['lost', 'moved']) == pytest.approx((11.105, 8.410), abs=2e-3)
    assert info['out'] == pytest.approx(-4.45, abs=0.01) and info['wrist_dev'] == pytest.approx(19.99, abs=0.01)
    assert info['forearm'] == pytest.approx(armrow.FOREARM[1], abs=0.02)


@pytest.mark.stl
def test_the_drive_is_scored_against_measured_rowers_by_the_papers_own_events(pose, read):
    """#956 T-8. Over the drive, from the handle furthest forward to furthest back (samples 1 to 19), the wrist's
    bend and tilt and the elbow's flare are within 2 SD of Ertel et al. 2023's rowers at every sample. Antepulsion is
    reported beside them and is not: 2.17 SD at sample 6. The figures are the model's distance from the paper's mean
    in the paper's SDs, each curve's worst."""
    drive, z = ertelgraphs.drive_scores(pose[:, 23], {q: read[q] for q in ('bend', 'tilt', 'out', 'ante')})
    assert drive == list(range(1, 20))
    worst = {q: (float(s[np.abs(s).argmax()]), drive[int(np.abs(s).argmax())]) for q, s in z.items()}
    assert {q: w[1] for q, w in worst.items()} == dict(bend=19, tilt=12, out=19, ante=6)
    assert [worst[q][0] for q in ('bend', 'tilt', 'out', 'ante')] == pytest.approx([-1.34, 0.86, -0.92, 2.17], abs=0.05)
    assert all(np.abs(z[q]).max() < 2.0 for q in ('bend', 'tilt', 'out'))
    # a known answer: the same stroke with its elbows 60 degrees further out is past 2 SD
    drive, far = ertelgraphs.drive_scores(pose[:, 23], dict(out=read['out'] + 60.0))
    assert np.abs(far['out']).max() > 2.0


# ---------------------------------------------------------------- the anchor, the fixed point, the three starts

@pytest.mark.stl
def test_on_a_straight_arm_the_rule_alone_does_not_say_how_the_forearm_is_turned_and_the_anchor_does(arm_stroke,
                                                                                                      catch_grip, pose,
                                                                                                      read):
    """#956 T-9, at sample 2, the data's straightest elbow (7.2 degrees). With the anchor off and the forearm held
    5 degrees either way, the rest of the arm re-solved, the rule's cost moves by less than 1e-3: nothing in the body
    decides it. With the anchor, a pose started 5 degrees off comes back to 12 degrees."""
    st, grip, k = arm_stroke, catch_grip, 2
    assert st.elbow[k] == st.elbow[:N].min() == pytest.approx(7.2, abs=0.05)
    assert read['forearm'][k] == pytest.approx(12.0, abs=0.5)
    whole, b = armrow.problem(st, k, grip), armrow.bounds(st, k, grip)
    assert whole.anchor == 1.0
    alone = dataclasses.replace(whole, anchor=0.0)
    at = armrow.rule(pose[k], alone)[0]
    for add in (5.0, -5.0):
        q = pose[k][4] + add * DEG
        h = armrow.hold(np.r_[pose[k][:4], q, pose[k][5:]], alone, b[:4] + [(q, q)] + b[5:], armrow.ROUND_IT)
        assert h.stands and h.info['forearm'] == pytest.approx(read['forearm'][k] + add, abs=1e-6)
        assert abs(h.J - at) < 1e-3
    h = armrow.hold(np.r_[pose[k][:4], pose[k][4] + 5 * DEG, pose[k][5:]], whole, b, armrow.ROUND_IT)
    assert h.stands and h.info['forearm'] == pytest.approx(armrow.ANCHOR_AT, abs=0.5)
    # where three quarters of the anchor act, the committed forearm is within half a degree of it
    most = [j for j in range(N) if armrow.problem(st, j, grip).anchor > 0.75]
    assert len(most) == 11 and np.abs(read['forearm'][most] - armrow.ANCHOR_AT).max() < 0.5


def _resolved(st, grip, pose, fore, k):
    return armrow.hold(pose[k], armrow.problem(st, k, grip, armrow.near_of(pose, fore, k)), armrow.bounds(st, k, grip),
                       armrow.ROUND_IT)


@pytest.mark.stl
def test_every_sample_was_solved_against_the_forearm_its_neighbours_ask(arm_stroke, catch_grip, armik_cache, pose, read):
    """#956 T-10. The fixed point: the forearm turn each sample was last solved against is within 0.2 degrees of
    its neighbours' mean as they ended (0.06 at most), and three samples solved again against their neighbours stay
    where they are. All 48 are solved again in the slow test below."""
    fore = read['forearm']
    asked = np.abs(armik_cache['forearm_target'][:N] - 0.5 * (np.roll(fore, 1) + np.roll(fore, -1)))
    assert asked.max() <= armrow.FIXED_POINT and asked.max() == pytest.approx(0.063, abs=0.005)
    for k in (5, 19, 30):
        h = _resolved(arm_stroke, catch_grip, pose, fore, k)
        assert h.stands and abs(h.info['forearm'] - fore[k]) < armrow.FIXED_POINT


def test_no_carried_start_stood_lower_than_the_pose_held_and_the_twins_are_declared(armik_cache):
    """#956 T-11, from the starts the solve recorded: at every sample the pose held and a start carried from each
    neighbour, all standing. None is lower by more than 1e-4. Where a carried start cost the same and was another
    pose the tie rule chose, and the sample is a declared twin with how far apart the two were."""
    z = armik_cache
    s = z['starts'][:N]
    assert np.isfinite(s).all() and (s[:, 1:] - s[:, :1]).min() >= -armrow.START_LOWER
    assert (s[:, 1:] - s[:, :1]).min() == pytest.approx(-8.9e-6, abs=2e-6)
    assert {int(k): round(float(z['twin'][k]), 3) for k in np.flatnonzero(z['twin'][:N])} == TWINS
    assert all(np.abs(s[k, 1:] - s[k, 0]).min() <= armrow.START_LOWER for k in TWINS)


# ---------------------------------------------------------------- the design numbers

def test_the_design_number_table_names_every_number_of_ours_and_reads_the_constants():
    """Every upper-case number in armrow.py is in the table (docs/row/REFERENCES.md prints it) or is one of the
    measured figures, part ids and solver statuses named here."""
    not_ours = {'AXIAL_SAGITTAL', 'AXIAL', 'FOREARM', 'WRIST_TILT', 'WRIST_BEND', 'PRO_ZERO_DEG', 'THUMB_TIP',
                'LINESEARCH', 'OFF'}
    not_ours |= {'IK_PEN_OK', 'IK_SNUG_OK'}         # row/thresholds.py's, named in the table as that module's
    numbers = {n for n, v in vars(armrow).items() if n.isupper() and not n.startswith('_') and isinstance(
        v, (int, float, tuple)) and all(isinstance(x, (int, float)) for x in (v if isinstance(v, tuple) else (v,)))}
    named = [n for _, _, names in armrow.DESIGN for n in names.split(', ') if n]
    assert len(named) == len(set(named))
    assert {n.split('.')[1] for n in named if n.startswith('armrow.')} == numbers - not_ours
    assert {'rowarm.THUMB_END_EXT', 'rowarm.THUMB_FAR', 'rowarm.BASE_BOX', 'rowarm.BOX_INSIDE', 'rowarm.SEAT_STEP',
            'armik.STEP_CEILING', 'thresholds.IK_PEN_OK', 'thresholds.IK_SNUG_OK'} == {
                n for n in named if not n.startswith('armrow.')}
    for what, unit, names in armrow.DESIGN:
        assert what and (names or not unit) and evidence.design_values(names)
    values = {names: evidence.design_values(names) for _, _, names in armrow.DESIGN}
    assert values['armrow.TILT_RULE'] == '20' and values['armik.STEP_CEILING'] == '15'
    assert values['armrow.SWING_STEP, armrow.START_SAME, armrow.START_INSIDE'] == '15, 1, 1e−06'
    assert values['armrow.FINISH_STAGES'] == '0.06 / 0.04 / 0.025 / 0.015 / 0.008 / 0.004 / 0.002 / 0.001 / 0.0001'
    assert armrow.FINISH_STAGES[-1] == armrow.STOP_ON and rowarm.THUMB[1] == (88.0, rowarm.THUMB_END_EXT)
    assert armrow.LIMITS['plane'] == armrow.PLANE and values[''] == '—'


# ---------------------------------------------------------------- slow: more than a few samples solved again

@pytest.mark.slow
@pytest.mark.stl
def test_all_48_samples_solved_again_against_their_neighbours_stay_where_they_are(arm_stroke, catch_grip, pose, read):
    """#956 T-10 in full: under a minute."""
    moved = [abs(_resolved(arm_stroke, catch_grip, pose, read['forearm'], k).info['forearm'] - read['forearm'][k])
             for k in range(N)]
    assert max(moved) < armrow.FIXED_POINT


@pytest.mark.slow
@pytest.mark.stl
def test_the_staged_finish_carried_from_either_neighbour_ends_on_the_finish_held(arm_stroke, catch_grip, pose, read):
    """#956 T-13: the finish by its stages from sample 18's pose and from sample 20's, against its neighbours as
    they stand, ends within a tenth of a degree of the committed finish. About two minutes."""
    st, grip, k = arm_stroke, catch_grip, arm_stroke.finish
    near = armrow.near_of(pose, read['forearm'], k)
    for a in (k - 1, k + 1):
        h, off = armrow.finish_route(st, armrow.carry(st, a, k, pose[a], armrow.FINISH_STAGES[0]), grip, near)
        assert off is None and h.stands
        assert np.abs(h.v[:23] - pose[k][:23]).max() / DEG < 0.1 and abs(h.v[23] - pose[k][23]) < 1e-4


@pytest.mark.slow
@pytest.mark.stl
def test_the_staged_finish_from_the_built_start_nudged_ends_on_the_same_finish_or_refuses_a_stage(arm_stroke,
                                                                                                    catch_grip):
    """A route begun beside the built start ends on the same finish (its cost within 1e-3, its pose within 0.1
    degrees and 0.1 mm) or is refused at one of the stages: none ends on another finish, and at least one of the six
    ends. The built start's seven arm angles are moved by up to 1 degree and by up to 3, three seeded draws each. How
    many of the six end is not asserted: it follows SciPy's BLAS thread count, as SLSQP's steps do. The counts
    measured once on one thread and on eight are in docs/SIMPLIFICATIONS.md (the row on the finish's route), and
    they are over more draws than this test makes at 1 degree: five, which are this test's three and the next two
    from the same generator; at 3 degrees they are over this test's three. A stage that does not stand is a refusal
    and is not retried. Five to eight minutes."""
    st, grip = arm_stroke, catch_grip
    start = armrow.finish_start(st, grip, armrow.FINISH_STAGES[0])
    plain, off = armrow.finish_route(st, start, grip)
    assert off is None and plain.stands
    ended = 0
    for size in (1.0, 3.0):
        rng = np.random.default_rng(956)
        for _ in range(3):
            v = start.copy()
            v[:7] += rng.uniform(-size, size, 7) * DEG
            h, off = armrow.finish_route(st, v, grip)
            if off is None:
                ended += 1
                assert h.stands and h.J == pytest.approx(plain.J, abs=1e-3)
                assert np.abs(h.v[:23] - plain.v[:23]).max() / DEG < 0.1 and abs(h.v[23] - plain.v[23]) < 1e-4
            else:
                assert off in armrow.FINISH_STAGES and not h.stands
    assert ended >= 1


@pytest.mark.slow
@pytest.mark.stl
def test_the_finish_solved_with_the_device_read_at_the_papers_own_finish_is_not_the_approved_one(arm_stroke,
                                                                                                  catch_grip):
    """#956 T-7's known answer, solved: with the device read at the paper's own finish the route does not end on the
    approved finish. It ends one of two ways, and each is held to what it is. Either every stage stands and the route
    ends on FLARE_LOST, the elbow 4.4 degrees inside the fore-aft plane. Or the stage 25 mm off the stop runs to its
    iteration cap with the hand inside the handle's flesh allowance (the hand-in-handle term 5.7 times its level),
    the elbow still 18.3 degrees out and the wrist still tilted 19.1 toward the little finger, and the route is
    refused there. Which of the two a run takes follows SciPy's BLAS thread count, as SLSQP's steps do: what one
    thread and eight gave is in docs/SIMPLIFICATIONS.md (the steering term's row). About a minute."""
    st, grip = _device_at_the_papers_finish(arm_stroke), catch_grip
    h, off = armrow.finish_route(st, armrow.finish_start(st, grip, armrow.FINISH_STAGES[0]), grip)
    if off is None:
        assert h.stands and h.info['out'] == pytest.approx(-4.45, abs=0.05)
        assert np.abs(h.v[:23] - np.array(FLARE_LOST[:23])).max() / DEG < 0.1 and abs(h.v[23] - FLARE_LOST[23]) < 1e-4
    else:
        assert off == armrow.FINISH_STAGES[2] == 0.025 and not h.stands
        assert not h.ok and h.nit == armrow.FINISH_IT
        assert h.terms['pen'] / armrow.IK_PEN_OK == pytest.approx(5.74, abs=0.3)
        assert h.room[armrow.HOLD.index('pen')] < 0.0
        assert h.info['out'] == pytest.approx(18.26, abs=0.5) and h.info['wrist_dev'] == pytest.approx(-19.07, abs=0.5)
