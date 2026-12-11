"""The arm's curve binder (#906): which curve each vertex of a muscle follows, where along it, and how far from it.

No code survives that made the squat's curve binding, so this is the rule, written afresh. A vertex follows its
muscle's curve at the nearest point of it. Near an attachment it also follows the anchor curve of the bone the
attachment is on (row/model/armpaths.py), wholly so at the attachment itself, and the two ease into each other over
one centimetre. So an attachment moves rigidly with its bone and the belly follows the curve.

How near an attachment a vertex is can be measured two ways, and the rung of the ladder says which. R0 goes by the
curve: the distance along it from the vertex's nearest point to the curve's nearer end. R1 goes by the muscle's own
attachment areas: the distance over the muscle's mesh to the nearer of its two end groups (armpaths.end_groups). A
muscle ends on the first rung on which it meets every rule of the judge; on none, it keeps the weights it has.

What comes out is the runtime's own curve binding, as row/model/curveskin.py reads it: two curve indices, the weight
of the first, and for each curve a place along it and an offset in its frame at that place.
"""
import numpy as np

from row.model import armpaths
from row.model import curveskin as cs
from row.model.upper import area, smoothstep
from row.thresholds import ATTACH_M, BIND_TRIP_MM

RUNGS = armpaths.RUNGS
L_MAX = 32767                       # an offset is int16 steps of the manifest's LQ


class BindRefused(ValueError):
    """A binding cannot be stored, or does not put the vertices back (CLI exit 6, one line)."""


def along(P, u):
    """The distance (m) along the polyline P (n, 3) from its first point to the places u (point units, 0 to n - 1)."""
    seg = np.linalg.norm(np.diff(P, axis=0), axis=1)
    j = np.clip(np.floor(u).astype(int), 0, len(seg) - 1)
    return np.r_[0.0, np.cumsum(seg)][j] + (u - j) * seg[j]


def share(u):
    """The anchor's share of a vertex ``u`` attachment lengths clear of an attachment: all of it up to 0, easing to
    none at 1."""
    return 1.0 - smoothstep(0.0, 1.0, np.asarray(u, float))


def by_curve(P, u):
    """Rung R0. For vertices whose nearest points on the bind-pose curve P are at the places u: the anchor's share,
    and which end of the curve is the nearer (0 its first point, 1 its last). The share is all within ATTACH_M of
    that end, measured along the curve, and none from twice that on."""
    s = along(P, u)
    total = along(P, np.array([len(P) - 1.0]))[0]
    return share((np.minimum(s, total - s) - ATTACH_M) / ATTACH_M), (total - s < s).astype(int)


def by_attachment(d_o, d_i):
    """Rung R1. For vertices d_o from the muscle's origin group and d_i from its insertion group over its own mesh
    (m; 0 inside a group): the anchor's share, and which group is the nearer (0 the origin, 1 the insertion). The
    share is all inside a group and none from ATTACH_M off it."""
    return share(np.minimum(d_o, d_i) / ATTACH_M), (d_i < d_o).astype(int)


def place(P, Q, nseg, V, lq):
    """The vertices V (m, 3) bound to one curve in the bind pose (points P, quaternions Q, nseg intervals a span):
    each one's place along it, in the runtime's SPAN steps a span, at its nearest point; and its offset from the
    curve there, in the curve's own frame, in int16 steps of ``lq``. The offset is taken at the place as stored, so
    rounding the place costs nothing."""
    s = np.rint(armpaths.nearest(P, V)[0] / nseg * cs.SPAN).astype(np.int64)
    at = cs.eval_bind(P, Q, 1.0, nseg, s, np.zeros((len(V), 3)), lq, trace=True)[1]
    off = np.rint(cs.qrot(at['quat'] * [-1.0, -1.0, -1.0, 1.0], V - at['point']) / lq)
    if np.abs(off).max() > L_MAX:
        raise BindRefused(f'a vertex is {np.abs(off).max() * lq * 1e3:.0f} mm from its curve on one axis; an offset '
                          f'holds {L_MAX * lq * 1e3:.0f}')
    return s.astype(np.uint16), off.astype(np.int16)


def bind(V, ci, curve, a, anchor, anchors, lq):
    """One muscle's binding. V (m, 3): its rest vertices; ``ci``: its curve's index in the table and ``curve`` that
    curve in the bind pose, (P, Q, nseg); ``a`` (m,): the anchor's share of each vertex; ``anchor`` (m,): the index
    of each vertex's anchor curve; ``anchors``: index -> (P, Q, nseg). A vertex with any anchor share at 8 bits takes
    its anchor curve as its second curve and the muscle's curve at weight 1 - a; any other is on the muscle's curve
    alone, which is written in both places. Returns c1, c2, w, s1, s2, l1, l2, as the runtime's types."""
    w = np.rint((1.0 - np.asarray(a, float)) * 255).astype(np.uint8)
    s1, l1 = place(*curve, V, lq)
    c2, s2, l2 = np.full(len(V), ci), s1.copy(), l1.copy()
    for k in np.unique(anchor[w < 255]):
        sel = (anchor == k) & (w < 255)
        c2[sel] = k
        s2[sel], l2[sel] = place(*anchors[int(k)], V[sel], lq)
    return dict(c1=np.full(len(V), ci, np.uint8), c2=c2.astype(np.uint8), w=w, s1=s1, s2=s2, l1=l1, l2=l2)


def round_trip(binding, curves, nsegs, V, lq):
    """How far (mm) the runtime port leaves the worst vertex from its rest position V at the bind pose. ``curves``:
    per curve of the table, (P, Q, sig) in the bind pose; ``nsegs``: per curve, its nseg."""
    X = cs.skin_curve_set(curves, [dict(nseg=n) for n in nsegs], binding, lq)
    return float(np.linalg.norm(X - V, axis=1).max() * 1e3)


def check(binding, curves, nsegs, V, lq):
    """The binding's own checks: every curve index is in the table, and the round trip is within BIND_TRIP_MM. Returns
    the round trip (mm)."""
    if max(int(binding['c1'].max()), int(binding['c2'].max())) >= len(curves):
        raise BindRefused(f'a vertex is bound to curve {max(int(binding["c1"].max()), int(binding["c2"].max()))}; '
                          f'the table has {len(curves)}')
    trip = round_trip(binding, curves, nsegs, V, lq)
    if trip > BIND_TRIP_MM:
        raise BindRefused(f'the binding leaves a vertex {trip:.3f} mm from its rest position at the bind pose '
                          f'(limit {BIND_TRIP_MM:g})')
    return trip


def surface_growth(rest, posed, faces):
    """A bound muscle's worst surface growth over the stroke, as upper.surface_growth measures a weighted muscle's:
    the largest of its posed area over its rest area, and the sample it is at. rest (n, 3); posed (samples, n, 3);
    faces (m, 3) into rest. upper.admissible holds it to the muscle's growth with the squat's own weights."""
    a0 = area(rest, faces)
    g = [area(X, faces) / a0 for X in posed]
    s = int(np.argmax(g))
    return float(g[s]), s


def split_triangles(F, member):
    """How many of the triangles F have some of their corners among the vertices ``member`` marks, and not all
    three: a set that takes whole triangles has none."""
    n = member[F].sum(1)
    return int(((n > 0) & (n < 3)).sum())


def ladder(failures):
    """The rung a muscle ends on: the first of RUNGS on which nothing failed, or None, when it keeps the weights it
    has. ``failures``: rung -> what failed on it; a rung that is not there could not be built, and counts as failed."""
    return next((r for r in RUNGS if r in failures and not failures[r]), None)
