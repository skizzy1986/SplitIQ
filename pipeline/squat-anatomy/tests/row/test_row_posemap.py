"""row/model/posemap.py (#906) on a made-up elbow: a model's hinge read from two bone frames, the range and
bind-pose checks, the one recorded bind-pose exception, and the elbow's remainder, which is recorded and not
enforced (Scott's rulings of 2026-12-11 for PR 2)."""
import math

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
beginjoint elbow
segments humerus ulna
order t r1 r2 r3
axis1 1.0 0.0 0.0
axis2 0.0 1.0 0.0
axis3 0.06 0.04 0.99739661
tx constant 0.006
ty constant -0.29
tz constant -0.012
r1 constant 0.0
r2 constant 0.0
r3 function f1(elbow_flexion)
endjoint
begingencoord elbow_flexion
range 0.0 130.0
default_value 0.0
endgencoord
beginfunction f1
(-360.0,-360.0)
( 360.0, 360.0)
endfunction
'''
MODEL = simm.read_joints(JOINTS)
ELBOW = MODEL['joints']['elbow']


def _fit(rotvec, t, scale=1.0):
    return armreg.Fit(scale=scale, R=Rot.from_rotvec(rotvec).as_matrix(), t=np.array(t, float), rms_model=0.0,
                      rms_bone=0.0, n_model=1, n_bone=1, reflected=False)


def _setup(bind_deg, tilt_deg=0.0):
    """Two registrations under which the bind pose (both bone frames the identity) reads ``bind_deg`` on the made-up
    elbow, and a maker of bone frames that read any other angle. ``tilt_deg`` turns the ulna about its own x first:
    a turn the model's hinge cannot follow."""
    tilt = Rot.from_rotvec([math.radians(tilt_deg), 0.0, 0.0]).as_matrix()
    hum = _fit([0.2, -0.4, 0.1], [-0.08, 1.47, 0.18], 1.01)

    def joint(deg):
        return simm.joint_transform(ELBOW, {'elbow_flexion': math.radians(deg)}, MODEL['functions'])

    Mb = joint(bind_deg)
    uln = armreg.Fit(scale=1.02, R=hum.R @ Mb[:3, :3] @ tilt, t=hum.apply(Mb[:3, 3]), rms_model=0.0, rms_bone=0.0,
                     n_model=1, n_bone=1, reflected=False)

    def frames(deg, humerus=np.eye(4)):
        """Bone frames at which the hinge reads ``deg``, with the humerus anywhere."""
        M = joint(deg)
        T = np.eye(4)
        T[:3, :3] = hum.R @ M[:3, :3] @ tilt @ uln.R.T
        T[:3, 3] = hum.apply(M[:3, 3]) - T[:3, :3] @ uln.t
        return {'humerus_r': humerus, 'ulna_r': humerus @ T}
    return dict(humerus=hum, ulna=uln), frames


def _moved():
    M = np.eye(4)
    M[:3, :3] = Rot.from_rotvec([0.5, 0.2, -0.9]).as_matrix()
    M[:3, 3] = [0.3, -0.1, 0.2]
    return M


def test_a_known_hinge_angle_is_recovered():
    reg, frames = _setup(bind_deg=40.0)
    angles = [5.0, 20.0, 61.5, 129.0, 90.0, 12.0]
    got = posemap.read(MODEL, reg, [frames(a, _moved() if k % 2 else np.eye(4)) for k, a in enumerate(angles)])
    r = got['elbow_flexion']
    assert list(got) == ['elbow_flexion'] and r.joint == 'elbow'
    assert np.degrees(r.range) == pytest.approx([0.0, 130.0])
    # the bind pose first, then the samples in order, then the first sample again: the stroke closes
    assert np.degrees(r.fitted) == pytest.approx([40.0] + angles + [5.0], abs=1e-7)
    assert np.array_equal(r.values, r.fitted) and r.bind_over == 0.0
    assert r.remainder.max() < 1e-6 and r.gap.max() < 1e-9 and len(r.fitted) == len(angles) + 2
    assert posemap.refusal(got) is None and posemap.accept(got) is got


def test_the_bind_pose_alone_is_read_without_the_stroke():
    reg, _ = _setup(bind_deg=72.5)
    r = posemap.read(MODEL, reg)['elbow_flexion']
    assert np.degrees(r.fitted) == pytest.approx([72.5], abs=1e-7) and len(r.remainder) == len(r.gap) == 1
    s = posemap.summary(r)
    assert (s['worst'], s['sample'], s['at_or_over']) == (None, None, None) and s['bind'] < 1e-6


def test_a_coordinate_outside_its_range_at_a_sample_refuses():
    reg, frames = _setup(bind_deg=40.0)
    got = posemap.read(MODEL, reg, [frames(20.0), frames(128.0), frames(131.0), frames(60.0)])
    assert posemap.refusal(got) == 'elbow_flexion is 131.00 deg at sample 2, outside 0 to 130'
    with pytest.raises(posemap.PoseRefused, match='pose map refused: elbow_flexion is 131.00 deg at sample 2'):
        posemap.accept(got)
    low = posemap.read(MODEL, reg, [frames(-0.5), frames(20.0)])
    assert posemap.refusal(low).startswith('elbow_flexion is -0.50 deg at sample 0, outside 0 to 130')


def test_the_bind_pose_is_set_to_its_ranges_end_from_up_to_5_degrees_out():
    """The rest pose is not a rowing pose: up to 5 degrees outside its range the bind pose's coordinate is set to the
    range's end and the amount reported; further out it refuses."""
    assert th.POSE_BIND_DEG == 5.0
    reg, frames = _setup(bind_deg=133.0)
    got = posemap.read(MODEL, reg, [frames(50.0)])
    r = got['elbow_flexion']
    assert math.degrees(r.fitted[0]) == pytest.approx(133.0, abs=1e-7) and r.bind_over == pytest.approx(3.0, abs=1e-7)
    assert math.degrees(r.values[0]) == pytest.approx(130.0, abs=1e-12) and posemap.refusal(got) is None
    assert np.array_equal(r.values[1:], r.fitted[1:])                        # only the bind pose is ever set
    under = posemap.read(MODEL, _setup(bind_deg=-4.0)[0])['elbow_flexion']
    assert under.values[0] == 0.0 and under.bind_over == pytest.approx(4.0, abs=1e-7)
    for deg in (135.5, 138.0, -6.0):
        got = posemap.read(MODEL, _setup(bind_deg=deg)[0])
        assert got['elbow_flexion'].values[0] == got['elbow_flexion'].fitted[0]
        assert 'in the bind pose' in posemap.refusal(got) and 'outside 0 to 130 (up to 5 is set to the end)' in posemap.refusal(got)
        with pytest.raises(posemap.PoseRefused):
            posemap.accept(got)


def test_the_one_recorded_bind_pose_exception_is_exact():
    """Scott, 2026-12-11 (#906, PR 2 only): the bind-pose elbow is accepted 10.05 degrees over its range, the amount
    measured, and at no other amount over 5."""
    assert th.POSE_BIND_ACCEPTED == {'elbow_flexion': 10.05}
    got = posemap.read(MODEL, _setup(bind_deg=140.046)[0])
    r = got['elbow_flexion']
    assert round(r.bind_over, 2) == 10.05 and math.degrees(r.values[0]) == pytest.approx(130.0, abs=1e-12)
    assert posemap.refusal(got) is None
    for deg in (140.04, 140.06, 139.0, 141.0, -10.046):         # any other amount, and the same amount under the range
        got = posemap.read(MODEL, _setup(bind_deg=deg)[0])
        assert 'in the bind pose' in posemap.refusal(got), deg
    assert posemap.bind_set('elbow_flexion', 5.0) and posemap.bind_set('elbow_flexion', -5.0)
    assert not posemap.bind_set('elbow_flexion', 5.01) and not posemap.bind_set('elbow_flexion', -5.01)
    assert posemap.bind_set('elbow_flexion', 10.046) and not posemap.bind_set('elbow_flexion', -10.046)
    assert not posemap.bind_set('pro_sup', 10.046)


def test_the_elbows_remainder_is_recorded_and_not_enforced(monkeypatch):
    """Scott, 2026-12-11 (#906, PR 2 only): the 20 degree guard keeps its value, and for the elbow it is recorded,
    not enforced, through one switch."""
    assert th.POSE_REMAINDER_DEG == 20.0 and th.POSE_ELBOW_REMAINDER_REFUSES is False
    reg, frames = _setup(bind_deg=40.0, tilt_deg=25.0)
    got = posemap.read(MODEL, reg, [frames(10.0), frames(100.0), frames(50.0)])
    r = got['elbow_flexion']
    assert r.remainder.min() > 20.0 and r.remainder.max() < 25.0 + 1e-6
    assert posemap.refusal(got) is None and not posemap.remainder_refuses(r)
    s = posemap.summary(r)
    assert s['at_or_over'] == 3 and s['limit'] == 20.0 and s['enforced'] is False
    assert s['worst'] == r.remainder[1:4].max() and s['sample'] == int(r.remainder[1:4].argmax())
    assert s['bind'] == r.remainder[0]
    monkeypatch.setattr(posemap, 'POSE_ELBOW_REMAINDER_REFUSES', True)
    assert posemap.remainder_refuses(r) and posemap.summary(r)['enforced'] is True
    assert 'joint elbow misses our bones by' in posemap.refusal(got) and 'limit 20' in posemap.refusal(got)
    small = posemap.read(MODEL, *_small_tilt())
    assert posemap.refusal(small) is None and posemap.summary(small['elbow_flexion'])['at_or_over'] == 0


def _small_tilt():
    reg, frames = _setup(bind_deg=40.0, tilt_deg=12.0)
    return reg, [frames(10.0), frames(100.0)]


def test_only_the_elbow_is_mapped_and_its_joint_must_be_the_hinge_it_expects():
    """pro_sup is not built in PR 2 (Scott, 2026-12-11): the pose map reads elbow_flexion only."""
    assert posemap.JOINTS == dict(elbow_flexion=('elbow', 'humerus', 'ulna'))
    reg, _ = _setup(bind_deg=40.0)
    other = simm.read_joints(JOINTS.replace('segments humerus ulna', 'segments ulna humerus'))
    with pytest.raises(posemap.PoseRefused, match='joint elbow is not the one-coordinate joint from humerus to ulna'):
        posemap.read(other, reg)
    two = simm.read_joints(JOINTS.replace('r2 constant 0.0', 'r2 function f1(spin)')
                           + 'begingencoord spin\nrange -90.0 90.0\nendgencoord\n')
    with pytest.raises(posemap.PoseRefused, match='joint elbow is not the one-coordinate joint'):
        posemap.read(two, reg)


@pytest.mark.arm_models
def test_the_real_elbow_over_the_committed_stroke(need_armmodels, stroke_cache, armik_cache, upper_cache):
    """Holzbaur's elbow read from the committed stroke and arm solve, on the registrations of Seth's humerus and
    ulna (measured 2026-12-11). The rest space is the squat's bar grip, which the model reads as 140.05 degrees:
    the one recorded exception sets it to 130. Over the stroke the coordinate stays inside its range; the joint
    misses our bones by 18.10 to 30.26 degrees, which is recorded and not enforced."""
    from row import inputs
    from row.model import osim
    from row.stages.upper import poses
    files = need_armmodels()
    model = simm.read_joints(files['holzbaur'][inputs.HOLZBAUR_JNT].read_bytes().decode('ascii'))
    z = upper_cache
    target = armreg.bones(z['bone_groups'], z['bone_V'], z['bone_gid'], z['bone_pid'])
    reg = {b: armreg.register(osim.read_mesh(files['seth'][f'{b}.vtp'])[0], target[b]) for b in ('humerus', 'ulna')}
    got = posemap.accept(posemap.read(model, reg, poses(stroke_cache, armik_cache)))
    r = got['elbow_flexion']
    deg = np.degrees(r.fitted)
    assert len(deg) == 50 and deg[49] == deg[1]
    assert (round(deg[0], 2), round(r.bind_over, 2), round(math.degrees(r.values[0]), 6)) == (140.05, 10.05, 130.0)
    stroke = deg[1:49]
    assert (round(stroke.min(), 2), int(stroke.argmin()), round(stroke.max(), 2), int(stroke.argmax())) == (3.94, 2, 129.77, 19)
    s = posemap.summary(r)
    assert (round(s['bind'], 2), round(s['worst'], 2), s['sample'], s['at_or_over']) == (30.01, 30.26, 21, 17)
    assert round(r.remainder[1:49].min(), 2) == 18.10 and s['enforced'] is False
    assert (round(r.gap[0] * 1e3, 2), round(r.gap[1:49].min() * 1e3, 2), round(r.gap[1:49].max() * 1e3, 2)) == (16.27, 3.62, 15.45)
    # beside the row's own elbow angle (armrow's info table): the two are not the same measure, and stay close
    elbow = armik_cache['info'][:48, 0]
    assert (round((stroke - elbow).min(), 2), round((stroke - elbow).max(), 2)) == (-3.28, 6.61)
