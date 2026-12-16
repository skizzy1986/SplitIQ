"""Quasi-static sagittal kinetics of the stroke (spec-759 §2.11), modelled: the handle force over the drive, the
seat's and the stretcher's reactions, the net moments at the joints, and the activation's demands. Segment masses
and mass centres are de Leva's (1996) as the squat takes them (squat/model/kinetics.py), body mass 85 kg; nothing
here is measured.

The moments leave out inertia, and they go to the stage's log only, never to tables.json or the manifest (errata
row 41). Quasi-static, the knee's net moment is a flexion moment through most of the drive (the feet carry the
weight the handle lifts off the seat, ahead of the knee), so the knee-extension demand K is the knee's extension
speed instead, and the elbow-flexion demand E the elbow's flexion speed, both modelled.

The handle force, as decided on 2026-11-30 (decision (a) on spec §2.11): F(s) = F_PEAK · sin^a(π s^b) over the
drive, s the fraction of handle travel, zero in the recovery. ``b`` puts the peak at s = PEAK_AT; ``a`` makes the
force's mean over the modelled drive time MEAN_OVER_PEAK of its peak. The drive's 19 intervals are equal in time,
so that mean is the trapezoid over the drive's samples of the solved handle travel (the force is zero at both
ends). The table both figures come from does not say what its average is over; its own power, rate, drive length
and peak give a work-equivalent mean over travel (expected_travel_mean), which the fit reports beside its own mean
over travel and does not chase.

Forces on the body: the handle force along +x at the handle's centre (the hands); the stretcher's at the foot
contact, the toes' frame origin (the MTP line, modelled), equal and opposite to the handle force in x and carrying
the weight the seat does not; the seat's, vertical, at the seat (the lowest ischial vertex). The seat force comes
from moments about the foot contact, clamped at 0: where it clamps the handle has lifted the model off the seat and
the moments no longer balance. Net moments at the elbow, shoulder, L5/S1 and hip from the handle down, at the knee
and ankle from the foot up; each joint's per side (both sides' masses and forces, halved) and L5/S1's whole, as the
squat's. Signs: hip, knee, L5/S1 and shoulder + extension, ankle + plantarflexion, elbow + flexion.
"""
import numpy as np
from numpy.linalg import inv
from scipy import integrate, optimize

from row import references

from core.geom import tpts
from squat.model.kinetics import BW, G, M

# The handle force's three cited quantities (row/references.py). Kleshnev 2005, Table 1, Concept2 at the training
# rate: row 9, the position of the maximal force (37.2 %, read as a fraction of handle travel), and row 8, the ratio
# of average to maximal force (47.7 %, read as a mean over drive time). Černe 2012, Table 1: the elite men's peak
# handle force at 20 strokes a minute (1,022 N).
PEAK_AT = 0.372             # kleshnev2005
MEAN_OVER_PEAK = 0.477      # kleshnev2005
F_PEAK = 1022.0             # N, cerne2012
# The same column's rate, power, drive length and maximal force (rows 1, 2, 5 and 6): its work-equivalent mean over
# travel, the check on the fit.
RATE_SPM, POWER_W, DRIVE_LENGTH_M, MAX_FORCE_N = 20.7, 237.0, 1.44, 826.0     # kleshnev2005
FORCE_REFS = dict(peakAt='kleshnev2005', meanOverPeak='kleshnev2005', peak='cerne2012',
                  expectedTravelMean='kleshnev2005')
# a's search interval: over any one-way travel the drive-time mean is above 0.9 at its low end and under 0.3 at its
# high end
A_BRACKET = (0.1, 10.0)
DRIVE = 19                  # the drive's intervals: samples 0 (catch) to 19 (finish), equal in time
LOWER_TRUNK = 0.1117        # of body mass: de Leva's lower trunk, below L5/S1 (as squat/model/kinetics.py)
HIP_FLEX_NM, LUMBAR_FLEX_NM = 40.0, 50.0     # the squat's absolute scalings of flexor demand (activation_tables3)
MOMENTS = ('Mhip', 'Mknee', 'Mank', 'Mlum', 'Msho', 'Melb')
DEMANDS = dict(H='Mhip', A='Mank', L='Mlum', S='Msho')      # from the moments; K and E from speeds (errata row 41)


