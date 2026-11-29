"""row/thresholds.py: the numbers Gate 2 of #759 settled, and the control behind the two leg figures."""
from row import thresholds as th
from row.model import collide
from row.model import curveskin as cs
from row.spike import posing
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


def test_the_gate_and_the_exclusions_are_the_spikes_own_numbers():
    assert th.GATE == dict(point_rms=spike.T_PT_RMS, point_max=spike.T_PT_MAX, vertex_p99=spike.T_V_P99,
                           vertex_max=spike.T_V_MAX, length=spike.T_LEN, sig=spike.T_SIG)
    assert th.BASELINE_MM == th.UPPER_MAX_DEPTH_MM == spike.T_PEN and th.ATTACH_M == spike.ATTACH_CM / 100
    assert th.VOLUME_BAND_PTS == spike.T_VOL and th.DEEP_MM == spike.NOGO_DEEP_MM and th.IK_PEN_OK == spike.IK_PEN_OK


def _leg_depths(sh, i):
    """The shipped squat at sample i, posed as the runtime poses it: each curve-skinned vertex's depth inside
    the leg and trunk bones (m), and the vertices within ATTACH_M of an end of a curve they are bound to."""
    F = {n: sh.T[n][i] for n in sh.fn}
    F.update({k: sh.static[k] for k in ('calcn_r', 'toes_r')})
    curves = cs.curves_at(sh, i, i, 0.0)
    V = cs.skin_curve_set(curves, sh.cv, cs.cm_arrays(sh), sh.meta['LQ'])
    parts = [p for p in collide.bone_parts(posing.pose_bones(sh, None, F))
             if not (p[0].startswith('thoraxR:') and int(p[0].split(':')[1]) in posing.ARM_PIDS)]
    return collide.depth(V, parts)[0], posing.curve_end_exclusion(sh, curves, V)


def test_control_the_shipped_squat_at_its_deepest_measures_the_two_leg_figures(shipped):
    """Sample 40, the squat's deepest, is the one the row's leg limits are set against (the #759 spec measured it
    as the squat's worst). Its two numbers are recomputed here from the shipped data: the spike's two exclusions
    (a vertex already more than 3 mm inside at sample 0; a vertex within 1 cm of a bound curve end), the arm's
    bones left out, both values rounded to 2 decimals."""
    standing, _ = _leg_depths(shipped, 0)
    depth, near_end = _leg_depths(shipped, 40)
    use = ~(near_end | (standing > th.BASELINE_MM / 1e3))
    assert round(float(depth[use].max() * 1e3), 2) == th.LEGS_CONTROL_MM
    assert round(float((depth[use] > th.DEEP_MM / 1e3).mean() * 100), 2) == th.LEGS_CONTROL_PCT
