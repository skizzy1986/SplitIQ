"""row/model/orient.py: the tangent and sig rules, and the twist read from the squat. From the shipped squat
alone: the model here has knots and no cylinders, so it needs no model file and no committed cache. One test
reads the committed model, for its switch records. The arm's own rule (#906) comes last, on made-up curves."""
import dataclasses

import numpy as np
import pytest
from scipy.spatial.transform import Rotation as Rot

from core import wrap
from row import thresholds as th
from row.model import judge, orient, pathfit, pathmodel

X = np.array([1.0, 0.0, 0.0])
STATIC = frozenset(('calcn_r', 'toes_r'))       # the squat's foot does not move


@pytest.fixture(scope='module')
def sh(shipped):
    return shipped


@pytest.fixture(scope='module')
def model(sh):
    coef, lo, hi = pathfit.pelvis(sh)
    return pathmodel.assemble(sh, coef, lo, hi, pathfit.knots(sh), pathfit.bind_lengths(sh), [[]] * len(sh.cv))


@pytest.fixture(scope='module')
def refs(model, sh):
    return orient.refs(model, sh)


def _frames(model, sh, i):
    return pathmodel.frames_for(model, pathmodel.pose(pathmodel.squat(sh).T, i))


def _angle(qa, qb):
    """Angle (deg) between quaternion arrays, whatever their signs."""
    return np.degrees(2 * np.arccos(np.clip(np.abs(np.einsum('...k,...k->...', qa, qb)), 0, 1)))


def test_tangent_is_numpy_gradient():
    rng = np.random.default_rng(5)
    P = np.cumsum(rng.normal(0, 0.01, (4, 9, 3)), axis=1)
    t = orient.tangent(P)
    g = np.gradient(P, axis=1)
    assert np.allclose(t, g / np.linalg.norm(g, axis=-1, keepdims=True), atol=0) and np.allclose(np.linalg.norm(t, axis=-1), 1)
    # central differences inside, one-sided at the two ends
    assert np.allclose(np.cross(t[:, 0], P[:, 1] - P[:, 0]), 0, atol=1e-15)
    assert np.allclose(np.cross(t[:, 4], P[:, 5] - P[:, 3]), 0, atol=1e-15)
    assert np.allclose(np.cross(t[:, -1], P[:, -1] - P[:, -2]), 0, atol=1e-15)


def test_least_turn_has_no_twist():
    rng = np.random.default_rng(6)
    a = rng.normal(size=(50, 3))
    b = rng.normal(size=(50, 3))
    a, b = a / np.linalg.norm(a, axis=1, keepdims=True), b / np.linalg.norm(b, axis=1, keepdims=True)
    M = orient.least_turn(a, b)
    assert np.allclose(np.einsum('iab,ib->ia', M, a), b, atol=1e-12)
    rv = Rot.from_matrix(M).as_rotvec()
    assert np.abs(np.einsum('ij,ij->i', rv, a)).max() < 1e-12 and np.abs(np.einsum('ij,ij->i', rv, b)).max() < 1e-12
    assert np.allclose(np.linalg.norm(rv, axis=1), np.arccos(np.einsum('ij,ij->i', a, b)), atol=1e-12)
    assert np.array_equal(orient.least_turn(a[:3], a[:3]), np.tile(np.eye(3), (3, 1, 1)))      # parallel: no turn


def test_least_turn_of_opposite_vectors_is_the_identity():
    """Its docstring says so: a x b is zero and names no axis, so this result does not take a onto b."""
    a = np.array([[1.0, 0.0, 0.0], [0.6, 0.0, 0.8]])
    assert np.array_equal(orient.least_turn(a, -a), np.tile(np.eye(3), (2, 1, 1)))


def test_continuous_leaves_no_negative_dot():
    rng = np.random.default_rng(7)
    i, j = np.meshgrid(np.arange(12), np.arange(17), indexing='ij')
    rv = np.stack([0.9 * np.sin(0.35 * i + 0.2 * j), 0.25 * i - 1.4, 0.3 * j - 2.0], -1)   # smooth, up to 3 rad
    Q = Rot.from_rotvec(rv.reshape(-1, 3)).as_quat().reshape(12, 17, 4) * rng.choice([-1.0, 1.0], (12, 17, 1))
    assert (np.einsum('ijk,ijk->ij', Q[:, 1:], Q[:, :-1]) < 0).any()
    C = orient.continuous(Q)
    assert (np.einsum('ijk,ijk->ij', C[:, 1:], C[:, :-1]) > 0).all()        # along every curve
    assert (np.einsum('ijk,ijk->ij', C[1:], C[:-1]) > 0).all()              # across samples
    assert np.array_equal(np.abs(C), np.abs(Q)) and np.array_equal(C[0, 0], Q[0, 0])


