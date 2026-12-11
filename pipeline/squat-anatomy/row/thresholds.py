"""The row's thresholds (#759): the one copy the path generator, its gate and the judges read.

row/spike/thresholds.py keeps the numbers of the #754 spike as its report quotes them; nothing here edits it.
tests/row/test_row_rebased.py pins every value, and recomputes the two control figures from the shipped squat.
"""
from row.spike import thresholds as spike

# The gate: the six limits of #754's Q2, unchanged (Gate 3 of slice 1). Points and vertices in mm, length in %.
GATE = dict(point_rms=spike.T_PT_RMS, point_max=spike.T_PT_MAX, vertex_p99=spike.T_V_P99, vertex_max=spike.T_V_MAX,
            length=spike.T_LEN, sig=spike.T_SIG)

# Placing a wrap cylinder (Gate 2 of #759, D2): its window is scanned this far either side; it is put this far
# inside a single closed edge; and a window closed on both sides must be at least this wide. Measured on the
# squat, the narrowest window is 1.03 mm.
PLACE_SCAN_MM, PLACE_EDGE_MM, PLACE_MIN_WINDOW_MM = 3.0, 0.5, 0.2

# The gate's margin check (D2): every cylinder is moved by half the narrowest window the placement accepts, and
# no point may then move this far. A flipped switch moves a point 23 mm or more; measured, 0.13 mm.
SWITCH_MARGIN_MM, SWITCH_JUMP_MM = 0.10, 1.0

# A path that moves this far against its neighbouring steps has switched: the squat's switches are 23 mm and up,
# ordinary motion stays under 10.
JUMP_MM = 15.0

# Legs (the curve-skinned set) at rowing poses, re-based on what /squat itself ships (Gate 3 of slice 1). The
# control is the shipped squat at its deepest sample: its deepest vertex inside bone (mm) and the share of
# vertices more than DEEP_MM inside (%). The depth limit is Gate 2's of #759 (2026-11-30): its spec measured
# 20.79 mm at the stroke's deepest sample, the long head of biceps femoris through the femur at deep hip
# flexion, a curve with no cylinder, as in the squat's own 19.33.
LEGS_CONTROL_MM, LEGS_CONTROL_PCT = 19.33, 3.77
LEGS_MAX_DEPTH_MM = 22.0
LEGS_DEEP_PCT, DEEP_MM = 3.77, float(spike.NOGO_DEEP_MM)

# Upper body (dual-quaternion sets): penetration, and volume against the muscle's own length change, in points.
UPPER_MAX_DEPTH_MM = spike.T_PEN
VOLUME_BAND_PTS = spike.T_VOL

# The spike's two exclusions: a vertex already more than this far inside bone at squat sample 0, and a
# curve-skinned vertex within this distance of an end of a curve it is bound to.
BASELINE_MM, ATTACH_M = spike.T_PEN, spike.ATTACH_CM / 100

# #906: a thigh row (row/thigh_contact.py) is a record, not a limit, but the stage upper refuses one the judge finds
# more than this much deeper than its record: a thigh that moves further into a muscle is asked about, not written.
THIGH_DEEPER_MM = 3.0

# #906, the arm rig. Fitting a model's bone mesh to ours (row/model/armreg.py): the model may sit this far from an
# arm bone, and from the ribs (trimmed RMS, mm); its scale stays in this range; and where both arm models give a
# joint's offset, the two agree this closely (m).
ARMREG_RMS_MM, ARMREG_THORAX_RMS_MM = 5.0, 8.0
ARMREG_SCALE = (0.90, 1.35)
SHARED_FRAME_M = 1e-5
# The one body that may be recorded outside its bound, as not accepted; nothing may then sit on it, and any other
# body outside its bound refuses. Scott, 2026-12-11 (#906, PR 2 only; decided again before PR 4): the thorax
# measures 8.12 mm against 8.0, no bound moves, and no pilot row touches it.
ARMREG_UNACCEPTED = ('thorax',)

# The pose map (row/model/posemap.py): a bind-pose coordinate up to this far outside its range (deg) is set to the
# range's end; and a one-axis joint must miss the turn between our two bones by less than this (deg), a guard
# against a wrong registration.
POSE_BIND_DEG, POSE_REMAINDER_DEG = 5.0, 20.0
# The one bind-pose coordinate set to its range's end from further out: at exactly this many degrees over (2 dp),
# and at no other amount over POSE_BIND_DEG. Scott, 2026-12-11 (#906, PR 2 only; decided again before PR 4): the
# row's rest space is the squat's bar grip, which the model reads as an elbow 140.05 degrees flexed against its
# range's 130.
POSE_BIND_ACCEPTED = {'elbow_flexion': 10.05}
# Whether the elbow's remainder at or over POSE_REMAINDER_DEG refuses. Off: it is recorded, not enforced. Scott,
# 2026-12-11 (#906, PR 2 only; decided again before PR 4): the model's elbow misses ours by 18.10 to 30.26 degrees
# over the stroke on registrations that fit, so the guard is not reading a wrong registration here.
POSE_ELBOW_REMAINDER_REFUSES = False

# The arm's paths, twist and binding (row/model/armpaths.py, orient.py, bind.py). Another row of the same model may
# seat on a muscle up to ARM_SEAT_MM better (mean distance, mm) than the row the muscle is paired with; no step of
# a curve in the bind pose is longer than ARM_STEP_MM; a frame carried to a pose turns no more than ARM_TURN_DEG
# onto its tangent (the least turn has no answer for opposite tangents); and the binding puts every vertex back
# within BIND_TRIP_MM of its rest position.
ARM_SEAT_MM, ARM_STEP_MM = 5.0, 12.0
ARM_TURN_DEG = 150.0
BIND_TRIP_MM = 0.1

# The arm solve: the hand-in-handle penetration level the spike accepted, and how many SDs of the measured elbow
# angle the solved one may sit from its target.
IK_PEN_OK, IK_ELBOW_SD = spike.IK_PEN_OK, 1.0

# The hand closed on the handle (spec-759 errata row 16): the snug-fit term no higher than it reads for /squat's
# own hand on its bar (core.arm.cost3 at the squat's arm solution: 0.04526).
IK_SNUG_OK = 0.0453
