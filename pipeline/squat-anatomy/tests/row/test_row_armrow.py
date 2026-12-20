"""The rowing arm solve (row/model/armrow.py, #956): the trunk's stop and the handle's line, the shoulder's axial
rotation in Z-X-Y with its measured range, the upper arm's flare and its turn about its own length, the forearm's own
turn, the rule's names and levels, the bounds a grip may loosen in, when a solve stands, the fixed point's equations,
the starts (carried, built, tidied) and the order's refusals. The committed stroke's own tests are in
test_row_armpose.py, the recorded grip's in test_row_catchgrip.py. T-1, T-5 and T-9 are numbered tests of #956's
acceptance list."""
import dataclasses
import math
import re
from types import SimpleNamespace

import numpy as np
import pytest
from scipy.optimize import OptimizeResult
from scipy.special import logsumexp
from scipy.spatial.transform import Rotation as Rot

from core.arm import Arm
from core.geom import inv, rot_about, tpts
from row import references
from row.model import armrow, elbowaxis, erg, ertelgraphs, rowarm, stroke
from squat.inputs import STL_BUILD

DEG = math.pi / 180
CAP = 9                 # SLSQP's status when it stops on its iteration cap: what a solve that did not end reports here


def _quiet(*a):
    pass


def _held(pose, p, ok=True, status=0, **change):
    """Where a solve would have ended, at ``pose``: the rule read there, then ``change`` laid over it."""
    J, rm, t, info = armrow.rule(pose, p)
    h = armrow.Held(v=np.array(pose, float), J=float(J), status=status, nit=3, nfev=80, ok=ok, room=rm,
                    margin=rowarm.finger_margins(p.arm, pose), terms=t, info=info)
    return dataclasses.replace(h, **change)


def _poses(z):
    """The committed stroke's 48 poses, as the solve holds them: 23 angles and the handle's place."""
    return np.c_[z['x'], z['thumb_base'], z['handle_x']][:48].copy()


# ---------------------------------------------------------------- the trunk's stop (no data)

def _box(x0, x1, y0, y1, z0, z1):
    return np.array([[x, y, z] for x in (x0, x1) for y in (y0, y1) for z in (z0, z1)], float)


def _wall(x, y0, y1):
    """Body vertices on the mid-plane at x, every centimetre of height from y0 to y1."""
    return np.array([[x, y, 0.0] for y in np.arange(y0, y1 + 1e-9, 0.01)])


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


def test_a_bent_handles_centre_is_stopped_further_forward_by_its_halves_reach():
    """Each half of the handle is nearer the rower than its centre by |z| tan(bend): a body corner 0.15 m off the
    mid-plane stops the centre that much further forward."""
    body, bend = _box(0.10, 0.30, 0.72, 0.78, -0.15, 0.15), np.radians(10.0)
    assert armrow.body_front(body, 0.75, bend) == pytest.approx(0.30 + 0.15 * np.tan(bend), abs=1e-15)


def test_the_stop_on_the_handles_line_is_the_stop_at_the_height_the_line_has_there():
    """Known answer: the chest (0.89 m and up) stands at 0.20 m, the belly (to 0.845 m) at 0.30 m. At the finish's
    own height, 0.90 m, the handle would be stopped by the chest; but stopped there the line is 44 mm lower, where
    the belly is in reach, and stopped by the belly it is lower still. The stop is the belly's."""
    body = np.vstack([_wall(0.30, 0.60, 0.845), _wall(0.20, 0.89, 1.00)])
    line, r = ((1.0, 0.70), (0.0, 0.90)), 0.016
    assert armrow.body_front(body, line[1][1]) == 0.20
    front = armrow.front_on_line(body, line, 0.0, r)
    assert front == 0.30 and armrow.STOP_PASSES == 4
    height = erg.handle_line(armrow.lower_bound(front, r), line)
    assert height == pytest.approx(0.8358, abs=1e-12) and armrow.body_front(body, height) == front      # it agrees
    # a front that does not depend on the height is the stop whatever the line
    assert armrow.front_on_line(_wall(0.25, 0.60, 1.00), line, 0.0, r) == 0.25


def test_the_handles_line_keeps_both_its_ends():
    """erg.line_ends: the catch's end is the recorded place, raised by the catch's share of the rise; the finish's is
    where the trunk stops the handle, the whole rise above the data's height. erg.handle_line is the straight line
    between them."""
    rise, catch_x = erg.v(erg.HANDLE_LINE, 'handle_rise'), erg.v(erg.HANDLE_LINE, 'handle_catch_x')
    assert (rise, catch_x) == (0.0803, 0.579305)
    assert all(row['status'] == 'modelled' and row['ref'] == 'armPose956' for row in erg.HANDLE_LINE.values())
    ends = erg.line_ends(0.7483, 0.0035, -0.787)
    assert ends == ((0.579305, pytest.approx(0.7483 + 0.0803 * 0.0035)), (-0.787, pytest.approx(0.8286)))
    assert erg.handle_line(ends[0][0], ends) == ends[0][1] and erg.handle_line(ends[1][0], ends) == ends[1][1]
    mid = 0.5 * (ends[0][0] + ends[1][0])
    assert erg.handle_line(mid, ends) == pytest.approx(0.5 * (ends[0][1] + ends[1][1]), abs=1e-15)
    assert references.resolve('armPose956')['citation'].startswith('SplitIQ #956')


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


def test_the_arms_limits_are_the_sources_measured_figures():
    """Axial, external: the arm at the side, where the source's angle is Z-X-Y's. Internal: the sagittal plane at 90
    degrees, from the source's zero there (the forearm level across the body), which Z-X-Y reads as -90. Elevation,
    elbow and forearm: Soucie's means for men aged 20 to 44. The plane of elevation has no source."""
    assert armrow.LIMITS['axial'] == armrow.AXIAL == (-131.0, 67)
    assert armrow.LIMITS == dict(axial=(-131.0, 67), elev=(0.0, 168.8), plane=(-100, 110), elbow=(0.0, 144.6),
                                 forearm=(-85.0, 76.9))
    assert armrow.FOREARM == armrow.LIMITS['forearm']
    # the source's zero in the sagittal plane at 90 degrees: the forearm level, pointing across the body
    R = _yxy(90.0, 90.0, 0.0)
    assert R[:, 0] == pytest.approx((0.0, 0.0, -1.0), abs=1e-12)
    assert armrow.zxy_axial(R) == pytest.approx(armrow.AXIAL_SAGITTAL, abs=1e-9)
    q = dict(references.resolve('mccully2005')['quotes'])
    assert q['Table I, active'].startswith('ER 67 ± 17 ') and ' –41 ± 14' in q['Table I, active']
    assert 'only external rotation was assessed with the arm at the side' in q['the arm at the side']
    q = dict(references.resolve('soucie2011')['quotes'])
    assert '76.9 (75.6 – 78.2)' in q['ages 20 to 44, pronation'] and '85.0 (83.8 – 86.2)' in q['ages 20 to 44, supination']
    assert '168.8 (167.3 – 170.3)' in q['ages 20 to 44, shoulder flexion']
    assert '144.6 (143.6 – 145.6)' in q['ages 20 to 44, elbow flexion']


def test_the_wrists_limits_are_fans_smaller_hands_means_and_the_rules_are_inside_them():
    """Fan et al. 2019, Table 1, men, the forearm palm-down: each limit is the smaller of the two hands' means."""
    assert armrow.WRIST_TILT == (-28.0, 23.9) and armrow.WRIST_BEND == (-62.7, 70.3)
    ref = references.resolve('fan2019')
    table = dict(ref['quotes'])['Table 1, men, the forearm in pronation: the smaller of the two hands\' means, degrees']
    assert table == ('ulnar deviation 28 (the nondominant hand); radial deviation 23.9, extension 62.7 and flexion 70.3 '
                     '(the dominant hand)')
    assert ref['read'] == 'PART' and 'The rest of the paper was not read' in ref['locator']
    assert armrow.TILT_RULE == 20.0 < min(-armrow.WRIST_TILT[0], armrow.WRIST_TILT[1])
    assert armrow.WRIST_PIN == 0.1 and armrow.ELBOW_BAND == 24.0


# ---------------------------------------------------------------- the upper arm's flare and turn (no data)

def test_the_flare_reads_elbow_out_and_antepulsion_from_the_plane_and_the_elevation():
    """Known answers: the arm raised 30 degrees straight forward is 30 of antepulsion and no elbow-out; raised 40
    to the side, 40 of elbow-out; 35 straight back, 35 of retropulsion; and an arm 60 degrees up in a plane 45
    degrees forward of the side has its elbow asin(sin 60 cos 45) out."""
    assert armrow.flare(90.0, 30.0) == pytest.approx((0.0, 30.0), abs=1e-12)
    assert armrow.flare(0.0, 40.0) == pytest.approx((40.0, 0.0), abs=1e-12)
    assert armrow.flare(-90.0, 35.0) == pytest.approx((0.0, -35.0), abs=1e-12)
    out, ante = armrow.flare(45.0, 60.0)
    assert out == pytest.approx(np.degrees(np.arcsin(np.sin(60 * DEG) * np.cos(45 * DEG))), abs=1e-12)
    assert ante == pytest.approx(np.degrees(np.arctan2(np.sin(60 * DEG) * np.sin(45 * DEG), np.cos(60 * DEG))), abs=1e-12)
    # the same two angles from where the upper arm points: x forward, y up, z to the side
    for plane, elev in ((75.0, 115.0), (-60.0, 30.0), (20.0, 80.0)):
        d = -_yxy(plane, elev, 0.0)[:, 1]
        assert armrow.flare(plane, elev) == pytest.approx(
            (np.degrees(np.arcsin(d[2])), np.degrees(np.arctan2(d[0], -d[1]))), abs=1e-9)