def test_sig_reproduces_the_shipped_values(sh, model):
    sq = pathmodel.squat(sh)
    got = np.array([orient.sig(c.Lb, pathmodel.length(sq.P[ci])) for ci, c in enumerate(model.curves)])
    assert got.shape == (54, 41) and np.abs(got - sh.sig).max() < 0.001
    assert orient.sig(1.0, 4.0) == 0.82 and orient.sig(1.0, 1.21) == pytest.approx(1 / 1.1)   # the floor, and the rule


def test_references_are_the_unramped_shipped_frames(sh, model, refs):
    assert len(refs.Q) == 54 and refs.switch == (None,) * 54
    for ci in (0, 16, 33, 50):
        Q = pathmodel.ramp_quat(sh, ci, sh.curve(ci)[1], back=True)
        assert refs.Q[ci].shape == Q.shape and _angle(refs.Q[ci], Q).max() < 1e-5      # the same frames, signs aside
        assert (np.einsum('ijk,ijk->ij', refs.Q[ci][:, 1:], refs.Q[ci][:, :-1]) > 0).all()
        assert (np.einsum('ijk,ijk->ij', refs.Q[ci][1:], refs.Q[ci][:-1]) > 0).all()
    sq = pathmodel.squat(sh)
    assert all(np.array_equal(refs.T[f], sq.T[f]) for f in sq.T if f != 'pelvis_rest')
    assert np.array_equal(refs.T['pelvis_rest'][11], _frames(model, sh, 11)['pelvis_rest'])


def test_reference_reads_sample_i_at_squat_sample_i(sh, model, refs):
    """So the gate regenerates each squat sample from its own shipped frames. The one exception has no i to
    return: the squat never moves the toes against the calcaneus, so every sample is equally near and the first
    is read."""
    static = 0
    for i in (0, 1, 13, 22, 23, 29, 30, 37, 38, 40):
        G = _frames(model, sh, i)
        for ci, c in enumerate(model.curves):
            bones = [b for b, _ in c.knots]
            for A, B in zip(bones, bones[1:]):
                if A != B:
                    x = orient.reference(refs, ci, A, B, G, 'straight')
                    static += {A, B} == STATIC
                    assert x == (0.0 if {A, B} == STATIC else float(i)), (i, ci, A, B, x)
    assert static > 0


def test_reference_reads_sample_i_at_all_41_samples_with_the_committed_switch_records(sh, committed_model):
    """The same property as the gate meets it: the committed model with its ten switch records, every one of the
    41 samples, and each path's own shape there, so both sides of every switch are read through the switch rule.
    Every span of every curve reads its own sample; the calcaneus-to-toes spans read the first, as above."""
    refs = orient.refs(committed_model, sh)
    switching = [ci for ci, sw in enumerate(refs.switch) if sw is not None]
    assert len(switching) == 10
    shapes = {ci: [] for ci in switching}
    cases = static = 0
    for i in range(sh.ns):
        G = _frames(committed_model, sh, i)
        for ci, c in enumerate(committed_model.curves):
            shape = wrap.shape(pathmodel.points(committed_model, ci, G)[1]) if c.cylinders else 'straight'
            if ci in shapes:
                shapes[ci].append(shape)
            bones = [b for b, _ in c.knots]
            for A, B in zip(bones, bones[1:]):
                if A != B:
                    x = orient.reference(refs, ci, A, B, G, shape)
                    cases += 1
                    static += {A, B} == STATIC
                    assert x == (0.0 if {A, B} == STATIC else float(i)), (i, ci, A, B, shape, x)
    assert (cases, static) == (41 * 70, 41 * 5)
    for ci in switching:            # the shapes on each side of a switch are the ones its record names
        sw = refs.switch[ci]
        assert sorted(set(shapes[ci][:sw['after'] + 1])) == sw['before'], ci
        assert sorted(set(shapes[ci][sw['after'] + 1:])) == sw['behind'], ci


