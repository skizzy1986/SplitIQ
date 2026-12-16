"""The rowing arm solve (#759): the squat's arm and hand closed on the erg handle at each of the stroke's 49
samples. Everything here is modelled; the elbow's target is the measured one (Engstrom et al. 2023, group mean).

The handle rides a horizontal line at the erg table's handle height, across the mid-plane; where along that line
it sits is solved with the arm. It is the erg table's handle: each half straight from the centre and turned by the
published bend, its end toward the rower (which way, and where it bends, are modelled). The hand holds it as
Concept2 teaches (spec-759 errata row 23): overhand, the thumbs underneath, the wrists flat, and as wide as the
grip allows with the whole hand on it. Two stages:

Grip, once, at the catch: all 21 arm and hand angles and the handle's x, from five starts built from the squat's
own closed hand turned over the handle (overhand_starts). The fingers and thumb of the grip taken are then frozen:
the grip does not change through the stroke.

Per sample: the shoulder (a rotation vector), the elbow, the forearm's pronation, the wrist's two angles and the
handle's x. Each sample's solution is carried to the next in steps (spec-759 errata row 15): the trunk, the
shoulder girdle, the elbow's target and the handle's bounds move a fraction of the way at each step, so the
handle never leaves the closed hand; the last step is the per-sample solve. The chain carries the grip along the
drive, then goes round (finish, recovery, catch, drive, finish) until the finish comes back where it started.

The grip taken (errata row 15, a rule fixed before any stroke was solved): of the cold starts whose grip meets
every level of ``converged`` at the catch, lowest cost first, the first whose chain goes all the way round with
every sample converged.

The cost: the hand neither inside the handle nor off it, a flat wrist, the shoulder, elbow and forearm within their
limits (the humerus's axial rotation within a measured range, read in the Z-X-Y sequence; its plane of elevation,
elevation and the elbow within the #754 spike's estimates; the forearm's turn within Soucie et al.'s measured
range), the elbow at the data's angle (flat inside one SD of it at a sample where the trunk stops the handle short
of it: errata row 17), the hand's ulnar bone edge at the grip's end less the soft tissue and never past the end,
the thumb's tip no higher than the handle's axis (thumbs underneath), and a small pull toward the previous sample. There is no shoulder-angle term: with the hands on the handle and the elbow from the data, the
shoulder follows from geometry. And there is no body term: the handle is kept out of the trunk by a bound, its x
no nearer than the posed trunk's front at handle height plus the handle's radius plus 5 mm.

The forearm (#956). What the forearm's limit holds, and what ``forearm`` names in LIMITS and INFO, is the radius's
own turn on the ulna (``pronation``), zero at neutral. Before #956 the same names held a reading of the two styloids
against the humerus's epicondyle line, which moved 16.9 degrees when only the elbow moved, so that the radius itself
ran 104 to 113 degrees from neutral while the reading sat on its limit.

One rule for the whole stroke, in two passes per sample (#956). Pass 1 is the solve above with the forearm's upper
wall left out: every L-BFGS-B solve here (the grip stage's, a carry's steps, the band's). Pass 2 (``hold``) starts
where pass 1 ended. It holds every level of ``converged``, the wrist's flat range and every limit but the forearm's
upper one as constraints, keeps the elbow no further from the data than pass 1 left it, and within those minimises
the whole cost, the forearm's wall at full weight. So the forearm is inside its range wherever the hand allows, and
elsewhere at the least turn those allow: where the elbow is bent, the hand closed on the handle with flat wrists
fixes the forearm's turn. A wall in the cost alone cannot do that at any weight: stiff, it pulls the hand off the
handle where the elbow is bent; soft, it lets the forearm past its range where the arm is straight. And the levels
cannot be constraints from the start: SLSQP needs a start that meets them, which pass 1 gives it.

The elbow (#956). ``arm_at`` can give the arm another hinge than the squat's: the row's is the arm model's own
elbow axis (row/model/elbowaxis.py). The squat's arm is never changed.

A solve that ends on an evaluation or iteration cap, or whose hand, elbow, grip or thumb is outside its level, is
refused (IkNotConverged): no limit, tolerance or clearance is loosened to get past it. A solve whose line search
gives up (L-BFGS-B's status 2, not a cap) is restarted once from where it stopped; it stands only if the restart
reproduces it and every level is met (errata row 27), and the lap must still close. A hold that does not end on a
tolerance with every level met and nothing past its limit is refused the same way.
"""
import dataclasses
from dataclasses import dataclass

import numpy as np
from scipy.optimize import least_squares, minimize
from scipy.spatial import ConvexHull
from scipy.special import logsumexp
from scipy.spatial.transform import Rotation as Rot

from core.geom import inv, tpts
from core.skin import group_of_pid
from row.model import curveskin as cs
from row.thresholds import IK_ELBOW_SD, IK_PEN_OK, IK_SNUG_OK

