"""row/model/posemap.py (#906, #956) on a made-up elbow and forearm: two model joints read from three bone frames
through a bind pose that is not the identity, and each rule of refusal() on its own."""
import dataclasses
import json
import math
import re

import numpy as np
import pytest
from scipy.spatial.transform import Rotation as Rot

from core import simm
from row import thresholds as th
from row.model import armreg, posemap

JOINTS = '''name toy
beginsegment humerus
endsegment
beginsegment ulna
endsegment
beginsegment radius
endsegment
beginjoint elbow
segments humerus ulna
order t r1 r2 r3
axis1 1.0 0.0 0.0
axis2 0.0 1.0 0.0
axis3 0.2 -0.1 0.9
tx constant 0.02
ty constant -0.3
tz constant -0.01
r1 constant 0.0
r2 constant 0.0
r3 function f1(elbow_flexion)
endjoint
beginjoint radioulnar
segments ulna radius
order t r1 r2 r3
axis1 1.0 0.0 0.0
axis2 0.1 0.9 0.3
axis3 0.0 0.0 1.0
tx constant 0.01
ty constant -0.02
tz constant 0.03
r1 constant 0.0
r2 function f1(pro_sup)
r3 constant 0.0
endjoint
begingencoord elbow_flexion
range 0.0 130.0
default_value 0.0
endgencoord
begingencoord pro_sup
range -90.0 90.0
default_value 0.0
endgencoord
beginfunction f1
(-360.0,-360.0)
( 360.0, 360.0)
endfunction
'''
MODEL = simm.read_joints(JOINTS)
HINGE = MODEL['joints']['elbow']['axes'][2]
FOREARM = MODEL['joints']['radioulnar']['axes'][1]


def _fit(rotvec, t, scale):
    return armreg.Fit(scale=scale, R=Rot.from_rotvec(rotvec).as_matrix(), t=np.array(t, float), rms_model=0.0,
                      rms_bone=0.0, n_model=1, n_bone=1, reflected=False)


# three registrations that share nothing: each body laid on its bone by a turn, a scale and a shift of its own
REG = dict(humerus=_fit([0.2, -0.4, 0.1], [-0.08, 1.47, 0.18], 1.01),
           ulna=_fit([-0.3, 0.1, 0.5], [0.05, 1.21, 0.22], 1.02),
           radius=_fit([0.4, 0.3, -0.2], [0.07, 1.19, 0.25], 1.03))


def _square(axis, deg):
    """A turn of ``deg`` about a direction square to ``axis``: a joint about ``axis`` cannot follow any of it, so the
    fit keeps its angle and the whole turn is the joint's remainder."""
    b = np.cross(axis, [1.0, 0.0, 0.0])
    return Rot.from_rotvec(math.radians(deg) * b / np.linalg.norm(b)).as_matrix()


def _link(parent, child, name, coord, deg, off):
    """The child bone's frame in the parent bone's at which the model's joint ``name`` reads ``deg``, its two
    centres together, after the turn ``off`` on the child's side."""
    p, c = REG[parent], REG[child]
    M = simm.joint_transform(MODEL['joints'][name], {coord: math.radians(deg)}, MODEL['functions'])
    T = np.eye(4)
    T[:3, :3] = p.R @ M[:3, :3] @ off @ c.R.T
    T[:3, 3] = p.apply(M[:3, 3]) - T[:3, :3] @ c.t
    return T


def frames(elbow, forearm, humerus=np.eye(4), tilt=0.0, twist=0.0):
    """Bone frames at which the made-up model reads ``elbow`` and ``forearm`` degrees, with the humerus anywhere.
    ``tilt`` turns the ulna, and ``twist`` the radius, that many degrees about a direction its joint cannot follow."""
    ulna = humerus @ _link('humerus', 'ulna', 'elbow', 'elbow_flexion', elbow, _square(HINGE, tilt))
    radius = ulna @ _link('ulna', 'radius', 'radioulnar', 'pro_sup', forearm, _square(FOREARM, twist))
    return {'humerus_r': humerus, 'ulna_r': ulna, 'radius_r': radius}


def _moved():
    M = np.eye(4)
    M[:3, :3] = Rot.from_rotvec([0.5, 0.2, -0.9]).as_matrix()
    M[:3, 3] = [0.3, -0.1, 0.2]
    return M


