"""The row's own arm and hand (#956): the squat's arm (core/arm.py) with the forearm seated on the row's elbow hinge,
the hand seated on the radius, the thumb's base joint added, and every finger joint read as flexion against a
measured range. core/ and the squat never see any of it: the arm stage builds a RowArm from the squat's Arm.

The elbow's seat. The squat's ulna and humerus were each fitted on its own to a posed arm, so no turn about the row's
hinge (row/model/elbowaxis.py) puts the ulna where BodyParts3D has it on the humerus. The seat is the fixed transform
that does: BodyParts3D's ulna on the humerus, less the turn about the hinge that leaves the least rotation between
the two. The seated forearm is then BodyParts3D's own forearm flexed about the row's hinge, and the seat only sets
where x[3] counts from. Ulna, radius, hand and fingers move together under it; the forearm's own turn
(armrow.pronation) does not change.

The hand's seat. BodyParts3D's hand on the radius, in place of the squat's fitted hand.

The thumb's base joint (the joint between the wrist and the thumb's first bone, which the squat's hand holds
fixed). Two turns of the first metacarpal about its own proximal end, both axes fixed in the hand: x[21] about an axis
in the palm's plane (+ carries the thumb to the palm's side), then x[22] about the palm's normal (+ carries it away
from the index finger). The real saddle joint also twists as it turns; that is not modelled
(docs/SIMPLIFICATIONS.md). Where the first metacarpal stands is read against the second (``thumb_mc``), the angle
the hand surgeons' terminology measures (row/references.py, ifssh), and held to Holzbauer et al.'s measured range.

The fingers. Each of the squat's 14 hinges (x[7:21]) turns a bone about the screw axis between two posed bones. Its
flexion is read from the bones themselves: the angle of the child's long axis from the parent's, in the plane of the
parent's axis and the palmar direction. So a limit is held on the angle a goniometer would read, whatever the hinge.
"""
import dataclasses
from dataclasses import dataclass

import numpy as np
from numpy.linalg import norm
from scipy.spatial.transform import Rotation as Rot

from core.arm import Arm
from core.geom import Rof, inv, rot_about, tpts
from core.skin import group_of_pid

FINGER_NAMES = ('index', 'middle', 'ring', 'little')
JOINTS = tuple(f'{f} {j}' for f in FINGER_NAMES for j in ('knuckle', 'middle', 'end')) + ('thumb knuckle', 'thumb end')
# Finger joints (deg: flexion, extension), knuckle / middle / end: Mohamed Ibrahim et al. 2024, Table 2, the national
# means of 390 hands, active movement (row/references.py, mohamedIbrahim2024).
FINGERS = dict(index=((86.0, 25.7), (97.2, 13.7), (81.6, 6.0)), middle=((86.6, 24.7), (96.2, 15.6), (84.5, 8.4)),
               ring=((84.2, 22.3), (96.0, 16.2), (82.1, 8.1)), little=((85.0, 26.3), (91.8, 13.2), (84.6, 6.8)))
# The thumb's knuckle and end joint (deg: flexion, extension): Barakat et al. 2013, the means of 100 thumbs
# (barakat2013). The end joint's extension is held at THUMB_END_EXT, a design number of ours: the source measures 12.
THUMB_END_EXT = 0.0
THUMB = ((60.0, 8.1), (88.0, THUMB_END_EXT))
FINGER_LIMITS = np.array([FINGERS[f][j] for f in FINGER_NAMES for j in range(3)] + list(THUMB), float)
# The thumb's first bone against the index finger's (deg): Holzbauer et al. 2021, the means of 29 adults, active
# (holzbauer2021). The angle between the two bones is at least their adducted 23.0; its part in the palm's plane, away
# from the index, at most their radial abduction 51.5; its part out of the palm's plane at most their palmar abduction
# 47.2. Splitting the one measured angle into the two parts is this project's reading. The far side of the index
# (THUMB_FAR, deg) is a design number of ours: no source gives it beyond the terminology's "limited to about 15º"
# toward the palm's centre (ifssh).
THUMB_BASE = dict(least=23.0, radial=51.5, palmar=47.2)
THUMB_FAR = 10.2
BASE_BOX = 60.0                     # deg: neither base turn is searched beyond this; the range above is what holds it
BOX_INSIDE = 0.01                   # deg: each finger hinge's box stops this far inside its limit
SEAT_STEP = 0.05                    # deg: the hinge turn of the elbow's seat is searched in steps of this
MC1, THUMB_PARTS = 11, (28, 29)     # core.skin's part ids: the thumb's first metacarpal and its two phalanges