# The humerus's axial rotation against the thorax (deg, + external), as the Z-X-Y sequence reads it (``axial``),
# measured: McCully et al. 2005, Table I, humerothoracic, active, the mean of 16 healthy adults (row/references.py,
# mccully2005). External: 67 with the arm at the side, where their angle and this one are the same angle. Internal:
# 41 in the sagittal plane at 90 degrees of elevation, from their zero there (the forearm level, across the body),
# which this sequence reads as 90 degrees of internal rotation (AXIAL_SAGITTAL).
AXIAL_SAGITTAL = -90.0
AXIAL = (-41 + AXIAL_SAGITTAL, 67)
# ISB humerothoracic plane of elevation and elevation, and elbow flexion (deg): estimated limits for a rowing
# range, as the #754 spike set them. No source gives them for this specimen.
# The forearm's turn (deg, + pronation, 0 at neutral: ``pronation``): Soucie et al. 2011, males aged 20 to 44, the
# means of CDC's reference table, supination 85.0 and pronation 76.9 (row/references.py, soucie2011).
FOREARM = (-85.0, 76.9)
LIMITS = dict(axial=AXIAL, elev=(0, 120), plane=(-100, 110), elbow=(0, 145), forearm=FOREARM)
# x[4] (deg) at which the forearm is neutral. Measured two ways (tests/row/test_row_armrow.py and
# test_row_elbowaxis.py): there the arm model's own forearm coordinate (Holzbaur's pro_sup, read through
# row/model/posemap.py) is 0 within 0.01 degrees; and BodyParts3D's own pose, palm forward, then reads -83.92, which
# is 1.1 from Soucie's 85.0 of full supination.
PRO_ZERO_DEG = 4.12
WALL = 3e3                          # a limit's weight, per square radian past it
WRIST_DEV, WRIST_FLEX = 6.0, (-15.0, 5.0)       # deg: the wrist's flat range, inside which only its weak pull acts
THUMB_TIP = 29                      # the thumb's distal phalanx (core.skin's part id)
# m: the hand's edge along the grip enters the cost as a smooth maximum of its bones' hull points (tau log-sum-exp),
# never more than tau ln(n) above the true edge (0.7 mm for the hand's hull); the levels read the true edge
EDGE_TAU = 1e-4
CLEARANCE = 0.005                   # m between the handle's surface and the trunk's front
BAND_Y, BAND_Z = 0.04, 0.20         # the trunk's front is read within this of the handle's height and the mid-plane
HANDLE_FWD = 1.2                    # the handle's x is searched no further than this ahead of the hip centre
GRIP_OPTIONS = dict(maxfun=100000, maxiter=5000)
SAMPLE_OPTIONS = dict(maxfun=20000, maxiter=2000)
MAX_LAPS, LAP_RAD = 3, 1e-3
STEP = 0.005                        # m: the most the handle moves against the hand in one step of a carry
ON_BOUND = 1e-6                     # m: a handle this close to its lower bound is on it (L-BFGS-B projects onto it)
# The hold (pass 2 of each sample). Each level and limit is held HOLD_MARGIN inside itself, in its own unit: a
# fraction of the level for the penetration and the snug fit, mm for the ulnar edge and the thumb, degrees for the
# angles. So a hold that ends on a constraint ends inside the level, not on it.
HOLD_MARGIN = 0.01
HOLD_ELBOW = 0.1                    # deg: how much further from the data than pass 1 left it the elbow may go
# the hold minimises the cost times this: the same minimum, with the objective of the constraints' order (the
# forearm's wall takes the cost to several hundred where the elbow is bent)
HOLD_SCALE = 1e-2
HOLD_STEP = 1e-7                    # rad and m: the forward differences' step
HOLD_OPTIONS = dict(maxiter=500, ftol=1e-9)
# the hold's constraints, in order: the levels of ``converged`` (data: the elbow against the data's angle), the
# wrist's flat range, the forearm's lower limit, then both sides of the shoulder's and the elbow's limits
HOLD = ('pen', 'snug', 'data+', 'data-', 'edge', 'thumb', 'dev+', 'dev-', 'flex+', 'flex-', 'forearm-', 'axial+',
        'axial-', 'elev+', 'elev-', 'plane+', 'plane-', 'elbow+', 'elbow-')
HOLD_UNIT = np.array([1.0] * 2 + [0.1] * 2 + [1.0] * 2 + [0.1] * 13)       # SLSQP sees the angles in tens of degrees
TERMS = ('pen', 'snug', 'wrist', 'limits', 'elbow', 'grip', 'knuckle', 'reg', 'thumb')
INFO = ('elbow', 'shoulder', 'plane', 'elev', 'axial', 'wrist_dev', 'wrist_flex', 'knuckle', 'forearm', 'edge', 'thumb')
FRONT_MUSCLES = dict(lb=('rectus abdominis', 'external oblique'), st=('pectoralis major',))


class IkNotConverged(RuntimeError):
    """An arm solve ended on a cap, or outside a level it must meet (CLI exit 7, one line). ``sample`` is the
    stroke sample, ``found`` what the solve ended on."""

    def __init__(self, sample, found, why=None):
        self.sample, self.found = sample, found
        super().__init__(why or 'the arm solve did not converge at sample %d: status %d, penetration %.4f, snug %.4f, '
                         'elbow %.1f against %.1f, ulnar edge %.4f of %.4f m, thumb %+.1f mm' % (
                             sample, found['status'], found['pen'], found['snug'], found['elbow'], found['target'],
                             found['edge'], found['edge_max'], 1e3 * found['thumb']))


# ---------------------------------------------------------------- the trunk's front

@dataclass(frozen=True, eq=False)
class Trunk:
    """What stands in front of the handle, in the rest spaces the squat ships it in."""
    lb: np.ndarray          # rectus abdominis and external oblique vertices, trunk rest space
    i0: np.ndarray          # their two-frame blend: the first frame's index in ``frames``
    w: np.ndarray           # and its weight out of 255
    frames: tuple           # the seven trunk frames the blend runs over
    thorax: np.ndarray      # pectoralis major and thorax-bone vertices, thorax rest space


def trunk(sh):
    """The trunk's front from the shipped squat: the abdominals of its trunk-blended set, its pectoralis major
    as /squat poses it (the arm in the squat's position: where the handle meets the trunk it is the ribs and the
    abdominals that stand in front), and the bones of the thorax group."""
    names = [m['name'].lower() for m in sh.meta['muscles']]

    def of(key, starts):
        ids = [i for i, n in enumerate(names) if n.startswith(starts)]
        return np.isin(sh.arr[f'{key}_mid'], ids)
    lbm = sh.meta['lbs']
    sel = of('lb', FRONT_MUSCLES['lb'])
    return Trunk(lb=sh.deq('lb', lbm)[sel], i0=sh.arr['lb_i0'][sel], w=sh.arr['lb_w'][sel], frames=tuple(lbm['frames']),
                 thorax=np.vstack([sh.deq('st', sh.man['st_meta'])[of('st', FRONT_MUSCLES['st'])], sh.bone('thorax')[0]]))


def trunk_points(tr, F):
    """The trunk's front vertices (n, 3) at the frames F (name -> 4x4)."""
    T = F['thorax']
    return np.vstack([cs.blend_trunk(tr.lb, tr.i0, tr.w, np.stack([F[n] for n in tr.frames])),
                      tr.thorax @ T[:3, :3].T + T[:3, 3]])