def _with(readings, coord, **changes):
    """The readings with one of them changed by hand: a rule's limit to the last bit."""
    return {**readings, coord: dataclasses.replace(readings[coord], **changes)}


def test_known_angles_are_recovered_through_a_bind_pose_that_is_not_the_identity():
    bind = frames(40.0, -4.0, _moved())
    assert not any(np.allclose(F, np.eye(4)) for F in bind.values())
    elbow = [5.0, 20.0, 61.5, 129.0, 90.0, 12.0]
    forearm = [-80.0, 10.0, 105.0, 111.0, 89.5, 20.0]
    got = posemap.read(MODEL, REG, [frames(e, f, _moved() if k % 2 else np.eye(4))
                                    for k, (e, f) in enumerate(zip(elbow, forearm))], bind)
    assert list(got) == ['elbow_flexion', 'pro_sup']
    e, p = got['elbow_flexion'], got['pro_sup']
    assert (e.joint, p.joint) == ('elbow', 'radioulnar')
    assert np.degrees(e.range) == pytest.approx([0.0, 130.0]) and np.degrees(p.range) == pytest.approx([-90.0, 90.0])
    # the bind pose first, then the samples in order, then the first sample again: the stroke closes
    assert np.degrees(e.values) == pytest.approx([40.0] + elbow + [5.0], abs=1e-7)
    assert np.degrees(p.values) == pytest.approx([-4.0] + forearm + [-80.0], abs=1e-7)
    for r in (e, p):
        assert r.remainder.max() < 1e-6 and r.gap.max() < 1e-9 and len(r.remainder) == len(r.gap) == len(elbow) + 2
    # the row's own elbow angle is another measure than the model's; by it the forearm is past its range at bent
    # samples only (2 and 3), so the map is accepted
    by_row = [8.0, 22.0, 58.0, 124.0, 86.0, 14.0]
    assert posemap.refusal(got, by_row) is None and posemap.accept(got, by_row) is got


def test_the_bind_pose_alone_is_read_without_the_stroke():
    got = posemap.read(MODEL, REG, (), frames(72.5, 30.0, _moved()))
    for coord, deg in (('elbow_flexion', 72.5), ('pro_sup', 30.0)):
        r = got[coord]
        assert np.degrees(r.values) == pytest.approx([deg], abs=1e-7) and len(r.remainder) == len(r.gap) == 1
    assert posemap.refusal(got, ()) is None and posemap.accept(got, ()) is got
    s = posemap.summary(got)
    assert s['pro_sup'] == dict(bind=pytest.approx(30.0, abs=1e-7), samples=None)
    assert (s['seat']['moved'], s['seat']['sample']) == (None, None) and s['seat']['remainder'] < 1e-6


def test_a_bind_pose_outside_a_range_refuses_by_any_amount():
    """#956: the pose the arm is bound in is inside the model's ranges. A coordinate outside its range there
    refuses, with no grace and no exception."""
    for elbow, said in ((133.0, '133.00'), (140.05, '140.05'), (130.01, '130.01'), (-0.5, '-0.50')):
        got = posemap.read(MODEL, REG, [frames(50.0, 0.0)], frames(elbow, 0.0))
        assert posemap.refusal(got, [50.0]) == f'elbow_flexion is {said} deg in the bind pose, outside 0 to 130'
        with pytest.raises(posemap.PoseRefused, match='pose map refused: elbow_flexion is .* deg in the bind pose'):
            posemap.accept(got, [50.0])
    forearm = posemap.read(MODEL, REG, (), frames(40.0, 90.5))
    assert posemap.refusal(forearm, ()) == 'pro_sup is 90.50 deg in the bind pose, outside -90 to 90'
    both = posemap.read(MODEL, REG, (), frames(-3.0, -95.0))                 # each is named, on the one line
    assert posemap.refusal(both, ()) == ('elbow_flexion is -3.00 deg in the bind pose, outside 0 to 130; '
                                         'pro_sup is -95.00 deg in the bind pose, outside -90 to 90')
    inside = posemap.read(MODEL, REG, (), frames(40.0, 0.0))
    for coord in posemap.JOINTS:
        lo, hi = inside[coord].range
        for end in (lo, hi):                                                 # a range's ends are inside it
            assert posemap.refusal(_with(inside, coord, values=np.array([end])), ()) is None
        for past in (np.nextafter(lo, -np.inf), np.nextafter(hi, np.inf)):   # the next number past an end is not
            assert f'{coord} is ' in posemap.refusal(_with(inside, coord, values=np.array([past])), ())


