"""The row's own arm and hand (row/model/rowarm.py, #956): the elbow's seat and the hand's, the thumb's base joint and
how it is read, the finger joints read as flexion against their measured ranges, and the squat's arm left as it
was."""
import re

import numpy as np
import pytest

from core.arm import Arm
from core.geom import Rof, inv, rot_about
from core.skin import group_of_pid
from row import references
from row.model import elbowaxis, rowarm

DEG = np.pi / 180


def _numbers(key):
    return {float(m) for _, text in references.resolve(key)['quotes'] for m in re.findall(r'\d+(?:\.\d+)?', text)}


# ---------------------------------------------------------------- the ranges are the sources' (no data)

def test_the_finger_and_thumb_ranges_are_the_sources_figures():
    """Mohamed Ibrahim et al. 2024, Table 2, national means (fingers); Barakat et al. 2013 (thumb), whose 12 degrees
    of end-joint extension the model does not use: it holds that joint at 0, a design number."""
    fingers, thumb = _numbers('mohamedIbrahim2024'), _numbers('barakat2013')
    assert rowarm.FINGER_LIMITS.shape == (14, 2) and len(rowarm.JOINTS) == 14
    assert rowarm.JOINTS[:3] == ('index knuckle', 'index middle', 'index end') and rowarm.JOINTS[12:] == (
        'thumb knuckle', 'thumb end')
    for name in rowarm.FINGER_NAMES:
        assert all(x in fingers for joint in rowarm.FINGERS[name] for x in joint), name
    assert rowarm.FINGERS['index'] == ((86.0, 25.7), (97.2, 13.7), (81.6, 6.0))
    (knuckle_flex, knuckle_ext), (end_flex, end_ext) = rowarm.THUMB
    assert {knuckle_flex, knuckle_ext, end_flex, 12.0} <= thumb and end_ext == 0.0
    assert (rowarm.FINGER_LIMITS[12:] == [[60.0, 8.1], [88.0, 0.0]]).all()


def test_the_thumb_bases_range_is_holzbauers_angle_between_the_two_bones():
    """23.0 adducted, 51.5 radially abducted, 47.2 palmar abducted: means of 29 adults, active. The far side of the
    index bone has no source beyond the terminology's "about 15" toward the palm's centre; 10.2 is ours."""
    assert rowarm.THUMB_BASE == dict(least=23.0, radial=51.5, palmar=47.2)
    assert set(rowarm.THUMB_BASE.values()) <= _numbers('holzbauer2021')
    quotes = dict(references.resolve('ifssh')['quotes'])
    assert 'formed between the thumb and the index metacarpals' in quotes['palmar abduction']
    assert 'formed between the thumb and index metacarpals' in quotes['radial abduction']
    assert 'limited to about 15º' in quotes['adduction'] and rowarm.THUMB_FAR == 10.2 < 15.0
    assert (rowarm.BASE_BOX, rowarm.BOX_INSIDE, rowarm.SEAT_STEP) == (60.0, 0.01, 0.05)


# ---------------------------------------------------------------- the readings, on made-up joints (no data)

def _hinge(axis):
    """A joint whose bones both point along x at rest, the palm's side +y."""
    return rowarm.Hinge(axis=np.array(axis, float), point=np.array([0.02, 0.0, 0.0]), parent=np.array([1.0, 0.0, 0.0]),
                        child=np.array([1.0, 0.0, 0.0]), palmar=np.array([0.0, 1.0, 0.0]))


