"""The row's elbow hinge (#956): the elbow axis of the Stanford VA upper limb model (Holzbaur, Murray & Delp 2005),
laid on the row's own humerus by the registration of the thoracoscapular model's humerus mesh (Seth et al. 2019;
row/model/armreg.py).

The squat's elbow axis (core.arm.Arm.ELB) is the screw axis between two bones, each fitted on its own to a posed
arm. It serves the squat, whose elbow hardly moves. It is not the joint's axis: it passes 20.6 mm from the midpoint
of the epicondyles (#956), so that over the stroke the ulna slides against the joint as the elbow bends. The arm
model's own hinge passes 10.1 mm from that midpoint, and about it the model's elbow follows the row's one for one
(the pose map, row/model/posemap.py, holds it to that). The row's arm solve turns its elbow about this hinge
(row/model/armrow.py:arm_at); the squat keeps its own.

ROW_ELB is a derived constant. The model files are not committed and CI does not fetch them, so the solve reads the
figures below; tests/row/test_row_elbowaxis.py derives them again from the pinned files wherever those are fetched.
"""
import math

import numpy as np

from core import simm
from core.geom import inv, screw

JOINT, COORD = 'elbow', 'elbow_flexion'
STEP = math.radians(1.0)

# (axis, a point on it) in thorax rest space (m): what derive() gives on the pinned files and the committed bones,
# the axis written to 1e-5 (and brought back to unit length) and the point to 0.1 mm. The axis is 9.60 degrees from
# the squat's and signed like it.
_AXIS = np.array([-0.79326, -0.06471, -0.60544])
ROW_ELB = (_AXIS / np.linalg.norm(_AXIS), np.array([-0.1377, 1.2076, 0.2918]))


def derive(jnt, humerus_fit):
    """(axis, point) of the model's elbow hinge in thorax rest space. ``jnt``: the Stanford VA model's joints as
    core.simm.read_joints gives them; ``humerus_fit``: the armreg.Fit of the model's humerus on ours. The model's
    elbow is turned by one degree from its default, and the screw axis of that step, in the humerus's own frame, is
    carried by the fit: its rotation for the axis, the whole of it for the point. The axis is unit, signed so that a
    positive turn flexes the elbow, as the squat's is. The point is one point of the hinge line: the screw does not
    say where along it."""
    joint = jnt['joints'][JOINT]
    q0 = jnt['coordinates'][COORD]['default']
    M0 = simm.joint_transform(joint, {COORD: q0}, jnt['functions'])
    M1 = simm.joint_transform(joint, {COORD: q0 + STEP}, jnt['functions'])
    axis, _, point = screw(M1 @ inv(M0))
    return humerus_fit.R @ axis, humerus_fit.apply(point)