def test_the_elbow_outside_its_range_at_a_sample_refuses():
    bind = frames(40.0, 0.0)
    got = posemap.read(MODEL, REG, [frames(e, 0.0) for e in (20.0, 128.0, 131.0, 60.0)], bind)
    said = 'elbow_flexion is outside 0 to 130 at 1 of the 4 samples, furthest at sample 2: 131.00 deg'
    assert posemap.refusal(got, [20.0] * 4) == said
    with pytest.raises(posemap.PoseRefused, match=re.escape(f'pose map refused: {said}')):
        posemap.accept(got, [20.0] * 4)
    # under the range too, and wherever the row's own elbow angle puts the arm: the elbow's range holds at every sample
    low = posemap.read(MODEL, REG, [frames(e, 0.0) for e in (-0.5, 20.0, -2.0)], bind)
    assert posemap.refusal(low, [90.0] * 3) == ('elbow_flexion is outside 0 to 130 at 2 of the 3 samples, furthest '
                                                'at sample 2: -2.00 deg')


def test_the_forearm_outside_its_range_refuses_only_where_the_arm_is_straight():
    """#956: pro_sup is held to its range at the samples where the row's own elbow angle is at most 30.5 degrees.
    At the others it is recorded, not refused."""
    assert th.POSE_STRAIGHT_DEG == 30.5
    got = posemap.read(MODEL, REG, [frames(e, f) for e, f in ((10.0, 80.0), (15.0, 104.0), (100.0, 113.0), (12.0, 95.0))],
                       frames(40.0, -4.0))
    # it is the row's own elbow angle that says where the arm is straight, not the model's (15 and 12 degrees here)
    assert posemap.refusal(got, [10.0, 90.0, 120.0, 31.0]) is None
    assert posemap.refusal(got, [10.0, 30.5, 120.0, 4.0]) == (
        'pro_sup is outside -90 to 90 at 2 of the 3 samples with the arm straight, furthest at sample 1: 104.00 deg')
    # the bound itself is straight, and the next number over it is bent
    assert posemap.refusal(got, [10.0, np.nextafter(30.5, 31.0), 120.0, 30.6]) is None
    assert posemap.refusal(got, [10.0, 90.0, 120.0, 30.5]) == (
        'pro_sup is outside -90 to 90 at 1 of the 2 samples with the arm straight, furthest at sample 3: 95.00 deg')
    under = posemap.read(MODEL, REG, [frames(10.0, -95.0)], frames(40.0, -4.0))
    assert posemap.refusal(under, [10.0]) == (
        'pro_sup is outside -90 to 90 at 1 of the 1 samples with the arm straight, furthest at sample 0: -95.00 deg')
    assert posemap.refusal(under, [45.0]) is None
    assert posemap.summary(got)['pro_sup']['samples'] == pytest.approx([80.0, 104.0, 113.0, 95.0], abs=1e-7)