class KineticsError(ValueError):
    """The handle's travel, its force's fit, its passage over the knee or a demand cannot be modelled as asked, or the
    force's source is not recorded (CLI exit 6, one line)."""


def check_sources():
    """Spec-759 W1 step 7: every source the force's constants cite is in row/references.py with what it prints, or
    nothing is computed."""
    if not all(references.REFS.get(key, {}).get('quotes') for key in FORCE_REFS.values()):
        raise KineticsError('the handle-force source is not recorded')


def travel(handle_x):
    """The drive's fraction of handle travel s (20,) at samples 0 to 19, from the handle's x (49,): 0 at the catch,
    1 at the finish, held at 0 where the handle sits ahead of its place at the catch (the arm solve's handle passes
    it just after the catch): the force starts once the handle comes back past the catch."""
    x = np.asarray(handle_x, float)[:DRIVE + 1]
    if not x[-1] < x[0]:
        raise KineticsError('the handle does not travel toward the rower in the drive')
    return np.clip((x[0] - x) / (x[0] - x[-1]), 0.0, 1.0)


def shape_b(peak_at=PEAK_AT):
    """The exponent b that puts sin(π s^b)'s peak at s = peak_at: there s^b = 1/2."""
    return float(np.log(0.5) / np.log(peak_at))


def curve(s, a, b):
    """sin^a(π s^b), the force over its peak at travel s (0 to 1)."""
    return np.clip(np.sin(np.pi * np.asarray(s, float) ** b), 0.0, None) ** a


def time_mean(s, a, b):
    """The force's mean over its peak over the drive's time: the trapezoid over its DRIVE equal intervals."""
    f = curve(s, a, b)
    return float((f[0] / 2 + f[1:-1].sum() + f[-1] / 2) / (len(f) - 1))


def travel_mean(a, b):
    """The force's mean over its peak over the handle's travel, by scipy's quad (it returns the value and an
    error estimate)."""
    return float(integrate.quad(lambda s: curve(s, a, b), 0.0, 1.0)[0])


def expected_travel_mean():
    """Kleshnev 2005's Concept2 training-rate column, work-equivalent: the work per stroke (power over rate) spread
    evenly over the drive length, as a fraction of the column's maximal force."""
    return POWER_W * 60 / RATE_SPM / DRIVE_LENGTH_M / MAX_FORCE_N


def fit(s):
    """(a, b) for the drive's travel s (20,): b from PEAK_AT, a by Brent's method so that the drive-time mean is
    MEAN_OVER_PEAK. scipy's brentq raises a ValueError when the bracket's two ends do not differ in sign and a
    RuntimeError when it does not converge in its iterations (scipy/optimize/_zerosmodule.c); either is a KineticsError
    here, one line."""
    b = shape_b()
    try:
        a = optimize.brentq(lambda a: time_mean(s, a, b) - MEAN_OVER_PEAK, *A_BRACKET, xtol=1e-14)
    except (ValueError, RuntimeError) as e:
        raise KineticsError(f'the handle force cannot be fitted: no a from {A_BRACKET[0]:g} to {A_BRACKET[1]:g} makes '
                            f'its mean over the drive time {MEAN_OVER_PEAK} of its peak ({e})') from e
    return float(a), b


def handle_force(handle_x):
    """The handle force (49,), N, over the cycle and its fit: zero in the recovery and at the closing sample."""
    s = travel(handle_x)
    a, b = fit(s)
    F = np.zeros(len(handle_x))
    F[:DRIVE + 1] = F_PEAK * curve(s, a, b)
    F[DRIVE] = 0.0                      # sin(π) is 1.2e-16 in floating point: the finish ends the drive at zero
    return F, dict(a=a, b=b, s=s, timeMean=time_mean(s, a, b), travelMean=travel_mean(a, b),
                   expectedTravelMean=expected_travel_mean())