def body_front(P, handle_y, bend=0.0):
    """How far forward the handle's centre must stay for the bent handle to clear the points P (n, 3) within BAND_Y
    of its height and BAND_Z of the mid-plane: the most of x + |z| tan(bend) (rad), the handle's halves being nearer
    the rower than its centre by |z| tan(bend)."""
    band = (np.abs(P[:, 1] - handle_y) <= BAND_Y) & (np.abs(P[:, 2]) <= BAND_Z)
    if not band.any():
        raise ValueError(f'no body vertex within {BAND_Y} m of the handle height {handle_y:.3f} m')
    return float((P[band, 0] + np.abs(P[band, 2]) * np.tan(bend)).max())


def clearance(handle_x, handle_r, front):
    """Signed: the handle's surface ahead of the trunk's front (m). Negative when the handle is inside it."""
    return handle_x - handle_r - front


def lower_bound(front, handle_r):
    return front + handle_r + CLEARANCE


# ---------------------------------------------------------------- the arm at a sample, and the cost

def arm_at(arm, girdle_model, gp0, retraction, handle_r, elb=None):
    """The squat's arm with its shoulder girdle at ``retraction`` (deg) and the erg handle where the bar was. The
    girdle's five parameters are scaled together from the squat's own (gp0), as the stroke's acromion was. ``elb``:
    another elbow hinge, (axis, point) in thorax rest space, in place of the squat's; x[3] then turns the ulna about
    it. The squat's arm itself is not changed."""
    Rsc, Rs = girdle_model.girdle(retraction / gp0[0] * np.asarray(gp0, float))
    out = dataclasses.replace(arm, RSC=Rsc, RS=Rs, GH_NEW=tpts(Rs, arm.GH[None])[0], RB=handle_r)
    return out if elb is None else dataclasses.replace(out, ELB=(elb[0], elb[1], arm.ELB[2]))


@dataclass(frozen=True, eq=False)
class Problem:
    """One sample's solve: everything the cost reads that is not an unknown."""
    arm: object             # core.arm.Arm at this sample's girdle position, RB the handle's radius
    T_thorax: np.ndarray    # the thorax frame, 4x4
    handle_y: float
    bend: float             # rad: each half of the handle turned this far from straight, its end toward the rower
    edge_target: float      # m along the grip from the handle's centre: where the hand's ulnar bone edge is pulled
    edge_max: float         # and the furthest it may sit: the handle's end
    elbow: float            # the elbow's target (deg)
    ref: np.ndarray         # (21,) the arm angles the solution is pulled toward
    band: float = 0.0       # deg either side of the target inside which the elbow term is flat (errata row 17)


def handle_axis(T_thorax, handle_x, handle_y):
    """The handle's axis (x, y) in thorax rest space. Valid because the trunk frames are pure z rotations, so
    the axis, which runs along z, does too."""
    return tpts(inv(T_thorax), np.array([[handle_x, handle_y, 0.0]]))[0, :2]


def grip_line(T_thorax, handle_x, handle_y, bend):
    """The handle's right half as a line in thorax rest space: its centre (where the chain pulls) and the unit
    direction toward its end, turned ``bend`` (rad) from straight toward the rower."""
    Ti = inv(T_thorax)
    c = Ti[:3, :3] @ np.array([handle_x, handle_y, 0.0]) + Ti[:3, 3]
    return c, Ti[:3, :3] @ np.array([-np.sin(bend), 0.0, np.cos(bend)])


def along(P, c, u):
    """Points P (n, 3): their distance along the grip from the handle's centre, and from its axis."""
    D = P - c
    s = D @ u
    return s, np.linalg.norm(D - s[:, None] * u, axis=1)


def pronation(arm, C):
    """The forearm's own turn (deg, + pronation, 0 at neutral): how far the radius is turned against the ulna about
    the arm's pronation axis, less PRO_ZERO_DEG. It is x[4] in degrees less PRO_ZERO_DEG whatever the rest of the
    arm does: no landmark of the humerus is read, so the elbow cannot move it. It is a rotation angle, read back from
    the two bones' transforms, so it wraps: where x[4] passes half a turn either way the reading jumps by 360, which
    is about 99 degrees beyond either end of the forearm's range."""
    turn = Rot.from_matrix((inv(C['uln']) @ C['rad'])[:3, :3]).as_rotvec()
    return float(np.degrees(turn @ arm.PRO[0] / np.linalg.norm(arm.PRO[0]))) - PRO_ZERO_DEG


_HULLS = {}


def hand_hull(arm):
    """The hand's bones (core.skin parts 3 to 29) as (group, the vertices of each part's convex hull): the furthest
    point of a part along any direction is one of them, so the hand's edge along the grip is read from these."""
    key = id(arm.Pr)
    if key not in _HULLS:
        out = []
        for p in sorted(int(q) for q in np.unique(arm.pidr) if 3 <= q <= 29):
            P = arm.Pr[arm.pidr == p]
            out.append((group_of_pid(p), P[ConvexHull(P).vertices]))
        _HULLS[key] = (arm.Pr, out)                     # the array is held, so its id is not reused
    return _HULLS[key][1]


def thumb_height(arm, C, T_thorax, handle_y):
    """The thumb's distal phalanx (its centroid) above the handle's axis (m, world): <= 0 is underneath."""
    return float(tpts(T_thorax @ C[group_of_pid(THUMB_TIP)], arm.HV[THUMB_TIP]).mean(0)[1] - handle_y)


def shoulder(arm, C):
    """The shoulder readout (deg): the humerus's long axis against the thorax frame's long axis in the sagittal
    plane. 0 along the trunk (the arm hanging beside it), + forward."""
    gh, ec, _, _ = arm.hframe(C['hum'] @ arm.Tcur[0])
    d = ec - gh
    return float(np.degrees(np.arctan2(d @ arm.TF[:, 0], -(d @ arm.TF[:, 1]))))


def elbow(arm, C):
    """The elbow readout (deg): core.arm.Arm.elbow_flex."""
    return float(arm.elbow_flex(C))


def zxy_axial(R):
    """The third angle of the intrinsic Z-X-Y sequence (flexion, adduction, axial rotation: the order of the model
    file's acromial_r joint) of R, the humerus's ISB frame in the thorax's, in degrees, + external. Singular only
    at 90 degrees of adduction or abduction."""
    return -float(Rot.from_matrix(R).as_euler('ZXY', degrees=True)[2])