def test_the_elbows_seat_may_be_large_and_may_not_move():
    """#956: our forearm bones sit off the model's elbow, by an offset the model's own hinge keeps through the
    stroke. So the elbow's remainder is not held under the 20 degree guard: it is held to the bind pose's, within
    the seat limit."""
    assert th.POSE_SEAT_DEG == 0.5 and th.POSE_REMAINDER_DEG == 20.0
    bind = frames(40.0, 0.0, tilt=25.0)
    held = posemap.read(MODEL, REG, [frames(10.0, 0.0, tilt=25.0), frames(100.0, 0.0, _moved(), tilt=25.4),
                                     frames(50.0, 0.0, tilt=24.6)], bind)
    e = held['elbow_flexion']
    assert e.remainder == pytest.approx([25.0, 25.0, 25.4, 24.6, 25.0], abs=1e-6)       # all of it over the guard
    assert np.degrees(e.values) == pytest.approx([40.0, 10.0, 100.0, 50.0, 10.0], abs=1e-6)
    assert posemap.refusal(held, [50.0] * 3) is None
    opened = posemap.read(MODEL, REG, [frames(10.0, 0.0, tilt=25.0), frames(100.0, 0.0, tilt=25.6)], bind)
    said = ('joint elbow misses our bones by 25.00 to 25.60 deg over the stroke against 25.00 in the bind pose: '
            'its seat moves 0.60 deg at sample 1, limit 0.5')
    assert posemap.refusal(opened, [50.0] * 2) == said
    with pytest.raises(posemap.PoseRefused, match=re.escape(f'pose map refused: {said}')):
        posemap.accept(opened, [50.0] * 2)
    closed = posemap.read(MODEL, REG, [frames(100.0, 0.0, tilt=24.3)], bind)             # a seat that closes up moves too
    assert 'against 25.00 in the bind pose: its seat moves 0.70 deg at sample 0' in posemap.refusal(closed, [50.0])
    # the limit itself refuses, and the next number under it does not
    at = _with(held, 'elbow_flexion', remainder=np.array([30.0, 30.0, 30.5, 30.0, 30.0]))
    assert 'its seat moves 0.50 deg at sample 1, limit 0.5' in posemap.refusal(at, [50.0] * 3)
    near = _with(held, 'elbow_flexion', remainder=np.array([30.0, 30.0, np.nextafter(30.5, 0.0), 29.6, 30.0]))
    assert posemap.refusal(near, [50.0] * 3) is None


def test_the_forearm_joint_keeps_the_guard_against_a_wrong_registration():
    """#956: the 20 degree guard stays on the forearm's joint alone, in the bind pose and at every sample."""
    bind = frames(40.0, 0.0)
    got = posemap.read(MODEL, REG, [frames(10.0, 20.0, twist=19.0), frames(100.0, 60.0, twist=22.0),
                                    frames(100.0, 60.0, twist=21.0)], bind)
    assert got['pro_sup'].remainder == pytest.approx([0.0, 19.0, 22.0, 21.0, 19.0], abs=1e-6)
    assert np.degrees(got['pro_sup'].values) == pytest.approx([0.0, 20.0, 60.0, 60.0, 20.0], abs=1e-6)
    assert posemap.refusal(got, [50.0] * 3) == 'joint radioulnar misses our bones by 22.00 deg at sample 1, limit 20'
    in_bind = posemap.read(MODEL, REG, [frames(10.0, 20.0)], frames(40.0, 0.0, twist=20.5))
    assert posemap.refusal(in_bind, [50.0]) == ('joint radioulnar misses our bones by 20.50 deg at the bind pose, '
                                                'limit 20')
    # under the guard it is free to move: the seat is the elbow's rule
    free = posemap.read(MODEL, REG, [frames(10.0, 20.0, twist=19.9)], frames(40.0, 0.0, twist=1.0))
    assert posemap.refusal(free, [50.0]) is None
    # the limit itself refuses, and the next number under it does not
    at = _with(free, 'pro_sup', remainder=np.array([1.0, 20.0, 20.0]))
    assert posemap.refusal(at, [50.0]) == 'joint radioulnar misses our bones by 20.00 deg at sample 0, limit 20'
    near = _with(free, 'pro_sup', remainder=np.array([1.0, np.nextafter(20.0, 0.0), 1.0]))
    assert posemap.refusal(near, [50.0]) is None


def test_every_reason_is_named_on_the_one_line():
    got = posemap.read(MODEL, REG, [frames(131.0, 100.0, tilt=3.0, twist=30.0), frames(20.0, 0.0)], frames(135.0, 0.0))
    assert posemap.refusal(got, [20.0, 20.0]) == (
        'elbow_flexion is 135.00 deg in the bind pose, outside 0 to 130; '
        'elbow_flexion is outside 0 to 130 at 1 of the 2 samples, furthest at sample 0: 131.00 deg; '
        'pro_sup is outside -90 to 90 at 1 of the 2 samples with the arm straight, furthest at sample 0: 100.00 deg; '
        'joint elbow misses our bones by 0.00 to 3.00 deg over the stroke against 0.00 in the bind pose: its seat '
        'moves 3.00 deg at sample 0, limit 0.5; '
        'joint radioulnar misses our bones by 30.00 deg at sample 0, limit 20')


