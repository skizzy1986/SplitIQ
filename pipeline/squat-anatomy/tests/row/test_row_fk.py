"""Q1: the joint model recovers a known chain exactly and regenerates the squat's 41 frames (spec §3)."""
from dataclasses import replace

import numpy as np
import pytest
from scipy.spatial.transform import Rotation as Rot

from row.model import fk
from row.model.squatdata import load_shipped
from squat.context import Context


@pytest.fixture(scope='module')
def sh(paths):
    return load_shipped(paths)


@pytest.fixture(scope='module')
def fitted(sh, paths):
    foot = fk.foot_axis(sh, Context(paths).readouts.fax)
    return fk.fit(sh.frames3, sh.meta['readout'], sh.static, sh.fn, foot), foot


def _frames(regen, fn):
    out = np.zeros((len(regen), len(fn), 7))
    for i, r in enumerate(regen):
        for j, n in enumerate(fn):
            out[i, j, :3] = r[n][:3, 3]
            out[i, j, 3:] = Rot.from_matrix(r[n][:3, :3]).as_quat()
    return out


def test_synthetic_chain_is_recovered(sh, fitted):
    (model, coords, _), foot = fitted
    quad = np.array([[-0.06, 1e-5, -2e-7], [0.93, -2e-5, 1e-7], [0.085, 3e-6, -1e-8]])
    known = replace(model, hip_quad=quad, hip_range=(-1e9, 1e9))
    frames = _frames([fk.fk(known, coords.q(i)) for i in range(41)], sh.fn)
    readout = [dict(knee=float(k)) for k in coords.knee]
    got, gc, _ = fk.fit(frames, readout, sh.static, sh.fn, foot)
    assert np.abs(got.hip_quad - quad).max() < 1e-9
    assert np.abs(got.ank_axis - model.ank_axis).max() < 1e-9
    assert np.abs(got.knee_t.y - model.knee_t(coords.knee[fk.EVEN])).max() < 1e-9
    assert np.abs(got.knee_r.y - model.knee_r(coords.knee[fk.EVEN])).max() < 1e-9
    assert np.abs(got.lum_f - model.lum_f).max() < 1e-9
    assert np.abs(gc.ankle - coords.ankle).max() < 1e-9


def test_fit_is_deterministic(sh, fitted):
    _, foot = fitted
    a, _, _ = fk.fit(sh.frames3, sh.meta['readout'], sh.static, sh.fn, foot)
    b, _, _ = fk.fit(sh.frames3, sh.meta['readout'], sh.static, sh.fn, foot)
    for k, v in fk.to_npz(a).items():
        assert np.array_equal(v, fk.to_npz(b)[k]), k


def test_lumbar_split(fitted):
    (model, _, _), _ = fitted
    assert np.allclose(model.lum_f, [0.30, 0.25, 0.20, 0.15, 0.10], atol=1e-3)


def test_regenerated_frames_within_threshold(sh, fitted):
    (model, coords, T), _ = fitted
    bones = {}
    for g, bm in sh.meta['bones'].items():
        f = bm['frame'].lstrip('@')
        bones[f] = np.vstack([bones[f], sh.bone(g)[0]]) if f in bones else sh.bone(g)[0]
    rows, _ = fk.validate(model, coords, T, sh.static, bones)
    assert set(rows) == set(fk.OUT)
    for name, r in rows.items():
        assert max(r['pos_max_even'], r['pos_max_odd']) <= 1.0, name
        assert max(r['rot_max_even'], r['rot_max_odd']) <= 0.5, name


def test_heel_lift_raises_the_heel(sh, fitted):
    (model, coords, _), _ = fitted
    q = coords.q(0)
    flat = fk.fk(model, q)
    up = fk.fk(model, {**q, 'heel_lift': 10.0})
    # with the leg fixed, + ρ swings the toes down about the MTP axis: in the toes' own frame the heel rises
    heel = sh.bone('calcn_r')[0].mean(0)
    h_flat = np.linalg.inv(flat['toes_r']) @ np.r_[flat['calcn_r'][:3, :3] @ heel + flat['calcn_r'][:3, 3], 1]
    h_up = np.linalg.inv(up['toes_r']) @ np.r_[up['calcn_r'][:3, :3] @ heel + up['calcn_r'][:3, 3], 1]
    assert h_up[1] > h_flat[1]


