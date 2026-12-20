"""row/model/motion.py and stage motion (spec-759 §2.10): from the committed cache, the self-checks, the legs at
all 49 samples against D11 (22.0 mm, 3.77 %), no step departure over 15 mm beyond the curve's own knots (errata
row 34) or, point by point, beyond its own chord points (row 35), the ten held curves read from the model, the
twist table, the closing sample; and the self-checks refusing constructed faults, a switch at the legs' stop
among them."""
import re
from types import SimpleNamespace

import numpy as np
import pytest

from row import paths as rowpaths
from row import thresholds as th
from row.model import motion, pathmodel, stroke


@pytest.fixture(scope='module')
def model(paths, shipped):
    return pathmodel.load(rowpaths.caches(paths) / 'pathmodel.json', shipped.cv)


@pytest.fixture(scope='module')
def G(model, stroke_cache):
    """The 48 poses the bake's curves ride, from the stroke cache."""
    return [pathmodel.frames_for(model, {n: stroke_cache['frames'][k, j] for j, n in enumerate(stroke.FRAMES)})
            for k in range(stroke.NS - 1)]


def _curves(z, cv):
    """The cache's curve points and quaternions per curve, (49, n, 3) and (49, n, 4)."""
    P, Q, o = [], [], 0
    for c in cv:
        n = c['n']
        P.append(z['cv_pos'][o:o + 49 * n].reshape(49, n, 3))
        Q.append(z['cv_quat'][o:o + 49 * n].reshape(49, n, 4))
        o += 49 * n
    assert o == len(z['cv_pos'])
    return P, Q


def test_the_cached_bake_passes_its_self_checks(motion_cache, shipped, model, G):
    z = motion_cache
    P, Q = _curves(z, shipped.cv)
    excess = motion.chord_excess(model, P, G)
    assert excess.shape == (54, 48) and excess.max() <= th.JUMP_MM
    assert motion.self_checks(P, Q, z['frames'], z['departure_points'], z['departure_vertices'],
                              z['departure_knots'], excess) == []
    assert z['frames'].shape == (49, len(motion.FRAMES), 7) and z['sig'].shape == (54, 49)


def test_the_legs_meet_d11_at_all_49_samples(motion_cache):
    z = motion_cache
    assert z['legs_depth'].shape == (49,) and (np.round(z['legs_depth'], 2) <= th.LEGS_MAX_DEPTH_MM).all()
    assert (np.round(z['legs_deep'], 2) <= th.LEGS_DEEP_PCT).all() and (z['legs_volume_out'] == 0).all()
    assert z['legs_depth'][48] == z['legs_depth'][0] and th.LEGS_MAX_DEPTH_MM == 22.0


def test_the_held_curves_are_the_models_ten(motion_cache, model):
    front, keep = motion.held(model)
    assert tuple(motion_cache['hold_front']) == front == (15, 16, 17, 18)
    assert tuple(motion_cache['hold_keep']) == keep == (0, 31, 32, 34, 35, 37)


def test_no_curve_or_its_vertices_jumps_more_than_15_mm_beyond_its_knots(motion_cache, model, G):
    z = motion_cache
    assert z['departure_points'].shape == z['departure_vertices'].shape == z['departure_knots'].shape == (54, 48)
    assert (z['departure_points'] - z['departure_knots']).max() <= th.JUMP_MM
    assert (z['departure_vertices'] - z['departure_knots']).max() <= th.JUMP_MM
    assert np.allclose(motion.knot_departures(model, G), z['departure_knots'], rtol=0, atol=1e-6)


def _about_z(deg):
    T = np.eye(4)
    a = np.radians(deg)
    T[:2, :2] = [[np.cos(a), -np.sin(a)], [np.sin(a), np.cos(a)]]
    return T


def _judged(model, G, p):
    """One constructed curve's path p (48, n, 3) at the poses G through the self-checks: (its points' step
    departure, its knots', the failures)."""
    P = [np.concatenate([p, p[:1]])]
    points = pathmodel.departure(motion.local(p, G, motion.carrier(model, 0)), cyclic=True)[None]
    knots = motion.knot_departures(model, G)
    Q = [np.tile([0.0, 0.0, 0.0, 1.0], (49, p.shape[1], 1))]
    frames = np.tile([0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0], (49, len(motion.FRAMES), 1))
    return points, knots, motion.self_checks(P, Q, frames, points, np.zeros((1, 48)), knots,
                                             motion.chord_excess(model, P, G))