def test_the_rows_own_elbow_angle_is_needed_at_every_sample():
    got = posemap.read(MODEL, REG, [frames(10.0, 0.0), frames(20.0, 0.0)], frames(40.0, 0.0))
    for given in ([10.0, 20.0, 30.0], [10.0], ()):
        with pytest.raises(ValueError, match="read 2 samples and was given the row's elbow angle at") as e:
            posemap.accept(got, given)
        assert type(e.value) is ValueError                                  # the caller's mistake, not a refusal


def test_the_two_joints_mapped_and_each_must_be_the_one_coordinate_joint_it_expects():
    assert posemap.JOINTS == dict(elbow_flexion=('elbow', 'humerus', 'ulna'), pro_sup=('radioulnar', 'ulna', 'radius'))
    bind = frames(40.0, 0.0)
    other = simm.read_joints(JOINTS.replace('segments humerus ulna', 'segments ulna humerus'))
    with pytest.raises(posemap.PoseRefused, match='joint elbow is not the one-coordinate joint from humerus to ulna'):
        posemap.read(other, REG, (), bind)
    two = simm.read_joints(JOINTS.replace('r2 constant 0.0', 'r2 function f1(spin)')
                           + 'begingencoord spin\nrange -90.0 90.0\nendgencoord\n')
    with pytest.raises(posemap.PoseRefused, match='joint elbow is not the one-coordinate joint'):
        posemap.read(two, REG, (), bind)
    wrong = simm.read_joints(JOINTS.replace('r2 function f1(pro_sup)', 'r2 function f1(elbow_flexion)'))
    with pytest.raises(posemap.PoseRefused, match='joint radioulnar is not the one-coordinate joint from ulna to '
                                                  'radius that pro_sup turns'):
        posemap.read(wrong, REG, (), bind)


def test_the_summary_records_each_coordinate_at_every_sample_and_the_elbows_seat():
    bind = frames(40.0, -4.0, tilt=30.0)
    bind['ulna_r'] = bind['ulna_r'].copy()
    bind['ulna_r'][:3, 3] += [0.003, 0.0, 0.004]        # the humerus is the identity here: the joint's centres 5 mm apart
    got = posemap.read(MODEL, REG, [frames(10.0, 80.0, tilt=30.0), frames(100.0, 111.0, tilt=30.2),
                                    frames(12.0, 95.0, tilt=29.9)], bind)
    s = posemap.summary(got)
    assert sorted(s) == ['elbow_flexion', 'pro_sup', 'seat']
    assert s['elbow_flexion'] == dict(bind=pytest.approx(40.0, abs=1e-6),
                                      samples=pytest.approx([10.0, 100.0, 12.0], abs=1e-6))
    assert s['pro_sup'] == dict(bind=pytest.approx(-4.0, abs=1e-6), samples=pytest.approx([80.0, 111.0, 95.0], abs=1e-6))
    assert s['seat'] == dict(remainder=pytest.approx(30.0, abs=1e-6), gap=pytest.approx(0.005, abs=1e-9),
                             moved=pytest.approx(0.2, abs=1e-6), sample=1)
    assert json.loads(json.dumps(s)) == s                                   # plain numbers: it can be written as it is