def test_a_span_across_two_joints_reads_the_knee(sh, model, refs):
    """Hip of squat sample 10, knee of sample 30: off the squat's own ratio. A pelvis-to-tibia span's own
    rotation is then nearest a squat sample far from both (the last one); the rule reads the knee's instead."""
    sq = pathmodel.squat(sh)
    F = pathmodel.pose(sq.T, 10)
    for f in ('tibia_r', 'patella_r', 'talus_r'):
        F[f] = F['femur_r'] @ np.linalg.inv(sq.T['femur_r'][30]) @ sq.T[f][30]
    G = pathmodel.frames_for(model, F)
    ci = next(ci for ci, c in enumerate(model.curves)
              if ('pelvis_rest', 'tibia_r') in zip([b for b, _ in c.knots], [b for b, _ in c.knots][1:]))
    assert orient.reference(refs, ci, 'pelvis_rest', 'tibia_r', G, 'straight') == 30.0
    own = orient.nearest(refs, 'pelvis_rest', 'tibia_r', G, np.arange(41))
    assert abs(own - 30.0) > 5 and abs(own - 10.0) > 5
    # one joint apart, a span reads its own joint
    assert orient.reference(refs, ci, 'pelvis_rest', 'femur_r', G, 'straight') == 10.0
    assert orient.reference(refs, ci, 'femur_r', 'tibia_r', G, 'straight') == 30.0


def test_nearest_refines_between_samples(sh, model, refs):
    sq = pathmodel.squat(sh)
    F = pathmodel.pose(sq.T, 20)
    step = Rot.from_matrix(sq.T['femur_r'][20, :3, :3].T @ sq.T['tibia_r'][20, :3, :3]).inv() * \
        Rot.from_matrix(sq.T['femur_r'][21, :3, :3].T @ sq.T['tibia_r'][21, :3, :3])
    F['tibia_r'] = F['tibia_r'].copy()
    F['tibia_r'][:3, :3] = F['tibia_r'][:3, :3] @ Rot.from_rotvec(step.as_rotvec() * 0.35).as_matrix()
    assert orient.nearest(refs, 'femur_r', 'tibia_r', F, np.arange(41)) == pytest.approx(20.35)
    assert orient.nearest(refs, 'femur_r', 'tibia_r', F, np.arange(0, 41, 2)) == pytest.approx(20.4, abs=0.11)


def test_a_curve_that_switches_reads_the_side_with_its_shape(sh, model, refs):
    ci = next(ci for ci, c in enumerate(model.curves)
              if ('femur_r', 'tibia_r') in zip([b for b, _ in c.knots], [b for b, _ in c.knots][1:]))
    switch = list(refs.switch)
    switch[ci] = dict(after=22, before=['wrapped+-'], behind=['straight'])      # as a wrap that is dropped after 22
    sw = dataclasses.replace(refs, switch=tuple(switch))
    past, before = _frames(model, sh, 30), _frames(model, sh, 10)
    read = lambda G, shape: orient.reference(sw, ci, 'femur_r', 'tibia_r', G, shape)
    assert read(past, 'wrapped+-') == 22.0          # still wrapped past the switch: the last wrapped sample
    assert read(before, 'straight') == 23.0         # straight before it: the first straight sample
    assert read(before, 'wrapped+-') == 10.0 and read(past, 'straight') == 30.0     # on its own side: as it is
    assert read(past, 'wrapped--') == 22.0          # a wrapped shape the squat never has: the wrapped side
    switch[ci] = dict(after=28, before=['straight', 'wrapped+-'], behind=['wrapped--'])     # as a side flip
    sw = dataclasses.replace(refs, switch=tuple(switch))
    assert read(past, 'wrapped+-') == 28.0 and read(before, 'wrapped--') == 29.0
    assert read(past, 'straight') == 28.0           # straight is found only before this switch
    assert orient.reference(sw, ci + 1, 'femur_r', 'tibia_r', past, 'wrapped+-') == 30.0    # another curve: no record


