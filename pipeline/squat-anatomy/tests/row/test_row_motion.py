"""row/model/motion.py and stage motion (spec-759 §2.10): from the committed cache, the self-checks, the legs at
all 49 samples against D11 (22.0 mm, 3.77 %), no step departure over 15 mm, the ten held curves read from the
model, the twist table, the closing sample; and the self-checks refusing constructed faults."""
import numpy as np
import pytest

from row import paths as rowpaths
from row import thresholds as th
from row.model import motion, pathmodel


@pytest.fixture(scope='module')
def model(paths, shipped):
    return pathmodel.load(rowpaths.caches(paths) / 'pathmodel.json', shipped.cv)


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


def test_the_cached_bake_passes_its_self_checks(motion_cache, shipped):
    z = motion_cache
    P, Q = _curves(z, shipped.cv)
    assert motion.self_checks(P, Q, z['frames'], z['departure_points'], z['departure_vertices']) == []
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


def test_no_curve_or_its_vertices_jumps_more_than_15_mm(motion_cache):
    assert motion_cache['departure_points'].shape == motion_cache['departure_vertices'].shape == (54, 48)
    assert motion_cache['departure_points'].max() <= th.JUMP_MM and motion_cache['departure_vertices'].max() <= th.JUMP_MM


def test_the_twist_table_and_the_closing_lengths(motion_cache):
    assert motion_cache['twist'].shape == (54, 4) and motion_cache['turn'].shape == (54,)
    assert np.array_equal(motion_cache['mlen'][:, 48], motion_cache['mlen'][:, 0])


def test_the_self_checks_refuse_what_the_runtime_cannot_draw():
    P = [np.zeros((49, 3, 3)) + [0.0, 0.8, 0.0]]
    Q = [np.tile([0.0, 0.0, 0.0, 1.0], (49, 3, 1))]
    frames = np.tile([0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0], (49, 21, 1))
    J = np.zeros((1, 48))
    assert motion.self_checks(P, Q, frames, J, J) == []
    far = [P[0] + [0.0, 0.0, 2.0]]
    assert 'from (0, 0.8, 0)' in motion.self_checks(far, Q, frames, J, J)[0]
    flipped = [Q[0].copy()]
    flipped[0][5, 1] *= -1
    assert 'have a dot' in motion.self_checks(P, flipped, frames, J, J)[0]
    jump = J.copy()
    jump[0, 7] = 15.5
    assert 'jump 15.5 mm' in motion.self_checks(P, Q, frames, jump, J)[0]