def arm_points(arm, C):
    """The squat's four arm points (squat/model/kinetics.py, Kinetics.arm_points), in thorax rest space, from the
    arm's group transforms C rather than from its unknowns: the glenohumeral centre, the elbow centre, the wrist (the
    two styloids' midpoint) and the third metacarpal's head."""
    T = arm.Tcur
    _, gh, ec = arm.hum_frame(C['hum'] @ T[0])
    rs = tpts(C['rad'] @ T[2], arm.RS_[None])[0]
    us = tpts(C['uln'] @ T[1], arm.US_[None])[0]
    mc = tpts(C['hand'] @ T[13], arm.MC3_0)
    return gh, ec, (rs + us) / 2, mc[np.argmin(arm.MC3_0[:, 2])]


def segments(Fr, C, ctx, static):
    """The squat's segments (squat/model/kinetics.py, Kinetics.segs) on one pose, its bar left out: {name: (mass kg,
    world point)}, both arms and legs lumped and the arms' points in the mid-plane as the squat has them; and the
    joints {name: world point}, with the arm's points unprojected (``gh3``, ``ec3``, ``wr3``) for the elbow's plane.
    ``Fr``: frame name -> world 4x4; ``C``: the arm's group transforms in thorax rest space; ``static``: the squat's
    static foot frames, from which the heel and second toe (the squat's foot points) are carried by the pose's
    calcaneus and toes."""
    kin, rd = ctx.kin, ctx.readouts
    gh, ec, wr, mcp3 = arm_points(ctx.arm, C)
    o, R = Fr['thorax'][:3, 3], Fr['thorax'][:3, :3]
    W = lambda p: o + R @ p
    hipR = Fr['femur_r'][:3, 3].copy()
    hipM = hipR.copy()
    hipM[2] = 0
    kn = Fr['femur_r'][:3, 3] + Fr['femur_r'][:3, :3] @ rd.epi
    an = Fr['talus_r'][:3, 3].copy()
    heel = tpts(Fr['calcn_r'] @ inv(static['calcn_r']), rd.heel[None])[0]
    toe = tpts(Fr['toes_r'] @ inv(static['toes_r']), rd.toe2[None])[0]
    cerv, vert = W(kin.CERV), W(kin.VERT)
    d = {'head': (M['head'], vert + 0.5976 * (cerv - vert)), 'trunk': (M['trunk'], cerv + 0.4486 * (hipM - cerv))}
    ua, fa, hn = gh + 0.5772 * (ec - gh), ec + 0.4574 * (wr - ec), wr + 0.79 * (mcp3 - wr)
    for k, p in (('ua', ua), ('fa', fa), ('hand', hn)):
        q = W(p)
        q[2] = 0
        d[k] = (2 * M[k], q)
    d['thigh'] = (2 * M['thigh'], hipR + 0.4095 * (kn - hipR))
    d['shank'] = (2 * M['shank'], kn + 0.4459 * (an - kn))
    d['foot'] = (2 * M['foot'], heel + 0.4415 * (toe - heel))
    l5 = Fr['pelvis_rest'][:3, 3] + Fr['pelvis_rest'][:3, :3] @ kin.L5S1_REST
    gh_w = W(gh)
    ec_w = W(ec)
    joints = dict(hip=hipR, kn=kn, an=an, l5=l5, hipM=hipM, gh=gh_w * [1, 1, 0], ec=ec_w * [1, 1, 0], gh3=gh_w,
                  ec3=ec_w, wr3=W(wr), contact=Fr['toes_r'][:3, 3].copy())
    return d, joints


def _mz(about, forces):
    """M_z about a point of forces given as rows (x, y, fx, fy): the sum of r_x F_y - r_y F_x."""
    f = np.asarray(forces, float)
    return float(((f[:, 0] - about[0]) * f[:, 3] - (f[:, 1] - about[1]) * f[:, 2]).sum())


