"""The stroke's motion (#759): the 36 frames, the 54 muscle-path curves and their cross-section scale at each of
the 49 samples, from the committed caches. Nothing here solves or fits.

Frames. The leg and trunk frames are the stroke's; an arm frame is the thorax frame times that group's arm
transform from the arm solve, and so is the frame of each bone of the fingers and the thumb (#956: the 15 of
judge.FINGER_GROUPS, so that the hand drawn is the hand the solve posed); seat and handle are identity rotations at
the ischial contact and on the handle's axis.

Curves. The path model's points at each pose, with ten curves held: the four quadriceps wind the way they do in
front of the knee, and the cylinders that OpenSim's routine drops in the squat (both calf heads, the upper gluteus
maximus) keep wrapping. Which curves those are is read from the model's own flags. Orientations by
row/model/orient.py, then signs chosen so that the runtime's raw lerps are safe: along each curve, from each
sample to the next, and round the closing pair.

The self-checks refuse a bake the runtime could not draw (a curve's or a frame's quaternion whose sign flips between
samples, the closing pair included), or in which a path or the muscle on it jumps: with the ten curves held, no path
and no muscle on it should leave its neighbouring steps by more than 15 mm beyond what its own knots do (spec-759
errata row 34), and no point of a path by more than 15 mm beyond the same point on its knots' straight path (errata
row 35). The knots, fixed in their bones, carry the pose's own pace; on stroke v2 the knee stops within a sample at
legsFlat, so the knots alone depart up to 79 mm there. Row 34's figure sets a curve's worst point against its worst
knot, so where one knot moves fast a switch on a slow part of the path hides under it. Point by point, each point's
step departure is set against its own chord point's as a vector: departure is linear, so their difference is the
step departure of the point's offset from its chord point alone. A point on a straight span is its own chord point
and reads zero, and a switch reads its whole jump whichever way its chord point moves (a difference of the two
norms would let a switch hide by up to twice its chord point's own departure).
"""
from dataclasses import dataclass

import numpy as np
from scipy.spatial.transform import Rotation as Rot

from core import wrap
from row.model import curveskin as cs
from row.model import orient, pathmodel
from row.model.judge import ARM_GROUPS, FINGER_GROUPS, apply
from row.thresholds import JUMP_MM

FRAMES = ('pelvis_rest', 'L5', 'L4', 'L3', 'L2', 'L1', 'thorax', 'femur_r', 'patella_r', 'tibia_r', 'talus_r', 'calcn_r',
          'toes_r') + ARM_GROUPS + ('seat', 'handle') + FINGER_GROUPS
CENTRE = np.array([0.0, 0.8, 0.0])
RANGE_M = 1.638                 # int16 at 5e-5 m about CENTRE: what the motion pack can hold
UNIT_TOL = 1e-9
TWIST_OVER_DEG = 5.0            # a curve is listed when its twist exceeds its own largest in the squat by this


class MotionRefused(ValueError):
    """The bake fails a self-check or a threshold (CLI exit 6, one line). ``report`` is what was measured."""

    def __init__(self, failures, report):
        self.report = report
        super().__init__('the motion bake is refused: ' + '; '.join(failures))


@dataclass(frozen=True, eq=False)
class Bake:
    frames: np.ndarray      # (49, 36, 7) position then xyzw quaternion, in FRAMES' order
    P: list                 # per curve (49, n, 3)
    Q: list                 # per curve (49, n, 4), sign-continuous
    sig: np.ndarray         # (54, 49)
    shapes: list            # per curve, the wrap shape class at each of the 48 samples
    hold: tuple             # the held curves
    G: list                 # per sample (48), the frames the curves ride (the curves' own pelvis frame)
    read: list              # (curve, sample, span, bone A, bone B, squat sample read, degrees from it)
    turn: np.ndarray        # (54,) the largest least turn onto a tangent (deg)


def held(model):
    """The curves the row holds, from the model: those with a cylinder that has a fixed winding direction
    (``front``) and those with one that may keep wrapping (``keep``)."""
    front = tuple(ci for ci, c in enumerate(model.curves) if any(w.fixed for w in c.cylinders))
    keep = tuple(ci for ci, c in enumerate(model.curves) if any(w.keep for w in c.cylinders))
    return front, keep