def test_a_fast_pose_alone_passes_and_a_path_switch_still_fails():
    """Errata row 34. The far knot rides a bone that turns 25 degrees a step for three steps and stops dead, then
    comes back slowly round the cycle: the knots alone depart about 100 mm at the stop, and a path that follows them
    passes. The same path held 30 mm off them for ten samples, as a path that switches is, still fails, beyond its
    knots and beyond its own chord point."""
    deg = [25.0 * k if k <= 3 else 75.0 * (48 - k) / 44 for k in range(48)]
    G = [{'thigh': np.eye(4), 'shank': _about_z(a)} for a in deg]
    knotted = (('thigh', np.zeros(3)), ('shank', np.array([0.5, 0.0, 0.0])))
    model = SimpleNamespace(curves=[SimpleNamespace(knots=knotted, cylinders=(), nseg=1)])
    path = np.array([[g['thigh'][:3, 3], g['shank'][:3, :3] @ [0.5, 0.0, 0.0] + g['shank'][:3, 3]] for g in G])
    points, knots, bad = _judged(model, G, path)
    assert knots.max() > 6 * th.JUMP_MM and np.allclose(points, knots) and bad == []
    switched = path.copy()
    switched[20:30, 1] += [0.0, 0.03, 0.0]
    points, knots, bad = _judged(model, G, switched)
    assert len(bad) == 2 and re.fullmatch(r'curve 0: its points jump (29|30)\.\d mm beyond its knots between samples '
                                          r'(19 and 20|29 and 30) \(limit 15\)', bad[0])
    assert re.fullmatch(r'curve 0: a point of its path jumps (29|30)\.\d mm beyond its own chord point between samples '
                        r'(19 and 20|29 and 30) \(limit 15\)', bad[1])


def test_a_path_switch_at_the_legs_stop_fails_however_fast_its_knots_move():
    """Errata row 35, reality-v2 B1. The far knot turns 25 degrees a step from sample 4 and stops dead at sample 8,
    as stroke v2's knee does at legsFlat, then comes back slowly; the path's middle point lies between two knots
    fixed in the carrier, where a wrap would be. Thrown 24 mm across between samples 7 and 8 (the squat's switches
    are 23 mm and up) and sliding back over ten samples, it hides under row 34's figure, which sets the curve's
    worst point against the far knot's pace of more than 100 mm there; set against its own chord point it fails."""
    deg = [25.0 * min(max(k - 4, 0), 4) if k <= 8 else 100.0 * (48 - k) / 40 for k in range(48)]
    G = [{'thigh': np.eye(4), 'shank': _about_z(a)} for a in deg]
    A, M, B = np.zeros(3), np.array([0.2, 0.0, 0.0]), np.array([0.5, 0.0, 0.0])
    model = SimpleNamespace(curves=[SimpleNamespace(knots=(('thigh', A), ('thigh', M), ('shank', B)), cylinders=(),
                                                    nseg=2)])
    far = np.array([g['shank'][:3, :3] @ B for g in G])
    path = np.stack([np.tile(A, (48, 1)), np.tile((A + M) / 2, (48, 1)), np.tile(M, (48, 1)), (M + far) / 2, far], 1)
    points, knots, bad = _judged(model, G, path)
    assert knots[0, 7] > 6 * th.JUMP_MM and np.allclose(points, knots) and bad == []
    switched = path.copy()
    switched[:, 1, 1] += [0.0 if k < 8 else 0.024 * max(18 - k, 0) / 10 for k in range(48)]
    points, knots, bad = _judged(model, G, switched)
    assert (points - knots).max() <= th.JUMP_MM
    assert bad == ['curve 0: a point of its path jumps 25.2 mm beyond its own chord point between samples 7 and 8 '
                   '(limit 15)']


def _shifted_y(m):
    T = np.eye(4)
    T[1, 3] = m
    return T


