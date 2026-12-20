"""The stroke's readout, one record per sample (spec-759 §2.11), from the committed caches. The pose is modelled: the
coaching sequence shaped from measured curves (Engstrom et al. 2023, 22 spm group mean, n = 11), with elite ends
(Rios 2024); no angle here is a measurement. Rounded as the manifest stores them: degrees to 2 dp, metres to 4 dp,
millimetres to 1 dp, the force (a fraction of its peak) to 4 dp; ``u``, the cycle position, as it is.

Keys: ``knee``, ``hip``, ``ankle``, ``lumbar``, ``heel`` in the squat's conventions (knee flexion, pelvis-to-femur
flexion, dorsiflexion +, lumbar flexion, heel lift); ``trunk``, the hip centre to the shoulder centre, ``thorax``,
the thorax frame, and ``trunkLine``, the iliac crest to the acromion, each from vertical, + back; ``shin``, the
talus origin to the tibia origin from horizontal (90 vertical, over 90 toward the flywheel); ``elbow`` and
``shoulder`` as the arm solve reads them; ``handle`` [x, y]; ``seat``, the seat frame's x; ``crest``, the iliac
crest's x; ``chain``, the line from the handle's centre to the chain's exit from horizontal, + when the exit is above
the handle; ``kneeClear``, the handle's underside above the highest leg-bone vertex within the handle's radius + 20
mm of its centre fore and aft (null when no leg bone is there); ``force``, the handle force over its peak.
"""
import numpy as np

from core.geom import tpts
from row.model import stroke

LEG_BONES = ('femur_r', 'patella_r', 'tibia_r')
CLEAR_X = 0.020         # m beyond the handle's radius, fore and aft, in which a leg bone counts as under it
DEG, M, MM, FRACTION = 2, 4, 1, 4


def tilt(R):
    """A frame's local +y from vertical (°), + back (toward -x)."""
    y = R @ [0.0, 1.0, 0.0]
    return float(np.degrees(np.arctan2(-y[0], y[1])))


def shin(Fr):
    """The talus origin to the tibia origin from horizontal (°): 90 vertical, over 90 toward the flywheel."""
    v = Fr['tibia_r'][:3, 3] - Fr['talus_r'][:3, 3]
    return float(np.degrees(np.arctan2(v[1], -v[0])))


def knee_clear(Fr, legs, handle, handle_r):
    """The handle's underside above the highest leg-bone vertex within ``handle_r`` + CLEAR_X of its centre fore and
    aft (mm), or None. ``legs``: {bone: rest vertices}, posed by ``Fr``."""
    P = np.vstack([tpts(Fr[g], V) for g, V in legs.items()])
    under = P[np.abs(P[:, 0] - handle[0]) <= handle_r + CLEAR_X]
    if not len(under):
        return None
    return 1e3 * (handle[1] - handle_r - under[:, 1].max())


def chain(handle, exit_xy):
    """The line from the handle's centre to the chain's exit from horizontal (°), + when the exit is above."""
    return float(np.degrees(np.arctan2(exit_xy[1] - handle[1], exit_xy[0] - handle[0])))


def sample(k, q, Fr, setup, info, handle, seat_x, exit_xy, legs, handle_r, force):
    """Sample k's readout record."""
    r = lambda x, n: round(float(x), n)
    crest = tpts(Fr['pelvis_rest'], setup.crest[None])[0]
    clear = knee_clear(Fr, legs, handle, handle_r)
    return dict(
        u=k / (stroke.NS - 1), knee=r(q[9], DEG), hip=r(q[4], DEG), ankle=r(q[5], DEG), lumbar=r(q[3], DEG),
        heel=r(q[6], DEG), trunk=r(stroke.trunk(Fr, setup), DEG), thorax=r(tilt(Fr['thorax'][:3, :3]), DEG),
        trunkLine=r(stroke.trunk_line(Fr, setup, k), DEG), shin=r(shin(Fr), DEG), elbow=r(info['elbow'], DEG),
        shoulder=r(info['shoulder'], DEG), handle=[r(handle[0], M), r(handle[1], M)], seat=r(seat_x, M),
        crest=r(crest[0], M), chain=r(chain(handle, exit_xy), DEG), kneeClear=None if clear is None else r(clear, MM),
        force=r(force, FRACTION))


def cycle(frames, names, q, setup, info, handle_x, handle_y, seat_x, exit_xy, legs, handle_r, force):
    """The 49 records, the last a copy of the first but for its cycle position (u = 1). ``info``: {column: (49,)}
    of the arm solve's readouts; ``handle_x``, ``handle_y`` (49,): the handle's centre; ``force`` (49,): the handle
    force over its peak."""
    out = []
    for k in range(len(frames) - 1):
        Fr = dict(zip(names, frames[k]))
        out.append(sample(k, q[k], Fr, setup, {c: v[k] for c, v in info.items()}, (handle_x[k], handle_y[k]),
                          seat_x[k], exit_xy, legs, handle_r, force[k]))
    out.append(dict(out[0], u=1.0))
    return out