def test_the_slip_is_the_hands_turn_from_the_catch_grips_wrapped_to_half_a_turn():
    assert armrow.slip(1.0, 0.4) == pytest.approx(np.degrees(0.6))
    assert armrow.slip(-3.0, 3.0) == pytest.approx(np.degrees(2 * np.pi - 6.0))            # the short way round
    assert armrow.slip(3.0, -3.0) == pytest.approx(-np.degrees(2 * np.pi - 6.0))
    assert armrow.slip(0.7, 0.7) == 0.0


@pytest.mark.parametrize('elev', [20.0, 60.0, 100.0])
@pytest.mark.parametrize('plane', [85.0, 30.0])
def test_the_true_turn_reads_a_turn_about_the_upper_arms_own_length(elev, plane):
    """T-5. A pose turned 10 degrees about the upper arm's own length reads 10, outward +, at any elevation, and
    still does when the arm is swung as well: the swing is set aside."""
    Ha = _yxy(plane, elev, 20.0)
    out = Ha @ Rot.from_euler('y', -10.0, degrees=True).as_matrix()            # the bone's own long axis is its y
    assert armrow.true_turn(Ha, out) == pytest.approx(10.0, abs=1e-9)
    assert armrow.true_turn(out, Ha) == pytest.approx(-10.0, abs=1e-9)
    assert armrow.true_turn(Ha, Ha) == 0.0
    swing = Rot.from_rotvec(np.radians(35.0) * Ha[:, 0]).as_matrix()            # about an axis square to its length
    assert armrow.true_turn(Ha, swing @ out) == pytest.approx(10.0, abs=1e-9)
    assert armrow.true_turn(Ha, swing @ Ha) == pytest.approx(0.0, abs=1e-9)
    # for a turn about its own length and nothing else the shoulder's axial reading moves by the same
    assert armrow.zxy_axial(out) - armrow.zxy_axial(Ha) == pytest.approx(10.0, abs=1e-9)


def test_the_axial_reading_is_not_the_upper_arms_turn_when_the_arm_swings():
    """T-5's other half, a known answer: the upper arm held 30 degrees out to the side and swung 20 degrees forward
    about the trunk's side-to-side axis turns 10.08 degrees about its own length (2 atan(tan 10 sin 30)), and the
    axial reading does not move at all. So the ceiling is on the turn, and the reading is reported beside it."""
    Ha, Hb = (Rot.from_euler('ZXY', [f, 30.0, -15.0], degrees=True).as_matrix() for f in (40.0, 60.0))
    assert armrow.zxy_axial(Hb) - armrow.zxy_axial(Ha) == pytest.approx(0.0, abs=1e-9)
    turn = np.degrees(2 * np.arctan(np.tan(10 * DEG) * np.sin(30 * DEG)))
    assert abs(armrow.true_turn(Ha, Hb)) == pytest.approx(turn, abs=1e-9) and turn == pytest.approx(10.08, abs=0.005)


# ---------------------------------------------------------------- names, units, the fixed point (no data)

def test_the_rules_names_and_what_slsqp_sees_of_them():
    assert armrow.TERMS == ('steer', 'pen', 'snug', 'limits', 'elbow', 'grip', 'knuckle', 'thumb', 'close', 'over',
                            'open', 'anchor', 'near', 'forearm')
    assert len(armrow.HOLD) == 39 == len(set(armrow.HOLD)) and len(armrow.GRIP_HOLD) == 41 == len(set(armrow.GRIP_HOLD))
    assert armrow.HOLD[:6] == ('pen', 'snug', 'data+', 'data-', 'edge', 'thumb')
    assert armrow.HOLD[-10:] == ('index middle', 'index end', 'middle middle', 'middle end', 'ring middle', 'ring end',
                                 'little middle', 'little end', 'thumb index', 'thumb middle')
    assert armrow._ARM == ('forearm+', 'forearm-', 'axial+', 'axial-', 'elev+', 'elev-', 'plane+', 'plane-', 'elbow+',
                           'elbow-')
    assert set(armrow.GRIP_HOLD) - set(armrow.HOLD) == {'index first', 'middle first', 'ring first', 'little first'}
    assert set(armrow.HOLD) - set(armrow.GRIP_HOLD) == {'thumb index', 'thumb middle'}
    # the angles in tens of degrees, the lengths in mm, the two levels as fractions
    unit = dict(zip(armrow.HOLD, armrow.units(armrow.HOLD)))
    assert unit['pen'] == unit['snug'] == unit['edge'] == unit['thumb clear'] == unit['ring end'] == 1.0
    assert unit['thumb index'] == 1.0 and unit['forearm+'] == unit['tilt rule-'] == unit['base far'] == 0.1
    assert len(armrow.INFO) == 15 and armrow.INFO[8] == 'forearm' and armrow.INFO[-1] == 'handle_y'
    assert len(armrow.UNKNOWNS) == 24 and armrow.UNKNOWNS[3:7] == ('elbow', 'forearm', 'wrist bend', 'wrist tilt')
    assert armrow.UNKNOWNS[7] == 'index knuckle hinge' and armrow.UNKNOWNS[-3:] == (
        'thumb base palmar', 'thumb base radial', 'handle')


def test_a_pose_outside_its_bounds_is_read_by_how_far():
    bounds = [(-1.0, 1.0), (0.2, 0.2), (0.0, 0.5)]
    assert armrow.outside_bounds(np.array([0.3, 0.2, 0.5]), bounds).tolist() == [0.0, 0.0, 0.0]
    assert armrow.outside_bounds(np.array([-1.25, 0.2 + 1e-3, 0.75]), bounds) == pytest.approx([0.25, 1e-3, 0.25])
    assert armrow.BOUND_TOL == 1e-9


def test_a_samples_neighbours_are_the_two_beside_it_round_the_closed_stroke():
    v = np.arange(5 * 24, dtype=float).reshape(5, 24)
    fore = np.array([10.0, 20.0, 40.0, 80.0, 160.0])
    near = armrow.near_of(v, fore, 2)
    assert np.array_equal(near.grip, 0.5 * (v[1, 7:23] + v[3, 7:23])) and near.forearm == 50.0
    assert armrow.near_of(v, fore, 0).forearm == 90.0 and armrow.near_of(v, fore, 4).forearm == 45.0      # it closes
    assert np.array_equal(armrow.near_of(v, fore, 0).grip, 0.5 * (v[4, 7:23] + v[1, 7:23]))
    assert armrow.near_of(v, fore, 2, target=12.5).forearm == 12.5


def test_the_fixed_point_solves_the_linked_equations_of_samples_whose_own_cost_two_rounds_showed():
    """Known answer: six samples whose own cost in forearm turn is c (f - pref)^2. Pulled toward m with weight w
    each ends at (c pref + w m) / (c + w). From two such rounds, the second's targets 3 degrees on, the stiffness
    and the preference are read back and the turns returned are where every sample sits at the mean its neighbours
    ask: c (f - pref) + w (f - mean) = 0 round the closed stroke."""
    w = armrow.CONTINUITY
    c = np.array([2e-3, 5e-4, 1e-3, 4e-3, 2e-4, 8e-4])
    pref = np.array([12.0, 14.0, 30.0, 55.0, 60.0, 20.0])
    m_a = np.array([20.0, 25.0, 30.0, 45.0, 50.0, 30.0])
    m_b = m_a + armrow.PROBE
    f_a, f_b = ((c * pref + w * m) / (c + w) for m in (m_a, m_b))
    assert np.abs(f_b - f_a).min() > armrow.RESPONSE
    want, stiff = armrow.fixed_point(m_a, f_a, m_b, f_b)
    assert stiff == pytest.approx(c, rel=1e-9)
    mean = 0.5 * (np.roll(want, 1) + np.roll(want, -1))
    assert c * (want - pref) + w * (want - mean) == pytest.approx(np.zeros(6), abs=1e-12)
    assert (armrow.CONTINUITY, armrow.PROBE, armrow.RESPONSE, armrow.SOFT, armrow.STIFF) == (2e-3, 3.0, 0.25, 2e-6, 0.05)


def test_the_fixed_point_takes_a_sample_that_did_not_respond_as_stiff_and_one_never_solved_as_staying():
    w = armrow.CONTINUITY
    m_a = np.array([20.0, 25.0, np.nan, 45.0])
    m_b = np.array([23.0, 28.0, np.nan, 48.0])
    f_a = np.array([15.0, 18.0, 33.0, 50.0])
    f_b = np.array([16.5, 18.1, 33.0, 50.0 + 3.0])          # the second moved 0.1: under RESPONSE; the last 3 for 3
    want, stiff = armrow.fixed_point(m_a, f_a, m_b, f_b)
    assert stiff[0] == pytest.approx(w * 1.5 / 1.5) and stiff[1] == armrow.STIFF == stiff[2]
    assert stiff[3] == armrow.SOFT                           # it follows its target wholly: the floor of the range
    pref = np.array([f_b[0] - w * (m_b[0] - f_b[0]) / stiff[0], f_b[1] - w * (m_b[1] - f_b[1]) / armrow.STIFF, 33.0,
                     f_b[3] - w * (m_b[3] - f_b[3]) / armrow.SOFT])
    mean = 0.5 * (np.roll(want, 1) + np.roll(want, -1))
    assert stiff * (want - pref) + w * (want - mean) == pytest.approx(np.zeros(4), abs=1e-9)
    # an earlier pair of rounds' stiffness stands in where this pair shows none
    kept = armrow.fixed_point(m_a, f_a, m_b, f_b, stiff=np.full(4, 0.01))[1]
    assert kept[1] == kept[2] == 0.01 and kept[0] == stiff[0]