def test_the_subtalar_freedom_is_zero_in_the_squat_and_turns_only_the_foot(sh, fitted):
    """Spec-759 errata rows 25 and 26. The squat never uses the subtalar freedom: at each of its 41 samples the frames
    with it absent and at zero are the same bytes, so the squat's frames (and the gate, which reads the shipped
    frames) cannot move. Set, it turns the calcaneus and the toes about the foot's heel-to-toe axis through the talus
    origin and moves nothing else; + is inversion, the right foot's dorsum turning toward +z."""
    (model, coords, _), foot = fitted
    assert np.allclose(model.fax_c, np.linalg.inv(sh.static['calcn_r'])[:3, :3] @ foot['fax'], atol=1e-15)
    for i in range(41):
        q = coords.q(i)
        a, b = fk.fk(model, q), fk.fk(model, {**q, 'subtalar': 0.0})
        assert all(np.array_equal(a[n], b[n]) for n in fk.OUT), i
    q = coords.q(0)
    F0, F = fk.fk(model, q), fk.fk(model, {**q, 'subtalar': 20.0})
    assert all(np.array_equal(F0[n], F[n]) for n in fk.OUT if n not in ('calcn_r', 'toes_r'))
    M = F['calcn_r'] @ np.linalg.inv(F0['calcn_r'])
    assert np.allclose(F['toes_r'], M @ F0['toes_r'], atol=1e-12)
    rv = Rot.from_matrix(M[:3, :3]).as_rotvec()
    axis = F0['calcn_r'][:3, :3] @ model.fax_c
    assert np.degrees(np.linalg.norm(rv)) == pytest.approx(20.0, abs=1e-9)
    assert np.allclose(rv / np.linalg.norm(rv), axis / np.linalg.norm(axis), atol=1e-9)
    tal = np.r_[F0['talus_r'][:3, 3], 1.0]
    assert np.allclose(M @ tal, tal, atol=1e-12)                                # the talus origin is on the axis
    up = np.linalg.inv(sh.static['calcn_r'])[:3, :3] @ [0.0, 1.0, 0.0]
    assert (F['calcn_r'][:3, :3] @ up)[2] > (F0['calcn_r'][:3, :3] @ up)[2]     # inversion: the dorsum toward +z


def test_the_two_row_only_leg_parameters_are_zero_in_the_squat_and_change_none_of_its_frames(fitted):
    """Stroke v2 (spec-759-stroke-v2 §2.1, V5). The fit never sets the ankle hinge's yaw or the tibial rotation, and
    at zero neither is applied: at each of the squat's 41 samples every frame below the femur, where the two act
    (the shank, the patella, the talus and the foot riding it), is the same bytes as the chain written here by hand
    without them. The trunk and the femur are computed before either is read."""
    (model, coords, _), _ = fitted
    assert (model.ank_yaw, model.tib_rot) == (0.0, 0.0)
    for i in range(41):
        q = coords.q(i)
        F = fk.fk(model, q)
        th, al = q['knee'], q['ankle']
        tib = F['femur_r'] @ fk._rt(fk.rm(model.knee_r(th)) @ model.knee_R0, model.knee_t(th))
        pat = F['femur_r'] @ fk._rt(fk.rm(model.pat_r(th)) @ model.pat_R0, model.pat_t(th))
        tal = tib @ fk._rt(model.ank_R0 @ fk.rm(model.ank_axis * np.radians(al)),
                           model.talus_t(al if model.talus_by == 'ankle' else th))
        cal = tal @ fk._rt(fk.rm(model.sub_r(al)) @ model.sub_R0, model.sub_t(al))
        hand = dict(tibia_r=tib, patella_r=pat, talus_r=tal, calcn_r=cal,
                    toes_r=cal @ fk.hinge(model, q.get('heel_lift', 0.0)) @ model.M0)
        assert set(fk.OUT) - set(hand) == {'femur_r', 'pelvis_rest', 'thorax', *fk.LUMBAR}
        assert [n for n in hand if not np.array_equal(F[n], hand[n])] == [], i