def test_a_joints_flexion_is_the_angle_between_its_two_bones_toward_the_palm():
    """A hinge square to both bones reads its own turn; a hinge 30 degrees out of square carries the child bone out
    of the plane too, and the reading is what a goniometer laid on the two bones would show, less than the turn. By
    hand, for 60 degrees about (sin 30, 0, cos 30): the bone ends at (0.625, 0.75, 0.2165), so atan2(0.75, 0.625)."""
    square = _hinge([0.0, 0.0, 1.0])
    for turn in (-20.0, 0.0, 35.0, 90.0):
        assert rowarm.flexion(square, turn * DEG) == pytest.approx(turn, abs=1e-12)
    skew = _hinge([np.sin(30 * DEG), 0.0, np.cos(30 * DEG)])
    b = Rof(rot_about(skew.axis, 60 * DEG, skew.point)) @ skew.child
    assert rowarm.flexion(skew, 60 * DEG) == pytest.approx(np.degrees(np.arctan2(b[1], b[0])), abs=1e-12)
    assert b == pytest.approx([0.625, 0.75, np.sqrt(3.0) / 8.0], abs=1e-12)
    assert rowarm.flexion(skew, 60 * DEG) == pytest.approx(50.19442890773481, abs=1e-9)


def test_a_hinges_box_ends_where_its_flexion_meets_the_range_a_hundredth_of_a_degree_inside():
    box = rowarm.finger_boxes([_hinge([0.0, 0.0, 1.0]), _hinge([0.0, 0.0, -1.0])], [(90.0, 20.0), (60.0, 8.1)])
    assert np.degrees(box[0]) == pytest.approx([-19.99, 89.99], abs=1e-6)
    assert np.degrees(box[1]) == pytest.approx([-59.99, 8.09], abs=1e-6)          # the hinge turns the other way


def test_the_elbows_seat_takes_out_the_hinge_turn_that_leaves_the_least_rotation():
    """Known answer: a forearm that sits on the upper arm turned 37 degrees about the hinge and nothing else has the
    identity for its seat; tilted 4 degrees about another axis as well, the seat is that tilt."""
    axis, point = np.array([0.1, 0.2, 0.97]) / np.linalg.norm([0.1, 0.2, 0.97]), np.array([0.3, 1.1, 0.2])
    turn = rot_about(axis, 37 * DEG, point)
    seat, taken, left = rowarm.elbow_seat({0: np.eye(4), 1: inv(turn)}, (axis, point))
    assert taken == pytest.approx(37.0, abs=1e-9) and left < 1e-6 and np.abs(seat - np.eye(4)).max() < 1e-9
    other = np.cross(axis, [1.0, 0.0, 0.0])
    tilt = rot_about(other / np.linalg.norm(other), 4 * DEG, point)
    seat, taken, left = rowarm.elbow_seat({0: np.eye(4), 1: inv(turn @ tilt)}, (axis, point))
    assert taken == pytest.approx(37.0, abs=rowarm.SEAT_STEP) and left == pytest.approx(4.0, abs=1e-3)
    assert np.abs(seat - inv(rot_about(axis, taken * DEG, point)) @ turn @ tilt).max() < 1e-12


# ---------------------------------------------------------------- the row's arm (the STLs)

@pytest.mark.stl
def test_the_seated_forearm_is_bodyparts3ds_own_flexed_about_the_rows_hinge(arm_stroke):
    """At the seat's turn the ulna sits on the humerus as BodyParts3D has it; from there x[3] turns it about the arm
    model's hinge and nothing else, and the radius goes with it."""
    arm = arm_stroke.arms[0]
    hand, T = arm.hand, arm.Tcur
    assert type(arm) is rowarm.RowArm and isinstance(arm, Arm)
    assert arm.ELB[0] is elbowaxis.ROW_ELB[0] and arm.ELB[1] is elbowaxis.ROW_ELB[1]
    x = np.zeros(23)
    x[:3] = [0.3, -0.2, 0.4]
    x[3] = hand.seat_turn * DEG
    C = arm.transforms(x)
    atlas = T[0] @ inv(T[1])
    assert np.abs(inv(C['hum']) @ C['uln'] - atlas).max() < 1e-9
    x[3] += 50 * DEG
    D = arm.transforms(x)
    assert np.abs(inv(D['hum']) @ D['uln'] - rot_about(arm.ELB[0], 50 * DEG, arm.ELB[1]) @ atlas).max() < 1e-9
    assert np.abs(inv(D['uln']) @ D['rad'] - inv(C['uln']) @ C['rad']).max() < 1e-12
    assert arm.elbow_flex(D) > arm.elbow_flex(C) + 40.0                    # + is the flexing way