def moments(seg, J, force, handle, seat):
    """One sample's reactions and net moments (N, N·m). ``seg``, ``J``: segments(); ``force``: the handle force (N);
    ``handle``: its centre (x, y); ``seat``: the seat's point (x, y)."""
    weight = {k: (p[0], p[1], 0.0, -m * G) for k, (m, p) in seg.items()}
    total = sum(m for m, _ in seg.values()) * G
    xf, yf = J['contact'][:2]
    lever = (handle[1] - yf) * force + sum(m * G * (p[0] - xf) for m, p in seg.values())
    N = lever / (seat[0] - xf)
    out = dict(N=max(N, 0.0), clamped=bool(N < 0))
    pull = (handle[0], handle[1], force, 0.0)
    push = (xf, yf, -force, total - out['N'])
    on_seat = (seat[0], seat[1], 0.0, out['N'])
    arm = [weight[k] for k in ('ua', 'fa', 'hand')]
    # the trunk above L5/S1: the trunk less de Leva's lower trunk, centred between L5/S1 and the hips (the squat's)
    m_lpt = LOWER_TRUNK * BW
    m_tr, c_tr = seg['trunk']
    lpt = J['l5'] + 0.5 * (J['hipM'] - J['l5'])
    up = (m_tr * c_tr - m_lpt * lpt) / (m_tr - m_lpt)
    above_l5 = [weight['head'], (up[0], up[1], 0.0, -(m_tr - m_lpt) * G)] + arm + [pull]
    n = np.cross(J['wr3'] - J['ec3'], J['gh3'] - J['ec3'])     # the elbow's flexion axis: + flexes the forearm
    out.update(
        Fy=total - out['N'],
        Melb=-np.sign(n[2]) * _mz(J['ec'], [weight['fa'], weight['hand'], pull]) / 2,
        Msho=_mz(J['gh'], arm + [pull]) / 2,
        Mlum=-_mz(J['l5'], above_l5),
        Mhip=-_mz(J['hip'], [weight['head'], weight['trunk']] + arm + [pull, on_seat]) / 2,
        Mknee=-_mz(J['kn'], [weight['shank'], weight['foot'], push]) / 2,
        Mank=_mz(J['an'], [weight['foot'], push]) / 2)
    return out


def cycle(frames, names, C, gk, handle_x, handle_y, seat, ctx, static):
    """The handle force and every sample's reactions and moments: {key: (49,)}, sample 48 the copy of sample 0, and
    the force's fit. ``frames`` (49, n, 4, 4) in ``names``' order; ``C`` (49, 21, 4, 4) in core.skin's ``gk`` order;
    ``handle_x``, ``handle_y`` (49,); ``seat`` (49, 2)."""
    F, fitted = handle_force(handle_x)
    rows = []
    for k in range(len(frames) - 1):
        Fr = dict(zip(names, frames[k]))
        seg, J = segments(Fr, dict(zip(gk, C[k])), ctx, static)
        rows.append(moments(seg, J, F[k], (handle_x[k], handle_y[k]), seat[k]))
    rows.append(rows[0])
    out = {key: np.array([r[key] for r in rows]) for key in rows[0]}
    out['F'] = F
    return out, fitted


def speed(angle):
    """An angle's change between its neighbouring samples, a central difference round the closed cycle (``angle``
    (49,), sample 48 the copy of sample 0), per sample: within the drive, and within the recovery, the samples are
    equal in time."""
    a = np.asarray(angle, float)[:-1]
    d = np.roll(a, -1) - np.roll(a, 1)
    return np.r_[d, d[0]]


def _unit(key, name, x):
    pos = np.clip(x, 0.0, None)
    if pos.max() <= 0:
        raise KineticsError(f'demand {key} ({name}) is never positive over the cycle')
    return pos / pos.max()


def demands(m, knee, elbow):
    """The seven demands (49,), each its own positive part over its largest over the cycle: H hip extension, A
    plantarflexion, L trunk extension and S shoulder extension from the net moments, G from the handle force; K the
    knee's extension speed and E the elbow's flexion speed (errata row 41); and the squat's absolute flexor demands,
    hflex at the hip and lflex at L5/S1. ``knee`` and ``elbow`` (49,): their flexion (°)."""
    out = {key: _unit(key, name, m[name]) for key, name in (*DEMANDS.items(), ('G', 'F'))}
    out['K'] = _unit('K', 'knee extension speed', -speed(knee))
    out['E'] = _unit('E', 'elbow flexion speed', speed(elbow))
    out['hflex'] = np.clip(-m['Mhip'], 0.0, None) / HIP_FLEX_NM
    out['lflex'] = np.clip(-m['Mlum'], 0.0, None) / LUMBAR_FLEX_NM
    return out