def _hinge_axis(model, q, alpha):
    """The ankle hinge's unit axis in the tibia frame, read off the frames: from hinge angle 0 to ``alpha`` the
    talus turns against the tibia by ``alpha`` about it."""
    F0, F = fk.fk(model, {**q, 'ankle': 0.0}), fk.fk(model, {**q, 'ankle': alpha})
    R = (F['tibia_r'][:3, :3].T @ F['talus_r'][:3, :3]) @ (F0['tibia_r'][:3, :3].T @ F0['talus_r'][:3, :3]).T
    return Rot.from_matrix(R).as_rotvec() / np.radians(alpha)


def test_the_ankle_hinges_yaw_turns_its_axis_about_the_tibias_long_axis(fitted):
    """Stroke v2 §2.1: with ank_yaw = 20 the hinge's axis, seen from the tibia, is today's turned 20° about the tibia
    frame's y, its lateral end brought forward (probe p1: [-0.2185, -0.164, 0.9619], today [-0.5343, -0.164, 0.8292]).
    At hinge angle 0 the talus is where it was; at a bent ankle only the talus, calcaneus and toes move."""
    (model, coords, _), _ = fitted
    yawed = replace(model, ank_yaw=20.0)
    q = coords.q(0)
    a0, a20 = _hinge_axis(model, q, 10.0), _hinge_axis(yawed, q, 10.0)
    assert np.allclose(a0, [-0.5343, -0.164, 0.8292], atol=1e-4) and np.allclose(a20, [-0.2185, -0.164, 0.9619], atol=1e-4)
    assert np.allclose(a20, Rot.from_rotvec([0.0, np.radians(20.0), 0.0]).as_matrix() @ a0, atol=1e-12)
    F0, F = fk.fk(model, {**q, 'ankle': 0.0}), fk.fk(yawed, {**q, 'ankle': 0.0})
    assert all(np.array_equal(F0[n], F[n]) for n in fk.OUT)
    F0, F = fk.fk(model, {**q, 'ankle': -30.0}), fk.fk(yawed, {**q, 'ankle': -30.0})
    moved = {n for n in fk.OUT if not np.array_equal(F0[n], F[n])}
    assert moved == {'talus_r', 'calcn_r', 'toes_r'}
    assert all(np.abs(F0[n] - F[n]).max() > 1e-3 for n in moved)


def test_the_tibial_rotation_turns_the_shank_and_foot_on_the_femur_externally(fitted):
    """Stroke v2 §2.1: with tib_rot = 3 the tibia is today's turned 3° about the tibia-local line from its origin to
    the talus origin at hinge angle 0 (probe p1: [-0.0155, -0.9999, -0.0036]), through its origin; the talus,
    calcaneus and toes ride it (M = T R T⁻¹); the femur and the patella do not move; and the shank's anterior axis
    turns toward lateral (+z for the right leg): the turn is external."""
    (model, coords, _), _ = fitted
    turned = replace(model, tib_rot=3.0)
    a = model.talus_t(0.0) / np.linalg.norm(model.talus_t(0.0))
    assert np.allclose(a, [-0.0155, -0.9999, -0.0036], atol=1e-4)
    R = fk._rt(Rot.from_rotvec(a * np.radians(3.0)).as_matrix(), np.zeros(3))
    for i in (0, 20, 40):
        q = {**coords.q(i), 'subtalar': -10.0, 'heel_lift': 5.0}
        F0, F = fk.fk(model, q), fk.fk(turned, q)
        assert np.allclose(F['tibia_r'], F0['tibia_r'] @ R, rtol=0, atol=1e-12), i
        M = F0['tibia_r'] @ R @ np.linalg.inv(F0['tibia_r'])
        for n in ('talus_r', 'calcn_r', 'toes_r'):
            assert np.allclose(F[n], M @ F0[n], rtol=0, atol=1e-12), (i, n)
        assert all(np.array_equal(F0[n], F[n]) for n in fk.OUT if n not in ('tibia_r', 'talus_r', 'calcn_r', 'toes_r'))
        x = F0['tibia_r'][:3, :3].T @ F['tibia_r'][:3, 0]                       # the turned anterior axis, seen from
        assert x[2] == pytest.approx(np.sin(np.radians(3.0)), abs=2e-4), i     # the shank as it was: toward +z