def pose7(M):
    return np.r_[M[:3, 3], Rot.from_matrix(M[:3, :3]).as_quat()]


def frame_table(F, C, mc1, seat_x, seat_y, handle_x, handle_y, gk):
    """(49, 36, 7). F (49, 13, 4, 4): the stroke's frames in FRAMES' first 13; C (49, 21, 4, 4): the arm's group
    transforms in core.skin's order ``gk``; mc1 (49, 4, 4): the thumb's first metacarpal's, with its base joint's
    turn; seat_x, handle_x, handle_y (49,). The six arm frames and the 15 finger frames (#956: each bone of the
    fingers and the thumb where the arm solve has it at that sample) are the thorax frame times the group's
    transform. Each frame's quaternion keeps its sign from sample to sample; the last sample is the first."""
    ns = len(F)
    keys = dict(clavicle_r='cla', scapula_r='sca', humerus_r='hum', ulna_r='uln', radius_r='rad', hand_r='hand')
    out = np.zeros((ns, len(FRAMES), 7))
    thorax = FRAMES.index('thorax')
    for k in range(ns):
        for j in range(F.shape[1]):
            out[k, j] = pose7(F[k, j])
        for g in ARM_GROUPS:
            out[k, FRAMES.index(g)] = pose7(F[k, thorax] @ C[k, list(gk).index(keys[g])])
        for g in FINGER_GROUPS:
            out[k, FRAMES.index(g)] = pose7(F[k, thorax] @ (mc1[k] if g == 'mc1_r' else C[k, list(gk).index(g[:-2])]))
        out[k, FRAMES.index('seat')] = [seat_x[k], seat_y, 0, 0, 0, 0, 1]
        out[k, FRAMES.index('handle')] = [handle_x[k], handle_y[k], 0, 0, 0, 0, 1]
    for k in range(1, ns):
        flip = np.einsum('jk,jk->j', out[k, :, 3:], out[k - 1, :, 3:]) < 0
        out[k, flip, 3:] *= -1
    out[-1] = out[0]
    return out


def bake(model, refs, frames, log=print):
    """The curves at the stroke's poses. ``frames``: 48 poses (name -> 4x4), the closing sample left out; it is
    appended here as a copy of the first."""
    front, keep = held(model)
    hold = tuple(sorted(set(front) | set(keep)))
    n = len(frames)
    G = [pathmodel.frames_for(model, F) for F in frames]
    P, Q, sig, shapes, read, turn = [], [], [], [], [], []
    for ci, c in enumerate(model.curves):
        Pc, Qc, sc, tc = [], [], [], 0.0
        for k in range(n):
            p, state = pathmodel.points(model, ci, G[k], hold)
            shape = wrap.shape(state)
            spans = []
            M = orient.carried(model, refs, ci, p, G[k], shape, read=spans)
            tc = max(tc, float(orient.turn(M, p).max()))
            Qc.append(Rot.from_matrix(np.einsum('jab,jbc->jac', orient.least_turn(M[:, :, 0], orient.tangent(p)), M)).as_quat())
            read += [(ci, k, span, A, B, x, orient.distance(refs, A, B, G[k], x)) for span, A, B, x in spans]
            Pc.append(p)
            sc.append(shape)
        Pc, Qc = np.array(Pc), orient.continuous(np.array(Qc))
        P.append(np.concatenate([Pc, Pc[:1]]))
        Q.append(np.concatenate([Qc, Qc[:1]]))
        sig.append(orient.sig(c.Lb, pathmodel.length(P[-1])))
        shapes.append(sc)
        turn.append(tc)
    log('curves at %d poses; held to the front: %s; kept wrapping: %s' % (n, list(front), list(keep)))
    return P, Q, np.array(sig), shapes, hold, G, read, np.array(turn)


def local(X, G, bone):
    """Per-sample point sets X (48, n, 3) seen from ``bone`` (G: the 48 poses), the first appended to close."""
    out = np.array([apply(np.linalg.inv(G[k][bone]), X[k]) for k in range(len(G))])
    return np.concatenate([out, out[:1]])


