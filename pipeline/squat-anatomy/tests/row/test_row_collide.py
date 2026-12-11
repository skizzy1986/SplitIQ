"""collide.py: the two depth methods agree, normals face out, and the kill fraction counts what it should."""
import numpy as np
import pytest
import trimesh

from row.model import collide


def _sphere_parts(remove_patch=False, invert=False):
    s = trimesh.creation.icosphere(subdivisions=4, radius=0.05)
    V, F = np.asarray(s.vertices), np.asarray(s.faces)
    if remove_patch:
        F = F[~np.all(V[F][:, :, 2] > 0.045, axis=1)]          # a small cap off the top: no longer watertight
    if invert:
        F = F[:, ::-1]
    return collide.bone_parts({'b': (V, F, np.zeros(len(V), int))})


def test_bone_parts_orient_normals_outward():
    for inv in (False, True):
        (name, m, wt), = _sphere_parts(invert=inv)
        assert wt and m.volume > 0, inv


def test_watertight_and_open_methods_agree_away_from_the_hole():
    rng = np.random.default_rng(0)
    d = rng.normal(size=(400, 3))
    d /= np.linalg.norm(d, axis=1, keepdims=True)
    d = d[d[:, 2] < 0.5]                                        # well away from the removed cap
    r = rng.uniform(0.01, 0.07, len(d))
    P = d * r[:, None]
    closed = _sphere_parts()
    opened = _sphere_parts(remove_patch=True)
    assert closed[0][2] and not opened[0][2]
    dc, _ = collide.depth(P, closed)
    do, _ = collide.depth(P, opened)
    assert np.allclose(dc, do, atol=2e-4)
    inside = r < 0.049
    assert (dc[inside] > 0).all() and (dc[r > 0.051] == 0).all()
    assert np.allclose(dc[inside], 0.05 - r[inside], atol=3e-4)


def test_an_open_part_is_found_by_its_edges():
    """#906: by the edge test (an edge not shared by exactly two triangles), not by a list."""
    assert collide.open_parts(_sphere_parts()) == frozenset()
    assert collide.open_parts(_sphere_parts(remove_patch=True)) == {'b:0'}
    assert collide.open_parts(_sphere_parts() + _sphere_parts(remove_patch=True)) == {'b:0'}


def test_depth_is_the_deepest_part_of_inside_each_part():
    """depth() keeps, per vertex, the deepest of inside()'s parts, the first of them on a tie; inside() keeps every
    part, so a vertex inside two parts is in both lists."""
    s = trimesh.creation.icosphere(subdivisions=3, radius=0.05)
    V, F = np.asarray(s.vertices), np.asarray(s.faces)
    parts = collide.bone_parts({'a': (V, F, np.zeros(len(V), int)), 'b': (V + [0.04, 0, 0], F, np.zeros(len(V), int))})
    P = np.random.default_rng(5).uniform(-0.06, 0.1, size=(600, 3))
    found = collide.inside(P, parts)
    d, who = collide.depth(P, parts)
    full = np.zeros((2, len(P)))
    for k, (c, dist) in enumerate(found):
        full[k, c] = dist
    both = (full > 0).all(0)
    assert both.sum() > 10 and np.array_equal(d, full.max(0))
    assert np.array_equal(who[d > 0], np.argmax(full, 0)[d > 0]) and (who[d == 0] == -1).all()


def test_kill_fraction_with_and_without_exclusions():
    parts = _sphere_parts()
    depths = np.array([0.0, 0.0, 0.001, 0.004, 0.006, 0.008, 0.010, 0.0, 0.0, 0.0])
    P = np.c_[np.zeros(10), np.zeros(10), 0.05 - depths]        # on the z axis, at known depths inside
    P[depths == 0, 2] = 0.06                                    # outside
    F = np.zeros((0, 3), np.int64)
    sets = {'cm': (P, F, np.zeros(10, int))}
    r = collide.penetration(sets, parts, {}, {})['cm']
    assert r['deep'] == 4 and r['nogo_frac'] == pytest.approx(0.3) and r['max_depth'] == pytest.approx(10, abs=0.3)
    att = np.zeros(10, bool)
    att[6] = True                                               # the 10 mm vertex sits at an attachment
    base = np.zeros(10, bool)
    base[5] = True                                              # the 8 mm one was already inside in the squat
    r = collide.penetration(sets, parts, {'cm': att}, {'cm': base})['cm']
    assert r['excl_attach'] == 1 and r['excl_baseline'] == 1
    assert r['nogo_frac'] == pytest.approx(1 / 8) and r['raw_nogo_frac'] == pytest.approx(0.3)
    assert r['max_depth'] == pytest.approx(6, abs=0.3)


