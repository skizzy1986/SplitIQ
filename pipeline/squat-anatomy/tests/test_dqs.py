"""core/dqs.py on its own: the conventions the web runtime's dual-quaternion skinning is written to (#757).

Quaternions here are core/dqs.py's own, (w, x, y, z)."""
import numpy as np
import pytest
from scipy.spatial.transform import Rotation as Rot

from core import dqs as core_dqs
from core.dqs import dqs


def rigid(rng):
    M = np.eye(4)
    M[:3, :3] = Rot.from_quat(rng.normal(size=4)).as_matrix()
    M[:3, 3] = rng.normal(size=3)
    return M


def apply(M, V):
    return V @ M[:3, :3].T + M[:3, 3]


def weights(rng, n, k):
    W = rng.random((n, k)) + 0.01
    return W / W.sum(1, keepdims=True)


@pytest.fixture
def rng():
    return np.random.default_rng(757)


def about_x(degrees, t=(0.0, 0.0, 0.0)):
    M = np.eye(4)
    M[:3, :3] = Rot.from_euler('x', degrees, degrees=True).as_matrix()
    M[:3, 3] = t
    return M


def blend_with_pivot(V, W, Ms, pivot):
    """dqs() with the pivot frame named instead of found: the blend a different tie rule would give."""
    D = [core_dqs.mat_to_dq(M) for M in Ms]
    QR = np.array([d[0] for d in D])
    QD = np.array([d[1] for d in D])
    sign = np.where(QR @ QR[pivot] < 0, -1.0, 1.0)
    out = []
    for v, w in zip(V, W):
        br = (w * sign) @ QR
        bd = (w * sign) @ QD
        n = np.linalg.norm(br)
        br, bd = br / n, bd / n
        u = br[1:]
        t2 = 2 * np.cross(u, v)
        conj = br * [1, -1, -1, -1]
        out.append(v + br[0] * t2 + np.cross(u, t2) + 2 * core_dqs._qmul(bd, conj)[1:])
    return np.array(out)


def test_identity_frames_leave_the_rest_pose(rng):
    V = rng.normal(size=(50, 3))
    assert np.abs(dqs(V, weights(rng, 50, 3), [np.eye(4)] * 3) - V).max() < 1e-14


def test_one_influence_is_the_matrix(rng):
    V = rng.normal(size=(40, 3))
    Ms = [rigid(rng) for _ in range(4)]
    for k, M in enumerate(Ms):
        W = np.zeros((40, 4))
        W[:, k] = 1
        assert np.abs(dqs(V, W, Ms) - apply(M, V)).max() < 1e-12


def test_equal_frames_blend_to_that_frame(rng):
    V = rng.normal(size=(40, 3))
    M = rigid(rng)
    assert np.abs(dqs(V, weights(rng, 40, 3), [M, M, M]) - apply(M, V)).max() < 1e-12


def test_left_invariance(rng):
    """Skinning in a local space and then applying a common frame equals skinning with the composed frames, so
    an influence frame can map a set's rest space straight to the scene."""
    V = rng.normal(size=(200, 3))
    W = weights(rng, 200, 5)
    Ms = [rigid(rng) for _ in range(5)]
    G = rigid(rng)
    assert np.abs(dqs(V, W, [G @ M for M in Ms]) - apply(G, dqs(V, W, Ms))).max() < 1e-12


def test_the_sign_of_a_frame_quaternion_does_not_matter(rng, monkeypatch):
    """q and -q are one rotation. The pivot rule puts every influence in the pivot's hemisphere, so negating any
    frame's dual quaternion changes nothing."""
    V = rng.normal(size=(200, 3))
    W = weights(rng, 200, 5)
    Ms = [rigid(rng) for _ in range(5)]
    want = dqs(V, W, Ms)
    real = core_dqs.mat_to_dq
    flipped = iter([1, -1, -1, 1, -1])

    def negated(M):
        qr, qd, s = real(M)
        sign = next(flipped)
        return sign * qr, sign * qd, s

    monkeypatch.setattr(core_dqs, 'mat_to_dq', negated)
    assert np.abs(dqs(V, W, Ms) - want).max() < 1e-12


def test_the_pivot_is_the_first_largest_weight():
    """0, 240 and 480 degrees about one axis: every pair of quaternions is in opposite hemispheres whatever their
    signs, so each choice of pivot gives a different blend. Equal weights take the first frame."""
    Ms = [about_x(0, (0.1, 0, 0)), about_x(240, (0, 0.2, 0)), about_x(480, (0, 0, 0.3))]
    V = np.array([[0.3, 0.4, 0.5], [-0.2, 0.6, 0.1]])
    tied = np.full((2, 3), 1 / 3)
    got = dqs(V, tied, Ms)
    assert np.abs(got - blend_with_pivot(V, tied, Ms, 0)).max() < 1e-12
    for other in (1, 2):
        assert np.abs(got - blend_with_pivot(V, tied, Ms, other)).max() > 1e-3
    # a strictly largest weight is the pivot wherever it sits
    W = np.array([[0.3, 0.4, 0.3], [0.2, 0.3, 0.5]])
    got = dqs(V, W, Ms)
    assert np.abs(got[0] - blend_with_pivot(V, W, Ms, 1)[0]).max() < 1e-12
    assert np.abs(got[1] - blend_with_pivot(V, W, Ms, 2)[1]).max() < 1e-12
    assert np.abs(got[0] - blend_with_pivot(V, W, Ms, 0)[0]).max() > 1e-3


def test_a_zero_dot_counts_as_plus_one(monkeypatch):
    """Two frames exactly 180 degrees apart: the dot is 0 and the influence keeps its sign."""
    exact = {0: np.array([1.0, 0, 0, 0]), 1: np.array([0, 1.0, 0, 0])}
    calls = iter(range(2))
    monkeypatch.setattr(core_dqs, 'mat_to_dq', lambda M: (exact[next(calls)], np.zeros(4), 1.0))
    V = np.array([[0.0, 1.0, 0.0]])
    got = dqs(V, np.array([[0.6, 0.4]]), [np.eye(4), np.eye(4)])
    # blended real part (0.6, +0.4, 0, 0): a rotation about +x by 2 atan2(0.4, 0.6)
    a = 2 * np.arctan2(0.4, 0.6)
    assert np.abs(got - [[0, np.cos(a), np.sin(a)]]).max() < 1e-12
    assert got[0, 2] > 0.5      # with -1 the turn would be the other way, z < 0
