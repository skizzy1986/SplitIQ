"""The recorded catch grip (row/model/catchgrip.py, #956): it is the grip the stroke was approved on, it stands on the
level handle with every limit and clearance of the closed grip's rule met, the rule's own solve started from it stays
on it, and (slow) a solve of the rule from nothing costs the same. T-2 is a numbered test of #956's acceptance
list."""
import numpy as np
import pytest

from row.model import armrow, catchgrip, rowarm

pytestmark = pytest.mark.stl

# the grip's joints as flexion (deg), knuckle / middle / end, then the thumb's knuckle and end joint; and the thumb
# base joint's two turns (deg), palmar and radial. These are the recorded pose's own angles, rounded. #956's
# acceptance list quotes the approved grip to the same places and T-2 allows 0.1 degrees between the two. Three of
# its figures were cut short where these are rounded: the middle finger's knuckle is 46.356 (46.4 here, 46.3 there)
# and the base joint's turns are 26.5797 and -45.0680 (26.57 and -45.06 there). 0.056 degrees is the most the
# recorded grip is from the list
FLEXION = (46.8, 74.7, 45.0, 46.4, 94.7, 25.5, 45.0, 88.3, 50.0, 29.3, 77.5, 32.2, -7.2, 16.3)
BASE = (26.58, -45.07)
OBJECTIVE = 0.488964
# a solve of the rule from nothing may differ from the recorded grip by this in its objective: four solves from
# different starts ended between 0.48896 and 0.48911
SAME_COST = 2e-4
FREE = ('ring end', 'little end', 'thumb knuckle', 'thumb end')         # the joints the rule's flat cost leaves free


def test_the_recorded_grip_is_the_approved_grips_angles(arm_stroke, catch_grip):
    assert len(catchgrip.POSE) == 24 and catch_grip.x.shape == (16,) and catch_grip.v.shape == (24,)
    assert np.array_equal(catch_grip.v, catchgrip.POSE) and np.array_equal(catch_grip.x, catchgrip.POSE[7:23])
    assert catch_grip.flexion == pytest.approx(FLEXION, abs=0.05)
    assert np.degrees(catch_grip.x[14:]) == pytest.approx(BASE, abs=0.005)
    assert catch_grip.flexion == pytest.approx(rowarm.finger_angles(arm_stroke.arms[0], catch_grip.v[:23]))
    assert catch_grip.turn == pytest.approx(2.974325, abs=1e-6)             # the slip's zero (rad)


def test_the_recorded_grip_stands_on_the_level_handle_inside_every_limit(arm_stroke, catch_grip):
    """Read back onto the handle level at the erg's own height: every level and limit of the closed grip's rule has
    room, every finger and thumb joint is inside its range, the pose is inside the bounds the rule's solve has."""
    st, lines = arm_stroke, []
    grip, J = armrow.catch_grip(st, lines.append)
    p = armrow.grip_problem(st)
    assert p.line == ((st.line[0][0], st.handle_y), (st.line[1][0], st.handle_y)) and p.catch and p.grip is None
    assert J == pytest.approx(OBJECTIVE, abs=2e-6)
    assert len(lines) == 1 and lines[0].startswith('catch grip, recorded: objective 0.4890; least room ')
    J2, room, t, info = armrow.rule(grip.v, p)
    assert J2 == J and len(room) == len(armrow.GRIP_HOLD) == 41
    rooms = dict(zip(armrow.GRIP_HOLD, room))
    assert min(rooms.values()) == pytest.approx(armrow.HOLD_MARGIN, abs=2e-3)      # it rests on a level, inside it
    margin = rowarm.finger_margins(p.arm, grip.v)
    assert rowarm.JOINTS[int(margin.argmin())] == 'thumb knuckle' and margin.min() == pytest.approx(0.93, abs=0.02)
    assert all(lo <= q <= hi for q, (lo, hi) in zip(grip.v, armrow.bounds(st, 0)))
    # the limits, by name: the thumb's base inside Holzbauer's range and ours, the wrist straight
    total, radial, palmar = info['thumb_mc']
    assert total >= rowarm.THUMB_BASE['least'] and palmar <= rowarm.THUMB_BASE['palmar']
    assert -rowarm.THUMB_FAR <= radial <= rowarm.THUMB_BASE['radial']
    assert abs(info['wrist_flex']) <= armrow.WRIST_PIN and abs(info['wrist_dev']) <= armrow.WRIST_PIN