@dataclass(frozen=True, eq=False)
class Hinge:
    """One finger or thumb hinge and how its flexion is read, in rest coordinates."""
    axis: np.ndarray        # the squat's hinge: its axis
    point: np.ndarray       # and a point on it
    parent: np.ndarray      # the parent bone's long axis, pointing away from the wrist
    child: np.ndarray       # the child bone's
    palmar: np.ndarray      # the palmar direction, square to the parent's axis


@dataclass(frozen=True, eq=False)
class Hand:
    """What the row adds to the squat's arm. Rest coordinates throughout: none of it moves with the shoulder girdle,
    so one Hand serves every sample's arm."""
    seat: np.ndarray        # 4x4, the elbow's seat
    seat_turn: float        # deg: the hinge turn taken out of it
    hand_seat: np.ndarray   # 4x4, the hand's seat on the radius
    hinges: tuple           # 14 Hinge, in x[7:21]'s order
    box: np.ndarray         # (14, 2) rad: the hinge angles between which each joint's flexion is inside its limits
    base: np.ndarray        # the thumb's base joint: its centre,
    palmar_axis: np.ndarray     # the axis of its palmar turn (x[21])
    radial_axis: np.ndarray     # and of its radial turn (x[22])
    mc1: np.ndarray         # the long axes of the first,
    mc2: np.ndarray         # second
    mc3: np.ndarray         # and third metacarpals
    normal: np.ndarray      # the palm's normal, toward the palm's side
    radial: np.ndarray      # in the palm's plane, across the hand toward the thumb
    mid: dict               # phalanx part id -> the indices of the vertices in the middle half of its length


@dataclass(frozen=True, eq=False)
class RowArm(Arm):
    """The squat's arm with the row's Hand. x is the squat's 21 angles, or 23 with the thumb's two base turns."""
    hand: object = None

    def transforms(self, x):
        h = self.hand
        C = Arm.transforms(self, x[:21])
        M = C['uln'] @ h.seat @ inv(C['uln'])
        out = {g: (M @ T if g in ('uln', 'rad', 'hand') or g.startswith('ph') else T) for g, T in C.items()}
        Mh = out['hand'] @ h.hand_seat @ inv(out['hand'])
        out = {g: (Mh @ T if g == 'hand' or g.startswith('ph') else T) for g, T in out.items()}
        out['mc1'] = out['hand']
        if len(x) > 21 and (x[21] != 0.0 or x[22] != 0.0):
            B = rot_about(h.radial_axis, x[22], h.base) @ rot_about(h.palmar_axis, x[21], h.base)
            Mb = out['hand'] @ B @ inv(out['hand'])
            out['mc1'] = Mb @ out['hand']
            for q in THUMB_PARTS:
                out[f'ph{q}'] = Mb @ out[f'ph{q}']
        return out

    def bone_T(self, C, p):
        return C['mc1'] if p == MC1 else C[group_of_pid(p)]


def long_axis(P):
    """The long axis of a bone's vertices P (their first principal direction, either way) and their centroid."""
    c = P.mean(0)
    return np.linalg.svd(P - c, full_matrices=False)[2][0], c


def elbow_seat(Tcur, elb):
    """The elbow's seat on the hinge ``elb`` (axis, point): the transform, the hinge turn taken out of it (deg) and
    the rotation left in it (deg)."""
    atlas = Tcur[0] @ inv(Tcur[1])
    best = None
    for turn in np.radians(np.arange(-200.0, 200.0, SEAT_STEP)):
        E = inv(rot_about(elb[0], turn, elb[1])) @ atlas
        left = np.degrees(norm(Rot.from_matrix(E[:3, :3]).as_rotvec()))
        if best is None or left < best[2]:
            best = (E, float(np.degrees(turn)), float(left))
    return best


