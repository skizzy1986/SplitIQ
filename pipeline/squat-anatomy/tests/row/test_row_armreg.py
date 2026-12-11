"""row/model/armreg.py (#906): the two-way similarity fit on made-up meshes, its bounds, the one body that may be
left unaccepted, the record armpaths.json holds, and the shared-frames proof on made-up joints. The fits of the real
model meshes and the two real files' joint offsets are measured under the arm_models marker."""
import numpy as np
import pytest
from scipy.spatial.transform import Rotation as Rot

from row import inputs
from row import thresholds as th
from row.model import armreg


def _bone(n=900, seed=3):
    """A made-up bone: points on a bent, tapering shaft with a knob to one side, so that its three principal axes
    differ and it is not its own mirror image."""
    rng = np.random.default_rng(seed)
    t = rng.uniform(0.0, 1.0, n)
    a = rng.uniform(0.0, 2 * np.pi, n)
    r = 0.012 + 0.006 * t
    P = np.c_[r * np.cos(a) + 0.03 * t * t, 0.25 * t, 0.6 * r * np.sin(a)]
    knob = np.array([0.02, 0.23, 0.015]) + 0.012 * rng.normal(size=(n // 6, 3)) / 3
    return np.vstack([P, knob])


def _placed(P, scale, rotvec, shift):
    return scale * P @ Rot.from_rotvec(rotvec).as_matrix().T + np.asarray(shift)


def _fit(rms_mm=1.0, scale=1.0, reflected=False):
    return armreg.Fit(scale=scale, R=np.eye(3), t=np.zeros(3), rms_model=rms_mm / 1e3, rms_bone=rms_mm / 1e3,
                      n_model=10, n_bone=10, reflected=reflected)


def test_paired_points_give_back_the_similarity_that_made_them():
    A = _bone(60)
    R = Rot.from_rotvec([0.3, -0.7, 0.5]).as_matrix()
    s, Rf, t = armreg.similarity(A, 1.2 * A @ R.T + [0.1, -0.2, 0.3])
    assert s == pytest.approx(1.2, abs=1e-12) and np.allclose(Rf, R, atol=1e-12) and np.allclose(t, [0.1, -0.2, 0.3])
    M = np.diag([1.0, 1.0, -1.0])
    s, Rf, _ = armreg.similarity(A, 0.9 * A @ (R @ M).T, reflect=True)
    assert s == pytest.approx(0.9, abs=1e-12) and np.allclose(Rf, R @ M, atol=1e-12)
    assert np.linalg.det(armreg.similarity(A, 0.9 * A @ (R @ M).T)[1]) == pytest.approx(1.0)    # never a mirror unasked


def test_a_known_similarity_is_recovered():
    model = _bone()
    bone = _placed(model, 1.17, [0.4, 1.1, -0.6], [-0.08, 1.47, 0.18])
    f = armreg.register(model, bone)
    assert not f.reflected and f.scale == pytest.approx(1.17, abs=1e-9)
    assert np.allclose(f.apply(model), bone, atol=1e-9) and np.allclose(f.matrix()[:3, :3], f.scale * f.R)
    assert f.rms_model < 1e-9 and f.rms_bone < 1e-9 and (f.n_model, f.n_bone) == (len(model), len(bone))
    assert armreg.refusal('humerus', f) is None
    # other vertices of the same surface, as two meshes of one bone have: the scale and the place still come back
    other = _placed(_bone(seed=11), 1.17, [0.4, 1.1, -0.6], [-0.08, 1.47, 0.18])
    g = armreg.register(model, other)
    assert g.scale == pytest.approx(1.17, abs=0.02) and np.abs(g.apply(model) - bone).max() < 0.004
    assert np.array_equal(armreg.register(model, other).R, g.R)                 # nothing is sampled at random


def test_a_thin_plate_does_not_collapse():
    """The reason the fit is two-way: with a free scale, pairing only the model's points to the bone lets the model
    shrink onto a patch of it. A plate with a ridge on one face (the scapula's shape) keeps its size."""
    def plate(n, seed):
        rng = np.random.default_rng(seed)
        u, v = rng.uniform(0, 1, n), rng.uniform(0, 1, n)
        return np.c_[0.10 * u, 0.15 * v * (1 - 0.4 * u), 0.02 * u * np.exp(-((v - 0.5) / 0.1) ** 2)]
    f = armreg.register(plate(700, 5), _placed(plate(1500, 6), 1.1, [0.2, -0.3, 0.9], [0.0, 1.4, 0.1]))
    assert f.scale == pytest.approx(1.1, abs=0.03) and not f.reflected and f.rms_model < 0.003


def test_a_bone_of_the_other_side_is_seen_and_refused():
    model = _bone()
    mirrored = _placed(model * [1.0, 1.0, -1.0], 1.05, [0.1, 0.2, 0.3], [0.0, 1.0, 0.0])
    f = armreg.register(model, mirrored)
    assert f.reflected and f.rms_model < 1e-9
    assert armreg.refusal('humerus', f) == 'humerus: the best fit is a mirror image'
    with pytest.raises(armreg.RegistrationRefused, match='registration refused: humerus: the best fit is a mirror'):
        armreg.accept({'humerus': f})


def test_a_fit_outside_its_bounds_refuses():
    assert (th.ARMREG_RMS_MM, th.ARMREG_THORAX_RMS_MM, th.ARMREG_SCALE) == (5.0, 8.0, (0.90, 1.35))
    assert armreg.accept({'humerus': _fit(5.0), 'ulna': _fit(2.0, 0.90), 'clavicle': _fit(3.0, 1.35)}) == {
        'humerus': True, 'ulna': True, 'clavicle': True}
    assert armreg.refusal('humerus', _fit(5.01)) == 'humerus: the model sits 5.01 mm (trimmed RMS) from the bone, limit 5.0'
    assert armreg.refusal('thorax', _fit(5.01)) is None and 'limit 8.0' in armreg.refusal('thorax', _fit(8.12))
    assert armreg.refusal('radius', _fit(1.0, 1.36)) == 'radius: scale 1.3600 is outside 0.90 to 1.35'
    assert 'scale 0.8900' in armreg.refusal('scapula', _fit(1.0, 0.89))
    for body, f in (('humerus', _fit(5.01)), ('scapula', _fit(1.0, 0.89)), ('clavicle', _fit(1.0, reflected=True))):
        with pytest.raises(armreg.RegistrationRefused, match=f'registration refused: {body}: '):
            armreg.accept({'radius': _fit(), body: f})


def test_the_thorax_alone_may_be_recorded_as_not_accepted():
    """Scott's ruling of 2026-12-11 for PR 2 of #906: the thorax's fit is recorded outside its bound and marked not
    accepted; no bound moves, and any other body outside its bound still refuses."""
    assert th.ARMREG_UNACCEPTED == ('thorax',)
    fits = {'thorax': _fit(8.12, 1.1941), 'humerus': _fit(3.02, 1.0095)}
    accepted = armreg.accept(fits)
    assert accepted == {'thorax': False, 'humerus': True}
    assert armreg.accept({'thorax': _fit(7.9, 1.2)}) == {'thorax': True}
    assert armreg.accept({'thorax': _fit(7.0, reflected=True)}) == {'thorax': False}
    rows = armreg.record(fits, accepted)
    assert rows['thorax']['accepted'] is False and rows['humerus']['accepted'] is True
    assert set(rows['humerus']) == {'scale', 'rotation', 'shift', 'rms_model_m', 'rms_bone_m', 'n_model', 'n_bone',
                                    'reflected', 'accepted'}
    back, flags = armreg.from_record(rows)
    assert flags == accepted and back['thorax'].scale == 1.1941 and back['thorax'].rms_model == 8.12 / 1e3
    P = np.array([[0.1, 0.2, 0.3]])
    assert np.array_equal(back['humerus'].apply(P), fits['humerus'].apply(P))


def test_the_bone_targets_come_from_the_upper_stages_arrays():
    groups = np.array(['thoraxR', 'clavicle_r', 'scapula_r', 'humerus_r', 'ulna_r', 'radius_r', 'hand_r'])
    gid = np.array([0, 0, 0, 0, 1, 1, 2, 3, 4, 5, 6])
    pid = np.array([30, 40, 46, 58, 38, 38, 37, 0, 1, 2, 3])
    V = np.arange(33, dtype=float).reshape(11, 3)
    got = armreg.bones(groups, V, gid, pid)
    assert list(got) == list(armreg.BODIES) == ['thorax', 'clavicle', 'scapula', 'humerus', 'ulna', 'radius']
    assert np.array_equal(got['thorax'], V[1:4]) and np.array_equal(got['clavicle'], V[4:6])   # the skull's part left out
    assert np.array_equal(got['radius'], V[9:10])
    names = list(armreg.THORAX_PARTS.values())
    assert len(names) == 20 and sum(n.endswith('rib') for n in names) == 12 and sum('cartilage' in n for n in names) == 8
    clavicle = np.c_[np.zeros(40), np.zeros(40), np.arange(40.0)]
    assert np.allclose(armreg.sternoclavicular(clavicle), [0.0, 0.0, 7.0])              # the 15 most medial
    assert np.array_equal(armreg.right_half(np.array([[0, 0, -1.0], [0, 0, 0.0], [0, 0, 2.0]])), [[0, 0, 0.0], [0, 0, 2.0]])


def _simm(elbow=(0.0061, -0.2904, -0.0123), later=(0.0, 0.0, 0.0)):
    """Joints as core.simm.read_joints gives them: every tie one joint, but the scapula to the humerus through a
    helper segment."""
    def joint(parent, child, t=(0.0, 0.0, 0.0)):
        comp = {c: ('constant', v) for c, v in zip(('tx', 'ty', 'tz'), t)}
        comp.update(r1=('constant', 0.0), r2=('constant', 0.0), r3=('function', 'f1', 'q'))
        return dict(parent=parent, child=child, components=comp)
    return dict(joints=dict(sc=joint('thorax', 'clavicle', (0.01, 0.02, 0.03)), ac=joint('clavicle', 'scapula', (0.0, 0.02, 0.13)),
                            gh0=joint('scapula', 'helper', (-0.01, -0.03, 0.01)), gh1=joint('helper', 'humerus', later),
                            elbow=joint('humerus', 'ulna', elbow), ru=joint('ulna', 'radius', (0.0, -0.01, 0.02))))


def _osim(elbow=(0.0061, -0.2904, -0.0123), constraint=True):
    def joint(parent, child, t):
        return dict(type='CustomJoint', parent=dict(body=parent, translation=list(t), orientation=[0.0, 0.0, 0.0]),
                    child=dict(body=child, translation=[0.0, 0.0, 0.0], orientation=[0.0, 0.0, 0.0]))
    return dict(joints=dict(sc=joint('thorax', 'clavicle', (0.01, 0.02, 0.03)), gh=joint('scapula', 'humerus', (-0.01, -0.03, 0.01)),
                            elbow=joint('humerus', 'ulna', elbow), ru=joint('ulna', 'radius', (0.0, -0.01, 0.02)),
                            ground=dict(type='WeldJoint', parent=None, child=dict(body='thorax', translation=[0, 0, 0],
                                                                                 orientation=[0, 0, 0]))),
                constraints=dict(AC=dict(type='PointConstraint', enforced=True, bodies=['clavicle', 'scapula'],
                                         locations=[[0.001, 0.02, 0.13], [0.0, 0.0, 0.0]])) if constraint else {})


def test_the_two_models_share_their_frames_where_their_joint_offsets_agree():
    rows = armreg.shared(_simm(), _osim())
    assert [(r['parent'], r['child']) for r in rows] == list(armreg.TIES)
    assert [r['holzbaur_joints'] for r in rows] == [['sc'], ['ac'], ['gh0', 'gh1'], ['elbow'], ['ru']]
    assert [r['seth_joint'] for r in rows] == ['sc', 'AC', 'gh', 'elbow', 'ru']
    assert all(r['difference'] == 0.0 for r in rows if r['child'] != 'scapula')
    # the tie the second model makes with a point constraint has no offset to compare: recorded, not held to the limit
    ac = rows[1]
    assert ac['seth'] is None and ac['difference'] is None and ac['points_apart'] == pytest.approx(0.001, abs=1e-12)
    assert armreg.shared(_simm(elbow=(0.0061, -0.2904, -0.0123 + 9e-6)), _osim())[3]['difference'] == pytest.approx(9e-6)
    assert th.SHARED_FRAME_M == 1e-5


def test_frames_that_differ_or_cannot_be_compared_refuse():
    with pytest.raises(armreg.RegistrationRefused, match='ulna in humerus differs by 2.00e-05 m between the two models'):
        armreg.shared(_simm(elbow=(0.0061, -0.2904, -0.0123 + 2e-5)), _osim())
    with pytest.raises(armreg.RegistrationRefused, match='joint gh1 between scapula and humerus moves its origin'):
        armreg.shared(_simm(later=(0.0, 0.001, 0.0)), _osim())
    with pytest.raises(armreg.RegistrationRefused, match='nothing ties scapula to clavicle in the OpenSim model'):
        armreg.shared(_simm(), _osim(constraint=False))
    sliding = _simm()
    sliding['joints']['elbow']['components']['ty'] = ('function', 'f2', 'q')
    with pytest.raises(armreg.RegistrationRefused, match='joint elbow between humerus and ulna moves its origin'):
        armreg.shared(sliding, _osim())
    cut = _simm()
    del cut['joints']['ru']
    with pytest.raises(armreg.RegistrationRefused, match='no chain of joints from ulna to radius'):
        armreg.shared(cut, _osim())
    offset = _osim()
    offset['joints']['elbow']['child']['translation'] = [0.0, 0.001, 0.0]
    with pytest.raises(armreg.RegistrationRefused, match='joint elbow is offset on ulna'):
        armreg.shared(_simm(), offset)


# ---------------------------------------------------------------- the real files

@pytest.fixture(scope='module')
def real(need_armmodels, upper_cache):
    """The six fits of Seth's meshes on the bones of the committed upper.npz, and the two models as read."""
    from core import simm
    from row.model import osim
    files = need_armmodels()
    seth = osim.read(files['seth'][inputs.SETH_OSIM])
    meshes = {b: osim.read_mesh(files['seth'][f'{b}.vtp'])[0] for b in inputs.SETH_BONES}
    z = upper_cache
    fits = armreg.register_all(meshes, armreg.bones(z['bone_groups'], z['bone_V'], z['bone_gid'], z['bone_pid']), seth)
    jnt = simm.read_joints(files['holzbaur'][inputs.HOLZBAUR_JNT].read_bytes().decode('ascii'))
    return fits, jnt, seth


@pytest.mark.arm_models
def test_the_five_arm_bones_fit_inside_their_bounds_and_the_thorax_is_left_unaccepted(real):
    """Measured 2026-12-11: scale, model-to-bone trimmed RMS (mm) and the vertex counts per body. The thorax (the
    model's right half on the ribs and their cartilages, started from the sternoclavicular joint) sits 0.12 mm outside
    its bound and is recorded as not accepted."""
    fits = real[0]
    got = {b: (round(f.scale, 4), round(f.rms_model * 1e3, 2), f.n_model, f.n_bone) for b, f in fits.items()}
    assert got == {'thorax': (1.1941, 8.12, 1368, 8206), 'clavicle': (1.2894, 3.0, 203, 533),
                   'scapula': (1.087, 3.58, 770, 1904), 'humerus': (1.0095, 3.02, 309, 1706),
                   'ulna': (1.0235, 2.35, 212, 747), 'radius': (1.0236, 2.82, 211, 742)}
    assert not any(f.reflected for f in fits.values())
    assert armreg.accept(fits) == {'thorax': False, 'clavicle': True, 'scapula': True, 'humerus': True, 'ulna': True,
                                   'radius': True}


@pytest.mark.arm_models
def test_the_two_real_models_share_four_joint_offsets_and_the_fifth_has_none_to_compare(real):
    """Four ties agree within 1e-5 m. Seth ties the clavicle to the scapula with a point constraint, so that tie has
    no joint offset to compare: under Holzbaur's offset its two points sit 1.37 mm apart (recorded; Scott, 2026-12-11,
    looked at again in PR 4)."""
    rows = armreg.shared(real[1], real[2])
    by = {(r['parent'], r['child']): r for r in rows}
    assert [round(by[t]['difference'] * 1e6, 2) for t in armreg.TIES if t != ('clavicle', 'scapula')] == [0.57, 3.46, 1.17, 0.0]
    ac = by[('clavicle', 'scapula')]
    assert (ac['seth'], ac['difference'], ac['seth_joint']) == (None, None, 'AC')
    assert round(ac['points_apart'] * 1e3, 2) == 1.37