def carrier(model, ci):
    """The bone a curve's jumps are measured in: the one that carries its cylinder, else its first knot's."""
    c = model.curves[ci]
    return c.cylinders[0].bone if c.cylinders else c.knots[0][0]


def departures(model, sh, P, V, G):
    """Step departure (mm) around the cycle, (54, 48) each: of every curve's points, and of the curve-skinned
    vertices bound first to it (zero where a curve binds none), each in the curve's carrier bone."""
    c1 = cs.cm_arrays(sh)['c1'].astype(int)
    points = np.zeros((len(P), len(G)))
    vertices = np.zeros_like(points)
    for ci in range(len(P)):
        bone = carrier(model, ci)
        points[ci] = pathmodel.departure(local(P[ci][:-1], G, bone), cyclic=True)
        sel = c1 == ci
        if sel.any():
            vertices[ci] = pathmodel.departure(local(V[:, sel], G, bone), cyclic=True)
    return points, vertices


def knot_departures(model, G):
    """Step departure (mm) around the cycle, (54, 48): of every curve's knots alone, each fixed in its bone with no
    wrap, in the curve's carrier bone. It is what the pose's own pace gives a curve; the self-checks judge a curve's
    points and vertices beyond it (spec-759 errata row 34)."""
    out = np.zeros((len(model.curves), len(G)))
    for ci, c in enumerate(model.curves):
        K = np.array([[G[k][b][:3, :3] @ X + G[k][b][:3, 3] for b, X in c.knots] for k in range(len(G))])
        out[ci] = pathmodel.departure(local(K, G, carrier(model, ci)), cyclic=True)
    return out


def _steps(X):
    """Per step around the cycle and per point (48, n, 3), mm: the vector by which the step leaves the mean of its two
    neighbouring steps, as pathmodel.departure measures it before it takes the norm and the worst point. X (49, n, 3),
    the last sample the first."""
    D = np.diff(X, axis=0)
    return (D - (np.roll(D, 1, axis=0) + np.roll(D, -1, axis=0)) / 2) * 1e3


def chord_excess(model, P, G):
    """(54, 48) mm, around the cycle: for each curve and step, the most that any point of its path departs beyond the
    same point on its knots' straight path (the knots fixed in their bones, no wrap, each span resampled to the
    curve's nseg intervals as pathmodel.trace resamples the path's), both seen from the curve's carrier bone: the
    norm of the difference of the two departure vectors, which is the departure of the point's offset from its chord
    point. P: per curve (49, n, 3), the last sample the first; G: the 48 poses. Errata row 34's measure taken point
    by point (row 35)."""
    out = np.zeros((len(P), len(G)))
    for ci, c in enumerate(model.curves):
        S = []
        for k in range(len(G)):
            K = [G[k][b][:3, :3] @ X + G[k][b][:3, 3] for b, X in c.knots]
            S.append(np.vstack([wrap.resample(K[j:j + 2], c.nseg)[:-1] for j in range(len(K) - 1)] + [K[-1][None]]))
        bone = carrier(model, ci)
        out[ci] = np.linalg.norm(_steps(local(P[ci][:-1], G, bone)) - _steps(local(np.array(S), G, bone)),
                                 axis=-1).max(axis=1)
    return out


def twist(Q):
    """The turn about the tangent between adjacent curve points (deg), Q (..., n, 4) -> (..., n - 1)."""
    r = Rot.from_quat(Q[..., :-1, :].reshape(-1, 4)).inv() * Rot.from_quat(Q[..., 1:, :].reshape(-1, 4))
    q = r.as_quat()
    return ((np.degrees(2 * np.arctan2(q[:, 0], q[:, 3])) + 180) % 360 - 180).reshape(Q.shape[:-2] + (Q.shape[-2] - 1,))