def _hinges(arm, x_squat):
    """The 14 hinges with their readings, and the palm's normal in BodyParts3D's own coordinates."""
    ax, cen = {}, {}
    for q in range(MC1, 30):
        ax[q], cen[q] = long_axis(arm.HV[q])
    chains = [tuple(ch) for ch in arm.CH.values()] + [(MC1,) + THUMB_PARTS]
    for ch in chains:                                       # every axis pointing away from the wrist
        for a, b in zip(ch[:-1], ch[1:]):
            if ax[a] @ (cen[b] - cen[a]) < 0:
                ax[a] = -ax[a]
        if ax[ch[-1]] @ (cen[ch[-1]] - cen[ch[-2]]) < 0:
            ax[ch[-1]] = -ax[ch[-1]]

    def atlas(q, v):
        return Rof(inv(arm.Tcur[q])) @ v
    mc2, mc5 = (tpts(inv(arm.Tcur[q]), arm.HV[q]).mean(0) for q in (12, 15))
    along = arm.MC3_0[np.argmin(arm.MC3_0[:, 2])] - arm.CAP0.mean(0)
    n = np.cross(mc2 - mc5, along)
    n /= norm(n)
    out, first = [], None
    for ch in chains:
        for a, b in zip(ch[:-1], ch[1:]):
            axis, point = arm.FJ[(a, b)][:2]
            if ch[0] == MC1:
                # the thumb lies across the palm, where the palm's normal says nothing of its bending: its own hinge
                # gives the plane, and flexion is the sense in which the squat's closed hand bends its knuckle
                h = axis / norm(axis)
                palmar = np.cross(h, ax[a])
                palmar /= norm(palmar)
                if first is None:
                    first = (1.0 if x_squat[19] > 0 else -1.0, h)
                    palmar = first[0] * palmar
                else:
                    palmar = first[0] * (1.0 if h @ first[1] > 0 else -1.0) * palmar
            else:
                pa = atlas(a, ax[a])
                palmar = n - (n @ pa) * pa
                palmar = Rof(arm.Tcur[a]) @ (palmar / norm(palmar))
            out.append(Hinge(axis=np.asarray(axis, float), point=np.asarray(point, float), parent=ax[a], child=ax[b],
                             palmar=palmar))
    return tuple(out), n


def flexion(hinge, angle):
    """The joint's flexion (deg) with its hinge turned ``angle`` (rad)."""
    b = Rof(rot_about(hinge.axis, angle, hinge.point)) @ hinge.child
    return float(np.degrees(np.arctan2(b @ hinge.palmar, b @ hinge.parent)))


def finger_boxes(hinges, limits=FINGER_LIMITS):
    """(14, 2) rad: per hinge, the angles between which its flexion stays inside (-extension, +flexion), on the
    branch through the reading's zero nearest angle 0, each end BOX_INSIDE inside the limit. Read on a quarter-degree
    grid and interpolated."""
    grid = np.radians(np.arange(-170.0, 170.01, 0.25))
    out = []
    for hinge, (flex, ext) in zip(hinges, limits):
        f = np.array([flexion(hinge, g) for g in grid])
        cross = np.flatnonzero((np.sign(f[:-1]) != np.sign(f[1:])) & (np.abs(f[:-1] - f[1:]) < 90))
        i0 = cross[np.argmin(np.abs(grid[cross]))]
        rising = f[i0 + 1] > f[i0]

        def walk(target, step):
            i = i0 if step > 0 else i0 + 1
            while 0 <= i + step < len(grid) and abs(f[i + step] - f[i]) < 5 and (
                    (f[i] - target) * (f[i + step] - target) > 0):
                i += step
            w = (target - f[i]) / (f[i + step] - f[i])
            return grid[i] + w * (grid[i + step] - grid[i])
        ends = (walk(flex, 1 if rising else -1), walk(-ext, -1 if rising else 1))
        out.append((min(ends), max(ends)))
    return np.array(out) + np.radians(BOX_INSIDE) * np.array([1.0, -1.0])