def test_a_tidied_pose_is_the_same_rotation_within_half_a_turn():
    """A fit may leave the shoulder's rotation vector or a hinge a whole turn out; tidy brings them back, the same
    pose. The rotation vector scipy gives back is the one no longer than half a turn."""
    rng = np.random.default_rng(956)
    for _ in range(20):
        axis = rng.normal(size=3)
        axis /= np.linalg.norm(axis)
        angle = rng.uniform(-3 * np.pi, 3 * np.pi)
        hinges = rng.uniform(-3 * np.pi, 3 * np.pi, 4)
        t = armrow.tidy(np.r_[angle * axis, hinges])
        assert np.linalg.norm(t[:3]) <= np.pi + 1e-12 and (np.abs(t[3:]) <= np.pi).all()
        assert np.abs(Rot.from_rotvec(t[:3]).as_matrix() - Rot.from_rotvec(angle * axis).as_matrix()).max() < 1e-12
        assert np.abs(np.exp(1j * t[3:]) - np.exp(1j * hinges)).max() < 1e-12
    inside = np.array([0.3, -1.2, 0.8, 1.0, -2.0, 0.5, -0.1])
    assert armrow.tidy(inside) == pytest.approx(inside, abs=1e-15)


# ---------------------------------------------------------------- the rule on the row's arm

@pytest.mark.stl
def test_the_rule_is_the_sum_of_its_terms_with_a_room_for_every_level(arm_stroke, catch_grip):
    st = arm_stroke
    p = armrow.problem(st, 12, catch_grip)
    v = np.r_[catch_grip.v[:23], 0.2]
    J, room, t, info = armrow.rule(v, p)
    assert J == pytest.approx(sum(t.values()), rel=1e-15) and room.shape == (39,)
    assert set(t) == set(armrow.TERMS) - {'near', 'forearm'} and set(armrow.INFO) <= set(info)
    # nothing pulls the wrist, and no term reads the trunk: the handle's bound keeps it off the body
    assert not {'wrist', 'body', 'reg'} & set(t)
    assert t['elbow'] == pytest.approx(2e2 * np.radians(info['elbow'] - p.elbow) ** 2)
    (out_mean, out_sd), (ante_mean, ante_sd), weight = p.steer
    assert t['steer'] == pytest.approx(((info['out'] - out_mean) / out_sd) ** 2
                                       + weight * ((info['ante'] - ante_mean) / ante_sd) ** 2)
    assert (info['out'], info['ante']) == armrow.flare(info['plane'], info['elev'])
    assert t['open'] == 0.0 and info['opening'].tolist() == [0.0] * 16            # the catch grip itself is not open
    assert t['anchor'] == pytest.approx(armrow.ANCHOR_W * p.anchor * (info['forearm'] - armrow.ANCHOR_AT) ** 2)
    assert t['thumb'] == 0.0 and room[armrow.HOLD.index('snug')] == room[armrow.HOLD.index('thumb')] == armrow.OFF
    # a round adds the neighbours' pull: the grip's in the joints' own spreads, the forearm's in square degrees
    near = armrow.Near(grip=catch_grip.x + 0.02, forearm=info['forearm'] - 4.0)
    t2 = armrow.rule(v, dataclasses.replace(p, near=near))[2]
    sig = np.r_[p.arm.SIG[7:21], p.arm.SIG[19], p.arm.SIG[19]]
    assert t2['near'] == pytest.approx(armrow.NEAR_W * np.sum((0.02 / sig) ** 2))
    assert t2['forearm'] == pytest.approx(armrow.CONTINUITY * 16.0)
    assert {k: q for k, q in t2.items() if k not in ('near', 'forearm')} == t
    # while the catch grip is being solved there is no grip to open from and no anchor, and 41 rooms
    J0, room0, t0, _ = armrow.rule(v, armrow.problem(st, 0))
    assert room0.shape == (41,) and not {'open', 'anchor', 'near', 'forearm'} & set(t0)
    # the limited axial rotation is Z-X-Y's, read from the arm's own ISB humerus frame
    Th = p.arm.transforms(v[:23])['hum'] @ p.arm.Tcur[0]
    H, _, _ = p.arm.hum_frame(Th)
    assert info['axial'] == armrow.zxy_axial(p.arm.TF.T @ H) == armrow.axial(p.arm, Th)


@pytest.mark.stl
def test_the_rooms_are_the_limits_less_the_readings_each_in_its_own_unit(arm_stroke, catch_grip):
    st = arm_stroke
    p = armrow.problem(st, 30, catch_grip)
    v = np.r_[catch_grip.v[:23], 0.1]
    _, room, t, info = armrow.rule(v, p)
    r = dict(zip(armrow.HOLD, room))
    assert r['forearm+'] == pytest.approx(76.9 - info['forearm'])
    assert r['forearm-'] == pytest.approx(info['forearm'] + 85.0)
    assert r['elev+'] == pytest.approx(168.8 - info['elev']) and r['elbow+'] == pytest.approx(144.6 - info['elbow'])
    assert r['axial-'] == pytest.approx(info['axial'] + 131.0) and r['plane+'] == pytest.approx(110 - info['plane'])
    assert r['tilt+'] == pytest.approx(23.9 - info['wrist_dev']) and r['tilt-'] == pytest.approx(info['wrist_dev'] + 28.0)
    assert r['bend+'] == pytest.approx(70.3 - info['wrist_flex'])
    assert r['bend-'] == pytest.approx(info['wrist_flex'] + 62.7)
    assert r['tilt rule+'] == pytest.approx(20.0 - info['wrist_dev'])
    assert r['tilt rule-'] == pytest.approx(20.0 + info['wrist_dev'])
    assert r['bend top'] == pytest.approx(p.bend_top - info['wrist_flex'])
    assert r['bend back'] == pytest.approx(0.1 + info['wrist_flex'])
    assert r['data+'] == pytest.approx(24.0 - (info['elbow'] - p.elbow))
    assert r['data-'] == pytest.approx(24.0 + info['elbow'] - p.elbow)
    assert r['edge'] == pytest.approx(1e3 * (p.edge_max - info['edge']))
    total, radial, palmar = info['thumb_mc']
    assert r['base least'] == pytest.approx(total - 23.0) and r['base radial'] == pytest.approx(51.5 - radial)
    assert r['base palmar'] == pytest.approx(47.2 - palmar) and r['base far'] == pytest.approx(radial + 10.2)
    assert r['thumb clear'] == pytest.approx(1e3 * (info['clear'] - armrow.THUMB_CLEAR))
    assert (r['thumb index'], r['thumb middle']) == pytest.approx([1e3 * (armrow.THUMB_REACH - d) for d in info['reach']])
    bones = dict(zip(armrow._BONES, info['bones']))
    assert r['ring end'] == pytest.approx(1e3 * (armrow.BONE_OFF - bones['ring end']))
    assert r['pen'] == pytest.approx(1 - t['pen'] / armrow.IK_PEN_OK)


@pytest.mark.stl
def test_the_grip_and_knuckle_terms_read_the_hands_ulnar_edge_along_the_bent_grip(arm_stroke, catch_grip):
    """The grip's half of the handle runs straight from its centre, turned by the published 10 degree bend; the hand's
    ulnar bone edge, along it from the centre, is pulled to the handle's end less the soft tissue and is never let
    past the end; the edge is read from each bone's convex hull, which holds its furthest point along any line."""
    p = armrow.problem(arm_stroke, 0, catch_grip)
    end = 0.495 / 2 / np.cos(np.radians(10.0))
    assert p.bend == pytest.approx(np.radians(10.0)) and p.edge_max == pytest.approx(end)
    assert p.edge_target == pytest.approx(end - 0.010)
    x, hx = catch_grip.v[:23], catch_grip.v[23]
    t, info = armrow.terms(x, hx, p)
    arm = p.arm
    C = arm.transforms(x)
    c, u = armrow.grip_line(p.T_thorax, hx, erg.handle_line(hx, p.line), p.bend)
    every = max(armrow.along(tpts(arm.bone_T(C, int(q)), arm.Pr[arm.pidr == q]), c, u)[0].max()
                for q in np.unique(arm.pidr) if 3 <= q <= 29)
    assert info['edge'] == pytest.approx(every, abs=1e-12)                      # the levels read the true edge
    # the cost reads a smooth maximum of the hull points, never more than tau ln(n) above the true edge
    s = np.concatenate([armrow.along(tpts(arm.bone_T(C, q), P), c, u)[0] for q, P in armrow.hand_hull(arm)])
    smooth = armrow.EDGE_TAU * logsumexp(s / armrow.EDGE_TAU)
    assert info['edge'] <= smooth <= info['edge'] + armrow.EDGE_TAU * np.log(len(s)) < info['edge'] + 0.001
    assert t['grip'] == pytest.approx(5e2 * (smooth - p.edge_target) ** 2)
    assert t['knuckle'] == pytest.approx(1e4 * max(0.0, smooth - p.edge_target) ** 2)
    inside = dataclasses.replace(p, edge_target=smooth + 0.01)
    assert armrow.terms(x, hx, inside)[0]['knuckle'] == 0.0
    # the grip's line: its centre the handle's, its direction turned toward the rower
    assert np.allclose(p.T_thorax[:3, :3] @ u, [-np.sin(p.bend), 0.0, np.cos(p.bend)], atol=1e-12)