@pytest.mark.arm_models
def test_the_real_arm_over_the_committed_stroke_holds_but_for_the_elbow_at_the_finish(need_armmodels, stroke_cache,
                                                                                    armik_cache, upper_cache):
    """Holzbaur's elbow and forearm read from the committed stroke and arm solve (#956's), on the registrations of
    Seth's humerus, ulna and radius. The solve turns its elbow about the row's own hinge and holds the forearm inside
    its measured range, so the forearm is inside the model's range at every sample and the elbow's seat does not
    move through the stroke. One thing is left, whatever pose the arm is bound in: at the finish the model's elbow
    reads 139.56 degrees (the row's own reading there is 136.77, inside Soucie's 144.6), past the 130 the model's
    coordinate ends at. Bound in the rest pose (every arm frame the identity) the map refuses two more things, the
    rest pose's own: its elbow is outside the model's range, and its seat is not the stroke's."""
    from row import inputs
    from row.model import osim
    from row.stages.upper import poses
    files = need_armmodels()
    model = simm.read_joints(files['holzbaur'][inputs.HOLZBAUR_JNT].read_bytes().decode('ascii'))
    z = upper_cache
    target = armreg.bones(z['bone_groups'], z['bone_V'], z['bone_gid'], z['bone_pid'])
    reg = {b: armreg.register(osim.read_mesh(files['seth'][f'{b}.vtp'])[0], target[b])
           for b in ('humerus', 'ulna', 'radius')}
    rest = {group: np.eye(4) for group in armreg.BODIES.values()}
    by_row = armik_cache['info'][:48, 0]
    frames = poses(stroke_cache, armik_cache)
    got = posemap.read(model, reg, frames, rest)
    e, p = got['elbow_flexion'], got['pro_sup']
    elbow, forearm = np.degrees(e.values), np.degrees(p.values)
    assert len(elbow) == len(forearm) == 50 and elbow[49] == elbow[1] and forearm[49] == forearm[1]

    def span(a):
        return round(a.min(), 2), int(a.argmin()), round(a.max(), 2), int(a.argmax())

    # the elbow: outside its range in the rest pose and at the finish, and beside the row's own angle
    stroke = elbow[1:49]
    assert np.degrees(e.range) == pytest.approx([0.0, 130.0]) and round(elbow[0], 2) == 140.05
    assert span(stroke) == (1.99, 2, 139.56, 19) and np.flatnonzero(stroke > 130.0).tolist() == [19]
    assert round(by_row[19], 2) == 136.77
    assert (round((stroke - by_row).min(), 2), round((stroke - by_row).max(), 2)) == (-5.49, 2.80)
    # its remainder is constant through the stroke, 10 degrees from the rest pose's
    over = e.remainder[1:49]
    assert round(e.remainder[0], 2) == 30.01 and (round(over.min(), 2), round(over.max(), 2)) == (19.68, 19.68)
    assert over.max() - over.min() < 1e-3
    assert int((np.abs(over - e.remainder[0]) >= th.POSE_SEAT_DEG).sum()) == 48
    assert [round(g * 1e3, 2) for g in (e.gap[0], e.gap[1:49].min(), e.gap[1:49].max())] == [16.27, 3.68, 3.75]

    # the forearm: the row's own forearm turn, x[4], less 4.12 degrees, at every sample and in the rest pose (x[4] 0)
    turn = forearm[1:49]
    assert np.abs(turn - (np.degrees(armik_cache['x'][:48, 4]) - 4.12)).max() < 0.01 and abs(forearm[0] + 4.12) < 0.01
    assert np.degrees(p.range) == pytest.approx([-90.0, 90.0]) and round(forearm[0], 2) == -4.13
    assert span(turn) == (11.97, 2, 71.43, 21)
    straight = by_row <= th.POSE_STRAIGHT_DEG
    assert int(straight.sum()) == 35
    assert (round(turn[straight].min(), 2), round(turn[straight].max(), 2)) == (11.97, 39.11)
    # its joint follows our two bones closely: far under the guard
    assert p.remainder.max() < th.POSE_REMAINDER_DEG
    assert [round(r, 2) for r in (p.remainder[0], p.remainder[1:49].min(), p.remainder[1:49].max())] == [1.73, 1.88, 2.19]

    finish = 'elbow_flexion is outside 0 to 130 at 1 of the 48 samples, furthest at sample 19: 139.56 deg'
    said = ('elbow_flexion is 140.05 deg in the bind pose, outside 0 to 130; ' + finish + '; '
            'joint elbow misses our bones by 19.68 to 19.68 deg over the stroke against 30.01 in the bind pose: its '
            'seat moves 10.33 deg at sample 19, limit 0.5')
    assert posemap.refusal(got, by_row) == said
    with pytest.raises(posemap.PoseRefused, match=re.escape(f'pose map refused: {said}')):
        posemap.accept(got, by_row)
    seat = posemap.summary(got)['seat']
    assert (round(seat['remainder'], 2), round(seat['gap'] * 1e3, 2), round(seat['moved'], 2), seat['sample']) == (
        30.01, 16.27, 10.33, 19)
    assert posemap.summary(got)['pro_sup']['samples'] == pytest.approx(turn.tolist(), abs=1e-12)

    # bound in a pose of its own (the catch, mid-drive), only the finish's elbow is left
    for k in (0, 10):
        own = posemap.read(model, reg, frames, frames[k])
        assert posemap.refusal(own, by_row) == finish
        seat = posemap.summary(own)['seat']
        assert (round(seat['remainder'], 2), round(seat['gap'] * 1e3, 2)) == (19.68, 3.68) and seat['moved'] < 1e-3