def test_orient_is_rigid_with_the_bone_on_a_bone_fixed_span(sh, model, refs):
    """A span whose two knots sit on one bone carries its frames rigidly with that bone, whatever the pose."""
    # pelvis_rest spans are left out: their knots ride the curves' own pelvis frame, which turns against the bone
    # as the hip flexes (up to 0.86 degrees), so they are rigid with that frame and not with the bone
    spans = [(ci, k) for ci, c in enumerate(model.curves) for k in range(len(c.knots) - 1)
             if c.knots[k][0] == c.knots[k + 1][0] and c.knots[k][0] != 'pelvis_rest']
    assert len(spans) > 20
    for ci, k in spans[::4]:
        c = model.curves[ci]
        bone = c.knots[k][0]
        got = []
        for i in (9, 33):
            G = _frames(model, sh, i)
            P, state = pathmodel.points(model, ci, G)
            inner = slice(k * c.nseg + 1, (k + 1) * c.nseg)
            got.append((Rot.from_quat(orient.orient(model, refs, ci, P, G, 'straight')[inner]), G[bone][:3, :3]))
        (qa, Ra), (qb, Rb) = got
        carried = Rot.from_matrix(Rb @ Ra.T) * qa
        assert (carried.inv() * qb).magnitude().max() < 1e-9, (ci, k)


def test_orient_returns_the_shipped_frame_turned_onto_the_tangent(sh, model, refs):
    """At a squat sample every span reads that sample's own shipped frames, so nothing is carried: what comes
    back is the shipped frame, turned the least way onto the tangent. Exact where a span crosses a joint; on a
    bone-fixed span the frame is sample 0's carried by the bone, which the shipped data matches to its own
    quantisation."""
    sq = pathmodel.squat(sh)
    worst_crossing = worst_fixed = 0.0
    for i in (0, 13, 28, 40):
        G = _frames(model, sh, i)
        for ci, c in enumerate(model.curves):
            P = sq.P[ci][i]
            q = orient.orient(model, refs, ci, P, G, 'straight')
            ref = Rot.from_quat(refs.Q[ci][i]).as_matrix()
            want = Rot.from_matrix(np.einsum('jab,jbc->jac', orient.least_turn(ref[:, :, 0], orient.tangent(P)), ref))
            err = np.degrees((want.inv() * Rot.from_quat(q)).magnitude())
            bones = [b for b, _ in c.knots]
            crossing = np.zeros(len(P), bool)
            for k in range(len(bones) - 1):
                if bones[k] != bones[k + 1] and {bones[k], bones[k + 1]} != STATIC:
                    crossing[k * c.nseg:(k + 1) * c.nseg + 1] = True
            worst_crossing = max(worst_crossing, err[crossing].max(initial=0.0))
            worst_fixed = max(worst_fixed, err[~crossing].max(initial=0.0))
            # x is the tangent, exactly
            assert np.abs(Rot.from_quat(q).apply(X) - orient.tangent(P)).max() < 1e-12
    assert worst_crossing < 1e-6 and worst_fixed < 0.05


# ---------------------------------------------------------------- the arm's rule (#906): made-up curves, no squat

def _turned(deg, axis, through=(0.0, 0.0, 0.0)):
    """A frame turned ``deg`` about ``axis`` through the point ``through``."""
    M = np.eye(4)
    M[:3, :3] = Rot.from_rotvec(np.radians(deg) * np.array(axis, float) / np.linalg.norm(axis)).as_matrix()
    M[:3, 3] = np.array(through) - M[:3, :3] @ np.array(through)
    return M


def test_an_arm_curves_bind_frames_follow_its_tangent_from_one_first_normal():
    """x is the tangent. The first frame's y is the direction square to it closest to rest-space +z, or to +y for a
    curve that starts within 20 degrees of the z axis. Each next frame is the one before, turned the least way onto
    its own tangent: nothing turns about a tangent on the way."""
    assert orient.ARM_NORMAL_DEG == 20.0
    s = np.linspace(0, 1, 13)[:, None]
    P = np.array([0.0, -0.3, 0.0]) * s + np.array([0.05, 0.0, 0.02]) * s ** 2 + np.array([0.0, 0.0, 0.03]) * s ** 3
    M = orient.arm_bind_frames(P)
    T = orient.tangent(P)
    assert np.abs(M[:, :, 0] - T).max() < 1e-12
    assert np.abs(np.einsum('jab,jac->jbc', M, M) - np.eye(3)).max() < 1e-12 and np.allclose(np.linalg.det(M), 1.0)
    z = np.array([0.0, 0.0, 1.0])
    want = z - (z @ T[0]) * T[0]
    assert np.allclose(M[0, :, 1], want / np.linalg.norm(want), atol=1e-12)
    for j in range(len(P) - 1):
        rv = Rot.from_matrix(M[j + 1] @ M[j].T).as_rotvec()
        assert np.linalg.norm(rv) > 1e-4 and abs(rv @ T[j]) < 1e-12 and abs(rv @ T[j + 1]) < 1e-12
    # a straight curve keeps one frame all the way
    straight = orient.arm_bind_frames(np.array([0.0, -0.3, 0.0]) * s)
    assert np.abs(straight - straight[0]).max() < 1e-12
    assert np.allclose(straight[0], np.column_stack([[0, -1, 0], [0, 0, 1], [-1, 0, 0]]), atol=1e-12)
    # one along z takes its first normal from +y; so does one 19 degrees off z, and one 21 degrees off takes +z
    along_z = orient.arm_bind_frames(np.array([0.0, 0.0, 0.3]) * s)
    assert np.allclose(along_z[0], np.column_stack([[0, 0, 1], [0, 1, 0], [-1, 0, 0]]), atol=1e-12)
    for deg, ref in ((19.0, [0.0, 1.0, 0.0]), (21.0, [0.0, 0.0, 1.0]), (159.0, [0.0, 0.0, 1.0]), (161.0, [0.0, 1.0, 0.0])):
        d = np.array([np.sin(np.radians(deg)), 0.0, np.cos(np.radians(deg))])
        want = np.array(ref) - (np.array(ref) @ d) * d
        assert np.allclose(orient.arm_bind_frames(d * s)[0][:, 1], want / np.linalg.norm(want), atol=1e-12)


