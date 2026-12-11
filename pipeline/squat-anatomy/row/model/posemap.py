"""The pose map (#906, #956): an arm model's joint coordinates, read from the row's own bone frames.

A model's moving and on-off points are functions of its own joint coordinates, and the row's solve does not speak
those: its elbow is the angle between two bone lines, its forearm is measured from thumb-up. So each coordinate is
fitted. The model's joint, built as its file defines it (core.simm.joint_transform), is turned until it best matches
the turn between our two bones as the two registrations see it, by least squares on the rotation. What is left of
that turn is the joint's remainder. The pose the arm's curves are bound in is the caller's: its frames go through the
map like any sample's, and are solved first.

Two coordinates of Holzbaur's model are mapped, and each is held by rules of its own (refusal, as #956 set them).

elbow_flexion stays inside its range in the bind pose and at every sample. Its remainder is large on registrations
that fit: our forearm bones sit about 30 degrees off the model's elbow. With the model's own hinge that offset is
constant through the stroke, so the remainder is not held under a limit: it is held where the bind pose has it, the
elbow's seat.

pro_sup, the radius's turn on the ulna, stays inside its range in the bind pose and wherever the arm is straight by
the row's own elbow angle. With the elbow bent it may sit outside its range: there it is recorded per sample
(summary), not refused. Its remainder keeps the guard against a wrong registration.
"""
import math
from dataclasses import dataclass

import numpy as np

from core import simm
from row.model.armreg import BODIES
from row.thresholds import POSE_REMAINDER_DEG, POSE_SEAT_DEG, POSE_STRAIGHT_DEG

# coordinate -> (the joint of Holzbaur's model it turns, the joint's parent body, its child body)
JOINTS = dict(elbow_flexion=('elbow', 'humerus', 'ulna'), pro_sup=('radioulnar', 'ulna', 'radius'))
ROUNDS = 30                 # Gauss-Newton rounds per pose: a one-axis joint is home in under ten from 150 degrees off
STEP = 1e-6                 # rad: the joint's turn is differentiated by central differences this far either side
SETTLED = 1e-9              # rad: the last round may move a coordinate no further


class PoseRefused(ValueError):
    """A model coordinate leaves its range, the elbow's seat moves, or a joint cannot follow our bones (one line)."""


@dataclass(frozen=True, eq=False)
class Reading:
    """One coordinate over the bind pose and the stroke. The first entry of each table is the bind pose; the others,
    when the stroke was read, are its 49 samples (the last a copy of the first: the stroke closes)."""
    joint: str
    range: tuple            # (low, high) rad, from the model file
    values: np.ndarray      # (1 or 50,) rad, as fitted
    remainder: np.ndarray   # deg: the turn between our bones the model's joint cannot follow
    gap: np.ndarray         # m: the child's origin as our parent bone carries it through the model's joint, against
    #                         where our child bone carries it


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


def read(model, reg, frames, bind):
    """Each coordinate of JOINTS over the bind pose and the stroke, unchecked. ``model``: core.simm.read_joints'
    data; ``reg``: body -> armreg.Fit; ``frames``: the stroke's solved samples in order (48), each a dict of bone
    frame name -> 4x4, or empty for the bind pose alone; ``bind``: the frames of the pose the arm's curves are bound
    in, as one sample. The bind pose starts from the model's default, every sample from the pose before it."""
    out = {}
    for coord, (name, parent, child) in JOINTS.items():
        joint = model['joints'][name]
        if (joint['parent'], joint['child']) != (parent, child) or _used(joint) != {coord}:
            raise PoseRefused(f'pose map: joint {name} is not the one-coordinate joint from {parent} to {child} '
                              f'that {coord} turns')
        q = model['coordinates'][coord]['default']
        rows = []
        for F in [bind] + list(frames):
            rows.append(at(model, reg, coord, F, q))
            q = rows[-1][0]
        values, remainder, gap = (np.array(x + x[1:2]) for x in map(list, zip(*rows)))
        out[coord] = Reading(joint=name, range=model['coordinates'][coord]['range'], values=values,
                             remainder=remainder, gap=gap)
    return out


