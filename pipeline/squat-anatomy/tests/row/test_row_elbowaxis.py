"""row/model/elbowaxis.py (#956): the row's elbow hinge is the arm model's own. derive() on a made-up joint, the
constant beside the squat's hinge, and, where the pinned arm models are fetched, the constant derived again from them
and the second measure of the forearm's zero (the model's own forearm coordinate)."""
import math

import numpy as np
import pytest
from scipy.spatial.transform import Rotation as Rot

from core import simm
from core.geom import rot_about, tpts
from row import inputs
from row import thresholds as th
from row.model import armreg, armrow, elbowaxis, osim, posemap
from squat.inputs import STL_BUILD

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
axis3 0.2 -0.1 0.9
tx constant 0.02
ty constant -0.3
tz constant -0.01
r1 constant 0.0
r2 constant 0.0
r3 function f1(elbow_flexion)
endjoint
begingencoord elbow_flexion
range 0.0 130.0
default_value 20.0
endgencoord
beginfunction f1
(-360.0,-360.0)
( 360.0, 360.0)
endfunction
'''
MODEL = simm.read_joints(JOINTS)
CENTRE = np.array([0.02, -0.3, -0.01])                      # the made-up joint's centre in the humerus's frame


def _fit(rotvec, t, scale):
    return armreg.Fit(scale=scale, R=Rot.from_rotvec(rotvec).as_matrix(), t=np.array(t, float), rms_model=0.0,
                      rms_bone=0.0, n_model=1, n_bone=1, reflected=False)


def _from_line(p, axis, point):
    """How far the point p is from the line through ``point`` along the unit ``axis``."""
    d = np.asarray(p, float) - point
    return float(np.linalg.norm(d - (d @ axis) * axis))


def test_derive_is_the_joints_own_hinge_carried_by_the_humerus_fit():
    joint = MODEL['joints']['elbow']
    hinge = np.array(joint['axes'][2]) / np.linalg.norm(joint['axes'][2])
    # in the humerus's own frame: the joint's unit axis, and a point of the line through the joint's centre
    axis, point = elbowaxis.derive(MODEL, _fit([0.0, 0.0, 0.0], [0.0, 0.0, 0.0], 1.0))
    assert axis == pytest.approx(hinge, abs=1e-9) and _from_line(point, hinge, CENTRE) < 1e-9
    # signed as the model flexes: its elbow at any angle is its default pose turned about that line by the difference
    q0 = MODEL['coordinates']['elbow_flexion']['default']
    assert q0 == pytest.approx(math.radians(20.0))
    turn = math.radians(70.0)
    M0, M = (simm.joint_transform(joint, {'elbow_flexion': q}, MODEL['functions']) for q in (q0, q0 + turn))
    assert np.abs(rot_about(axis, turn, point) @ M0 - M).max() < 1e-9
    # on our humerus: the fit's rotation carries the axis, the whole fit (scale and shift too) the point
    fit = _fit([0.2, -0.4, 0.1], [-0.08, 1.47, 0.18], 1.01)
    axis, point = elbowaxis.derive(MODEL, fit)
    assert axis == pytest.approx(fit.R @ hinge, abs=1e-9) and np.linalg.norm(axis) == pytest.approx(1.0, abs=1e-12)
    assert _from_line(point, fit.R @ hinge, fit.apply(CENTRE)) < 1e-9


@pytest.mark.stl
def test_the_constant_is_a_unit_axis_signed_like_the_squats_and_nearer_the_elbows_centre(ctx, need_stl):
    """The hinge the solve reads: its axis as written to 1e-5 and unit, its point to 0.1 mm; 9.60 degrees from the
    squat's and signed like it (a positive turn flexes); and it passes 10.1 mm from the midpoint of the epicondyles
    where the squat's passes 20.6 mm."""
    need_stl(STL_BUILD)
    axis, point = elbowaxis.ROW_ELB
    assert np.linalg.norm(axis) == pytest.approx(1.0, abs=1e-15)
    assert np.abs(axis - [-0.79326, -0.06471, -0.60544]).max() < 5e-6
    assert np.array_equal(point, [-0.1377, 1.2076, 0.2918])
    arm = ctx.arm
    squat = arm.ELB[0] / np.linalg.norm(arm.ELB[0])
    assert axis @ squat > 0 and np.degrees(np.arccos(axis @ squat)) == pytest.approx(9.60, abs=0.005)
    centre = (tpts(arm.Tcur[0], arm.EPI_M[None])[0] + tpts(arm.Tcur[0], arm.EPI_L[None])[0]) / 2
    assert 1e3 * _from_line(centre, squat, arm.ELB[1]) == pytest.approx(20.64, abs=0.01)
    assert 1e3 * _from_line(centre, axis, point) == pytest.approx(10.05, abs=0.01)


@pytest.fixture(scope='module')
def real(need_armmodels, upper_cache):
    """Holzbaur's joints, and Seth's humerus, ulna and radius meshes laid on ours, from the pinned files."""
    files = need_armmodels()
    model = simm.read_joints(files['holzbaur'][inputs.HOLZBAUR_JNT].read_bytes().decode('ascii'))
    z = upper_cache
    target = armreg.bones(z['bone_groups'], z['bone_V'], z['bone_gid'], z['bone_pid'])
    return model, {b: armreg.register(osim.read_mesh(files['seth'][f'{b}.vtp'])[0], target[b])
                   for b in ('humerus', 'ulna', 'radius')}


@pytest.mark.arm_models
def test_the_constant_is_holzbaurs_elbow_axis_on_our_humerus(real):
    """derive() on the pinned files gives the constant again, inside 0.01 degrees and 0.1 mm. The solve reads the
    constant, not the files: a registration that moves has to fail here."""
    model, reg = real
    axis, point = elbowaxis.derive(model, reg['humerus'])
    assert np.degrees(np.arccos(min(1.0, float(axis @ elbowaxis.ROW_ELB[0])))) < 0.01
    assert np.linalg.norm(point - elbowaxis.ROW_ELB[1]) < 1e-4


@pytest.mark.arm_models
@pytest.mark.stl
def test_the_forearms_zero_is_where_holzbaurs_own_forearm_coordinate_reads_zero(real, ctx, need_stl):
    """#956: at x[4] = PRO_ZERO_DEG the arm model's pro_sup, read from our ulna and radius through the pose map, is 0
    within 0.01 degrees. The zero of armrow.pronation is the model's neutral forearm; its other measure,
    BodyParts3D's own pose, is in test_row_armrow.py."""
    need_stl(STL_BUILD)
    model, reg = real
    arm = ctx.arm
    x = np.zeros(arm.NV)
    x[4] = np.radians(armrow.PRO_ZERO_DEG)
    C = arm.transforms(x)
    F = {'humerus_r': C['hum'], 'ulna_r': C['uln'], 'radius_r': C['rad']}
    q, remainder, _ = posemap.at(model, reg, 'pro_sup', F, model['coordinates']['pro_sup']['default'])
    assert abs(np.degrees(q)) <= 0.01 and remainder < th.POSE_REMAINDER_DEG
    assert armrow.pronation(arm, C) == pytest.approx(0.0, abs=1e-9)