def axial(arm, Th):
    """The humerus's axial rotation against the thorax (deg, + external) at the humerus transform Th, in Z-X-Y
    (spec-759 errata row 14). The stroke's arm moves in the sagittal plane, from 119 degrees of flexion at the catch
    to 35 of extension at the finish: ISB's Y-X-Y turns its zero of axial rotation by 180 degrees between the two
    (its plane of elevation goes from +90 to -90), Z-X-Y keeps one zero along the whole plane. On the sagittal plane
    the two differ by exactly 90 degrees: Z-X-Y = Y-X-Y - 90 in flexion and + 90 in extension."""
    H, _, _ = arm.hum_frame(Th)
    return zxy_axial(arm.TF.T @ H)


def terms(x, handle_x, p, forearm_wall=True):
    """The cost's terms (TERMS) at arm angles x (21,) and handle position handle_x, and the angles they are read
    from (INFO). The hand-in-handle penetration, the snug fit and the flat wrist are the squat's bar-grip
    expressions (core/arm.py:cost3), measured from the grip's own axis. ``forearm_wall`` False leaves the forearm's
    upper limit out of the cost (pass 1); its lower one stays."""
    arm = p.arm
    C = arm.transforms(x)
    c, u = grip_line(p.T_thorax, handle_x, p.handle_y, p.bend)
    g = {q: along(tpts(C[group_of_pid(q)], arm.HV[q]), c, u)[1] - arm.RB for q in arm.HP}
    t = {}
    t['pen'] = sum(1e4 * np.sum(np.maximum(0, arm.MARG[q] - g[q]) ** 2) for q in arm.HP)
    snug = 0.0
    for mc, p1, p2, p3 in arm.CH.values():
        snug += 3e3 * (min(g[p1].min(), g[p2].min()) - arm.MARG[p1]) ** 2 + 3e3 * (g[p3].min() - arm.MARG[p3]) ** 2 \
            + 2e3 * (g[mc].min() - 0.009) ** 2
    t['snug'] = snug + 1e3 * (min(g[28].min(), g[29].min()) - arm.MARG[28]) ** 2
    dev, fl, _ = arm.wrist_angles(C)
    t['wrist'] = 3e2 * (max(0, np.radians(abs(dev) - WRIST_DEV)) ** 2 + max(0, np.radians(fl - WRIST_FLEX[1])) ** 2
                        + max(0, np.radians(WRIST_FLEX[0] - fl)) ** 2) \
        + 2 * np.radians(fl) ** 2 + 2 * np.radians(dev) ** 2
    Th = C['hum'] @ arm.Tcur[0]
    a = arm.isb_angles(Th)
    ef = elbow(arm, C)
    at = dict(axial=axial(arm, Th), elev=a['elev'], plane=a['plane'], elbow=ef, forearm=pronation(arm, C))
    over = {k: max(0, np.radians(at[k] - hi)) for k, (lo, hi) in LIMITS.items()}
    if not forearm_wall:
        over['forearm'] = 0
    t['limits'] = WALL * sum(over[k] ** 2 + max(0, np.radians(lo - at[k])) ** 2 for k, (lo, hi) in LIMITS.items())
    t['elbow'] = 2e2 * np.radians(max(0.0, abs(ef - p.elbow) - p.band)) ** 2
    s = np.concatenate([along(tpts(C[grp], P), c, u)[0] for grp, P in hand_hull(arm)])
    edge = float(s.max())
    smooth = EDGE_TAU * float(logsumexp(s / EDGE_TAU))          # what the cost sees: smooth, at most 0.7 mm above
    t['grip'] = 5e2 * (smooth - p.edge_target) ** 2
    t['knuckle'] = 1e4 * max(0.0, smooth - p.edge_target) ** 2
    t['reg'] = 0.004 * np.sum(((x - p.ref) / arm.SIG) ** 2)
    tip = thumb_height(arm, C, p.T_thorax, p.handle_y)
    t['thumb'] = 1e4 * max(0.0, tip) ** 2
    return t, dict(elbow=ef, shoulder=shoulder(arm, C), plane=a['plane'], elev=a['elev'], axial=at['axial'],
                   wrist_dev=dev, wrist_flex=fl, knuckle=float(arm.mc3z(C)), forearm=at['forearm'], edge=edge,
                   thumb=tip)


def _unknowns(z, fingers):
    """Arm angles (21,) and handle x from the unknowns: all 22, or 8 with the fingers and thumb frozen."""
    return (z[:-1], z[-1]) if fingers is None else (np.r_[z[:-1], fingers], z[-1])


def cost(z, p, fingers=None, forearm_wall=True):
    x, handle_x = _unknowns(z, fingers)
    return sum(terms(x, handle_x, p, forearm_wall)[0].values())


# ---------------------------------------------------------------- the solves

def _solve(z0, p, bounds, options, fingers=None):
    """Pass 1: one L-BFGS-B run from z0 with both caps passed, the forearm's upper wall left out of the cost. If its
    line search gives up (status 2, not a cap), it is restarted once from where it stopped, the evaluations and
    iterations of both counted; what the restart ends on stands. ``reproduced`` on the result: the restart ended on
    status 2 too, within SAME_POINT of where it began (spec-759 errata row 27). Returns the result, the terms (the
    wall left out of them too) and the angles."""
    lo, hi = bounds[-1]
    z0 = np.r_[z0[:-1], np.clip(z0[-1], lo, hi)]
    r = minimize(cost, z0, args=(p, fingers, False), method='L-BFGS-B', bounds=bounds,
                 options=dict(maxfun=options['maxfun'], maxiter=options['maxiter']))
    r.reproduced = False
    if r.status == ABNORMAL:
        r2 = minimize(cost, r.x, args=(p, fingers, False), method='L-BFGS-B', bounds=bounds,
                      options=dict(maxfun=options['maxfun'], maxiter=options['maxiter']))
        r2.nfev, r2.nit = r2.nfev + r.nfev, r2.nit + r.nit
        r2.reproduced = bool(r2.status == ABNORMAL and np.abs(r2.x - r.x).max() <= SAME_POINT)
        r = r2
    t, info = terms(*_unknowns(r.x, fingers), p, forearm_wall=False)
    return r, t, info