class _Recording:
    """A stand-in mesh that records how many points each contains() call is handed."""

    def __init__(self, faces):
        self.faces = np.zeros((faces, 3), int)
        self.calls = []

    def contains(self, P):
        self.calls.append(len(P))
        return P[:, 0] > 0


def test_contains_hands_over_slices_that_fit_the_budget():
    P = np.random.default_rng(3).normal(size=(1000, 3))
    m = _Recording(faces=120)
    got = collide.contains(m, P, pairs=12_000)                  # 12,000 pairs / (2 rays x 120 faces) = 50 points
    assert m.calls == [50] * 20 and np.array_equal(got, P[:, 0] > 0)
    m = _Recording(faces=120)
    assert np.array_equal(collide.contains(m, P, pairs=None), P[:, 0] > 0) and m.calls == [1000]
    m = _Recording(faces=120)
    collide.contains(m, P[:7], pairs=10)                        # a budget under one point's share: one at a time
    assert m.calls == [1] * 7
    m = _Recording(faces=7128)                                  # the squat's femur: the default budget
    collide.contains(m, P)
    assert max(m.calls) * 2 * 7128 <= collide.CONTAINS_PAIRS and sum(m.calls) == 1000


def test_contains_in_slices_is_contains_at_once():
    (name, m, wt), = _sphere_parts()
    P = np.random.default_rng(4).uniform(-0.06, 0.06, size=(800, 3))
    whole = m.contains(P)
    assert 0.2 < whole.mean() < 0.4                             # the sphere fills 0.30 of the box the points are drawn in
    for pairs in (collide.CONTAINS_PAIRS, 2 * len(m.faces) * 37, 1):
        assert np.array_equal(collide.contains(m, P, pairs), whole), pairs


def _deepest_squat_sample(sh):
    """The shipped squat at sample 40 as the leg judgement sees it: the curve-skinned vertices and the bone parts."""
    from row.model import curveskin as cs
    from row.spike import posing
    F = {n: sh.T[n][40] for n in sh.fn}
    F.update({k: sh.static[k] for k in ('calcn_r', 'toes_r')})
    V = cs.skin_curve_set(cs.curves_at(sh, 40, 40, 0.0), sh.cv, cs.cm_arrays(sh), sh.meta['LQ'])
    return V, collide.bone_parts(posing.pose_bones(sh, None, F))


def test_sliced_and_unsliced_depths_are_the_same_on_real_bones(shipped):
    """Every eighth vertex of the squat's deepest sample against every bone part: the depths and the parts they
    are in, with contains() fed in slices and in one call. (All the vertices in one call is the slow test.)"""
    V, parts = _deepest_squat_sample(shipped)
    d, who = collide.depth(V[::8], parts)
    d1, who1 = collide.depth(V[::8], parts, pairs=None)
    assert np.array_equal(d, d1) and np.array_equal(who, who1)
    assert (d > 0).sum() > 200 and d.max() > 0.015


@pytest.mark.slow
def test_sliced_and_unsliced_depths_are_the_same_array_on_the_squats_deepest_sample(shipped):
    """All 21,394 vertices. The unsliced call is the one that peaks at 3.3 GB, which is why this is slow."""
    V, parts = _deepest_squat_sample(shipped)
    d, who = collide.depth(V, parts)
    d1, who1 = collide.depth(V, parts, pairs=None)
    assert np.array_equal(d, d1) and np.array_equal(who, who1)


@pytest.mark.stl
def test_sign_method_matches_contains_on_real_bones(paths):
    """Cross-check on the squat's own watertight bone parts: the open-part method against contains()."""
    from row.model.squatdata import load_shipped
    sh = load_shipped(paths)
    rng = np.random.default_rng(1)
    for g in ('femur_r', 'tibia_r', 'patella_r', 'L3'):
        V, pid, F, _ = sh.bone(g)
        parts = [p for p in collide.bone_parts({g: (V, F, pid)}) if p[2]]
        assert parts, g
        for name, m, wt in parts:
            lo, hi = m.bounds
            P = rng.uniform(lo, hi, size=(1500, 3))
            dc, _ = collide.depth(P, [(name, m, wt)])
            ds, _ = collide.depth(P, [(name, m, wt)], force_sign=True)
            agree = (dc > 0) == (ds > 0)
            assert agree.mean() > 0.99, (name, agree.mean())
            both = (dc > 0) & (ds > 0)
            assert np.allclose(dc[both], ds[both], atol=1e-9)
