"""The pose map (#906): an arm model's joint coordinates, read from the row's own bone frames.

A model's moving and on-off points are functions of its own joint coordinates, and the row's solve does not speak
those: its elbow is the angle between two bone lines, its forearm is measured from thumb-up. So each coordinate is
fitted. The model's joint, built as its file defines it (core.simm.joint_transform), is turned until it best matches
the turn between our two bones as the two registrations see it, by least squares on the rotation. The bind pose
(every arm transform the identity) goes through the map like any sample, and is solved first.

Only the elbow is mapped so far. Holzbaur's forearm coordinate, pro_sup, reads 103.95 to 113.48 degrees over the
stroke against its range of 90 either way, so it is not built: a row that reads it is refused where the paths are
made (row/model/armpaths.py), and it is decided again before the full rig.
"""
import math
from dataclasses import dataclass

import numpy as np

from core import simm
from row.model.armreg import BODIES
from row.thresholds import POSE_BIND_ACCEPTED, POSE_BIND_DEG, POSE_ELBOW_REMAINDER_REFUSES, POSE_REMAINDER_DEG

# coordinate -> (the joint of Holzbaur's model it turns, the joint's parent body, its child body)
JOINTS = dict(elbow_flexion=('elbow', 'humerus', 'ulna'))
ROUNDS = 30                 # Gauss-Newton rounds per pose: a one-axis joint is home in under ten from 150 degrees off
STEP = 1e-6                 # rad: the joint's turn is differentiated by central differences this far either side
SETTLED = 1e-9              # rad: the last round may move a coordinate no further


class PoseRefused(ValueError):
    """A model coordinate leaves its range, or a joint cannot follow our bones (CLI exit 6, one line)."""


@dataclass(frozen=True, eq=False)
class Reading:
    """One coordinate over the bind pose and the stroke. The first entry of each table is the bind pose; the others,
    when the stroke was read, are its 49 samples (the last a copy of the first: the stroke closes)."""
    joint: str
    range: tuple            # (low, high) rad, from the model file
    fitted: np.ndarray      # (1 or 50,) rad, as fitted
    values: np.ndarray      # rad, as used: the bind pose's set to the range's end where bind_set() allows it
    remainder: np.ndarray   # deg: the turn between our bones the model's joint cannot follow
    gap: np.ndarray         # m: the child's origin as our parent bone carries it through the model's joint, against
    #                         where our child bone carries it

    @property
    def bind_over(self):
        """How far outside its range the bind pose was fitted (deg; 0 inside)."""
        lo, hi = self.range
        return math.degrees(abs(self.fitted[0] - min(max(self.fitted[0], lo), hi)))


def _angle(R):
    return math.atan2(0.5 * np.linalg.norm([R[2, 1] - R[1, 2], R[0, 2] - R[2, 0], R[1, 0] - R[0, 1]]),
                      (np.trace(R) - 1) / 2)


def fit(joint, functions, names, R, start):
    """The values of the joint's coordinates ``names`` at which its rotation is nearest R (least squares on the
    nine entries), by ROUNDS Gauss-Newton rounds from ``start``."""
    def turn(q):
        return simm.joint_transform(joint, dict(zip(names, q)), functions)[:3, :3]
    q = np.array(start, float)
    for _ in range(ROUNDS):
        J = np.stack([(turn(q + e) - turn(q - e)).ravel() / (2 * STEP) for e in STEP * np.eye(len(q))], axis=1)
        dq = np.linalg.lstsq(J, (R - turn(q)).ravel(), rcond=None)[0]
        q = q + dq
    if np.abs(dq).max() > SETTLED:
        raise PoseRefused(f'pose map: the fit of {", ".join(names)} has not settled (last step {np.abs(dq).max():.1e} rad)')
    return q


def _used(joint):
    return {c[2] for c in joint['components'].values() if c[0] == 'function'}


def bind_set(coord, over):
    """Whether a bind-pose coordinate fitted ``over`` degrees outside its range (positive: over the top; negative:
    under the bottom) is set to the range's end: up to POSE_BIND_DEG either way, or at the one exact amount over the
    top that POSE_BIND_ACCEPTED records for it (2 dp)."""
    return abs(over) <= POSE_BIND_DEG or round(over, 2) == POSE_BIND_ACCEPTED.get(coord)