def room(t, info, p, elbow_room):
    """How far inside each of the hold's levels and limits a pose is (HOLD's order; negative: past it), each in its
    own unit: a fraction of the level for the penetration and the snug fit, mm for the ulnar edge and the thumb,
    degrees for the angles. ``elbow_room``: how far from the data's angle the elbow may be (deg)."""
    e = info['elbow'] - p.elbow
    out = [1 - t['pen'] / IK_PEN_OK, 1 - t['snug'] / IK_SNUG_OK, elbow_room - e, elbow_room + e,
           1e3 * (p.edge_max - info['edge']), -1e3 * info['thumb'],
           WRIST_DEV - info['wrist_dev'], WRIST_DEV + info['wrist_dev'],
           WRIST_FLEX[1] - info['wrist_flex'], info['wrist_flex'] - WRIST_FLEX[0], info['forearm'] - FOREARM[0]]
    for k in ('axial', 'elev', 'plane', 'elbow'):
        out += [LIMITS[k][1] - info[k], info[k] - LIMITS[k][0]]
    return np.array(out)


def hold(z, p, bounds, fingers, elbow_sd, elbow_free, sample):
    """Pass 2 of ``sample``: from z, where pass 1 ended (the seven arm angles and the handle's x, ``fingers``
    frozen), the whole cost is minimised, the forearm's wall at full weight, with every level of ``converged``, the
    wrist's flat range and every limit but the forearm's upper one held as constraints (HOLD), each HOLD_MARGIN
    inside itself, and the elbow no further from the data's angle than ``elbow_free`` (pass 1's, deg) plus
    HOLD_ELBOW. The forearm's wall is then the one thing that gives way, and only as far as the others make it.

    SLSQP; the objective's gradient and the constraints' Jacobian come from one set of forward differences. The hold
    stands only if SLSQP ends on a tolerance (status 0), every level of ``converged`` is met and nothing is past its
    level or limit; anything else is refused. Returns the result, the terms and the angles; on the result, ``room``
    is ``room`` where it ended, nfev counts every evaluation of the cost (the differences' too) and fun is the cost
    itself."""
    elbow_room = abs(elbow_free - p.elbow) + HOLD_ELBOW
    seen, count = {}, [0]

    def at(v):
        count[0] += 1
        t, info = terms(*_unknowns(v, fingers), p)
        return HOLD_SCALE * sum(t.values()), (room(t, info, p, elbow_room) - HOLD_MARGIN) * HOLD_UNIT

    def value(v):
        key = v.tobytes()
        if key not in seen:
            seen[key] = at(v)
        return seen[key]

    def slope(v):
        key = b'slope' + v.tobytes()
        if key not in seen:
            f0, c0 = value(v)
            g, J = np.zeros(len(v)), np.zeros((len(c0), len(v)))
            for j in range(len(v)):
                w = v.copy()
                w[j] += HOLD_STEP
                f1, c1 = at(w)
                g[j], J[:, j] = (f1 - f0) / HOLD_STEP, (c1 - c0) / HOLD_STEP
            seen[key] = g, J
        return seen[key]

    r = minimize(lambda v: value(v)[0], np.r_[z[:-1], np.clip(z[-1], *bounds[-1])], jac=lambda v: slope(v)[0],
                 method='SLSQP', bounds=bounds, options=dict(HOLD_OPTIONS),
                 constraints=[dict(type='ineq', fun=lambda v: value(v)[1], jac=lambda v: slope(v)[1])])
    t, info = terms(*_unknowns(r.x, fingers), p)
    r.room, r.nfev, r.fun = room(t, info, p, elbow_room), count[0], float(sum(t.values()))
    f = found(r, t, info, p)
    if not (r.status == 0 and converged(f, elbow_sd) and r.room.min() >= 0.0):
        tight = int(np.argmin(r.room))
        raise IkNotConverged(sample, f, 'the hold did not stand at sample %d: SLSQP status %d after %d iterations; %s; '
                             'the least room is %s\'s, %+.3g' % (sample, r.status, r.nit, levels(f, elbow_sd),
                                                               HOLD[tight], r.room[tight]))
    return r, t, info


def accepted(r):
    """A solve's ending that may stand (errata row 27): stopped on a tolerance (status 0), or its line search gave
    up (status 2) and a restart from that point reproduced it. An evaluation or iteration cap never stands."""
    return r.status == 0 or (r.status == ABNORMAL and bool(getattr(r, 'reproduced', False)))


def found(r, t, info, p):
    """What a solve ended on, as IkNotConverged reports it."""
    return dict(status=int(r.status), nfev=int(r.nfev), nit=int(r.nit), cost=float(r.fun), pen=float(t['pen']),
                snug=float(t['snug']), elbow=float(info['elbow']), target=float(p.elbow),
                knuckle=float(info['knuckle']), edge=float(info['edge']), edge_max=float(p.edge_max),
                thumb=float(info['thumb']), reproduced=bool(getattr(r, 'reproduced', False)))


def converged(f, elbow_sd):
    """The solve stopped on a tolerance (status 0), or its line search gave up and a restart reproduced it (status 2,
    errata row 27; never a cap); the hand is not inside the handle beyond the level the squat's own grip has, it is
    closed on the handle at least as snugly as the squat's own hand on its bar (errata row 16), the elbow is within
    one SD of the data across its subjects, the whole hand is on the grip (its ulnar bone edge not past the
    handle's end) and the thumb is underneath (errata row 23)."""
    ends = f['status'] == 0 or (f['status'] == ABNORMAL and f.get('reproduced', False))
    return (ends and f['pen'] <= IK_PEN_OK and f['snug'] <= IK_SNUG_OK
            and abs(f['elbow'] - f['target']) <= IK_ELBOW_SD * elbow_sd and f['edge'] <= f['edge_max']
            and f['thumb'] <= 0.0)


def stands(r, t, info, p, elbow_sd):
    """Errata row 27, for every solve (a carried step's and the grip stage's first solve as much as a sample's): a
    tolerance stop (status 0) stands; a line search that gave up (status 2) stands only when its restart reproduced
    it and every level of ``converged`` is met, the elbow against the problem's own target and ``elbow_sd`` (a
    carried step's both carried the same fraction of the way); a cap never stands."""
    return r.status == 0 or converged(found(r, t, info, p), elbow_sd)


