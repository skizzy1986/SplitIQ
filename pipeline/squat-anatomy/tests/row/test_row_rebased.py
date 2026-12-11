"""row/thresholds.py: the numbers Gate 2 of #759 settled, and the control behind the two leg figures."""
from row import thresholds as th
from row.model import judge
from row.spike import thresholds as spike


def test_the_constants_are_the_ones_gate_2_settled():
    assert th.GATE == dict(point_rms=1.5, point_max=5.0, vertex_p99=3.0, vertex_max=8.0, length=0.5, sig=0.005)
    assert (th.LEGS_CONTROL_MM, th.LEGS_CONTROL_PCT) == (19.33, 3.77)
    assert th.LEGS_MAX_DEPTH_MM == 22.0                        # Gate 2 changed this one from the spec's 21.5
    assert (th.LEGS_DEEP_PCT, th.DEEP_MM) == (3.77, 5.0)
    assert (th.UPPER_MAX_DEPTH_MM, th.VOLUME_BAND_PTS) == (3.0, 10.0)
    assert (th.BASELINE_MM, th.ATTACH_M) == (3.0, 0.01)
    assert (th.IK_PEN_OK, th.IK_ELBOW_SD) == (0.01, 1.0)
    assert (th.PLACE_SCAN_MM, th.PLACE_EDGE_MM, th.PLACE_MIN_WINDOW_MM) == (3.0, 0.5, 0.2)
    assert (th.SWITCH_MARGIN_MM, th.SWITCH_JUMP_MM, th.JUMP_MM) == (0.10, 1.0, 15.0)
    assert th.SWITCH_MARGIN_MM == th.PLACE_MIN_WINDOW_MM / 2    # half the narrowest window the placement accepts
    assert th.LEGS_MAX_DEPTH_MM > th.LEGS_CONTROL_MM and th.LEGS_DEEP_PCT == th.LEGS_CONTROL_PCT


def test_the_arm_rigs_registration_and_pose_map_limits_are_the_ones_906_set():
    """The spec's values, none moved. The three beneath them are Scott's rulings of 2026-12-11 for PR 2 of #906
    (each decided again before PR 4): exceptions and a switch, not limits."""
    assert (th.ARMREG_RMS_MM, th.ARMREG_THORAX_RMS_MM, th.ARMREG_SCALE) == (5.0, 8.0, (0.90, 1.35))
    assert th.SHARED_FRAME_M == 1e-5
    assert (th.POSE_BIND_DEG, th.POSE_REMAINDER_DEG) == (5.0, 20.0)
    assert th.ARMREG_UNACCEPTED == ('thorax',)
    assert th.POSE_BIND_ACCEPTED == {'elbow_flexion': 10.05}
    assert th.POSE_ELBOW_REMAINDER_REFUSES is False


def test_the_arm_rigs_path_twist_and_binding_limits_are_the_ones_906_set():
    """The arm's own four, and the legs' three that its switch, margin and step tests use as they are."""
    assert (th.ARM_SEAT_MM, th.ARM_STEP_MM, th.ARM_TURN_DEG, th.BIND_TRIP_MM) == (5.0, 12.0, 150.0, 0.1)
    assert (th.SWITCH_MARGIN_MM, th.SWITCH_JUMP_MM, th.JUMP_MM) == (0.10, 1.0, 15.0)


def test_the_gate_and_the_exclusions_are_the_spikes_own_numbers():
    assert th.GATE == dict(point_rms=spike.T_PT_RMS, point_max=spike.T_PT_MAX, vertex_p99=spike.T_V_P99,
                           vertex_max=spike.T_V_MAX, length=spike.T_LEN, sig=spike.T_SIG)
    assert th.BASELINE_MM == th.UPPER_MAX_DEPTH_MM == spike.T_PEN and th.ATTACH_M == spike.ATTACH_CM / 100
    assert th.VOLUME_BAND_PTS == spike.T_VOL and th.DEEP_MM == spike.NOGO_DEEP_MM and th.IK_PEN_OK == spike.IK_PEN_OK


def test_control_the_shipped_squat_at_its_deepest_measures_the_two_leg_figures(shipped):
    """Sample 40, the squat's deepest, is the one the row's leg limits are set against (the #759 spec measured it
    as the squat's worst). Its two numbers are recomputed here from the shipped data by judge.legs (spec-759
    errata row 8): the spike's two exclusions (a vertex already more than 3 mm inside at sample 0; a vertex within
    1 cm of a bound curve end), the arm's bones left out, both values rounded to 2 decimals."""
    got = judge.legs(judge.squat_body(shipped, 40, ('cm',)), judge.reference(shipped))
    assert round(got['max_depth_mm'], 2) == th.LEGS_CONTROL_MM
    assert round(got['deep_pct'], 2) == th.LEGS_CONTROL_PCT