def test_the_recorded_grip_meets_the_closed_grips_clearances_and_thumb_gaps(arm_stroke, catch_grip):
    """T-2 at the catch: the thumb's end bone drawn to 4.5 mm from the index's and the middle finger's end bones, no
    thumb bone nearer a finger bone than 4.45 mm, every finger bone's middle half within 1 mm of its flesh allowance
    on the handle, the thumb underneath, the whole hand on the grip."""
    p = armrow.grip_problem(arm_stroke)
    _, room, t, info = armrow.rule(catch_grip.v, p)
    assert (armrow.THUMB_GAP, armrow.THUMB_REACH, armrow.THUMB_CLEAR, armrow.BONE_OFF) == (0.0045, 0.0065, 0.00445,
                                                                                         0.001)
    assert info['reach'] == pytest.approx([armrow.THUMB_GAP] * 2, abs=2e-4)
    assert info['clear'] >= armrow.THUMB_CLEAR and info['bones'].shape == (12,) and info['bones'].max() <= armrow.BONE_OFF
    assert info['thumb'] <= 0.0 and info['edge'] <= p.edge_max
    assert t['pen'] <= armrow.IK_PEN_OK and t['snug'] <= armrow.IK_SNUG_OK


def test_the_squats_closed_hand_laid_on_the_handle_fails_the_thumbs_gap(arm_stroke, x_squat):
    """T-2's known answer: the hand the earlier solve froze, the squat's bar grip turned overhand onto the handle,
    has its thumb far from its fingers."""
    st = arm_stroke
    p, b = armrow.grip_problem(st), armrow.bounds(st, 0)
    v = armrow.overhand_start(p, x_squat, st.base, b[-1])
    info = armrow.rule(v, p)[3]
    assert min(info['reach']) > 2 * armrow.THUMB_REACH
    assert np.array_equal(v[7:21], x_squat[7:21]) and (v[21:23] == 0.0).all()


def test_the_rules_own_solve_started_from_the_recorded_grip_ends_on_it(arm_stroke, catch_grip):
    """The recorded grip is a solution of the closed grip's rule, not a pose near one."""
    st = arm_stroke
    p, b = armrow.grip_problem(st), armrow.bounds(st, 0)
    h = armrow.hold(catch_grip.v, p, b, armrow.GRIP_IT, again=False)
    assert h.status == 0 and h.stands and h.nit <= 3
    assert np.degrees(np.abs(h.v[:23] - catch_grip.v[:23])).max() < 0.05 and abs(h.v[23] - catch_grip.v[23]) < 1e-5
    assert h.J == pytest.approx(OBJECTIVE, abs=5e-6)


@pytest.mark.parametrize('change, why', [
    (dict(j=11, by=0.12), 'does not stand on the level handle'),             # the middle finger's middle joint closed
    (dict(j=21, by=0.70), 'does not stand on the level handle'),             # the thumb's base turned past its box
])
def test_a_recorded_grip_that_does_not_stand_is_refused(arm_stroke, monkeypatch, change, why):
    pose = list(catchgrip.POSE)
    pose[change['j']] += change['by']
    monkeypatch.setattr(catchgrip, 'POSE', tuple(pose))
    with pytest.raises(armrow.IkNotConverged, match=why) as e:
        armrow.catch_grip(arm_stroke, lambda *a: None)
    assert e.value.sample == 0 and '\n' not in str(e.value)


@pytest.mark.slow
def test_a_solve_of_the_closed_grips_rule_from_nothing_costs_what_the_recorded_grip_costs(arm_stroke, x_squat,
                                                                                         catch_grip):
    """A few minutes. The rule solved from the squat's hand laid overhand on the handle ends within SAME_COST of the
    recorded grip's objective; the joints it leaves free differ, the others do not."""
    lines = []
    cold, runs = armrow.grip_solve(arm_stroke, x_squat, lines.append)
    assert 1 <= len(runs) <= 2 and runs[-1][0] == 0 and lines[0].startswith('closed grip: status ')
    assert abs(runs[-1][3] - OBJECTIVE) <= SAME_COST
    apart = dict(zip(rowarm.JOINTS, np.abs(cold.flexion - catch_grip.flexion)))
    assert max(v for k, v in apart.items() if k not in FREE) < 2.5
    assert max(apart.values()) < 15.0 and np.degrees(np.abs(cold.x[14:] - catch_grip.x[14:])).max() < 8.0