@pytest.mark.stl
def test_the_hand_is_bodyparts3ds_own_on_its_radius_at_a_straight_wrist(arm_stroke):
    arm = arm_stroke.arms[0]
    C = arm.transforms(np.r_[0.1, 0.2, -0.3, 0.6, 0.4, np.zeros(18)])
    assert np.abs(inv(C['rad']) @ C['hand'] - arm.Tcur[2] @ inv(arm.Tcur[13])).max() < 1e-12
    # the fingers and the thumb ride the seated hand as they rode the squat's
    assert all(np.abs(inv(C['hand']) @ C[g] - np.eye(4)).max() < 1e-12 for g in C if g.startswith('ph'))


def _radial_part(h, a1):
    """The angle from the second metacarpal to the bone along ``a1``, both laid into the plane of the third metacarpal
    and the palm's radial direction, + toward the radial side: by cross and dot, where rowarm takes the difference
    of two directions."""
    n = np.cross(h.mc3, h.radial)
    p1, p2 = a1 - (a1 @ n) * n, h.mc2 - (h.mc2 @ n) * n
    return np.degrees(np.arctan2(np.cross(p2, p1) @ n, p2 @ p1))


@pytest.mark.stl
def test_the_thumbs_base_joint_turns_the_first_bone_and_the_thumb_with_it_about_its_own_end(arm_stroke):
    """x[21] carries the thumb to the palm's side, x[22] away from the index finger, both about the first bone's
    proximal end; the hand and the fingers do not move. Without the two turns the arm is the 21-angle one."""
    arm = arm_stroke.arms[0]
    h = arm.hand
    x = np.r_[0.1, 0.2, -0.3, 0.6, 0.4, 0.05, -0.1, np.linspace(-0.2, 0.3, 14), 0.0, 0.0]
    C0 = arm.transforms(x)
    C21 = arm.transforms(x[:21])
    assert set(C0) == set(C21) and all(np.array_equal(C0[g], C21[g]) for g in C0)
    assert np.array_equal(C0['mc1'], C0['hand']) and arm.bone_T(C0, rowarm.MC1) is C0['mc1']
    assert arm.bone_T(C0, 12) is C0[group_of_pid(12)]
    rest = rowarm.thumb_mc(arm, x)
    assert rowarm.thumb_mc(arm, x[:21]) == rest and rest[0] > rowarm.THUMB_BASE['least']
    x[21], x[22] = 12 * DEG, -20 * DEG
    C = arm.transforms(x)
    assert all(np.array_equal(C[g], C0[g]) for g in C if g != 'mc1' and g not in ('ph28', 'ph29'))
    B = inv(C0['hand']) @ C['mc1']
    assert np.abs(B - rot_about(h.radial_axis, x[22], h.base) @ rot_about(h.palmar_axis, x[21], h.base)).max() < 1e-12
    assert np.abs(B[:3, :3] @ h.base + B[:3, 3] - h.base).max() < 1e-12                  # its own end stays put
    for g in ('ph28', 'ph29'):
        assert np.abs(C[g] - C['mc1'] @ inv(C0['hand']) @ C0[g]).max() < 1e-12
    # the reading, by other formulas than rowarm's. The radial turn is about the palm's normal, so it leaves the palmar
    # part alone; the radial part is read in the plane through the third metacarpal, 4.49 degrees from the palm's
    # own, so 20 degrees of turn read 19.59
    assert np.degrees(np.arcsin(h.mc3 @ h.normal)) == pytest.approx(4.485, abs=0.001)
    assert abs(h.radial @ h.normal) < 1e-12 and abs(h.radial @ h.mc3) < 1e-12
    for turns in ((0.0, 0.0), (0.0, -20 * DEG), (12 * DEG, 0.0), (12 * DEG, -20 * DEG)):
        a1 = Rof(rot_about(h.radial_axis, turns[1], h.base) @ rot_about(h.palmar_axis, turns[0], h.base)) @ h.mc1
        total, radial, palmar = rowarm.thumb_mc(arm, np.r_[x[:21], turns])
        assert total == pytest.approx(np.degrees(np.arccos(a1 @ h.mc2)), abs=1e-9)
        assert radial == pytest.approx(_radial_part(h, a1), abs=1e-9)
        assert palmar == pytest.approx(np.degrees(np.arccos(h.mc2 @ h.normal) - np.arccos(a1 @ h.normal)), abs=1e-9)
    total, radial, palmar = rowarm.thumb_mc(arm, np.r_[x[:21], 0.0, -20 * DEG])
    assert (radial - rest[1], palmar - rest[2]) == pytest.approx((-19.592, 0.0), abs=1e-3)
    total, radial, palmar = rowarm.thumb_mc(arm, np.r_[x[:21], 12 * DEG, 0.0])
    assert palmar - rest[2] == pytest.approx(8.514, abs=1e-3) and total > rest[0]