def test_the_saved_parameters_are_the_fits_with_or_without_the_row_only_ones(fitted):
    (model, _, _), _ = fitted
    a, b = fk.to_npz(model), fk.to_npz(replace(model, ank_yaw=20.0, tib_rot=3.0))
    assert a.keys() == b.keys() and all(np.array_equal(a[k], b[k]) for k in a)


def _foot_in_the_shank(sh, model, q, alpha):
    """The foot's three frame origins and its bone vertices, seen from the tibia, at hinge angle alpha."""
    F = fk.fk(model, {**q, 'ankle': alpha})
    back = np.linalg.inv(F['tibia_r'])
    pts = [F[n][:3, 3][None] for n in ('talus_r', 'calcn_r', 'toes_r')]
    pts += [sh.bone(n)[0] @ F[n][:3, :3].T + F[n][:3, 3] for n in ('calcn_r', 'toes_r')]
    return np.vstack(pts) @ back[:3, :3].T + back[:3, 3]


def test_the_foot_is_continuous_down_to_fifty_degrees_of_plantarflexion(sh, fitted):
    """The rowing finish takes the ankle 48° past anything in the squat (#759, D9). From inside the squat's range
    down to the modelled limit, in steps of 0.5°, no step of any foot point leaves the mean of its two
    neighbouring steps by 0.1 mm: a hinge turning smoothly gives a fiftieth of a millimetre, a jump in an offset
    would show whole."""
    from row.model import pathmodel, stroke
    (model, coords, _), _ = fitted
    # the hinge angle is 0 standing, where the readout says 5° of dorsiflexion: the limit of -50 is hinge angle -55
    assert sh.meta['readout'][0]['ankle'] - coords.ankle[0] == pytest.approx(5.0, abs=1e-9) and abs(coords.ankle[0]) < 1e-9
    alphas = np.arange(2.0, stroke.ANKLE_MIN_DEG - 5.25, -0.5)
    assert alphas[4] == 0.0 and alphas[-1] == stroke.ANKLE_MIN_DEG - 5.0 == -55.0
    X = np.array([_foot_in_the_shank(sh, model, coords.q(0), a) for a in alphas])
    J = pathmodel.departure(X)
    assert J.max() < 0.1, (J.max(), alphas[int(np.argmax(J))])
    assert np.linalg.norm(X[-1] - X[4], axis=1).max() > 0.1                     # and the foot does turn: 10 cm at the toes


def test_below_the_squats_range_the_talus_offset_and_the_subtalar_block_hold_their_standing_values(sh, fitted):
    (model, coords, _), _ = fitted
    # each offset is a spline in the hinge angle whose lowest knot is the squat's standing sample
    assert model.talus_by == 'ankle'
    assert all(abs(s.x[0] - coords.ankle[0]) < 1e-9 for s in (model.talus_t, model.sub_t, model.sub_r))
    q = coords.q(0)
    F0 = fk.fk(model, q)
    for alpha in (-0.5, -5.0, -30.0, -55.0):
        for s in (model.talus_t, model.sub_t, model.sub_r):
            assert np.array_equal(s(alpha), s(s.x[0]))
        F = fk.fk(model, {**q, 'ankle': alpha})
        assert np.allclose(np.linalg.inv(F['talus_r']) @ F['calcn_r'], np.linalg.inv(F0['talus_r']) @ F0['calcn_r'], atol=1e-12)
        # the talus origin stays where it stands in the shank; only the hinge turns
        assert np.allclose(F['talus_r'][:3, 3], F0['talus_r'][:3, 3], atol=1e-12)
        assert fk.ang(F0['talus_r'][:3, :3].T @ F['talus_r'][:3, :3]) == pytest.approx(-alpha, abs=1e-9)


def test_extrapolation_lists_out_of_range(fitted):
    (model, coords, _), _ = fitted
    q = coords.q(0)
    rows = fk.extrapolation(model, {**q, 'hip': np.array([140.0, 0, 0]), 'lumbar': -10.0})
    names = {r['coord'] for r in rows}
    assert {'hip', 'lumbar'} <= names
    hip = next(r for r in rows if r['coord'] == 'hip')
    assert hip['beyond'] > 0 and 'hip centre (linear vs quadratic)' in hip['unc']
