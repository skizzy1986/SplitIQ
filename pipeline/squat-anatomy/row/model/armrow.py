"""The rowing arm solve (#759): the squat's arm and hand closed on the erg handle at each of the stroke's 49
samples. Everything here is modelled; the elbow's target is the measured one (Engstrom et al. 2023, group mean).

The handle rides a horizontal line at the erg table's handle height, across the mid-plane; where along that line
it sits is solved with the arm. Two stages:

Grip, once, at the catch: all 21 arm and hand angles and the handle's x, from five cold starts. The fingers and
thumb of the grip taken are then frozen: the grip does not change through the stroke.

Per sample: the shoulder (a rotation vector), the elbow, the forearm's pronation, the wrist's two angles and the
handle's x. Each sample's solution is carried to the next in steps (spec-759 errata row 15): the trunk, the
shoulder girdle, the elbow's target and the handle's bounds move a fraction of the way at each step, so the
handle never leaves the closed hand; the last step is the per-sample solve. The chain carries the grip along the
drive, then goes round (finish, recovery, catch, drive, finish) until the finish comes back where it started.

The grip taken (errata row 15, a rule fixed before any stroke was solved): of the cold starts whose grip meets
every level of ``converged`` at the catch, lowest cost first, the first whose chain goes all the way round with
every sample converged.

The cost: the hand neither inside the handle nor off it, a flat wrist, the shoulder and elbow within their limits
(the humerus's axial rotation within a measured range, read in the Z-X-Y sequence; its plane of elevation,
elevation and the elbow within the #754 spike's estimates), the elbow at the data's angle (flat inside one SD of it
at a sample where the trunk stops the handle short of it: errata row 17), the third knuckle 0.19 m from the
mid-plane and on the handle, and a small pull toward the previous sample. There is no shoulder-angle term: with the hands on the handle and the elbow from the data, the
shoulder follows from geometry. And there is no body term: the handle is kept out of the trunk by a bound, its x
no nearer than the posed trunk's front at handle height plus the handle's radius plus 5 mm.

A solve that ends on an evaluation or iteration cap, or whose hand, elbow or knuckle is outside its level, is
refused (IkNotConverged): no limit, tolerance or clearance is loosened to get past it.
"""
import dataclasses
from dataclasses import dataclass

import numpy as np
from scipy.optimize import minimize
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
LIMITS = dict(axial=AXIAL, elev=(0, 120), plane=(-100, 110), elbow=(0, 145))
CLEARANCE = 0.005                   # m between the handle's surface and the trunk's front
BAND_Y, BAND_Z = 0.04, 0.20         # the trunk's front is read within this of the handle's height and the mid-plane
KNUCKLE_INSET = 0.04                # the third knuckle stays this far inside the end of the handle
HANDLE_FWD = 1.2                    # the handle's x is searched no further than this ahead of the hip centre
GRIP_OPTIONS = dict(maxfun=100000, maxiter=5000)
SAMPLE_OPTIONS = dict(maxfun=20000, maxiter=2000)
MAX_LAPS, LAP_RAD = 3, 1e-3
STEP = 0.005                        # m: the most the handle moves against the hand in one step of a carry
ON_BOUND = 1e-6                     # m: a handle this close to its lower bound is on it (L-BFGS-B projects onto it)
GRIP_HANDLE_FWD = 0.6               # where the cold starts put the handle, ahead of the hip centre
TERMS = ('pen', 'snug', 'wrist', 'limits', 'elbow', 'grip', 'knuckle', 'reg')
INFO = ('elbow', 'shoulder', 'plane', 'elev', 'axial', 'wrist_dev', 'wrist_flex', 'knuckle')
FRONT_MUSCLES = dict(lb=('rectus abdominis', 'external oblique'), st=('pectoralis major',))


class IkNotConverged(RuntimeError):
    """An arm solve ended on a cap, or outside a level it must meet (CLI exit 7, one line). ``sample`` is the
    stroke sample, ``found`` what the solve ended on."""

    def __init__(self, sample, found, why=None):
        self.sample, self.found = sample, found
        super().__init__(why or 'the arm solve did not converge at sample %d: status %d, penetration %.4f, snug %.4f, '
                         'elbow %.1f against %.1f, knuckle %.3f' % (sample, found['status'], found['pen'],
                                                                    found['snug'], found['elbow'], found['target'],
                                                                    found['knuckle']))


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


def body_front(P, handle_y):
    """The furthest forward (max x) of the points P (n, 3) that are within BAND_Y of the handle's height and
    BAND_Z of the mid-plane."""
    band = (np.abs(P[:, 1] - handle_y) <= BAND_Y) & (np.abs(P[:, 2]) <= BAND_Z)
    if not band.any():
        raise ValueError(f'no body vertex within {BAND_Y} m of the handle height {handle_y:.3f} m')
    return float(P[band, 0].max())


