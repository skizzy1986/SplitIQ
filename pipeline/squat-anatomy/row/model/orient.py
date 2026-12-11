"""The orientation and cross-section scale of generated curve points (#759).

Two rules were recovered exactly from the shipped squat: the x axis of a point's frame is the unit tangent that
np.gradient gives along the curve, and sig = max(0.82, sqrt(Lb / L)) on the curve's length. The twist about the
tangent could not be reduced to a formula where a span crosses a joint, so it is read from the squat: each span
takes the shipped frames at the squat sample whose joint position is nearest the pose's, carries them to the pose
by its two knot bones, and turns them the least way onto the new tangent.

The runtime lerps raw quaternions along a curve and across samples with no sign check, so what is written must
be sign-continuous both ways (continuous).

The arm's curves (#906) have no shipped frames to read. Their rule is the file's last section: it leaves every
function the legs use as it was.
"""
from dataclasses import dataclass

import numpy as np
from scipy.spatial.transform import Rotation as Rot

from row.model import pathmodel
from row.model.squatdata import TRUNK
from row.thresholds import ARM_TURN_DEG

SIG_FLOOR = 0.82
# knot bones one joint apart in the leg: such a span reads the squat by its own joint
NEIGHBOURS = frozenset(frozenset(p) for p in (
    ('pelvis_rest', 'femur_r'), ('femur_r', 'tibia_r'), ('femur_r', 'patella_r'), ('patella_r', 'tibia_r'),
    ('tibia_r', 'talus_r'), ('tibia_r', 'calcn_r'), ('talus_r', 'calcn_r'), ('calcn_r', 'toes_r')))
KNEE = ('femur_r', 'tibia_r')
FINE = 20                               # the nearest sample is refined to twentieths of a sample
TIE_RAD = 1e-12                         # a refinement must be nearer by more than rounding to be taken


@dataclass(frozen=True, eq=False)
class SquatRefs:
    Q: tuple        # per curve (41, n, 4): the shipped quaternions, balance ramp undone, sign-continuous
    T: dict         # frame name -> (41, 4, 4): the squat's frames, pelvis_rest being the curves' pelvis frame
    switch: tuple   # per curve: the model's switch record, or None


def refs(model, sh):
    sq = pathmodel.squat(sh)
    T = dict(sq.T)
    T['pelvis_rest'] = np.array([pathmodel.frames_for(model, pathmodel.pose(sq.T, i))['pelvis_rest']
                                 for i in range(sh.ns)])
    Q = tuple(continuous(pathmodel.ramp_quat(sh, ci, sh.curve(ci)[1], back=True)) for ci in range(len(sh.cv)))
    return SquatRefs(Q=Q, T=T, switch=tuple(c.switch for c in model.curves))


def tangent(P):
    """Unit tangents of points P (..., n, 3): central differences along the curve, one-sided at its two ends."""
    v = np.gradient(P, axis=-2)
    return v / np.linalg.norm(v, axis=-1, keepdims=True)


def least_turn(a, b):
    """The rotations (m, 3, 3) taking unit vectors a (m, 3) onto b (m, 3) about a x b by the angle between them:
    no turn about either vector. The identity where they are parallel. Also the identity where they are opposite:
    a x b is then zero and names no axis, so that result does not take a onto b. A tangent does not reverse
    against its reference frame in the squat; a caller for whom it could must check."""
    axis = np.cross(a, b)
    s = np.linalg.norm(axis, axis=1)
    angle = np.arctan2(s, np.einsum('ij,ij->i', a, b))
    rv = np.where(s[:, None] > 1e-12, axis / np.maximum(s, 1e-300)[:, None], 0.0) * angle[:, None]
    return Rot.from_rotvec(rv).as_matrix()


def continuous(Q):
    """Q (m, n, 4) with signs chosen so that adjacent points of sample 0, and adjacent samples of each point,
    have a positive dot."""
    Q = Q.copy()
    for j in range(1, Q.shape[1]):
        if Q[0, j] @ Q[0, j - 1] < 0:
            Q[0, j] = -Q[0, j]
    for i in range(1, Q.shape[0]):
        s = np.sign(np.einsum('jk,jk->j', Q[i], Q[i - 1]))
        s[s == 0] = 1
        Q[i] = Q[i] * s[:, None]
    return Q