def twist_table(Q, refs):
    """(54, 4) per curve: its largest twist over the stroke (deg), the same over the squat's 41 samples, the
    stroke sample where the first falls, and the excess of the first over the second."""
    rows = []
    for ci, q in enumerate(Q):
        a = np.abs(twist(q[:-1]))
        b = float(np.abs(twist(refs.Q[ci])).max())
        rows.append((float(a.max()), b, int(np.unravel_index(np.argmax(a), a.shape)[0]), float(a.max()) - b))
    return np.array(rows)


def muscle_lengths(sh, P):
    """Per muscle of the squat's length table, in its key order: (ids, (m, samples)), the binding-weighted mean
    of its curves' lengths (the squat's own rule, squat/stages/lengths3.py) as % of the same mean on the shipped
    squat's standing curves."""
    cm = cs.cm_arrays(sh)
    ids = sorted(sh.mlen)
    weight = {m: {} for m in ids}
    for m, c1, c2, w in zip(cm['mid'], cm['c1'], cm['c2'], cm['w'] / 255.):
        if int(m) in weight:
            weight[int(m)][int(c1)] = weight[int(m)].get(int(c1), 0.0) + w
            weight[int(m)][int(c2)] = weight[int(m)].get(int(c2), 0.0) + 1 - w
    L = np.array([pathmodel.length(p) for p in P])
    L0 = np.array([pathmodel.length(sh.curve(ci)[0][0]) for ci in range(len(P))])
    out = [100 * sum(v * L[c] for c, v in sorted(weight[m].items())) / sum(v * L0[c] for c, v in sorted(weight[m].items()))
           for m in ids]
    return np.array(ids), np.array(out)


def self_checks(P, Q, frames, points, vertices, knots, excess):
    """What a bake must satisfy before it is written: a list of failures, empty when it passes. ``points``,
    ``vertices`` and ``knots`` are the step departures of departures() and knot_departures(), ``excess`` the
    point-by-point figure of chord_excess()."""
    bad = []
    reach = max(float(np.abs(p - CENTRE).max()) for p in P)
    if reach >= RANGE_M:
        bad.append('a curve point is %.3f m from (0, 0.8, 0) on one axis (the pack holds %.3f)' % (reach, RANGE_M))
    unit = max(float(np.abs(np.linalg.norm(q, axis=-1) - 1).max()) for q in Q)
    unit = max(unit, float(np.abs(np.linalg.norm(frames[:, :, 3:], axis=-1) - 1).max()))
    if unit > UNIT_TOL:
        bad.append('a quaternion is %.2e from unit length' % unit)
    for ci, q in enumerate(Q):
        along = np.einsum('snk,snk->sn', q[:, 1:], q[:, :-1]).min()
        across = np.einsum('snk,snk->sn', q[1:], q[:-1]).min()        # the last pair is the closing one
        if along <= 0 or across <= 0:
            bad.append('curve %d: quaternions of adjacent %s have a dot of %.3f' % (
                ci, 'points' if along <= 0 else 'samples', min(along, across)))
    across = np.einsum('kjq,kjq->kj', frames[1:, :, 3:], frames[:-1, :, 3:])     # the last pair is the closing one
    if across.min() <= 0:
        k, j = np.unravel_index(np.argmin(across), across.shape)
        bad.append('frame %s: quaternions of samples %d and %d have a dot of %.3f' % (
            FRAMES[j], k, k + 1, across.min()))
    closes = all(np.array_equal(a[-1], a[0]) for a in list(P) + list(Q) + [frames])
    if not closes:
        bad.append('sample 48 is not sample 0')
    for what, J in (('points', points), ('skinned vertices', vertices)):
        E = J - knots           # beyond the pose's own pace (errata row 34): only a switch departs further
        if E.max() > JUMP_MM:
            ci, k = np.unravel_index(np.argmax(E), E.shape)
            bad.append('curve %d: its %s jump %.1f mm beyond its knots between samples %d and %d (limit %g)' % (
                ci, what, E.max(), k, k + 1, JUMP_MM))
    if excess.max() > JUMP_MM:
        ci, k = np.unravel_index(np.argmax(excess), excess.shape)
        bad.append('curve %d: a point of its path jumps %.1f mm beyond its own chord point between samples %d and %d '
                   '(limit %g)' % (ci, excess.max(), k, k + 1, JUMP_MM))
    return bad
