"""row/model/register.py: the per-bone similarity between the OpenSim model's bodies and the squat's bones."""
import numpy as np
import pytest
from scipy.spatial.transform import Rotation as Rot

from row.model import osim, register
from row.model.squatdata import load_shipped


def test_umeyama_recovers_a_similarity():
    rng = np.random.default_rng(3)
    A = rng.normal(0, 0.1, (12, 3))
    R = Rot.from_rotvec([0.2, -0.4, 0.1]).as_matrix()
    s, Rm, t = register.umeyama(A, 1.07 * A @ R.T + [0.01, -0.3, 0.02])
    assert abs(s - 1.07) < 1e-12 and np.allclose(Rm, R, atol=1e-12) and np.allclose(t, [0.01, -0.3, 0.02], atol=1e-12)
    # a mirrored cloud still gets a rotation, never a reflection
    s, Rm, t = register.umeyama(A, A * [1, 1, -1])
    assert abs(np.linalg.det(Rm) - 1) < 1e-12


def test_every_curve_is_accounted_for():
    assert not set(register.MUSCLE) & set(register.FOLLOWS)
    assert set(register.MUSCLE) | set(register.FOLLOWS) | {42, *range(47, 54)} == set(range(54))
    assert [register.MUSCLE[c] for c in (21, 22, 23, 24)] == [register.ADDMAG] * 4


def _toy(points):
    return dict(offsets={'mtp_r': {'calcn_r_offset': dict(parent='calcn_r', translation=[0.2, 0.0, 0.0])}},
                muscles={'m_r': dict(points=points, wraps=[])})


def test_toe_points_fold_into_the_calcaneus():
    pts = [dict(name='a', type='PathPoint', body='tibia_r', location=[0.0, -0.3, 0.0]),
           dict(name='b', type='PathPoint', body='toes_r', location=[0.01, 0.0, 0.0])]
    got = register.path_points(_toy(pts), 'm_r')
    assert [b for b, _ in got] == ['tibia_r', 'calcn_r'] and np.allclose(got[1][1], [0.21, 0.0, 0.0])
    pts[0]['type'] = 'MovingPathPoint'
    with pytest.raises(ValueError, match='not a fixed path point'):
        register.path_points(_toy(pts), 'm_r')


def test_pairing_keeps_path_order_and_stays_on_one_body():
    eye = (1.0, np.eye(3), np.zeros(3))
    reg = {'femur_r': eye, 'tibia_r': eye}
    a = lambda *v: np.array(v, float)
    knots = [('femur_r', a(0, 0, 0)), ('femur_r', a(0, -0.2, 0)), ('tibia_r', a(0, -0.5, 0)), ('thorax', a(0, 1, 0))]
    op = [('femur_r', a(0, -0.19, 0)), ('tibia_r', a(0.001, -0.5, 0))]
    cost, pairs = register._pair(knots, op, reg)
    assert pairs == [(1, 0), (2, 1)] and abs(cost - (0.01 + 0.001 + 2 * register.UNPAIRED_M)) < 1e-12
    # the same points in the other order cannot both pair: order along the path is kept
    cost, pairs = register._pair(knots, op[::-1], reg)
    assert len(pairs) == 1
    # a body that is not registered yet pairs at no cost
    cost, pairs = register._pair(knots, op, {})
    assert pairs == [(0, 0), (2, 1)] and abs(cost - 2 * register.UNPAIRED_M) < 1e-12


@pytest.fixture(scope='module')
def fitted(paths, need_model):
    om = osim.read(need_model())
    sh = load_shipped(paths)
    return sh, om, register.fit(sh, om)


@pytest.mark.osim_model
def test_the_five_bodies_register_as_research_found(fitted):
    sh, om, reg = fitted
    assert set(reg.bones) == {'pelvis', 'femur_r', 'patella_r', 'tibia_r', 'calcn_r'}
    scale = {b: round(float(s), 4) for b, (s, R, t) in reg.bones.items()}
    assert scale == dict(pelvis=1.0875, femur_r=1.0458, patella_r=0.8714, tibia_r=1.1051, calcn_r=1.0078)
    assert all(abs(np.linalg.det(R) - 1) < 1e-12 for s, R, t in reg.bones.values())
    # pairs, RMS and largest residual (mm) per body: research C's table for LaiUhlrich2022
    rows = {b: (n, round(rms, 2), round(worst, 2)) for b, (n, rms, worst) in register.residuals(reg, sh, om).items()}
    assert rows == dict(pelvis=(27, 2.42, 11.79), femur_r=(35, 2.87, 12.06), patella_r=(9, 0.29, 0.51),
                        tibia_r=(31, 2.7, 14.74), calcn_r=(27, 6.19, 12.05))


@pytest.mark.osim_model
def test_each_curve_follows_its_muscle(fitted):
    sh, om, reg = fitted
    assert set(reg.curves) == set(register.MUSCLE)
    assert [reg.curves[c][0] for c in (21, 22, 23, 24)] == list(register.ADDMAG)
    assert all(reg.curves[c][0] == m for c, m in register.MUSCLE.items() if isinstance(m, str))
    for ci, (muscle, pairs) in reg.curves.items():
        knots, points = [k for k, _ in pairs], [p for _, p in pairs]
        assert knots == sorted(set(knots)) and points == sorted(set(points)), ci        # one to one, in path order
        assert max(knots) <= sh.cv[ci]['K'] and max(points) < len(om['muscles'][muscle]['points'])
    # iliacus wraps between its second and third path points: both are paired, so the range maps onto knots
    assert dict((p, k) for k, p in reg.curves[10][1])[1] == 1 and dict((p, k) for k, p in reg.curves[10][1])[2] == 2


@pytest.mark.osim_model
def test_registration_is_repeatable(fitted):
    sh, om, reg = fitted
    again = register.fit(sh, om)
    assert again.curves == reg.curves
    assert all(again.bones[b][0] == reg.bones[b][0] and np.array_equal(again.bones[b][1], reg.bones[b][1])
               and np.array_equal(again.bones[b][2], reg.bones[b][2]) for b in reg.bones)