def clearance(handle_x, handle_r, front):
    """Signed: the handle's surface ahead of the trunk's front (m). Negative when the handle is inside it."""
    return handle_x - handle_r - front


def lower_bound(front, handle_r):
    return front + handle_r + CLEARANCE


# ---------------------------------------------------------------- the arm at a sample, and the cost

def arm_at(arm, girdle_model, gp0, retraction, handle_r):
    """The squat's arm with its shoulder girdle at ``retraction`` (deg) and the erg handle where the bar was. The
    girdle's five parameters are scaled together from the squat's own (gp0), as the stroke's acromion was."""
    Rsc, Rs = girdle_model.girdle(retraction / gp0[0] * np.asarray(gp0, float))
    return dataclasses.replace(arm, RSC=Rsc, RS=Rs, GH_NEW=tpts(Rs, arm.GH[None])[0], RB=handle_r)


@dataclass(frozen=True, eq=False)
class Problem:
    """One sample's solve: everything the cost reads that is not an unknown."""
    arm: object             # core.arm.Arm at this sample's girdle position, RB the handle's radius
    T_thorax: np.ndarray    # the thorax frame, 4x4
    handle_y: float
    grip_z: float           # where the third knuckle sits from the mid-plane
    knuckle_max: float      # and the furthest it may sit
    elbow: float            # the elbow's target (deg)
    ref: np.ndarray         # (21,) the arm angles the solution is pulled toward
    band: float = 0.0       # deg either side of the target inside which the elbow term is flat (errata row 17)


def handle_axis(T_thorax, handle_x, handle_y):
    """The handle's axis (x, y) in thorax rest space. Valid because the trunk frames are pure z rotations, so
    the axis, which runs along z, does too."""
    return tpts(inv(T_thorax), np.array([[handle_x, handle_y, 0.0]]))[0, :2]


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


def terms(x, handle_x, p):
    """The cost's terms (TERMS) at arm angles x (21,) and handle position handle_x, and the angles they are read
    from (INFO). The hand-in-handle penetration, the snug fit and the flat wrist are the squat's bar-grip
    expressions (core/arm.py:cost3), the handle standing where the bar did."""
    arm = p.arm
    C = arm.transforms(x)
    axis = handle_axis(p.T_thorax, handle_x, p.handle_y)
    g = {q: np.hypot(*(tpts(C[group_of_pid(q)], arm.HV[q])[:, :2] - axis).T) - arm.RB for q in arm.HP}
    t = {}
    t['pen'] = sum(1e4 * np.sum(np.maximum(0, arm.MARG[q] - g[q]) ** 2) for q in arm.HP)
    snug = 0.0
    for mc, p1, p2, p3 in arm.CH.values():
        snug += 3e3 * (min(g[p1].min(), g[p2].min()) - arm.MARG[p1]) ** 2 + 3e3 * (g[p3].min() - arm.MARG[p3]) ** 2 \
            + 2e3 * (g[mc].min() - 0.009) ** 2
    t['snug'] = snug + 1e3 * (min(g[28].min(), g[29].min()) - arm.MARG[28]) ** 2
    dev, fl, _ = arm.wrist_angles(C)
    t['wrist'] = 3e2 * (max(0, np.radians(abs(dev) - 6)) ** 2 + max(0, np.radians(fl - 5)) ** 2
                        + max(0, np.radians(-fl - 15)) ** 2) + 2 * np.radians(fl) ** 2 + 2 * np.radians(dev) ** 2
    Th = C['hum'] @ arm.Tcur[0]
    a = arm.isb_angles(Th)
    ef = elbow(arm, C)
    at = dict(axial=axial(arm, Th), elev=a['elev'], plane=a['plane'], elbow=ef)
    t['limits'] = 3e3 * sum(max(0, np.radians(at[k] - hi)) ** 2 + max(0, np.radians(lo - at[k])) ** 2
                            for k, (lo, hi) in LIMITS.items())
    t['elbow'] = 2e2 * np.radians(max(0.0, abs(ef - p.elbow) - p.band)) ** 2
    z = float(arm.mc3z(C))
    t['grip'] = 5e2 * (z - p.grip_z) ** 2
    t['knuckle'] = 1e4 * max(0.0, abs(z) - p.knuckle_max) ** 2
    t['reg'] = 0.004 * np.sum(((x - p.ref) / arm.SIG) ** 2)
    return t, dict(elbow=ef, shoulder=shoulder(arm, C), plane=a['plane'], elev=a['elev'], axial=at['axial'],
                   wrist_dev=dev, wrist_flex=fl, knuckle=z)