def _outside(r, values):
    """How far ``values`` (rad) sit outside the reading's range (deg): 0 inside it, its ends included."""
    lo, hi = r.range
    return np.degrees(np.maximum(0.0, np.maximum(lo - values, values - hi)))


def _moved(e):
    """How far the elbow's remainder at each solved sample is from the bind pose's (deg)."""
    return np.abs(e.remainder[1:-1] - e.remainder[0])


def refusal(readings, elbow):
    """Why the map is not accepted, every reason on the one line, or None. ``elbow``: the row's own elbow angle (deg)
    at each solved sample, in order (empty for the bind pose alone); the arm is straight where it is at most
    POSE_STRAIGHT_DEG. Refused: a coordinate outside its range in the bind pose, by any amount; elbow_flexion outside
    its range at a sample; pro_sup outside its range at a sample where the arm is straight; an elbow remainder
    POSE_SEAT_DEG or more from the bind pose's; and a forearm joint that misses our bones by POSE_REMAINDER_DEG or
    more."""
    e, p = readings['elbow_flexion'], readings['pro_sup']
    n = len(e.values[1:-1])
    straight = np.asarray(elbow, float) <= POSE_STRAIGHT_DEG
    if straight.shape != (n,):
        raise ValueError(f'the pose map read {n} samples and was given the row\'s elbow angle at {straight.size}')
    span = {coord: '%.0f to %.0f' % tuple(np.degrees(r.range)) for coord, r in readings.items()}
    why = [f'{coord} is {math.degrees(r.values[0]):.2f} deg in the bind pose, outside {span[coord]}'
           for coord, r in readings.items() if _outside(r, r.values[0]) > 0]
    for coord, held, where in (('elbow_flexion', np.ones(n, bool), 'samples'),
                               ('pro_sup', straight, 'samples with the arm straight')):
        r = readings[coord]
        out = np.where(held, _outside(r, r.values[1:-1]), 0.0)
        if out.any():
            k = int(out.argmax())
            why.append(f'{coord} is outside {span[coord]} at {np.count_nonzero(out)} of the {held.sum()} {where}, '
                       f'furthest at sample {k}: {math.degrees(r.values[1 + k]):.2f} deg')
    moved, over = _moved(e), e.remainder[1:-1]
    if (moved >= POSE_SEAT_DEG).any():
        k = int(moved.argmax())
        why.append(f'joint {e.joint} misses our bones by {over.min():.2f} to {over.max():.2f} deg over the stroke '
                   f'against {e.remainder[0]:.2f} in the bind pose: its seat moves {moved[k]:.2f} deg at sample {k}, '
                   f'limit {POSE_SEAT_DEG}')
    worst = int(p.remainder.argmax())
    if p.remainder[worst] >= POSE_REMAINDER_DEG:
        why.append(f'joint {p.joint} misses our bones by {p.remainder[worst]:.2f} deg at '
                   f'{"the bind pose" if worst == 0 else f"sample {worst - 1}"}, limit {POSE_REMAINDER_DEG:.0f}')
    return '; '.join(why) or None


def summary(readings):
    """What is recorded of the map, in degrees (the gap in metres). Per coordinate: ``bind``, its value in the bind
    pose, and ``samples``, its value at each of the stroke's solved samples (None for the bind pose alone): for
    pro_sup, the record of where the forearm sits with the elbow bent. ``seat``: the elbow's seat offset, the
    ``remainder`` and the joint-centre ``gap`` of the bind pose, and the most a sample's remainder has ``moved`` from
    it, with that ``sample`` (None likewise)."""
    out = {}
    for coord, r in readings.items():
        v = np.degrees(r.values)
        out[coord] = dict(bind=float(v[0]), samples=[float(x) for x in v[1:-1]] if len(v) > 1 else None)
    e = readings['elbow_flexion']
    out['seat'] = dict(remainder=float(e.remainder[0]), gap=float(e.gap[0]), moved=None, sample=None)
    if len(e.remainder) > 1:
        moved = _moved(e)
        out['seat'].update(moved=float(moved.max()), sample=int(moved.argmax()))
    return out


def accept(readings, elbow):
    why = refusal(readings, elbow)
    if why:
        raise PoseRefused(f'pose map refused: {why}')
    return readings