@pytest.mark.stl
def test_the_thumb_is_read_under_the_handles_axis_and_only_the_catch_holds_it_there(arm_stroke, catch_grip):
    """Concept2: "Wrap your fingers comfortably around the handle with your thumbs underneath." The thumb's end bone
    above the axis costs 1e4 per square metre at the catch, and its level holds there; away from the catch the thumb
    is placed by the two fingers' ends."""
    st = arm_stroke
    x, hx = catch_grip.v[:23], catch_grip.v[23]
    p = armrow.grip_problem(st)
    t, info = armrow.terms(x, hx, p)
    C = p.arm.transforms(x)
    tip = tpts(p.T_thorax @ p.arm.bone_T(C, armrow.THUMB_TIP), p.arm.HV[armrow.THUMB_TIP]).mean(0)
    assert info['thumb'] == pytest.approx(tip[1] - st.handle_y, abs=1e-12) and info['thumb'] < 0.0 == t['thumb']
    low = dataclasses.replace(p, line=tuple((q, st.handle_y + info['thumb'] - 0.002) for q, _ in p.line))
    t2, info2 = armrow.terms(x, hx, low)
    assert info2['thumb'] == pytest.approx(0.002, abs=1e-12) and t2['thumb'] == pytest.approx(1e4 * 0.002 ** 2)
    assert armrow.terms(x, hx, dataclasses.replace(low, catch=False))[0]['thumb'] == 0.0
    assert 'thumbs underneath' in dict(references.resolve('concept2Grip')['quotes'])['the grip']


@pytest.mark.stl
def test_the_forearms_measure_is_the_radius_own_turn_on_the_ulna(arm_stroke, x_squat):
    """The forearm's turn is x[4] in degrees less PRO_ZERO_DEG whatever the rest of the arm does. It reads the radius
    against the ulna and no landmark of the humerus, so the shoulder and the elbow cannot move it."""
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
    """With each bone where its BodyParts3D STL has it (the anatomical position, the palm forward) the forearm reads
    83.92 degrees of supination, 1.08 short of Soucie's 85.0 of full supination. The zero's other measure, the arm
    model's own forearm coordinate, is in test_row_elbowaxis.py."""
    arm = arm_stroke.base
    stl = {group: inv(arm.Tcur[part]) for part, group in enumerate(('hum', 'uln', 'rad'))}
    turn = armrow.pronation(arm, stl)
    assert turn == pytest.approx(-83.92, abs=0.05) and armrow.FOREARM[0] < turn


def _hinge_at(arm, x, reading):
    """The elbow's hinge angle, on its flexing side, at which the elbow reads ``reading`` degrees, the rest of the
    pose x kept: by bisection, for the reading is the angle between two lines and not the hinge's own turn."""
    lo = armrow.straightest(arm, x)
    hi = lo + np.pi
    for _ in range(60):
        mid = 0.5 * (lo + hi)
        if arm.elbow_flex(arm.transforms(np.r_[x[:3], mid, x[4:]])) < reading:
            lo = mid
        else:
            hi = mid
    return 0.5 * (lo + hi)


@pytest.mark.stl
def test_the_shoulders_and_the_elbows_limits_weigh_3e3_per_square_radian_past_them_in_the_cost_as_well(arm_stroke,
                                                                                                    catch_grip):
    """The constraints hold every limit. The cost's own wall, on the shoulder's three angles and the elbow, is what a
    solve feels on its way inside them; the forearm's turn is an unknown itself and has the constraint alone."""
    assert armrow.WALL == 3e3
    p = armrow.problem(arm_stroke, 12, catch_grip)
    x = catch_grip.v[:23].copy()
    assert armrow.terms(x, 0.2, p)[0]['limits'] == 0.0
    for reading in (150.0, 160.0):
        x[3] = _hinge_at(p.arm, x, reading)
        t, info = armrow.terms(x, 0.2, p)
        assert info['elbow'] == pytest.approx(reading, abs=1e-9)
        assert t['limits'] == pytest.approx(3e3 * np.radians(reading - 144.6) ** 2, rel=1e-9)
    x = catch_grip.v[:23].copy()
    x[4] = np.radians(armrow.FOREARM[1] + 10.0 + armrow.PRO_ZERO_DEG)
    t, info = armrow.terms(x, 0.2, p)
    assert info['forearm'] == pytest.approx(86.9) and t['limits'] == 0.0
    assert armrow.rule(np.r_[x, 0.2], p)[1][armrow.HOLD.index('forearm+')] == pytest.approx(-10.0)


@pytest.mark.stl
def test_the_rows_arm_takes_the_hinge_it_is_given_and_the_squats_arm_is_not_changed(ctx, need_stl):
    """With a hinge, arm_at returns the same Arm class with its elbow turning about that hinge; without one, and in
    the squat's own arm either way, nothing changes."""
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


# ---------------------------------------------------------------- the readouts

def _humerus_along(arm, direction):
    """Arm transforms with the humerus's long axis (shoulder centre to elbow centre) turned onto ``direction``
    (thorax rest space) about the shoulder centre."""
    C = arm.transforms(np.zeros(23))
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
@pytest.mark.parametrize('elev', [20.0, 60.0, 100.0])
def test_the_true_turn_reads_10_degrees_on_the_rows_own_upper_arm(arm_stroke, elev):
    """T-5 on the arm itself: the humerus raised to the elevation, a little out of the fore-aft plane, and turned 10
    degrees about its own length (the shoulder centre to the elbow centre) reads 10 degrees +- 0.1, outward +."""
    arm = arm_stroke.arms[0]
    fwd, up, side = arm.TF[:, 0], arm.TF[:, 1], arm.TF[:, 2]
    e = np.radians(elev)
    d = np.sin(e) * (np.cos(0.3) * fwd + np.sin(0.3) * side) - np.cos(e) * up
    C = _humerus_along(arm, d)
    Th = C['hum'] @ arm.Tcur[0]
    gh, ec, _, _ = arm.hframe(Th)
    assert arm.isb_angles(Th)['elev'] == pytest.approx(elev, abs=1e-6)
    turned = rot_about(ec - gh, np.radians(10.0), gh) @ Th                   # about the arm's length, pointing down it
    Ha, Hb = arm.hum_frame(Th)[0], arm.hum_frame(turned)[0]
    assert armrow.true_turn(Ha, Hb) == pytest.approx(10.0, abs=0.1)
    assert armrow.axial(arm, turned) - armrow.axial(arm, Th) == pytest.approx(10.0, abs=0.1)


@pytest.mark.stl
def test_the_elbow_readout_is_the_arms_own_flexion_angle_and_reads_a_backward_bend_as_flexed(arm_stroke, catch_grip):
    """core.arm.Arm.elbow_flex is the angle between the upper arm's and the forearm's lines: it never reads under 3.25
    degrees and reads an elbow bent backward as flexed too. ``straightest`` finds where the flexing side ends, so a
    pose's hinge angle says which side it is on. The hinge is not square to the two lines, so the reading is not the
    hinge's turn: 150 degrees of turn read 144.06 (the limit, 144.6, is held on the reading)."""
    arm = arm_stroke.arms[0]
    x = catch_grip.v[:23].copy()
    C = arm.transforms(x)
    assert armrow.elbow(arm, C) == arm.elbow_flex(C)
    least = armrow.straightest(arm, x)

    def bent(q):
        return arm.elbow_flex(arm.transforms(np.r_[x[:3], q, x[4:]]))
    assert bent(least) == pytest.approx(3.246, abs=0.001)                       # the two lines never quite meet
    assert bent(least) <= min(bent(least + 0.02), bent(least - 0.02))
    for turn, flexed, backward in ((10.0, 10.15, 10.19), (40.0, 38.48, 39.04), (90.0, 86.31, 88.80),
                                   (150.0, 144.06, 148.58)):                    # either way it reads as bent
        assert bent(least + np.radians(turn)) == pytest.approx(flexed, abs=0.01)
        assert bent(least - np.radians(turn)) == pytest.approx(backward, abs=0.01)
    assert x[3] > least and armrow.SCAN_DEG == 2.0                              # the catch grip's elbow is flexed


# ---------------------------------------------------------------- problems and bounds

@pytest.mark.stl
def test_a_samples_problem_carries_the_steering_devices_targets_and_the_anchors_share(arm_stroke, stroke_cache):
    """T-9's last line: the anchor acts only while the data's elbow is nearly straight (its progress under
    ANCHOR_FADE) and its weight at the finish is exactly 0. The device's targets are the paper's elbow-out and
    antepulsion at the sample's elbow phase: at the finish, the data's most bent elbow, the paper's largest flare."""
    st = arm_stroke
    elbow = stroke_cache['targets'][:48, stroke.TARGETS.index('elbow')]
    progress = ertelgraphs.progress(elbow)
    P = [armrow.problem(st, k) for k in range(48)]
    assert [p.anchor for p in P] == pytest.approx(np.maximum(0.0, 1.0 - progress / 0.12) ** 2, abs=1e-15)
    assert (armrow.ANCHOR_AT, armrow.ANCHOR_W, armrow.ANCHOR_FADE) == (12.0, 1e-3, 0.12)
    fin = st.finish
    assert fin == stroke.DRIVE == 19 and P[fin].anchor == 0.0 and progress[fin] == 1.0
    acting = [k for k in range(48) if P[k].anchor > 0.0]
    assert acting == list(range(0, 14)) + list(range(29, 48)) and elbow[acting].max() == pytest.approx(20.465, abs=1e-3)
    assert P[fin].steer == ((71.0, 19.0), (-13.0, 25.0), 1.0) and P[fin].bend_top == 26.0
    for k in (0, 7, 25, 40):
        at = ertelgraphs.at(ertelgraphs.elbow_phase(elbow, fin)[k])
        assert P[k].steer == (at['out'], at['ante'], progress[k]) and P[k].bend_top == max(0.1, at['bend'][0])
        assert P[k].elbow == elbow[k] and P[k].arm is st.arms[k] and P[k].line == st.line
    assert [p.catch for p in P] == [True] + [False] * 47
    assert all(p.grip is None and p.near is None for p in P)