def _unknowns(z, fingers):
    """Arm angles (21,) and handle x from the unknowns: all 22, or 8 with the fingers and thumb frozen."""
    return (z[:-1], z[-1]) if fingers is None else (np.r_[z[:-1], fingers], z[-1])


def cost(z, p, fingers=None):
    x, handle_x = _unknowns(z, fingers)
    return sum(terms(x, handle_x, p)[0].values())


# ---------------------------------------------------------------- the solves

def _solve(z0, p, bounds, options, fingers=None):
    """One L-BFGS-B run from z0 with both caps passed. Returns the result, the terms and the angles."""
    lo, hi = bounds[-1]
    z0 = np.r_[z0[:-1], np.clip(z0[-1], lo, hi)]
    r = minimize(cost, z0, args=(p, fingers), method='L-BFGS-B', bounds=bounds,
                 options=dict(maxfun=options['maxfun'], maxiter=options['maxiter']))
    t, info = terms(*_unknowns(r.x, fingers), p)
    return r, t, info


def found(r, t, info, p):
    """What a solve ended on, as IkNotConverged reports it."""
    return dict(status=int(r.status), nfev=int(r.nfev), nit=int(r.nit), cost=float(r.fun), pen=float(t['pen']),
                snug=float(t['snug']), elbow=float(info['elbow']), target=float(p.elbow),
                knuckle=float(info['knuckle']))


def converged(f, elbow_sd, knuckle_max):
    """The solve stopped on a tolerance (status 0: not on a cap), the hand is not inside the handle beyond the
    level the squat's own grip has, it is closed on the handle at least as snugly as the squat's own hand on its
    bar (errata row 16), the elbow is within one SD of the data across its subjects, and the third knuckle is on
    the handle."""
    return (f['status'] == 0 and f['pen'] <= IK_PEN_OK and f['snug'] <= IK_SNUG_OK
            and abs(f['elbow'] - f['target']) <= IK_ELBOW_SD * elbow_sd and abs(f['knuckle']) <= knuckle_max)


def cold_starts(x_squat, handle_x, seed=7):
    """The grip stage's starts, as the #754 spike's: the base arm, the squat's own solution, and three ±15°
    perturbations of its first seven angles."""
    rng = np.random.default_rng(seed)
    starts = [np.r_[np.zeros(len(x_squat)), handle_x], np.r_[x_squat, handle_x]]
    for _ in range(3):
        starts.append(np.r_[x_squat[:7] + np.radians(rng.uniform(-15, 15, 7)), x_squat[7:], handle_x])
    return starts


def grip(p, x_squat, handle_bounds, hip_x, options=GRIP_OPTIONS, log=print):
    """The grip stage: all 22 unknowns at the catch from each cold start, in their order. Returns one (result,
    terms, angles) per start."""
    bounds = [(None, None)] * len(x_squat) + [handle_bounds]
    out = []
    for z0 in cold_starts(x_squat, hip_x + GRIP_HANDLE_FWD):
        out.append(_solve(z0, p, bounds, options))
        r, t, _ = out[-1]
        log('  grip start %d: status %d, %d evaluations, %d iterations, cost %.4f, penetration %.4f, snug %.4f' % (
            len(out), r.status, r.nfev, r.nit, r.fun, t['pen'], t['snug']))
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
    grip_z: float
    knuckle_max: float


def problem(st, k, ref):
    return Problem(arm=st.arms[k], T_thorax=st.thorax[k], handle_y=st.handle_y, grip_z=st.grip_z,
                   knuckle_max=st.knuckle_max, elbow=float(st.elbow[k]), ref=ref)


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