def at(model, reg, coord, F, start):
    """One pose: (the fitted value of ``coord`` (rad), the remainder (deg), the joint-centre gap (m)). ``F``: bone
    frame name -> 4x4, holding the joint's two bones; ``start``: the value the fit starts from."""
    name, parent, child = JOINTS[coord]
    joint = model['joints'][name]
    p, c = reg[parent], reg[child]
    T = np.linalg.inv(F[BODIES[parent]]) @ F[BODIES[child]]
    R = p.R.T @ T[:3, :3] @ c.R
    q = float(fit(joint, model['functions'], (coord,), R, [start])[0])
    M = simm.joint_transform(joint, {coord: q}, model['functions'])
    return (q, math.degrees(_angle(M[:3, :3].T @ R)),
            float(np.linalg.norm(p.apply(M[:3, 3]) - (T @ np.r_[c.t, 1.0])[:3])))


def read(model, reg, frames=()):
    """Each coordinate of JOINTS over the bind pose and the stroke, unchecked. ``model``: core.simm.read_joints'
    data; ``reg``: body -> armreg.Fit; ``frames``: the stroke's solved samples in order (48), each a dict of bone
    frame name -> 4x4, or none for the bind pose alone. Every pose starts from the one before it, the bind pose from
    the model's default."""
    eye = {g: np.eye(4) for g in BODIES.values()}
    out = {}
    for coord, (name, parent, child) in JOINTS.items():
        joint = model['joints'][name]
        if (joint['parent'], joint['child']) != (parent, child) or _used(joint) != {coord}:
            raise PoseRefused(f'pose map: joint {name} is not the one-coordinate joint from {parent} to {child} '
                              f'that {coord} turns')
        q = model['coordinates'][coord]['default']
        rows = []
        for F in [eye] + list(frames):
            rows.append(at(model, reg, coord, F, q))
            q = rows[-1][0]
        fitted, remainder, gap = (np.array(x + x[1:2]) for x in map(list, zip(*rows)))
        lo, hi = model['coordinates'][coord]['range']
        values = fitted.copy()
        inside = min(max(values[0], lo), hi)
        if bind_set(coord, math.degrees(values[0] - inside)):
            values[0] = inside
        out[coord] = Reading(joint=name, range=(lo, hi), fitted=fitted, values=values, remainder=remainder, gap=gap)
    return out


def remainder_refuses(reading):
    """Whether a remainder at or over POSE_REMAINDER_DEG refuses for this reading's joint: the elbow's is recorded,
    not enforced, while thresholds.POSE_ELBOW_REMAINDER_REFUSES is off."""
    return POSE_ELBOW_REMAINDER_REFUSES if reading.joint == 'elbow' else True


def summary(reading):
    """What is recorded of a reading's remainder (deg): the bind pose's; and over the stroke's 48 solved samples the
    worst, its sample, and how many sit at or over POSE_REMAINDER_DEG. The stroke's are None for the bind pose
    alone."""
    out = dict(bind=float(reading.remainder[0]), worst=None, sample=None, at_or_over=None, limit=POSE_REMAINDER_DEG,
               enforced=bool(remainder_refuses(reading)))
    if len(reading.remainder) > 1:
        r = reading.remainder[1:-1]
        out.update(worst=float(r.max()), sample=int(r.argmax()), at_or_over=int((r >= POSE_REMAINDER_DEG).sum()))
    return out


def refusal(readings):
    """Why the map is not accepted (one line), or None: a bind pose outside its range by more than bind_set()
    allows, a coordinate outside its range at a sample, or, where it is enforced, a turn the joint misses by
    POSE_REMAINDER_DEG or more."""
    for coord, r in readings.items():
        lo, hi = r.range
        if not lo <= r.values[0] <= hi:
            return (f'{coord} is {math.degrees(r.fitted[0]):.2f} deg in the bind pose, {r.bind_over:.2f} deg outside '
                    f'{math.degrees(lo):.0f} to {math.degrees(hi):.0f} (up to {POSE_BIND_DEG:.0f} is set to the end)')
        bad = np.flatnonzero((r.values[1:] < lo) | (r.values[1:] > hi))
        if len(bad):
            return (f'{coord} is {math.degrees(r.values[1 + bad[0]]):.2f} deg at sample {int(bad[0])}, outside '
                    f'{math.degrees(lo):.0f} to {math.degrees(hi):.0f}')
        worst = int(np.argmax(r.remainder))
        if remainder_refuses(r) and r.remainder[worst] >= POSE_REMAINDER_DEG:
            return (f'joint {r.joint} misses our bones by {r.remainder[worst]:.2f} deg at '
                    f'{"the bind pose" if worst == 0 else f"sample {worst - 1}"}, limit {POSE_REMAINDER_DEG:.0f}')
    return None


def accept(readings):
    why = refusal(readings)
    if why:
        raise PoseRefused(f'pose map refused: {why}')
    return readings