@pytest.mark.stl
def test_the_handle_is_bounded_by_the_trunks_stop_and_at_the_finish_held_on_it(arm_stroke):
    st, fin = arm_stroke, arm_stroke.finish
    for k in (0, 12, 30):
        lo, hi = armrow.handle_bounds(st, k)
        assert lo == st.front[k] + st.handle_r + 0.005 and hi == st.hip_x[k] + armrow.HANDLE_FWD
    lo, hi = armrow.handle_bounds(st, fin)
    assert hi - lo == pytest.approx(armrow.STOP_ON) and armrow.STOP_ON == 1e-4
    assert armrow.handle_bounds(st, fin, 0.060) == (lo, lo + 0.060)
    assert armrow.FINISH_STAGES == (0.060, 0.040, 0.025, 0.015, 0.008, 0.004, 0.002, 0.001, 1e-4)
    # the finish's end of the handle's line is that stop, and the catch's end the recorded place
    assert st.line[1][0] == pytest.approx(lo, abs=1e-12) and st.line[0][0] == 0.579305
    assert st.line[1][1] == pytest.approx(st.handle_y + 0.0803, abs=1e-15)


@pytest.mark.stl
def test_the_grip_may_loosen_by_20_degrees_a_joint_and_never_tighten(arm_stroke, catch_grip):
    """The grip's bounds: while the closed grip is solved, each hinge's box and the base joint's; at the catch, the
    catch grip itself; elsewhere each hinge from the catch grip's angle to OPEN_MAX more open, inside its box."""
    st, hand = arm_stroke, arm_stroke.arms[0].hand
    free = armrow.bounds(st, 0)
    assert len(free) == 24 and free[:7] == [(-2 * np.pi, 2 * np.pi)] * 7
    far = math.radians(rowarm.BASE_BOX)
    assert np.array_equal(np.array(free[7:21]), hand.box) and free[21:23] == [(-far, far)] * 2
    at_catch = armrow.bounds(st, 0, catch_grip)
    assert at_catch[7:23] == [(g, g) for g in catch_grip.x] and at_catch[23] == armrow.handle_bounds(st, 0)
    away = armrow.bounds(st, 25, catch_grip)
    most = np.radians(armrow.OPEN_MAX)
    assert armrow.OPEN_MAX == 20.0
    for j, hinge in enumerate(hand.hinges):
        lo, hi = away[7 + j]
        g = catch_grip.x[j]
        assert lo <= g <= hi and hi - lo <= most + 1e-12 and hand.box[j].min() <= lo and hi <= hand.box[j].max()
        assert g in (lo, hi), rowarm.JOINTS[j]                                   # the catch grip is one end: no closing
        other = hi if g == lo else lo
        assert rowarm.flexion(hinge, other) < rowarm.flexion(hinge, g), rowarm.JOINTS[j]     # the other end is open
    for (lo, hi), g in zip(away[21:23], catch_grip.x[14:]):                      # the base joint's two turns: either way
        assert (lo, hi) == pytest.approx((max(-far, g - most), min(far, g + most)))
    assert away[22][0] == -far                                                    # the radial turn's box is nearer
    # T-1's known answers: a joint closed 1 degree past the catch grip, or opened 21, is outside these bounds
    v = np.r_[catch_grip.v[:23], 0.5 * sum(away[23])]
    assert armrow.outside_bounds(v, away).max() == 0.0
    j = rowarm.JOINTS.index('middle middle')
    opening = 1.0 if away[7 + j][0] == catch_grip.x[j] else -1.0                  # the way its hinge angle opens
    closed, opened = v.copy(), v.copy()
    closed[7 + j] -= opening * np.radians(1.0)
    opened[7 + j] += opening * np.radians(21.0)
    assert rowarm.flexion(hand.hinges[j], closed[7 + j]) > catch_grip.flexion[j]
    assert rowarm.flexion(hand.hinges[j], opened[7 + j]) < catch_grip.flexion[j] - 20.0
    assert armrow.outside_bounds(closed, away)[7 + j] == pytest.approx(np.radians(1.0))
    assert armrow.outside_bounds(opened, away)[7 + j] == pytest.approx(np.radians(1.0))
    assert armrow.outside_bounds(closed, away).max() > armrow.BOUND_TOL < armrow.outside_bounds(opened, away).max()


# ---------------------------------------------------------------- when a solve stands

@pytest.mark.stl
@pytest.mark.parametrize('script, again, ok, runs', [
    ([(0, 0.0)], True, True, 1),                        # ended on a tolerance
    ([(9, 0.0)], True, False, 1),                       # the iteration cap: never run again, never stands
    ([(4, 0.0)], True, False, 1),                       # constraints it could not meet
    ([(8, 0.0), (0, 0.01)], True, True, 2),             # a line search that gave up, then a tolerance
    ([(8, 0.0), (8, 5e-7)], True, True, 2),             # given up again within SAME_POINT: reproduced
    ([(8, 0.0), (8, 5e-6)], True, False, 2),            # given up again somewhere else
    ([(8, 0.0), (9, 0.0)], True, False, 2),
    ([(8, 0.0)], False, False, 1),                      # the catch grip's own solve has its own restart
])
def test_a_solve_stands_on_a_tolerance_or_on_a_line_search_a_second_run_reproduces(arm_stroke, catch_grip, monkeypatch,
                                                                                    script, again, ok, runs):
    st = arm_stroke
    p, b = armrow.problem(st, 12, catch_grip), armrow.bounds(st, 12, catch_grip)
    start = np.r_[catch_grip.v[:23], 5.0]                                      # the handle far outside its bounds
    calls, todo = [], list(script)

    def fake(fun, x0, jac, method, bounds, options, constraints):
        calls.append((np.array(x0), method, bounds, options, len(constraints), constraints[0]['type']))
        fun(x0)
        assert jac(x0).shape == (24,) and constraints[0]['jac'](x0).shape == (39, 24)
        status, move = todo.pop(0)
        return OptimizeResult(x=np.asarray(x0) + move * (np.arange(24) == 4), status=status, nit=7)
    monkeypatch.setattr(armrow, 'minimize', fake)
    h = armrow.hold(start, p, b, 55, again=again)
    assert h.ok is ok and len(calls) == runs and h.nit == 7 * runs and h.status == script[-1][0]
    x0, method, bounds, options, n, kind = calls[0]
    assert method == 'SLSQP' and bounds is b and options == dict(maxiter=55, ftol=armrow.FTOL) and (n, kind) == (1, 'ineq')
    assert x0[23] == b[23][1] and np.array_equal(x0[:23], start[:23])           # clipped into its bounds
    assert h.nfev == 25 * runs                                                   # one value and 24 forward differences
    assert h.room.shape == (39,) and h.margin.shape == (14,) and h.J == armrow.rule(h.v, p)[0]
    assert (armrow.LINESEARCH, armrow.SAME_POINT, armrow.HOLD_STEP, armrow.FTOL) == (8, 1e-6, 1e-7, 1e-6)


def _wrist_at(arm, x, tilt, bend):
    """The pose x (23) with its two wrist unknowns moved until the wrist reads ``tilt`` and ``bend`` (deg). The
    unknowns' two axes share the two readings between them (10 degrees on x[6] read 8.8 of tilt and 4.2 of bend at
    the catch grip), so both are found together, by Newton on forward differences."""
    w = np.array(x, float)

    def read(w):
        dev, flex, _ = arm.wrist_angles(arm.transforms(w))
        return np.array([dev, flex])
    for _ in range(30):
        miss = read(w) - (tilt, bend)
        if np.abs(miss).max() < 1e-10:
            break
        slope = np.empty((2, 2))
        for i, j in enumerate((5, 6)):
            d = w.copy()
            d[j] += 1e-6
            slope[:, i] = (read(d) - read(w)) / 1e-6
        w[5:7] -= np.linalg.solve(slope, miss)
    return w


@pytest.mark.stl
def test_a_solve_that_ended_well_still_does_not_stand_outside_a_level_or_a_finger_limit(arm_stroke, catch_grip):
    """T-1's known answers on the rule itself: a forearm at 80 degrees, a wrist tilted 21 toward the little finger,
    a thumb bone 20 degrees to the far side of the index bone: each has a negative room and does not stand."""
    st = arm_stroke
    p = armrow.problem(st, 25, catch_grip)
    v = np.r_[catch_grip.v[:23], 0.0]
    base = _held(v, p)
    names = dict(zip(armrow.HOLD, base.room))

    def changed(j, to):
        w = v.copy()
        w[j] = to
        h = _held(w, p)
        return dict(zip(armrow.HOLD, h.room)), h
    room, h = changed(4, np.radians(80.0 + armrow.PRO_ZERO_DEG))
    assert room['forearm+'] == pytest.approx(76.9 - 80.0) and not h.stands and h.ok
    bend = base.info['wrist_flex']
    h = _held(np.r_[_wrist_at(p.arm, v[:23], -21.0, bend), 0.0], p)
    room = dict(zip(armrow.HOLD, h.room))
    assert (h.info['wrist_dev'], h.info['wrist_flex']) == pytest.approx((-21.0, bend), abs=1e-8)
    assert room['tilt rule-'] == pytest.approx(-1.0, abs=1e-8) and room['tilt-'] == pytest.approx(7.0, abs=1e-8)
    assert room['bend back'] == pytest.approx(names['bend back'], abs=1e-8) and not h.stands
    def radial(q):
        return rowarm.thumb_mc(p.arm, np.r_[v[:22], q])[1]
    turn = v[22]
    for _ in range(30):                                     # the radial turn that reads -20: the two are not one angle
        turn -= (radial(turn) + 20.0) / ((radial(turn + 1e-6) - radial(turn)) / 1e-6)
    room, h = changed(22, turn)
    assert h.info['thumb_mc'][1] == pytest.approx(-20.0, abs=1e-8) and room['base far'] == pytest.approx(-9.8, abs=1e-8)
    assert not h.stands and names['base far'] > 0.0 and rowarm.THUMB_FAR == 10.2
    # and a finger joint past its measured range does not stand whatever the rooms say
    past = dataclasses.replace(base, room=np.ones(39), margin=np.r_[np.ones(13), -0.5])
    assert not past.stands and dataclasses.replace(past, margin=np.ones(14)).stands
    assert not dataclasses.replace(past, margin=np.ones(14), ok=False).stands