def sig(Lb, L):
    return np.maximum(SIG_FLOOR, np.sqrt(Lb / np.asarray(L)))


def _all(refs):
    return np.arange(len(next(iter(refs.T.values()))))


def nearest(refs, A, B, G, samples):
    """The fractional squat sample whose rotation of bone B against bone A is nearest the pose's (G: name -> 4x4),
    by rotation angle: the nearest entry of ``samples``, then its two neighbouring intervals at twentieths. A
    fixed grid, no optimiser. Where the squat never moves B against A (the foot), every sample is equally near
    and the first is taken."""
    rel = G[A][:3, :3].T @ G[B][:3, :3]
    rels = np.einsum('iba,ibc->iac', refs.T[A][samples, :3, :3], refs.T[B][samples, :3, :3])
    angle = Rot.from_matrix(np.einsum('iba,bc->iac', rels, rel)).magnitude()
    k = int(np.argmin(angle))
    best, x = angle[k], float(samples[k])
    steps = np.linspace(0, 1, FINE + 1)[1:-1]
    for kk in (k - 1, k):
        if kk < 0 or kk + 1 >= len(samples):
            continue
        r0 = Rot.from_matrix(rels[kk])
        turn = (r0.inv() * Rot.from_matrix(rels[kk + 1])).as_rotvec()
        between = (r0 * Rot.from_rotvec(turn[None] * steps[:, None])).as_matrix()
        fine = Rot.from_matrix(np.einsum('tba,bc->tac', between, rel)).magnitude()
        j = int(np.argmin(fine))
        if fine[j] < best - TIE_RAD:
            best, x = fine[j], float(samples[kk] + steps[j] * (samples[kk + 1] - samples[kk]))
    return x


def reference(refs, ci, A, B, G, shape, samples=None):
    """The squat sample a span between knot bones A and B reads its frames from.

    A span inside the trunk, or across one joint of the leg, reads the squat at the nearest position of that
    joint. A span across two joints reads the knee: in the squat hip, knee and ankle move in a fixed ratio, on the
    erg they do not, so the span's own bone-to-bone rotation has no single nearest squat sample. And a curve that
    switches in the squat reads from the side of the switch that has its path's ``shape`` now."""
    samples = _all(refs) if samples is None else samples
    one_joint = (A in TRUNK and B in TRUNK) or frozenset((A, B)) in NEIGHBOURS
    x = nearest(refs, A, B, G, samples) if one_joint else nearest(refs, *KNEE, G, samples)
    sw = refs.switch[ci]
    if sw is not None:
        before, behind = shape in sw['before'], shape in sw['behind']
        if before and not behind:
            x = min(x, float(sw['after']))
        elif behind and not before:
            x = max(x, float(sw['after'] + 1))
        elif not before and not behind and shape != 'straight':
            x = min(x, float(sw['after']))      # a wrapped shape the squat never has: read the wrapped side
    return x


def _bracket(x, samples):
    """The two entries of ``samples`` around x, and the fraction between them."""
    k = int(np.clip(np.searchsorted(samples, x, side='right') - 1, 0, len(samples) - 2))
    a, b = int(samples[k]), int(samples[k + 1])
    return a, b, float((x - a) / (b - a))


def _frames_at(Q, x, samples):
    """A curve's reference frames at fractional sample x: the two bracketing samples lerped and normalised, as
    the runtime does."""
    a, b, t = _bracket(x, samples)
    q = Q[a] if t == 0 else Q[a] * (1 - t) + Q[b] * t
    return q / np.linalg.norm(q, axis=1, keepdims=True)