def levels(f, elbow_sd):
    """A solve's levels as one line of the stage's log."""
    return ('penetration %.4f, snug %.4f, elbow %.1f against %.1f (SD %.1f), ulnar edge %.4f of %.4f m, thumb %+.1f '
            'mm' % (f['pen'], f['snug'], f['elbow'], f['target'], elbow_sd, f['edge'], f['edge_max'],
                    1e3 * f['thumb']))


CARRY_IN = 0.020                    # m: the grip stage solves each start first with the hand this far further in
ABNORMAL = 2                        # L-BFGS-B's status when its line search gives up (not a cap): restarted once
SAME_POINT = 1e-6                   # rad and m: a restart that ends on status 2 this close to where it began reproduces it
START_DEG_M = 0.005                 # the overhand start's fit: a degree outside the elbow's target or the forearm's
#                                     range weighs as 5 mm of the hand off its place


def overhand_starts(p, x_squat, base, handle_bounds, seed=7):
    """The grip stage's five starts (errata row 23). The squat's own closed hand is turned about its bar's axis until
    its palm faces the floor at this sample, its bar's axis laid along the grip's, and moved onto the grip with the
    hand's ulnar edge at its target. The arm and the handle's x are fitted to that hand by least squares, the fingers
    and thumb kept as the squat closed them, the elbow pulled to its target and the forearm held inside its range.
    Then four more: that start with its first seven angles moved up to ±15° at random (as the #754 spike's starts
    were)."""
    arm = p.arm
    Cs = base.transforms(x_squat)
    P = np.vstack([arm.HV[q] for q in arm.HV if group_of_pid(q) == 'hand'])
    Q = tpts(Cs['hand'], np.vstack([base.HV[q] for q in base.HV if group_of_pid(q) == 'hand']))
    rs = tpts(Cs['rad'] @ base.Tcur[2], base.RS_[None])[0]
    us = tpts(Cs['uln'] @ base.Tcur[1], base.US_[None])[0]
    em, el = (tpts(Cs['hum'] @ base.Tcur[0], q[None])[0] for q in (base.EPI_M, base.EPI_L))
    fa = (rs + us) / 2 - (em + el) / 2
    fa = fa / np.linalg.norm(fa)
    rd = (rs - us) - ((rs - us) @ fa) * fa
    palm = np.cross(rd / np.linalg.norm(rd), fa)
    pitch = np.degrees(np.arctan2(p.T_thorax[1, 0], p.T_thorax[0, 0]))
    turn = Rot.from_rotvec([0, 0, np.radians(-90.0 - pitch - np.degrees(np.arctan2(palm[1], palm[0])))])
    bar = np.r_[base.BAR, 0.0]
    hull = [(grp, tpts(Cs[grp], V)) for grp, V in hand_hull(base)]

    def target(hx):
        c, u = grip_line(p.T_thorax, hx, p.handle_y, p.bend)
        lay = Rot.align_vectors([u], [[0.0, 0.0, 1.0]])[0] * turn
        ulnar = max(float(along(lay.apply(V - bar) + c, c, u)[0].max()) for _, V in hull)
        return lay.apply(Q - bar) + c + (p.edge_target - ulnar) * u

    def resid(y):
        C = arm.transforms(np.r_[y[:7], x_squat[7:]])
        f = pronation(arm, C)
        miss = [arm.elbow_flex(C) - p.elbow, max(0.0, f - FOREARM[1]) + min(0.0, f - FOREARM[0])]
        return np.r_[(tpts(C['hand'], P) - target(y[7])).ravel(), START_DEG_M * np.array(miss)]
    lo, hi = handle_bounds
    y0 = np.r_[x_squat[:3], np.radians(8.0), x_squat[4:7], 0.5 * (lo + hi)]
    y = least_squares(resid, y0, bounds=(np.r_[[-np.inf] * 7, lo], np.r_[[np.inf] * 7, hi])).x
    rng = np.random.default_rng(seed)
    starts = [np.r_[y[:7], x_squat[7:], y[7]]]
    for _ in range(4):
        starts.append(np.r_[y[:7] + np.radians(rng.uniform(-15, 15, 7)), x_squat[7:], y[7]])
    return starts


def grip(p, x_squat, base, handle_bounds, elbow_sd, options=GRIP_OPTIONS, log=print):
    """The grip stage: all 22 unknowns at the catch from each overhand start, in their order. Each start is solved
    first with the hand CARRY_IN further in, then from there at its own target: the hand closes on the grip more
    surely away from its end and is then carried out. A first solve that does not stand (``stands``, against
    ``elbow_sd``, the catch's) stands for the start: its status is kept and the start is never converged. Returns
    one (result, terms, angles) per start, the evaluations and iterations of both solves counted."""
    bounds = [(None, None)] * len(x_squat) + [handle_bounds]
    inner = dataclasses.replace(p, edge_target=p.edge_target - CARRY_IN)
    out = []
    for z0 in overhand_starts(p, x_squat, base, handle_bounds):
        r0, t0, info0 = _solve(z0, inner, bounds, options)
        r, t, info = _solve(r0.x, p, bounds, options)
        r.nfev, r.nit = r.nfev + r0.nfev, r.nit + r0.nit
        if r0.status == ABNORMAL:
            log('  grip start %d, its solve %d mm in: status 2, %s by its restart; %s' % (
                len(out) + 1, round(1e3 * CARRY_IN), 'reproduced' if r0.reproduced else 'not reproduced',
                levels(found(r0, t0, info0, inner), elbow_sd)))
        if not stands(r0, t0, info0, inner, elbow_sd):
            r.status, r.reproduced = r0.status, False
        out.append((r, t, info))
        log('  grip start %d: status %d%s, %d evaluations, %d iterations, cost %.4f, penetration %.4f, snug %.4f' % (
            len(out), r.status, ' (reproduced by its restart)' if r.status == ABNORMAL and r.reproduced else '',
            r.nfev, r.nit, r.fun, t['pen'], t['snug']))
    return out