# ---------------------------------------------------------------- the starts

@pytest.mark.stl
def test_a_tidied_arm_is_the_same_arm(arm_stroke, catch_grip):
    arm = arm_stroke.arms[19]
    x = catch_grip.v[:23].copy()
    axis = x[:3] / np.linalg.norm(x[:3])
    far = np.r_[x[:3] + 2 * np.pi * axis, x[3] - 2 * np.pi, x[4] + 2 * np.pi, x[5], x[6] - 2 * np.pi]
    C, D = arm.transforms(x), arm.transforms(np.r_[armrow.tidy(far), x[7:]])
    assert max(np.abs(C[g] - D[g]).max() for g in C) < 1e-12
    assert armrow.tidy(far) == pytest.approx(x[:7], abs=1e-12)


@pytest.mark.stl
def test_a_carried_start_keeps_the_hands_orientation_and_its_place_on_the_handle(arm_stroke, armik_cache):
    """From one sample's pose to the next sample: the hand is where it was against the handle, turned as it was in
    the world, the grip kept; the arm's seven angles and the handle's place are fitted, the elbow pulled to the
    next sample's target."""
    st, v = arm_stroke, _poses(armik_cache)
    a, b = 10, 11
    w = armrow.carry(st, a, b, v[a])
    assert np.array_equal(w[7:23], v[a, 7:23]) and armrow.handle_bounds(st, b)[0] <= w[23]
    Ha = st.thorax[a] @ st.arms[a].transforms(v[a, :23])['hand']
    Hb = st.thorax[b] @ st.arms[b].transforms(w[:23])['hand']
    assert np.degrees(Rot.from_matrix(Ha[:3, :3].T @ Hb[:3, :3]).magnitude()) < 0.5
    moved = np.array([w[23] - v[a, 23], erg.handle_line(w[23], st.line) - erg.handle_line(v[a, 23], st.line), 0.0])
    P = armrow._hand_points(st.arms[b])
    assert np.abs(tpts(Hb, P) - tpts(Ha, P) - moved).max() < 1e-3
    assert st.arms[b].elbow_flex(st.arms[b].transforms(w[:23])) == pytest.approx(st.elbow[b], abs=1.0)


@pytest.mark.stl
def test_the_finishs_start_is_the_lowest_scored_of_the_two_poses_the_scan_finds(arm_stroke, catch_grip, monkeypatch):
    """The fit that lays the catch grip's hand on the handle at the finish has two poses: the upper arm back beside
    the trunk, and forward of it with the shoulder turned far past its range. Swung every 15 degrees about the
    shoulder, 2 of the 24 fits end on the first and 22 on the second; the rule scores the first far lower, and that
    is the start. With no pose inside the arm's limits there is no start: it is refused, not replaced."""
    st, grip, off = arm_stroke, catch_grip, armrow.FINISH_STAGES[0]
    fits = armrow.finish_fits(st, grip, off)
    assert len(fits) == 24 == round(360 / armrow.SWING_STEP) and [j for j, _ in fits] == sorted(j for j, _ in fits)
    poses = []
    for j, v in fits:
        if not any(np.degrees(np.abs(v[:7] - w[:7])).max() < armrow.START_SAME for _, w in poses):
            poses.append((j, v))
    assert len(poses) == 2
    count = [sum(np.degrees(np.abs(v[:7] - w[:7])).max() < armrow.START_SAME for _, v in fits) for _, w in poses]
    assert count == [2, 22]
    (back, v_back), (forward, v_forward) = poses
    assert back == pytest.approx(13.3531, abs=0.01) and forward == pytest.approx(1258.7, abs=0.5)
    p = armrow.problem(st, st.finish, grip)
    i_back, i_forward = (armrow.rule(v, p)[3] for v in (v_back, v_forward))
    assert (i_back['elbow'], i_back['out'], i_back['forearm']) == pytest.approx((124.7, 8.2, 76.9), abs=0.2)
    assert armrow.slip(i_back['turn'], grip.turn) == pytest.approx(46.7, abs=0.5)
    assert i_forward['axial'] < armrow.AXIAL[0] - 30.0 and i_back['ante'] < 0.0 < i_forward['ante']
    # both keep the catch grip and the wrist as the catch grip has them, on the flexing side, in the first stage
    for _, v in poses:
        assert np.array_equal(v[7:23], grip.v[7:23]) and v[5:7] == pytest.approx(grip.v[5:7], abs=1e-12)
        assert v[3] > armrow.straightest(st.arms[st.finish], v[:23])
        lo, hi = armrow.handle_bounds(st, st.finish, off)
        assert lo <= v[23] <= hi
    lines = []
    monkeypatch.setattr(armrow, 'finish_fits', lambda st, grip, off: fits)
    start = armrow.finish_start(st, grip, off, lines.append)
    assert np.array_equal(start, v_back) and np.array_equal(start, fits[0][1])
    assert lines[0].startswith('the finish\'s start, built: 2 of 24 fits end on the pose the rule scores lowest '
                               '(objective 13.35') and 'the others 1258.' in lines[0]
    monkeypatch.setattr(armrow, 'finish_fits', lambda st, grip, off: fits[2:])
    with pytest.raises(armrow.IkNotConverged, match='the finish\'s built start is not a pose inside the arm\'s limits: '
                       'of 22 fits the one the rule scores lowest') as e:
        armrow.finish_start(st, grip, off)
    assert e.value.sample == st.finish and 'axial-' in str(e.value) and '\n' not in str(e.value)


@pytest.mark.stl
def test_the_finish_is_reached_by_stages_each_from_the_one_before_and_a_failed_stage_ends_it(arm_stroke, catch_grip,
                                                                                            monkeypatch):
    st, grip = arm_stroke, catch_grip
    p = armrow.problem(st, st.finish, grip)
    v0 = np.r_[grip.v[:23], armrow.handle_bounds(st, st.finish, 0.06)[1]]
    seen = []

    def fake(v, prob, bounds, maxiter, again=True):
        seen.append((v[23], bounds[23], maxiter, prob.near))
        return _held(np.r_[v[:23], bounds[23][1]], prob, room=np.ones(39), margin=np.ones(14),
                     ok=len(seen) != fail)
    monkeypatch.setattr(armrow, 'hold', fake)
    fail, lines = 0, []
    h, off = armrow.finish_route(st, v0, grip, log=lines.append)
    lo = armrow.handle_bounds(st, st.finish)[0]
    assert off is None and len(seen) == 9 and [b for _, b, _, _ in seen] == [
        (lo, lo + s) for s in armrow.FINISH_STAGES]
    assert [m for _, _, m, _ in seen] == [armrow.FINISH_IT] * 9 == [100] * 9 and all(n is None for *_, n in seen)
    assert [s for s, *_ in seen] == [v0[23]] + [pytest.approx(lo + s) for s in armrow.FINISH_STAGES[:-1]]
    assert h.v[23] == pytest.approx(lo + armrow.STOP_ON) and len(lines) == 9
    assert lines[2].startswith('  the finish, the handle within 25.0 mm of the stop: status 0 after 3 iterations')
    seen.clear()
    fail, near = 4, armrow.Near(grip=grip.x, forearm=60.0)
    h, off = armrow.finish_route(st, v0, grip, near)
    assert off == 0.015 and len(seen) == 4 and not h.stands and all(n is near for *_, n in seen)
    assert p.anchor == 0.0


# ---------------------------------------------------------------- the order and its refusals

A_ROUND = list(range(0, 48, 2)) + list(range(1, 48, 2))       # a round: the even samples, then the odd


def _state(st, z, grip):
    """The solve's state at its three starts, from the committed stroke."""
    v = _poses(z)
    return dict(v=v, stood=np.ones(48, bool), status=z['status'][:48].copy(), nit=z['nit'][:48].copy(),
                nfev=z['nfev'][:48].copy(), forearm=z['info'][:48, armrow.INFO.index('forearm')].copy(),
                forearm_target=z['forearm_target'][:48].copy(), starts=np.full((48, 3), np.inf), twin=np.zeros(48),
                grip_x=grip.v, grip_turn=np.array(grip.turn), rounds=np.zeros((0, 3)))


def _fake_order(st, z, monkeypatch, stand=lambda k: True):
    """The order run with every solve replaced by the committed stroke's own pose at that sample (or, where
    ``stand`` says so, by one that does not stand), and every start by the pose it was carried from. Returns the
    samples in the order they were solved, with each solve's cap and whether it had neighbours."""
    v, arms, seen = _poses(z), {id(a): k for k, a in enumerate(st.arms[:48])}, []

    def hold(start, p, bounds, maxiter, again=True):
        k = arms[id(p.arm)]
        seen.append((k, maxiter, p.near))
        return _held(v[k], p, ok=stand(k), status=0 if stand(k) else CAP)
    monkeypatch.setattr(armrow, 'hold', hold)
    monkeypatch.setattr(armrow, 'carry', lambda st, a, b, va, off=armrow.STOP_ON: va)
    monkeypatch.setattr(armrow, 'finish_start', lambda st, grip, off, log=None: v[st.finish])
    return seen


