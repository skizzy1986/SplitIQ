"""The trunk blend (#906): lb weights that carry a trunk muscle from one attachment to the other over the trunk's
chain, for the external oblique, the internal oblique and quadratus lumborum. Nothing in it is fitted.

On main every vertex of these muscles rides the squat's own trunk blend, two neighbouring frames of the chain
(lb_i0, lb_w; upper.end_weights), whatever part of the muscle it is in. Here a vertex rides the chain at its place
along the muscle, so the part of it on the ribs rides the thorax and the part on the crest rides the pelvis.

The chain. TRUNK names seven frames, but the thorax's frame is a copy of L1's (row/model/fk.py), so the chain has six
levels, 0 to 5: pelvis_rest, L5, L4, L3, L2, and L1 with the thorax. Weight on level 5 is written to the thorax's
frame; L1's is never written.

Along the muscle. t, 0 in the origin's end group and 1 in the insertion's, is upper.handover's. The level x runs
straight from the origin frame's end value to the insertion frame's as t goes from 0 to 1, and level k gets B(x - k),
B the uniform B-spline of the degree asked: quadratic (end values -0.5 and 5.5, at most three frames a vertex) or,
the one fallback, cubic (end values -1 and 6, at most four). Weight that would fall below level 0 or above level 5
goes to level 0 or 5, so the weights sum to 1 and an end group rides its own frame alone.
"""
import numpy as np

MUSCLES = ('External oblique', 'Internal oblique', 'Quadratus lumborum')
LEVELS = ('pelvis_rest', 'L5', 'L4', 'L3', 'L2', 'thorax')
ENDS = (LEVELS[0], LEVELS[-1])
END_VALUE = {2: (-0.5, 5.5), 3: (-1.0, 6.0)}     # degree -> the level x of the pelvis's end and of the thorax's
REACH = np.arange(-3, 9)                         # every level a support reaches from x in [-1, 6]


class BlendRefused(ValueError):
    """A muscle the blend cannot carry: an end on a frame that is not an end of the chain, or both ends on one
    frame."""


def bspline(d, degree):
    """The uniform B-spline of ``degree`` (2 or 3), centred on 0, at the offsets ``d``."""
    a = np.abs(np.asarray(d, float))
    if degree == 2:
        return np.where(a <= 0.5, 0.75 - a ** 2, np.where(a <= 1.5, 0.5 * (1.5 - a) ** 2, 0.0))
    if degree == 3:
        return np.where(a <= 1.0, 2 / 3 - a ** 2 + a ** 3 / 2, np.where(a <= 2.0, (2 - a) ** 3 / 6, 0.0))
    raise ValueError(f'degree {degree}: the blend is quadratic or, as its one fallback, cubic')


def levels(t, pair, degree=2, muscle='the muscle'):
    """(n, 6) weights over LEVELS for the vertices at ``t`` along a muscle that runs from the frame pair[0] (t = 0)
    to pair[1] (t = 1)."""
    if pair[0] == pair[1] or not set(pair) <= set(ENDS):
        raise BlendRefused(f'{muscle}: the trunk blend runs from one end of the chain to the other '
                           f'({" and ".join(ENDS)}), not {pair[0]} to {pair[1]}')
    if degree not in END_VALUE:
        raise ValueError(f'degree {degree}: the blend is quadratic or, as its one fallback, cubic')
    lo, hi = END_VALUE[degree]
    x0, x1 = (lo if f == ENDS[0] else hi for f in pair)
    x = x0 + np.asarray(t, float) * (x1 - x0)
    B = bspline(x[:, None] - REACH[None, :], degree)
    W = np.zeros((len(x), len(LEVELS)))
    W[:, 0] = B[:, REACH <= 0].sum(1)
    W[:, 1:-1] = B[:, (REACH > 0) & (REACH < len(LEVELS) - 1)]
    W[:, -1] = B[:, REACH >= len(LEVELS) - 1].sum(1)
    return W


def weights(t, pair, frames, degree=2, muscle='the muscle'):
    """levels() written onto a set's ``frames`` (n, len(frames)): level k on LEVELS[k]'s frame."""
    W = levels(t, pair, degree, muscle)
    out = np.zeros((len(W), len(frames)))
    for k, name in enumerate(LEVELS):
        out[:, list(frames).index(name)] = W[:, k]
    return out