def _rotation_at(T, x, samples):
    a, b, t = _bracket(x, samples)
    if t == 0:                      # on a sample: nothing to interpolate
        return T[a, :3, :3]
    step = Rot.from_matrix(T[a, :3, :3]).inv() * Rot.from_matrix(T[b, :3, :3])
    return T[a, :3, :3] @ Rot.from_rotvec(step.as_rotvec() * t).as_matrix()


def distance(refs, A, B, G, x, samples=None):
    """How far (deg) the pose's rotation of bone B against bone A is from the squat's at fractional sample x."""
    samples = _all(refs) if samples is None else samples
    squat = _rotation_at(refs.T[A], x, samples).T @ _rotation_at(refs.T[B], x, samples)
    return float(np.degrees(Rot.from_matrix(squat.T @ G[A][:3, :3].T @ G[B][:3, :3]).magnitude()))


def carried(model, refs, ci, P, G, shape, samples=None, read=None):
    """The squat's frames (n, 3, 3) carried to the pose for curve ci's points P (n, 3) at the frames G, its path
    having ``shape``, before any is turned onto its tangent.

    Per span between knot bones A and B: the reference frames are the squat's at sample x = reference(...) (any
    sample when A is B: the span is rigid in its bone). D_A = R_A(pose) R_A(x)^T carries them by bone A, D_B by
    bone B, and point j takes slerp(D_A, D_B, f) at its fraction f along the span. A knot shared by two spans
    takes the joint-crossing span's frame; if both cross, the earlier span's. ``read``, a list, collects
    (span, A, B, x) for each span that crosses a joint."""
    samples = _all(refs) if samples is None else samples
    c = model.curves[ci]
    bones = [b for b, _ in c.knots]
    spans = len(bones) - 1
    M = np.zeros((len(P), 3, 3))
    done = np.zeros(len(P), bool)
    for k in sorted(range(spans), key=lambda k: bones[k] == bones[k + 1]):
        A, B = bones[k], bones[k + 1]
        x = 0.0 if A == B else reference(refs, ci, A, B, G, shape, samples)
        if read is not None and A != B:
            read.append((k, A, B, x))
        ref = Rot.from_quat(_frames_at(refs.Q[ci], x, samples)).as_matrix()
        DA = G[A][:3, :3] @ _rotation_at(refs.T[A], x, samples).T
        js = np.array([j for j in range(k * c.nseg, (k + 1) * c.nseg + 1) if not done[j]])
        if A == B:
            M[js] = DA @ ref[js]
        else:
            DB = G[B][:3, :3] @ _rotation_at(refs.T[B], x, samples).T
            turn = Rot.from_matrix(DA.T @ DB).as_rotvec()
            f = (js - k * c.nseg) / c.nseg
            M[js] = DA @ Rot.from_rotvec(turn[None] * f[:, None]).as_matrix() @ ref[js]
        done[js] = True
    return M


def turn(M, P):
    """How far (deg) each carried frame's x axis is from its point's tangent: the least turn orient() makes.
    least_turn() has nothing to turn about at 180, so a caller checks that no point comes near it."""
    return np.degrees(np.arccos(np.clip(np.einsum('ij,ij->i', M[:, :, 0], tangent(P)), -1.0, 1.0)))


def orient(model, refs, ci, P, G, shape, samples=None):
    """Quaternions (n, 4), xyzw, for curve ci's points P (n, 3) at the frames G, its path having ``shape``: the
    squat's frames carried to the pose (carried), each then turned the least way onto its point's tangent."""
    M = carried(model, refs, ci, P, G, shape, samples)
    return Rot.from_matrix(np.einsum('jab,jbc->jac', least_turn(M[:, :, 0], tangent(P)), M)).as_quat()


# ---------------------------------------------------------------- the arm (#906)
#
# The arm's curves have no shipped frames to read a twist from: the squat's arm rides weights. Their frames are
# made in the bind pose by one rule, and carried to a pose by the legs' own (carried) with the bind frames in the
# squat's place.

ARM_NORMAL_DEG = 20.0                   # a curve that starts within this of rest-space z takes its first normal from +y


class TwistRefused(ValueError):
    """A frame would have to turn more than ARM_TURN_DEG onto its tangent, which the least turn cannot be trusted
    with: at 180 it has no answer (CLI exit 6, one line)."""