def test_a_bind_pose_curve_that_doubles_back_is_refused():
    hairpin = np.array([[0.0, 0.0, 0.0], [1.0, 0.0, 0.0], [1.0, 0.01, 0.0], [0.0, 0.01, 0.0]])
    with pytest.raises(orient.TwistRefused, match=r'two neighbouring tangents of a bind-pose curve are 178\.9 deg apart '
                                                  r'\(limit 150\)'):
        orient.arm_bind_frames(hairpin)


def _arm_curve():
    """A made-up arm curve in the bind pose: straight down the arm, a knot on the humerus at its top, one on the ulna
    at the elbow and one on the ulna at its foot; four intervals a span."""
    P = np.array([0.0, -1.0, 0.0]) * np.linspace(0.1, 0.5, 9)[:, None]
    return P, orient.arm_bind_frames(P), ['humerus_r', 'ulna_r', 'ulna_r'], np.array([0.0, -0.3, 0.0])


def _posed(P, G):
    """The made-up curve at a pose: its first span the straight line between its two knots, its second rigid with
    the ulna."""
    top, elbow = judge.apply(G['humerus_r'], P[:1])[0], judge.apply(G['ulna_r'], P[4:5])[0]
    return np.vstack([top + (elbow - top) * np.linspace(0, 1, 5)[:4, None], judge.apply(G['ulna_r'], P[4:])])


def test_an_arm_curve_moved_as_one_piece_keeps_its_frames():
    P, bind, frames, _ = _arm_curve()
    G = _turned(70.0, [0.3, -0.5, 0.8], [0.2, 0.1, -0.4])
    M, worst = orient.arm_frames(bind, frames, 4, judge.apply(G, P), {'humerus_r': G, 'ulna_r': G})
    assert np.abs(M - G[:3, :3] @ bind).max() < 1e-12 and worst < 1e-4


def test_an_arm_curves_frames_are_carried_by_its_two_knot_frames_and_blended_between_them():
    """Across a joint each point's bind frame is carried by the frame of the knot before it and by that of the knot
    after, each is turned the least way onto the point's tangent, and the two are blended by the point's share of
    the span. A span between two knots of one frame is carried by that frame alone."""
    P, bind, frames, elbow = _arm_curve()
    # the elbow bends 40 degrees: the frames stay on the tangent, and the largest least turn made is the 40 degrees
    # by which the ulna's motion carries the first span's frames off it
    G = {'humerus_r': np.eye(4), 'ulna_r': _turned(40.0, [0, 0, 1], elbow)}
    X = _posed(P, G)
    M, worst = orient.arm_frames(bind, frames, 4, X, G)
    assert np.abs(M[:, :, 0] - orient.tangent(X)).max() < 1e-12 and worst == pytest.approx(40.0, abs=1e-9)
    assert np.abs(M[:4] - bind[:4]).max() < 1e-12                                  # the first span has not moved
    assert np.abs(M[5:] - G['ulna_r'][:3, :3] @ bind[5:]).max() < 1e-12            # the second rides the ulna
    assert np.abs(M[4] - _turned(20.0, [0, 0, 1])[:3, :3] @ bind[4]).max() < 1e-12     # the knot between: half the bend
    # the forearm turns 60 degrees about the curve's own line: no tangent moves, and the turn is shared out along
    # the span that crosses the joint, none at the humerus' knot and all of it at the ulna's
    G = {'humerus_r': np.eye(4), 'ulna_r': _turned(60.0, [0, -1, 0])}
    M, worst = orient.arm_frames(bind, frames, 4, _posed(P, G), G)
    assert worst < 1e-4
    for j in range(9):
        assert np.abs(M[j] - _turned(60.0 * min(j / 4, 1.0), [0, -1, 0])[:3, :3] @ bind[j]).max() < 1e-12
    # 200 degrees the one way is 160 the other: the blend takes the shorter arc
    G = {'humerus_r': np.eye(4), 'ulna_r': _turned(200.0, [0, -1, 0])}
    M, _ = orient.arm_frames(bind, frames, 4, _posed(P, G), G)
    assert np.abs(M[2] - _turned(-80.0, [0, -1, 0])[:3, :3] @ bind[2]).max() < 1e-12