def carry(st, a, b, za, fingers, options=SAMPLE_OPTIONS):
    """Sample a's solution za (the seven arm angles and the handle's x) carried to sample b (errata row 15): the
    trunk, the girdle, the elbow's target and the handle's bounds move a fraction of the way at each step, each
    step solved from the one before and pulled toward it. The number of steps keeps the handle within STEP of the
    hand. The last step is the per-sample solve at sample b, pulled toward sample a's solution. If that solve ends
    with the handle on its trunk bound and a level of ``converged`` missed, it is run again from the same start with
    the elbow term flat inside one SD of the data (errata row 17: there the trunk stops the handle short of where
    the data's elbow angle would put it, and the term's pull only presses the hand into the handle).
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
            p = Problem(arm=arm_at(st.base, st.girdle_model, st.gp0, lerp(st.girdle), st.handle_r), T_thorax=T,
                        handle_y=st.handle_y, grip_z=st.grip_z, knuckle_max=st.knuckle_max, elbow=lerp(st.elbow),
                        ref=np.r_[z[:7], fingers])
            bounds = (lower_bound(lerp(st.front), st.handle_r), lerp(st.hip_x) + HANDLE_FWD)
        else:
            T = st.thorax[b]
            p = problem(st, b, np.r_[za[:7], fingers])
            bounds = handle_bounds(st, b)
        z0 = np.r_[z[:7], _implied(T_prev, z[-1], T, st.handle_y)[0]]
        r, t, info = _solve(z0, p, [(None, None)] * 7 + [bounds], options, fingers)
        if r.status != 0:                                       # on a cap, or stopped abnormally: never accepted
            raise IkNotConverged(b, found(r, t, info, p))
        z, T_prev = r.x.copy(), T
    band = bool(z[-1] <= bounds[0] + ON_BOUND
                and not converged(found(r, t, info, p), st.elbow_sd[b], st.knuckle_max))
    if band:
        p = dataclasses.replace(p, band=IK_ELBOW_SD * float(st.elbow_sd[b]))
        r, t, info = _solve(z0, p, [(None, None)] * 7 + [bounds], options, fingers)
        if r.status != 0:
            raise IkNotConverged(b, found(r, t, info, p))
        z = r.x.copy()
    return z, r, t, info, p, n, band


def _chain(st, g, drive, options, log):
    """The grip g (result, terms, angles of the grip stage) carried along the drive to the finish, then round
    until the finish comes back within LAP_RAD of where the lap started. Every sample of every pass must be
    converged. Returns the closing lap's samples."""
    ns = len(st.arms)
    last = ns - 1                                               # the closing copy of sample 0
    fingers = g[0].x[7:-1].copy()
    out = dict(x=np.zeros((ns, 21)), handle_x=np.zeros(ns), terms=np.zeros((ns, len(TERMS))),
               info=np.zeros((ns, len(INFO))), nfev=np.zeros(ns, int), nit=np.zeros(ns, int),
               status=np.zeros(ns, int), steps=np.zeros(ns, int), band=np.zeros(ns, bool), fingers=fingers)
    r, t, info = g
    out['x'][0], out['handle_x'][0] = r.x[:-1], r.x[-1]
    out['terms'][0], out['info'][0] = [t[n] for n in TERMS], [info[n] for n in INFO]
    out['nfev'][0], out['nit'][0], out['status'][0], out['steps'][0] = r.nfev, r.nit, r.status, 0
    count = dict(solves=0, nfev=0)

    def sample(a, b, za):
        try:
            z, r, t, info, p, n, band = carry(st, a, b, za, fingers, options)
        except IkNotConverged as e:
            e.partial = out
            raise
        f = found(r, t, info, p)
        out['x'][b], out['handle_x'][b] = np.r_[z[:7], fingers], z[-1]
        out['terms'][b], out['info'][b] = [t[k] for k in TERMS], [info[k] for k in INFO]
        out['nfev'][b], out['nit'][b], out['status'][b], out['steps'][b] = r.nfev, r.nit, r.status, n
        out['band'][b] = band
        count['solves'] += n
        if not converged(f, st.elbow_sd[b], st.knuckle_max):
            e = IkNotConverged(b, f)
            e.partial = out
            raise e
        return z

    warm = np.r_[r.x[:7], r.x[-1]]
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
    for k in ('x', 'handle_x', 'terms', 'info', 'nfev', 'nit', 'status', 'steps', 'band'):
        out[k][last] = out[k][0]
    out['lap_change'] = np.array(changes)
    out['solves'] = count['solves']
    return out


def solve(st, x_squat, drive, log=print, grip_options=GRIP_OPTIONS, sample_options=SAMPLE_OPTIONS):
    """The whole stroke. ``drive``: the finish's sample index (the stroke's 19). Returns a dict of arrays: x
    (49, 21), handle_x (49), fingers (14), terms (49, 8), info (49, 8), nfev, nit, status, steps, band (49),
    grip_runs (5, 6), grip_start, grip_x (22), lap_change (laps,). Raises IkNotConverged with ``partial`` set to what was
    solved so far."""
    p0 = problem(st, 0, x_squat)
    grips = grip(p0, x_squat, handle_bounds(st, 0), st.hip_x[0], grip_options, log)
    met = [converged(found(r, t, info, p0), st.elbow_sd[0], st.knuckle_max) for r, t, info in grips]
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
            out = _chain(st, grips[i], drive, sample_options, log)
        except IkNotConverged as e:
            log('grip start %d cannot be carried round: %s' % (i + 1, e))
            if i == order[-1]:
                e.partial = dict(getattr(e, 'partial', {}), grip_runs=runs)
                raise
            continue
        out.update(grip_runs=runs, grip_start=i + 1, grip_x=grips[i][0].x.copy())
        log('grip start %d carried all the way round' % (i + 1))
        return out