def test_a_path_switch_against_its_chord_points_own_motion_still_fails():
    """A switch set against its chord point's own departure (the case a difference of two norms could hide). The far
    knot's bone drops 24 mm a step from sample 4 and stops dead at sample 8, then comes back slowly; the chord point
    halfway along the span departs 6.6 mm downwards at that step, and the path's middle point is thrown 24 mm
    upwards between samples 7 and 8 and slides back over ten samples. The path's point departs 18.6 mm: less its chord
    point's 6.6 mm by norms that is 12.0 mm, and row 34's figure (beyond the far knot's 13.2 mm) is 5.4 mm, so both
    pass it; the difference of the two departures as vectors is the switch's own 25.2 mm, and it fails."""
    drop = [-0.024 * min(max(k - 4, 0), 4) if k <= 8 else -0.096 * (48 - k) / 40 for k in range(48)]
    G = [{'thigh': np.eye(4), 'shank': _shifted_y(d)} for d in drop]
    A, B = np.zeros(3), np.array([0.5, 0.0, 0.0])
    model = SimpleNamespace(curves=[SimpleNamespace(knots=(('thigh', A), ('shank', B)), cylinders=(), nseg=2)])
    far = np.array([B + g['shank'][:3, 3] for g in G])
    chord = np.stack([np.tile(A, (48, 1)), (A + far) / 2, far], 1)
    points, knots, bad = _judged(model, G, chord)
    assert np.allclose(points, knots) and bad == []
    switched = chord.copy()
    switched[:, 1, 1] += [0.0 if k < 8 else 0.024 * max(18 - k, 0) / 10 for k in range(48)]
    points, knots, bad = _judged(model, G, switched)
    assert (points - knots).max() <= th.JUMP_MM
    bone = motion.carrier(model, 0)
    path, straight = motion._steps(motion.local(switched, G, bone)), motion._steps(motion.local(chord, G, bone))
    assert np.isclose(np.linalg.norm(straight[7, 1]), 6.6) and np.isclose(np.linalg.norm(path[7, 1]), 18.6)
    assert (np.linalg.norm(path, axis=-1) - np.linalg.norm(straight, axis=-1)).max() <= th.JUMP_MM
    assert bad == ['curve 0: a point of its path jumps 25.2 mm beyond its own chord point between samples 7 and 8 '
                   '(limit 15)']


def test_the_twist_table_and_the_closing_lengths(motion_cache):
    assert motion_cache['twist'].shape == (54, 4) and motion_cache['turn'].shape == (54,)
    assert np.array_equal(motion_cache['mlen'][:, 48], motion_cache['mlen'][:, 0])


def test_the_self_checks_refuse_what_the_runtime_cannot_draw():
    P = [np.zeros((49, 3, 3)) + [0.0, 0.8, 0.0]]
    Q = [np.tile([0.0, 0.0, 0.0, 1.0], (49, 3, 1))]
    frames = np.tile([0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0], (49, len(motion.FRAMES), 1))
    J = np.zeros((1, 48))
    assert motion.self_checks(P, Q, frames, J, J, J, J) == []
    far = [P[0] + [0.0, 0.0, 2.0]]
    assert 'from (0, 0.8, 0)' in motion.self_checks(far, Q, frames, J, J, J, J)[0]
    flipped = [Q[0].copy()]
    flipped[0][5, 1] *= -1
    assert 'have a dot' in motion.self_checks(P, flipped, frames, J, J, J, J)[0]
    jump = J.copy()
    jump[0, 7] = 15.5
    assert 'jump 15.5 mm' in motion.self_checks(P, Q, frames, jump, J, J, J)[0]
    assert motion.self_checks(P, Q, frames, J, J, J, jump) == [
        'curve 0: a point of its path jumps 15.5 mm beyond its own chord point between samples 7 and 8 (limit 15)']


def test_the_self_checks_refuse_a_frame_whose_sign_flips_round_the_closing_pair():
    """review-v2 4. A frame that turns once round about its z over the stroke: chained from sample to sample its
    quaternion ends on the negative of sample 0's, so the closing pair (sample 47 to sample 48, the copy of 0) has a
    negative dot and the runtime's lerp would turn it the long way round."""
    P = [np.zeros((49, 3, 3)) + [0.0, 0.8, 0.0]]
    Q = [np.tile([0.0, 0.0, 0.0, 1.0], (49, 3, 1))]
    frames = np.tile([0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0], (49, len(motion.FRAMES), 1))
    J = np.zeros((1, 48))
    half = np.pi * np.arange(48) / 48
    frames[:48, motion.FRAMES.index('thorax'), 5:] = np.c_[np.sin(half), np.cos(half)]
    assert motion.self_checks(P, Q, frames, J, J, J, J) == [
        'frame thorax: quaternions of samples 47 and 48 have a dot of -0.998']