@dataclass(frozen=True, eq=False)
class Stroke:
    """What the arm solve needs of the stroke and the erg, per sample."""
    arms: list              # core.arm.Arm per sample (49), each at its girdle position
    thorax: np.ndarray      # (49, 4, 4)
    hip_x: np.ndarray       # (49,)
    front: np.ndarray       # (49,) the trunk's front at handle height
    elbow: np.ndarray       # (49,) target (deg)
    elbow_sd: np.ndarray    # (49,) its SD across the subjects
    girdle: np.ndarray      # (49,) shoulder-girdle retraction (deg)
    base: object            # the squat's core.arm.Arm, from which a carry's in-between girdle positions are built
    girdle_model: object    # its girdle model
    gp0: np.ndarray         # and the squat's own girdle parameters
    handle_y: float
    handle_r: float
    bend: float             # rad (Problem.bend)
    edge_target: float      # m along the grip (Problem.edge_target)
    edge_max: float         # m along the grip: the handle's end
    elb: object = None      # the hinge ``arms`` were given (arm_at's ``elb``), for a carry's in-between arms


def problem(st, k, ref):
    return Problem(arm=st.arms[k], T_thorax=st.thorax[k], handle_y=st.handle_y, bend=st.bend,
                   edge_target=st.edge_target, edge_max=st.edge_max, elbow=float(st.elbow[k]), ref=ref)


def handle_bounds(st, k):
    return (lower_bound(st.front[k], st.handle_r), st.hip_x[k] + HANDLE_FWD)


def _between(Ta, Tb, f):
    """The thorax frame a fraction f of the way from Ta to Tb: its angle about z and its origin linear in f (the
    stroke's trunk frames are pure z rotations; stroke.py builds them so)."""
    th = [np.arctan2(T[1, 0], T[0, 0]) for T in (Ta, Tb)]
    a = th[0] + f * ((th[1] - th[0] + np.pi) % (2 * np.pi) - np.pi)
    T = np.eye(4)
    T[:2, :2] = [[np.cos(a), -np.sin(a)], [np.sin(a), np.cos(a)]]
    T[:3, 3] = Ta[:3, 3] + f * (Tb[:3, 3] - Ta[:3, 3])
    return T


def _implied(Ta, handle_x, Tb, handle_y):
    """Where the hand's grip axis goes (world x, y) when the arm angles are kept and the thorax frame moves Ta ->
    Tb."""
    ax = handle_axis(Ta, handle_x, handle_y)
    return (Tb @ np.array([ax[0], ax[1], 0.0, 1.0]))[:2]


def carry(st, a, b, za, fingers, options=SAMPLE_OPTIONS, log=None):
    """Sample a's solution za (the seven arm angles and the handle's x) carried to sample b (errata row 15): the
    trunk, the girdle, the elbow's target and the handle's bounds move a fraction of the way at each step, each
    step solved from the one before and pulled toward it. The number of steps keeps the handle within STEP of the
    hand. The last step is the per-sample solve at sample b, pulled toward sample a's solution. If that solve ends
    with the handle on its trunk bound and a level of ``converged`` missed, it is run again from the same start with
    the elbow term flat inside one SD of the data (errata row 17: there the trunk stops the handle short of where
    the data's elbow angle would put it, and the term's pull only presses the hand into the handle).
    Every solve here is pass 1; the chain then holds the sample (``hold``).
    Returns sample b's unknowns (8,), the last step's result, terms, angles and problem, the step count, and
    whether the band was used. A step that ends on a cap is refused at once."""
    m = abs(_implied(st.thorax[a], za[-1], st.thorax[b], st.handle_y)[1] - st.handle_y)
    n = max(1, int(np.ceil(m / STEP)))
    z, T_prev = za.copy(), st.thorax[a]
    for s in range(1, n + 1):
        if s < n:
            f = s / n

            def lerp(v):
                return float(v[a] + f * (v[b] - v[a]))
            T = _between(st.thorax[a], st.thorax[b], f)
            p = Problem(arm=arm_at(st.base, st.girdle_model, st.gp0, lerp(st.girdle), st.handle_r, st.elb), T_thorax=T,
                        handle_y=st.handle_y, bend=st.bend, edge_target=st.edge_target, edge_max=st.edge_max,
                        elbow=lerp(st.elbow),
                        ref=np.r_[z[:7], fingers])
            bounds = (lower_bound(lerp(st.front), st.handle_r), lerp(st.hip_x) + HANDLE_FWD)
            sd = lerp(st.elbow_sd)
        else:
            T = st.thorax[b]
            p = problem(st, b, np.r_[za[:7], fingers])
            bounds = handle_bounds(st, b)
            sd = float(st.elbow_sd[b])
        z0 = np.r_[z[:7], _implied(T_prev, z[-1], T, st.handle_y)[0]]
        r, t, info = _solve(z0, p, [(None, None)] * 7 + [bounds], options, fingers)
        if not stands(r, t, info, p, sd):       # a cap, or a line search failure not reproduced or missing a level
            raise IkNotConverged(b, found(r, t, info, p))
        if r.status == ABNORMAL and log:
            log('  sample %d, step %d of %d: status 2, reproduced by its restart, every level met (errata row 27); %s'
                % (b, s, n, levels(found(r, t, info, p), sd)))
        z, T_prev = r.x.copy(), T
    band = bool(z[-1] <= bounds[0] + ON_BOUND
                and not converged(found(r, t, info, p), st.elbow_sd[b]))
    if band:
        p = dataclasses.replace(p, band=IK_ELBOW_SD * float(st.elbow_sd[b]))
        r, t, info = _solve(z0, p, [(None, None)] * 7 + [bounds], options, fingers)
        if not stands(r, t, info, p, sd):
            raise IkNotConverged(b, found(r, t, info, p))
        if r.status == ABNORMAL and log:
            log('  sample %d, the elbow band\'s solve: status 2, reproduced by its restart, every level met (errata '
                'row 27); %s' % (b, levels(found(r, t, info, p), sd)))
        z = r.x.copy()
    return z, r, t, info, p, n, band