def _angle(a, b):
    return np.degrees(np.arccos(np.clip(np.einsum('ij,ij->i', a, b), -1.0, 1.0)))


def arm_bind_frames(P):
    """The frames (n, 3, 3) of an arm curve's points P (n, 3) in the bind pose. x is the unit tangent. The first
    frame's y is the direction square to its tangent that lies closest to rest-space +z, or to +y when that tangent
    is within ARM_NORMAL_DEG of the z axis. Each next frame is the one before, turned the least way onto its own
    tangent."""
    T = tangent(P)
    worst = float(_angle(T[:-1], T[1:]).max())
    if worst > ARM_TURN_DEG:
        raise TwistRefused(f'two neighbouring tangents of a bind-pose curve are {worst:.1f} deg apart '
                           f'(limit {ARM_TURN_DEG:g})')
    ref = np.array([0.0, 1.0, 0.0] if abs(T[0, 2]) > np.cos(np.radians(ARM_NORMAL_DEG)) else [0.0, 0.0, 1.0])
    y = ref - (ref @ T[0]) * T[0]
    y /= np.linalg.norm(y)
    M = np.zeros((len(P), 3, 3))
    M[0] = np.column_stack([T[0], y, np.cross(T[0], y)])
    for j in range(1, len(P)):
        M[j] = least_turn(T[j - 1][None], T[j][None])[0] @ M[j - 1]
    return M


def arm_frames(bind, frames, nseg, P, G):
    """An arm curve's frames (n, 3, 3) at a pose, and the largest least turn made (deg). ``bind``: its bind frames
    (arm_bind_frames); ``frames``: the bone frame of each of its knots, in order; P (n, 3): its points at the pose;
    G: the pose (name -> 4x4). A point at share f of the span between knots on frames A and B: its bind frame is
    carried by A's motion and by B's, each is turned the least way onto the point's tangent, and the two are blended
    by f along the shorter arc. So a knot's own point follows its own frame alone. A least turn of more than
    ARM_TURN_DEG is refused; the turn of a frame that enters the blend with no weight is not counted."""
    T = tangent(P)
    M = np.zeros((len(P), 3, 3))
    worst = 0.0
    for k in range(len(frames) - 1):
        A, B = frames[k], frames[k + 1]
        js = np.arange(k * nseg, (k + 1) * nseg + 1)
        f = (js - k * nseg) / nseg
        ends = []
        for bone, used in ((A, f < 1), (B, f > 0)) if A != B else ((A, f >= 0),):
            C = np.einsum('ab,jbc->jac', G[bone][:3, :3], bind[js])
            worst = max(worst, float(_angle(C[:, :, 0], T[js])[used].max()))
            ends.append(np.einsum('jab,jbc->jac', least_turn(C[:, :, 0], T[js]), C))
        if A == B:
            M[js] = ends[0]
        else:
            step = Rot.from_matrix(np.einsum('jba,jbc->jac', ends[0], ends[1])).as_rotvec()
            M[js] = np.einsum('jab,jbc->jac', ends[0], Rot.from_rotvec(step * f[:, None]).as_matrix())
    if worst > ARM_TURN_DEG:
        raise TwistRefused(f'a frame turns {worst:.1f} deg onto its tangent (limit {ARM_TURN_DEG:g})')
    return M, worst


def closing(Q):
    """The smallest dot of any point's quaternion at the last sample of Q (m, n, 4) with its own at the first: the
    pair the stroke closes on, which continuous() does not reach. The runtime lerps across it as across any other."""
    return float(np.einsum('jk,jk->j', Q[-1], Q[0]).min())


def largest_turn(Q):
    """The largest turn (deg) of any point's frame between neighbouring samples of Q (m, n, 4), round the cycle."""
    d = np.abs(np.einsum('sjk,sjk->sj', Q, np.roll(Q, -1, axis=0)))
    return float(np.degrees(2 * np.arccos(np.clip(d.min(), 0.0, 1.0))))