def test_an_arm_frame_that_must_turn_more_than_150_degrees_is_refused():
    """Stop rule 8's first half. Only a turn that enters the blend counts: at the humerus' own knot the ulna's
    carried frame has no weight."""
    assert th.ARM_TURN_DEG == 150.0
    P, bind, frames, elbow = _arm_curve()
    G = {'humerus_r': np.eye(4), 'ulna_r': _turned(149.0, [0, 0, 1], elbow)}
    assert orient.arm_frames(bind, frames, 4, _posed(P, G), G)[1] == pytest.approx(149.0, abs=1e-9)
    G = {'humerus_r': np.eye(4), 'ulna_r': _turned(151.0, [0, 0, 1], elbow)}
    with pytest.raises(orient.TwistRefused, match=r'a frame turns 151\.0 deg onto its tangent \(limit 150\)'):
        orient.arm_frames(bind, frames, 4, _posed(P, G), G)
    # one span that goes half way round a circle, from a knot on the humerus to one on the ulna, the ulna turned
    # with the curve's far end. At the humerus' knot the ulna's carried frame is 157.5 degrees off the tangent and has
    # no weight, and the humerus' is as far off at the ulna's knot: neither counts. The largest that does is 146.25.
    heading = np.radians(22.5 * np.arange(9))
    arc = 0.1 * np.column_stack([1 - np.cos(heading), -np.sin(heading), np.zeros(9)]) @ _turned(-11.25, [0, 0, 1])[:3, :3].T
    G = {'humerus_r': np.eye(4), 'ulna_r': _turned(157.5, [0, 0, 1])}
    off = np.degrees(np.arccos(np.clip(orient.tangent(arc) @ [0.0, -1.0, 0.0], -1, 1)))
    assert off[0] == pytest.approx(0.0, abs=1e-4) and off[8] == pytest.approx(157.5) and off[7] == pytest.approx(146.25)
    assert orient.arm_frames(bind, ['humerus_r', 'ulna_r'], 8, arc, G)[1] == pytest.approx(146.25, abs=1e-9)


def test_the_closing_pair_is_checked_apart_and_the_largest_turn_is_read_round_the_cycle():
    """continuous() makes neighbouring samples agree in sign; the last sample and the first are neighbours too, and
    the runtime lerps across them as across any pair."""
    def q(deg):
        return Rot.from_rotvec([0.0, 0.0, np.radians(deg)]).as_quat()
    Q = np.array([[q(0.0), q(0.0)], [q(10.0), q(30.0)], [q(15.0), q(20.0)]])           # three samples of two points
    assert orient.largest_turn(Q) == pytest.approx(30.0) and orient.closing(Q) == pytest.approx(np.cos(np.radians(10.0)))
    flipped = Q.copy()
    flipped[2, 1] *= -1
    assert orient.closing(flipped) == pytest.approx(-np.cos(np.radians(10.0))) and orient.largest_turn(flipped) == pytest.approx(30.0)
    assert orient.closing(orient.continuous(flipped)) > 0
    # a frame that makes one whole turn round the cycle: every neighbouring pair agrees, the closing pair cannot
    spin = orient.continuous(np.array([[q(30.0 * k)] for k in range(12)]))
    assert np.einsum('sjk,sjk->sj', spin[1:], spin[:-1]).min() > 0
    assert orient.closing(spin) == pytest.approx(-np.cos(np.radians(15.0))) and orient.largest_turn(spin) == pytest.approx(30.0)