@pytest.mark.stl
def test_each_finger_joints_flexion_is_read_from_its_own_two_bones(arm_stroke, catch_grip):
    """rowarm.finger_angles turns each bone's rest axis by its hinge; the same angle, read here from where the arm's
    transforms put the two bones, at the catch grip and with each joint moved."""
    arm = arm_stroke.arms[0]
    pairs = rowarm._pairs(arm)
    assert len(pairs) == len(arm.hand.hinges) == 14 and pairs[12:] == [(rowarm.MC1, 28), (28, 29)]
    for x in (catch_grip.v[:23], np.r_[catch_grip.v[:7], catch_grip.v[7:21] + 0.15, catch_grip.v[21:23]]):
        C = arm.transforms(x)
        read = []
        for (a, b), hinge in zip(pairs, arm.hand.hinges):
            A, B = Rof(arm.bone_T(C, a)), Rof(arm.bone_T(C, b))
            child = A.T @ B @ hinge.child                       # the child bone's axis, seen from its parent bone
            read.append(np.degrees(np.arctan2(child @ hinge.palmar, child @ hinge.parent)))
        assert rowarm.finger_angles(arm, x) == pytest.approx(read, abs=1e-9)
    assert rowarm.finger_margins(arm, catch_grip.v[:23]) == pytest.approx(
        np.minimum(rowarm.FINGER_LIMITS[:, 0] - catch_grip.flexion, catch_grip.flexion + rowarm.FINGER_LIMITS[:, 1]))


@pytest.mark.stl
def test_every_hinges_box_holds_its_joint_inside_its_range(arm_stroke):
    arm = arm_stroke.arms[0]
    box = arm.hand.box
    assert box.shape == (14, 2) and (box[:, 0] < box[:, 1]).all()
    for j, hinge in enumerate(arm.hand.hinges):
        flex, ext = rowarm.FINGER_LIMITS[j]
        ends = sorted(rowarm.flexion(hinge, q) for q in box[j])
        assert ends == pytest.approx([-ext + rowarm.BOX_INSIDE, flex - rowarm.BOX_INSIDE], abs=2e-3), rowarm.JOINTS[j]
        inside = [rowarm.flexion(hinge, q) for q in np.linspace(box[j, 0], box[j, 1], 9)]
        assert min(inside) >= -ext and max(inside) <= flex, rowarm.JOINTS[j]


@pytest.mark.stl
def test_the_squats_arm_is_not_changed_by_the_rows(ctx, arm_stroke, x_squat):
    """core/ and the squat never see the seat, the base joint or the hinge: the squat's arm gives what it gave."""
    squat = ctx.arm
    assert type(squat) is Arm and not hasattr(squat, 'hand') and squat.ELB[0] is not elbowaxis.ROW_ELB[0]
    C = squat.transforms(x_squat)
    assert 'mc1' not in C and squat.bone_T(C, rowarm.MC1) is C['hand']
    assert arm_stroke.base is squat and all(a.hand is arm_stroke.arms[0].hand for a in arm_stroke.arms)