@pytest.mark.stl
def test_the_order_answered_by_the_committed_poses_returns_the_committed_stroke(arm_stroke, armik_cache, monkeypatch,
                                                                                straightest_once):
    """The whole order, every solve answered by the committed pose: the finish's nine stages, the chain from 18 back
    to the catch and from 20 on round the recovery, a round toward the neighbours' means, one with every forearm
    target 3 degrees on, and one at the fixed point's targets. Poses that did not move for 3 degrees are taken as
    stiff, so the fixed point asks 3 CONTINUITY / STIFF less than the neighbours' means, the rounds end there, the
    three starts find nothing lower, and what comes back is the committed stroke with its one objective."""
    st, z = arm_stroke, armik_cache
    seen = _fake_order(st, z, monkeypatch)
    lines, kept = [], []
    out = armrow.solve(st, lines.append, kept.append)
    order = [k for k, _, _ in seen]
    assert order[:9] == [19] * 9 and [m for _, m, _ in seen[:9]] == [armrow.FINISH_IT] * 9
    assert order[9:56] == list(range(18, -1, -1)) + list(range(20, 48))
    assert [m for _, m, _ in seen[9:56]] == [armrow.CHAIN_IT] * 47 == [120] * 47 and all(n is None for *_, n in seen[:56])
    assert order[56:200] == A_ROUND * 3
    assert [m for _, m, _ in seen[56:200]] == [armrow.ROUND_IT] * 144 and all(n is not None for *_, n in seen[56:])
    fore = z['info'][:48, armrow.INFO.index('forearm')]
    mean = 0.5 * (np.roll(fore, 1) + np.roll(fore, -1))
    shift = armrow.PROBE * armrow.CONTINUITY / armrow.STIFF
    assert shift == pytest.approx(0.12) and shift < armrow.FIXED_POINT == 0.2
    for i, target in enumerate((mean, mean + armrow.PROBE, mean - shift)):
        assert [n.forearm for _, _, n in seen[56 + 48 * i:104 + 48 * i]] == pytest.approx(target[A_ROUND], abs=1e-9)
    # the three starts: two at every sample, each of the finish's two by its nine stages
    starts = [k for k in range(48) for _ in range(18 if k == 19 else 2)]
    assert order[200:] == starts and len(seen) == 312
    assert [m for _, m, _ in seen[200:]] == [armrow.FINISH_IT if k == 19 else armrow.ROUND_IT for k in starts]
    named = [s for s in lines if not s.startswith(' ')]
    assert named[0].startswith('catch grip, recorded: objective 0.4890')
    assert named[1].startswith('the finish: sample 19: status 0 after 3 iterations, stands')
    assert named[2] == 'the chain outward from the finish: 48 of 48 samples stand'
    assert named[3].startswith('round 1 (toward the neighbours\' means): objective ')
    assert named[4].startswith('round 2 (every forearm target 3 deg from what round 1 left the neighbours asking)')
    assert named[5].startswith('round 3 (at the fixed point\'s targets): objective ')
    assert named[5].endswith('forearm targets within 0.12 deg of what the neighbours ask')
    assert named[6] == ('three starts: 0 lower (the most by 0.00000), 0 twins nearer their neighbours taken; forearm '
                        'targets within 0.12 deg of what the neighbours ask') and len(named) == 7
    assert len(kept) == 7 and kept[-1] is out
    assert out['v'].shape == (49, 24) and np.array_equal(out['v'][:48], _poses(z))
    assert all(np.array_equal(a[48], a[0]) for q, a in out.items() if q not in ('grip_x', 'grip_turn', 'rounds'))
    for q in ('room', 'info', 'terms', 'margin', 'opening', 'thumb_mc'):
        assert np.abs(out[q] - z[q]).max() < 1e-9, q
    # elbow_past is measured from where a minimiser left the elbow's straightest angle (armrow.straightest), which is
    # good to that search's 1e-8 tolerance and no better: another processor reads it some 1e-7 deg apart
    assert np.abs(out['elbow_past'] - z['elbow_past']).max() < 1e-5
    assert out['rounds'].shape == (3, 3) and np.abs(out['rounds'] - z['rounds'][-1]).max() < 1e-9
    assert np.abs(out['starts'][:, 0] - z['starts'][:, 0]).max() < 1e-9
    assert np.array_equal(out['starts'][:, 1], out['starts'][:, 0])
    assert np.array_equal(out['starts'][:, 2], out['starts'][:, 0])
    assert out['forearm_target'][:48] == pytest.approx(mean - shift, abs=1e-9) and not out['twin'].any()
    assert not out['status'].any() and set(out['nit']) == {3} and set(out['nfev']) == {80}
    assert np.array_equal(out['grip_x'], z['grip_x']) and out['grip_turn'] == z['grip_turn']


@pytest.mark.stl
def test_rounds_that_do_not_reach_a_fixed_point_are_refused_after_six(arm_stroke, armik_cache, monkeypatch,
                                                                      straightest_once):
    """With the fixed point's answer replaced by one 10 degrees off at every other sample, each round leaves every
    forearm target 10 degrees from what the neighbours ask; after ROUNDS_MAX rounds the stroke is refused with the
    state so far."""
    st, z = arm_stroke, armik_cache
    seen = _fake_order(st, z, monkeypatch)
    fore = z['info'][:48, armrow.INFO.index('forearm')]
    zigzag = 10.0 * (-1.0) ** np.arange(48)
    monkeypatch.setattr(armrow, 'fixed_point',
                        lambda m_a, f_a, m_b, f_b, stiff=None: (fore + zigzag, np.full(48, armrow.STIFF)))
    lines, kept = [], []
    with pytest.raises(armrow.IkNotConverged, match=r'the rounds did not reach a fixed point: after 6 rounds sample '
                       r'\d+\'s forearm target is 10\.00 deg from what its neighbours ask \(limit 0\.2\)') as e:
        armrow.solve(st, lines.append, kept.append)
    assert [k for k, _, _ in seen[56:]] == A_ROUND * armrow.ROUNDS_MAX and armrow.ROUNDS_MAX == 6
    named = [s for s in lines if not s.startswith(' ')]
    assert [s[:8] for s in named[3:]] == ['round %d ' % n for n in range(1, 7)] and len(kept) == len(named) - 1
    assert e.value.partial['rounds'].shape == (6, 3) and np.array_equal(e.value.partial['v'], _poses(z))
    assert '\n' not in str(e.value) and armrow.FIXED_POINT == 0.2


@pytest.mark.stl
def test_a_round_that_raises_the_objective_is_refused(arm_stroke, armik_cache, catch_grip, monkeypatch, straightest_once):
    """Round 3 answered at sample 10 by a pose that stands but costs more (its forearm 3 degrees on): the one
    objective rises by more than ROUND_RISE, and the stroke is refused there."""
    st, z = arm_stroke, armik_cache
    v = _poses(z)
    worse = v[10].copy()
    worse[4] += 3 * DEG
    seen = _fake_order(st, z, monkeypatch)
    committed = armrow.hold

    def hold(start, p, bounds, maxiter, again=True):
        h = committed(start, p, bounds, maxiter, again)
        if len(seen) > 56 + 96 and seen[-1][0] == 10:
            return _held(worse, p, room=np.ones(39), margin=np.ones(14))
        return h
    monkeypatch.setattr(armrow, 'hold', hold)
    was = armrow.objective(st, v, catch_grip)[0]
    now = armrow.objective(st, np.vstack([v[:10], worse, v[11:]]), catch_grip)[0]
    assert now > was + armrow.ROUND_RISE and armrow.ROUND_RISE == 1e-3
    with pytest.raises(armrow.IkNotConverged, match=re.escape(
            'round 3 (at the fixed point\'s targets) raised the objective from %.5f to %.5f' % (was, now))) as e:
        armrow.solve(st, _quiet)
    assert e.value.partial['rounds'].shape == (3, 3) and np.array_equal(e.value.partial['v'][10], worse)


@pytest.mark.stl
@pytest.mark.parametrize('script, why, sample', [
    (({5: 0.02}, {5: 0.02}), 'after one more round a start at sample 5 is still lower by 0.02000 (more than 0.01)', 5),
    (({5: 2e-3}, {7: 2e-3}, {9: 2e-3}), 'the three starts did not settle in 3 passes: a start at sample 9 is lower by '
                                        '0.00200, a forearm target 0.00 deg from what its neighbours ask', 9),
    (({5: 2e-3}, {}), None, None),
])
def test_the_three_starts_are_repeated_with_a_round_between_until_none_is_lower(arm_stroke, armik_cache, monkeypatch,
                                                                               straightest_once, script, why, sample):
    """Step 5's loop, the three starts scripted: a start lower by more than START_REFUSE after one more round refuses
    the stroke; so do STARTS_MAX passes that each find one lower; a pass that finds none, after a round, ends it."""
    st, z = arm_stroke, armik_cache
    seen = _fake_order(st, z, monkeypatch)
    passes = iter(script)
    monkeypatch.setattr(armrow, 'three_starts', lambda st, S, grip, put, log=print: (dict(next(passes)), []))
    lines = []
    if why is None:
        out = armrow.solve(st, lines.append)
        named = [s for s in lines if not s.startswith(' ')]
        assert named[-3].startswith('three starts: 1 lower (the most by 0.00200), 0 twins')
        assert named[-2].startswith('round 4 (one more, toward the neighbours\' means): objective ')
        assert named[-1].startswith('three starts: 0 lower (the most by 0.00000), 0 twins')
        assert named[-1].endswith('forearm targets within 0.00 deg of what the neighbours ask')
        assert [k for k, _, _ in seen[200:]] == A_ROUND and np.array_equal(out['v'][:48], _poses(z))
        assert out['rounds'].shape == (4, 3)
        return
    with pytest.raises(armrow.IkNotConverged, match=re.escape(why)) as e:
        armrow.solve(st, lines.append)
    assert e.value.sample == sample and len(seen) == 200 + 48 * (len(script) - 1)
    assert (armrow.START_REFUSE, armrow.STARTS_MAX) == (1e-2, 3) and e.value.partial['rounds'].shape[0] == 2 + len(script)