def hand(arm, elb, x_squat):
    """The row's Hand for the squat's arm ``arm`` on the elbow hinge ``elb`` (axis, point). ``x_squat``: the squat's
    own arm solution, whose closed thumb says which way the thumb bends."""
    seat, turn, _ = elbow_seat(arm.Tcur, elb)
    hinges, n_atlas = _hinges(arm, x_squat)
    a1, c1 = long_axis(arm.HV[MC1])
    if a1 @ (arm.HV[THUMB_PARTS[0]].mean(0) - c1) < 0:
        a1 = -a1
    third = next(h for h, (a, _) in zip(hinges, _pairs(arm)) if a == 13)
    second = next(h for h, (a, _) in zip(hinges, _pairs(arm)) if a == 12)
    n = Rof(arm.Tcur[13]) @ n_atlas
    n = n / norm(n)
    if n @ third.palmar < 0:
        n = -n
    r = np.cross(third.parent, n)
    r = r / norm(r)
    if r @ (arm.HV[MC1].mean(0) - arm.HV[15].mean(0)) < 0:
        r = -r
    mid = {}
    for ch in arm.CH.values():
        for q in ch[1:]:
            a, c = long_axis(arm.HV[q])
            t = (arm.HV[q] - c) @ a
            mid[q] = np.flatnonzero(np.abs(t - 0.5 * (t.max() + t.min())) <= 0.25 * (t.max() - t.min()))
    return Hand(seat=seat, seat_turn=turn, hand_seat=arm.Tcur[2] @ inv(arm.Tcur[13]), hinges=hinges,
                box=finger_boxes(hinges), base=c1 + ((arm.HV[MC1] - c1) @ a1).min() * a1,
                palmar_axis=r if np.cross(r, a1) @ n > 0 else -r, radial_axis=n if np.cross(n, a1) @ r > 0 else -n,
                mc1=a1, mc2=second.parent, mc3=third.parent, normal=n, radial=r, mid=mid)


def _pairs(arm):
    """(parent, child) part ids of the 14 hinges, in x[7:21]'s order."""
    chains = [tuple(ch) for ch in arm.CH.values()] + [(MC1,) + THUMB_PARTS]
    return [(a, b) for ch in chains for a, b in zip(ch[:-1], ch[1:])]


def seated(arm, hand):
    """``arm`` (a core.arm.Arm at some girdle position, its ELB the hinge ``hand`` was seated on) as the row's arm."""
    return RowArm(**{f.name: getattr(arm, f.name) for f in dataclasses.fields(Arm)}, hand=hand)


def finger_angles(arm, x):
    """The 14 finger and thumb joints' flexion (deg, JOINTS' order) at the angles x."""
    return np.array([flexion(h, x[7 + j]) for j, h in enumerate(arm.hand.hinges)])


def finger_margins(arm, x):
    """How far inside its limits each of the 14 joints is (deg; negative: past one)."""
    fa = finger_angles(arm, x)
    return np.minimum(FINGER_LIMITS[:, 0] - fa, fa + FINGER_LIMITS[:, 1])


def thumb_mc(arm, x):
    """The thumb's first metacarpal against the second, from the two bones' long axes (deg): the angle between them;
    its radial part (the difference of the two axes' directions in the plane of the third metacarpal and the palm's
    radial direction, + the thumb away from the index); its palmar part (the difference of their angles out of the
    palm's own plane, the one its normal gives, + toward the palm's side). The third metacarpal lies 4.5 degrees out
    of the palm's own plane, so the two parts are read against planes that far apart (docs/SIMPLIFICATIONS.md)."""
    h = arm.hand
    palmar, radial = (x[21], x[22]) if len(x) > 21 else (0.0, 0.0)
    a1 = Rof(rot_about(h.radial_axis, radial, h.base) @ rot_about(h.palmar_axis, palmar, h.base)) @ h.mc1

    def in_plane(a):
        return np.degrees(np.arctan2(a @ h.radial, a @ h.mc3))

    def out_of_plane(a):
        return np.degrees(np.arcsin(np.clip(a @ h.normal, -1.0, 1.0)))
    return (float(np.degrees(np.arccos(np.clip(a1 @ h.mc2, -1.0, 1.0)))), float(in_plane(a1) - in_plane(h.mc2)),
            float(out_of_plane(a1) - out_of_plane(h.mc2)))