def _chain(st, g, p0, drive, options, log):
    """The grip g (result, terms, angles of the grip stage; p0 its problem) held at the catch, carried along the
    drive to the finish, then round until the finish comes back within LAP_RAD of where the lap started. Each sample
    is carried (pass 1), then held (pass 2): what is kept, carried on and read for the lap's closure is the hold's,
    and a hold that does not stand refuses the chain. Returns the closing lap's samples."""
    ns = len(st.arms)
    last = ns - 1                                               # the closing copy of sample 0
    fingers = g[0].x[7:-1].copy()
    out = dict(x=np.zeros((ns, 21)), handle_x=np.zeros(ns), terms=np.zeros((ns, len(TERMS))),
               info=np.zeros((ns, len(INFO))), nfev=np.zeros(ns, int), nit=np.zeros(ns, int),
               status=np.zeros(ns, int), steps=np.zeros(ns, int), band=np.zeros(ns, bool), fingers=fingers,
               forearm_free=np.zeros(ns), elbow_free=np.zeros(ns), hold=np.zeros((ns, 3), int),
               on_limit=np.zeros((ns, len(HOLD)), bool))
    count = dict(solves=0, nfev=0)

    def held(b, z, r, free, p, n, band):
        """Sample b, where pass 1 ended at z (its result r, its angles ``free``, its problem p): held, and kept."""
        try:
            h, t, info = hold(z, p, [(None, None)] * 7 + [handle_bounds(st, b)], fingers, float(st.elbow_sd[b]),
                              free['elbow'], b)
        except IkNotConverged as e:
            e.partial = out
            raise
        out['x'][b], out['handle_x'][b] = np.r_[h.x[:7], fingers], h.x[-1]
        out['terms'][b], out['info'][b] = [t[k] for k in TERMS], [info[k] for k in INFO]
        out['nfev'][b], out['nit'][b], out['status'][b], out['steps'][b] = r.nfev, r.nit, r.status, n
        out['band'][b] = band
        out['forearm_free'][b], out['elbow_free'][b] = free['forearm'], free['elbow']
        out['hold'][b], out['on_limit'][b] = (h.status, h.nit, h.nfev), h.room <= 2 * HOLD_MARGIN
        return h.x.copy()

    def sample(a, b, za):
        try:
            z, r, t, info, p, n, band = carry(st, a, b, za, fingers, options, log)
        except IkNotConverged as e:
            e.partial = out
            raise
        count['solves'] += n
        return held(b, z, r, info, p, n, band)

    warm = held(0, np.r_[g[0].x[:7], g[0].x[-1]], g[0], g[2], p0, 0, False)
    for k in range(1, drive + 1):
        warm = sample(k - 1, k, warm)
    log('the grip carried along the drive: %d steps' % count['solves'])
    order = list(range(drive, last)) + list(range(0, drive + 1))    # finish, recovery, catch, drive, finish again
    changes = []
    for lap in range(MAX_LAPS):
        start = warm.copy()
        for a, b in zip(order[:-1], order[1:]):
            warm = sample(a, b, warm)
        changes.append(float(np.abs(warm[:7] - start[:7]).max()))
        log('lap %d: %d steps so far; the finish came back %.5f rad and %.5f m from where it started; largest '
            'penetration term %.4f, largest snug term %.4f; the elbow\'s band used at samples %s' % (
                lap + 1, count['solves'], changes[-1], abs(warm[-1] - start[-1]), out['terms'][:last, 0].max(),
                out['terms'][:last, 1].max(), np.flatnonzero(out['band'][:last]).tolist()))
        if changes[-1] < LAP_RAD:
            break
    else:
        e = IkNotConverged(drive, dict(lap_change=changes), 'the arm solve did not close: after %d laps the finish '
                           'still moves %.4f rad a lap (limit %g)' % (MAX_LAPS, changes[-1], LAP_RAD))
        e.partial = out
        raise e
    for k in ('x', 'handle_x', 'terms', 'info', 'nfev', 'nit', 'status', 'steps', 'band', 'forearm_free', 'elbow_free',
              'hold', 'on_limit'):
        out[k][last] = out[k][0]
    out['lap_change'] = np.array(changes)
    out['solves'] = count['solves']
    return out


def solve(st, x_squat, drive, log=print, grip_options=GRIP_OPTIONS, sample_options=SAMPLE_OPTIONS):
    """The whole stroke. ``drive``: the finish's sample index (the stroke's 19). Returns a dict of arrays: x
    (49, 21), handle_x (49), fingers (14), terms (49, 9) and info (49, 11) of the held samples, nfev, nit, status
    (pass 1's last solve), steps, band (49), forearm_free and elbow_free (49: pass 1's turn and elbow), hold (49, 3:
    the hold's status, iterations and evaluations), on_limit (49, 19: the constraints of HOLD a held sample is within
    two margins of), grip_runs (5, 6), grip_start, grip_x (22), lap_change (laps,). Raises IkNotConverged with
    ``partial`` set to what was solved so far."""
    p0 = problem(st, 0, x_squat)
    grips = grip(p0, x_squat, st.base, handle_bounds(st, 0), float(st.elbow_sd[0]), grip_options, log)
    met = [converged(found(r, t, info, p0), st.elbow_sd[0]) for r, t, info in grips]
    runs = np.array([(r.status, r.nfev, r.nit, r.fun, t['pen'], t['snug']) for r, t, info in grips], float)
    order = sorted((i for i in range(len(grips)) if met[i]), key=lambda i: grips[i][0].fun)
    if not order:
        best = min(range(len(grips)), key=lambda i: grips[i][0].fun)
        e = IkNotConverged(0, found(*grips[best], p0))
        e.partial = dict(grip_runs=runs)
        raise e
    log('grip starts meeting every level at the catch, lowest cost first: %s' % ', '.join(str(i + 1) for i in order))
    for i in order:
        try:
            out = _chain(st, grips[i], p0, drive, sample_options, log)
        except IkNotConverged as e:
            log('grip start %d cannot be carried round: %s' % (i + 1, e))
            if i == order[-1]:
                e.partial = dict(getattr(e, 'partial', {}), grip_runs=runs)
                raise
            continue
        out.update(grip_runs=runs, grip_start=i + 1, grip_x=grips[i][0].x.copy())
        log('grip start %d carried all the way round' % (i + 1))
        return out