@pytest.mark.stl
def test_a_sample_that_stands_neither_after_its_chain_nor_after_a_round_is_refused(arm_stroke, armik_cache,
                                                                                  monkeypatch):
    st = arm_stroke
    seen = _fake_order(st, armik_cache, monkeypatch, stand=lambda k: k != 33)
    lines = []
    with pytest.raises(armrow.IkNotConverged, match='sample 33 stands neither after its chain nor after a round '
                       r'\(1 samples do not\): SLSQP status 9 after 3 iterations; least room ') as e:
        armrow.solve(st, lines.append)
    assert e.value.sample == 33 and not e.value.partial['stood'][33] and e.value.partial['stood'].sum() == 47
    assert 'the chain outward from the finish: 47 of 48 samples stand' in lines
    assert [k for k, _, _ in seen].count(33) == 3 and len(seen) == 9 + 47 + 48 + 1      # its chain, a round, once more
    assert not any(s.startswith('round 1') for s in lines)


@pytest.mark.stl
def test_a_stage_of_the_finish_that_fails_refuses_the_stroke_there(arm_stroke, armik_cache, catch_grip, monkeypatch):
    st, v = arm_stroke, _poses(armik_cache)
    p = armrow.problem(st, st.finish, catch_grip)
    monkeypatch.setattr(armrow, 'finish_start', lambda st, grip, off, log=None: v[st.finish])
    monkeypatch.setattr(armrow, 'finish_route', lambda st, v0, grip, near=None, log=None: (
        _held(v0, p, ok=False, status=CAP), 0.025))
    with pytest.raises(armrow.IkNotConverged, match='the finish did not stand with the handle within 25.0 mm of the '
                       'trunk\'s stop: SLSQP status 9 after 3 iterations; least room ') as e:
        armrow.solve(st, _quiet)
    assert e.value.sample == st.finish and e.value.found['status'] == 9 and not e.value.partial['stood'].any()


@pytest.mark.stl
def test_three_starts_take_a_lower_start_and_of_two_poses_that_cost_the_same_the_one_nearer_its_neighbours(
        arm_stroke, armik_cache, catch_grip, monkeypatch):
    """Step 5 on the committed stroke with made-up starts. At sample 10 the start from sample 9 costs 2e-4 less: it
    is taken as lower. At sample 15 the start from 16 costs the same within 1e-4 and is another pose, halfway to the
    neighbours' mean: a twin, taken, its distance kept. At sample 22 the same-cost start from 21 is further from the
    neighbours' mean: left. At sample 30 the start from 31 does not stand: left. Everywhere else a start ends on the
    pose held."""
    st, z, grip = arm_stroke, armik_cache, catch_grip
    S = _state(st, z, grip)
    v = S['v'].copy()
    arms = {id(a): k for k, a in enumerate(st.arms[:48])}
    mean = {k: 0.5 * (v[k - 1, :23] + v[k + 1, :23]) for k in (15, 22)}
    made = {(10, 9): dict(J=-2e-4), (15, 16): dict(J=5e-5, v=np.r_[v[15, :23] + 0.5 * (mean[15] - v[15, :23]), v[15, 23]]),
            (22, 21): dict(J=-5e-5, v=np.r_[v[22, :23] - 0.5 * (mean[22] - v[22, :23]), v[22, 23]]),
            (30, 31): dict(ok=False)}

    def hold(start, p, bounds, maxiter, again=True):
        k, a = arms[id(p.arm)], int(start[0])
        held = armrow.rule(v[k], p)[0]
        change = dict(made.get((k, a), {}))
        return _held(v[k], p, room=np.ones(39), margin=np.ones(14), **{**change, 'J': held + change.get('J', 0.0)})
    monkeypatch.setattr(armrow, 'hold', hold)
    monkeypatch.setattr(armrow, 'carry', lambda st, a, b, va, off=armrow.STOP_ON: np.r_[float(a), va[1:]])
    monkeypatch.setattr(armrow, 'finish_route', lambda st, v0, grip, near=None, log=None: (
        hold(v0, armrow.problem(st, st.finish, grip, near), None, 0), None))
    puts, lines = [], []

    def put(k, h):
        puts.append(k)
        S['v'][k], S['forearm'][k] = h.v, h.info['forearm']
    gain, twins = armrow.three_starts(st, S, grip, put, lines.append)
    assert list(gain) == [10] and gain[10] == pytest.approx(2e-4, abs=1e-12) and twins == [15] and puts == [10, 15]
    apart = float(np.degrees(np.abs(0.5 * (mean[15] - v[15, :23])).max()))
    assert apart > armrow.TWIN_DEG and S['twin'][15] == pytest.approx(apart) and np.count_nonzero(S['twin']) == 1
    assert np.array_equal(S['v'][15], made[(15, 16)]['v']) and np.array_equal(S['v'][22], v[22])
    assert np.isfinite(S['starts']).sum() == 48 * 3 - 1 and np.isinf(S['starts'][30, 2])
    assert S['starts'][10, 1] == pytest.approx(S['starts'][10, 0] - 2e-4, abs=1e-12)
    assert len(lines) == 96
    assert lines[2 * 10].endswith('from the pose held; lower, taken') and lines[2 * 15 + 1].endswith(
        '%.3f deg and 0.000 mm from the pose held; a twin nearer its neighbours, taken' % apart)
    assert lines[2 * 22].endswith('mm from the pose held') and 'start at sample 22 from sample 21' in lines[2 * 22]
    assert lines[2 * 30 + 1] == '  start at sample 30 from sample 31: does not stand (status 0 after 3 iterations)'
    assert (armrow.START_LOWER, armrow.START_REFUSE, armrow.STARTS_MAX, armrow.TWIN_DEG, armrow.TWIN_M) == (
        1e-4, 1e-2, 3, 0.05, 1e-4)


@pytest.mark.stl
@pytest.mark.parametrize('what, by, why', [
    ('forearm', 80.0, 'sample 25 ends past a level or a limit: '),
    ('closed', 1.0, 'sample 25 ends '),
    ('opened', 21.0, 'sample 25 ends '),
    ('elbow', -5.0, r'sample 25 ends with its elbow bent backward, 5\.00 deg past straight'),
    ('finish', 0.0005, 'sample 19 ends '),
    ('bounds', 0.01, r'sample 30 ends outside its own bounds: forearm by 0\.01'),
])
def test_a_stroke_that_ends_past_a_limit_or_outside_its_bounds_is_refused_whole(arm_stroke, armik_cache, catch_grip,
                                                                               monkeypatch, straightest_once, what, by,
                                                                               why):
    """T-1's known answers on the solved stroke: one sample's forearm at 80 degrees; one grip joint closed 1 degree
    past the catch grip; one opened 21 degrees; an elbow bent 5 degrees backward; the finish's handle half a
    millimetre off the trunk's stop; a sample 0.01 rad past a bound that no level reads. Each refuses the whole
    stroke."""
    st, z, grip = arm_stroke, armik_cache, catch_grip
    S = _state(st, z, grip)
    k, j = 25, 7 + rowarm.JOINTS.index('ring middle')
    away = armrow.bounds(st, k, grip)
    closing = 1.0 if away[j][1] == grip.x[j - 7] else -1.0                     # + : the hinge closes as it grows
    if what == 'forearm':
        S['v'][k, 4] = np.radians(by + armrow.PRO_ZERO_DEG)
        room = armrow.rule(S['v'][k], armrow.problem(st, k, grip))[1]
        assert room[armrow.HOLD.index('forearm+')] == pytest.approx(armrow.FOREARM[1] - by, abs=1e-6)       # -3.1
    elif what == 'closed':
        S['v'][k, j] = grip.x[j - 7] + closing * np.radians(by)
    elif what == 'opened':
        S['v'][k, j] = grip.x[j - 7] - closing * np.radians(by)
    elif what == 'elbow':
        S['v'][k, 3] = armrow.straightest(st.arms[k], S['v'][k, :23]) + np.radians(by)
    elif what == 'finish':
        S['v'][st.finish, 23] += by
        out = armrow.outside_bounds(S['v'][st.finish], armrow.bounds(st, st.finish, grip))
        assert 0.0004 <= out[23] <= by + 1e-12 and np.count_nonzero(out) == 1
    else:
        real = armrow.bounds

        def tight(st_, k_, grip_=None, off=armrow.STOP_ON):
            b = real(st_, k_, grip_, off)
            if k_ == 30:
                b[4] = (b[4][0], float(S['v'][30, 4]) - by)
            return b
        monkeypatch.setattr(armrow, 'bounds', tight)
    if what in ('closed', 'opened'):
        assert armrow.outside_bounds(S['v'][k], away)[j] == pytest.approx(np.radians(1.0), abs=1e-9)
    with pytest.raises(armrow.IkNotConverged, match=why) as e:
        armrow.final(st, S, grip)
    assert e.value.partial is S and '\n' not in str(e.value)
