"""The rowing stroke's leg and trunk poses (#759): 49 samples around the cycle from the catch, shaped by the
measured 22 strokes-a-minute curves (Engstrom et al. 2023, group mean, n = 11), timed in the coaching sequence, and
the timing of six rates.

Grid. 19 intervals of drive and 29 of recovery (the measured drive share at 22 is 0.393 of the cycle); sample 19
is the finish and sample 48 the closing copy of the catch. Each measured waveform runs finish to finish over 101
points and does not quite return to its start, so it is closed first by taking out a straight ramp.

Sequence (errata row 29). Each segment's measured curves keep their shape; only their timing inside the drive and
inside the recovery is re-mapped, so that the drive runs legs, body, arms and the recovery arms, body, legs
(``coaching``). The pull then starts as the trunk line passes vertical (``pull``, spec-759-stroke-v2 V9).

Ends (stroke v2, V1 to V3). The knee at the catch and the trunk's lean back at the finish are Rios et al.'s 20
strokes-a-minute means: each is reached by mapping its column affinely, every sample keeping its share of the way
from the catch to the finish (``ends``, ``elite``). The lean back is read on the hip-to-shoulder line (``trunk``),
which only the solved pose gives, so the trunk line's finish is moved and the stroke solved again until it holds
(``layback``).

Poses. The knee is the targets'. A least-squares solve on the fitted joint model (row/model/fk.py) finds the rest:
hard conditions keep the foot on its footrest and the ischial tuberosities on the seat, and soft targets pull the
hip, the ankle, the spinal flexion and the trunk line (iliac crest to acromion, one subject's markers) toward the
data. The foot sits on its footrest straight along the rail and with its sole flat on the board (errata rows 23 to
26): its orientation is held, its talus along the rail and up, and across the board it may slide while the whole
foot stays on it; the heel lifting about the MTP axis is its own freedom. The joint model's hinge ankle cannot let
the shank lean sideways over a flat foot, so the foot also turns against the talus about its heel-to-toe axis (a
subtalar freedom, row/model/fk.py), within the pinned OpenSim model's subtalar range. The acromion follows the shoulder girdle's schedule sample by sample, as the measured shoulder marker rode
the rower's girdle. Each sample starts from its predecessor; a second lap must reproduce the first.

Legs (stroke v2, V5). The row turns the ankle hinge's axis about the tibia and the shank externally on the femur
(the joint model's two row-only parameters), so that the knee tracks over the foot.

Girdle (stroke v2, V4). The shoulder girdle follows the trunk: at each sample its share of the way from its catch
angle to its finish angle is the trunk-line target's (``girdle``).

Events. The spec's six, read off the targets on the grid, and held to the coaching order in both phases (errata row
29): in the drive the legs are flat before the trunk opens, in the recovery the arms are out before the body is
over. The measured targets fail it in both: their trunk opens at sample 12.50, before the legs are flat at 13.71,
and their body is over at 29.70, before the arms are out at 41.85. The measured rowers move arms and body together
(the elbow angle also carries per-subject offsets: at the catch it reads from −28° to +39° across the 11 rowers, and
five of them never read 15° at all).

Timing. Drive time is a straight line through the three measured rates; recovery is the rest of the period. The
stroke's shape is the 22 strokes-a-minute one at every rate.

Everything here that is not a measured waveform is modelled.
"""
from dataclasses import dataclass, replace

import numpy as np
from scipy.optimize import least_squares
from scipy.spatial.transform import Rotation as Rot

from core.geom import rot_about, tpts
from row.model import fk
from row.model.engstrom import LEGS_FLAT_KNEE, EngstromDataError
from row.model.erg import v

NS, DRIVE, RECOVERY = 49, 19, 29
FRAMES = fk.OUT
# q's twelve columns: nine unknowns, the knee, the subtalar unknown (the tenth), one spare. The ankle is the
# readout (dorsiflexion +): the joint model's hinge angle plus the squat's standing 5°.
Q = ('pelvis_x', 'pelvis_y', 'pelvis_tilt', 'lumbar', 'hip', 'ankle', 'heel_lift', 'hip_add', 'hip_rot', 'knee',
     'subtalar', 'spare_1')
TARGETS = ('knee', 'hip', 'ankle', 'spinal', 'theta', 'elbow')
EVENTS = ('catch', 'trunkOpen', 'legsFlat', 'finish', 'armsOut', 'bodyOver')
RULES = dict(catch='0: the stroke starts at the catch',
             trunkOpen='first position in the drive where the trunk line crosses vertical',
             legsFlat='first position in the drive where knee flexion is 15° or less',
             finish='19/48: the last sample of the drive',
             armsOut='first position in the recovery where elbow flexion is 15° or less',
             bodyOver='first position in the recovery where the trunk line crosses vertical going forward')
ARMS_OUT_ELBOW = 15.0
RATES = (16, 20, 24, 28, 32, 36)
RATE_COLUMNS = ('spm', 'drive', 'recovery', 'at_finish', 'ratio')

# The ankle (readout, dorsiflexion +): the pinned OpenSim model's coordinate limit in plantarflexion, and the
# squat's own maximum. Below the squat's range the joint model is a pure hinge with its standing offsets.
ANKLE_MIN_DEG, ANKLE_MAX_DEG = -50.0, 36.0
# shoulder-girdle retraction (°), modelled: protracted at the catch, the squat's own angle at the finish
GIRDLE_CATCH, GIRDLE_FINISH = -10.0, 12.015
SIGMA = dict(hip=8.0, ankle=8.0, spinal=6.0, theta=3.0, heel=20.0, hip_ar=10.0)
HARD = 1000.0
PELVIS_Z = -0.0006        # the squat's pelvis z (it stays in the mid-plane)
TOE_OUT_DEG = 0.0         # the feet straight along their footrests: the owner's direction (spec-759 errata row 23)
# The subtalar freedom's range (°, + inversion): the pinned OpenSim model's subtalar_angle_r, ±0.61086523819801497
# rad, a model's range, not a measured norm (row/references.py, laiUhlrich2022; spec-759 errata row 26).
SUBTALAR_DEG = 35.0
# pelvis x, y free; tilt; lumbar; hip flexion free; ankle; heel lift; hip adduction and rotation; subtalar
LO = np.array([-np.inf, -np.inf, -60, -25, -np.inf, ANKLE_MIN_DEG, 0, -45, -60, -SUBTALAR_DEG])
HI = np.array([np.inf, np.inf, 40, 55, np.inf, ANKLE_MAX_DEG, 40, 45, 60, SUBTALAR_DEG])
MAX_NFEV = 4000
CLOSURE_MM = 0.1          # a sample whose talus is further than this from its footplate target has not closed
LAP_MM, LAP_DEG = 0.01, 0.01
ON_LIMIT_DEG = 0.01

# Stroke v2's ends (spec-759-stroke-v2 V1 to V3): the knee's flexion at the catch and the trunk's lean back at the
# finish, each a 20 strokes-a-minute mean of Rios et al.'s international rowers (row/references.py).
KNEE_CATCH_DEG = 136.5      # rios2024, 20 spm
LAYBACK_DEG = 27.5          # rios2024, 20 spm
LAYBACK_TOL_DEG = 0.05
LAYBACK_SOLVES = 4
LAYBACK_START_DEG = 31.0    # only the first guess: the lean back the measured trunk line gives on the v2 legs
# The legs (V5): the ankle hinge's yaw about the tibia and the shank's external turn on the femur (row/model/fk.py)
ANKLE_YAW_DEG = 20.0        # sheehan2010, fassbind2011, menadue2006
TIBIA_ROT_DEG = 3.0         # almquist2011, chen2014


class PoseSolveError(RuntimeError):
    """A pose solve did not converge, close or repeat (CLI exit 7, one line)."""


class StrokeRefused(ValueError):
    """The stroke asks the ankle for more plantarflexion than is modelled, or its solve does not reach the layback
    (CLI exit 6, one line)."""


# ---------------------------------------------------------------- the measured stroke on the grid

def grid(catch):
    """The source index (49,) of each sample in the 101-point finish-to-finish cycle, ``catch`` being the index
    of the catch: the drive runs from it to 100, the recovery from 0 back to it."""
    k = np.arange(NS)
    return np.where(k <= DRIVE, catch + (100 - catch) * k / DRIVE, catch * (k - DRIVE) / RECOVERY)


def gap(w):
    """How far a finish-to-finish waveform misses its own start."""
    return float(w[100] - w[0])


def closed(w):
    """The waveform with a straight ramp taken out, so that point 100 equals point 0."""
    return w - np.arange(101) / 100 * (w[100] - w[0])


def on_grid(w, idx):
    return np.interp(idx, np.arange(101), closed(w))


def targets(tg, idx):
    """(49, 6) per sample: knee, hip, ankle (dorsiflexion: the data minus 90°), spinal flexion (lower plus upper
    back), the one subject's trunk line and the elbow. ``tg``: row.model.engstrom.Targets."""
    m = tg.mean
    waves = (m['knee'], m['hip'], m['ankle'] - 90, m['lower_back'] + m['upper_back'], tg.theta, m['elbow'])
    T = np.stack([on_grid(w, idx) for w in waves], axis=1)
    T[-1] = T[0]
    return T


# Errata row 29: the stroke follows the coaching sequence. Each segment's measured curves keep their values and
# range; only their timing inside the drive and inside the recovery is re-mapped. A segment's window is where its
# lead curve makes 5 % to 95 % of its change across the phase; the windows run back to back in the coaching order
# over the span the measured ones cover together, each as long as its own measured window, all scaled alike. In the
# drive, ``pull`` then moves the arms' window to start at trunkOpen (spec-759-stroke-v2 V9).
SEQUENCE = dict(drive=('legs', 'body', 'arms'), recovery=('arms', 'body', 'legs'))
LEAD = dict(legs='knee', body='theta', arms='elbow')
SEGMENT = dict(knee='legs', ankle='legs', spinal='body', theta='body', elbow='arms')      # the hip is formed
WINDOW = (0.05, 0.95)


def waves(tg):
    """The six targets' closed finish-to-finish waveforms (101,), by name."""
    m = tg.mean
    return dict(knee=closed(m['knee']), hip=closed(m['hip']), ankle=closed(m['ankle'] - 90),
                spinal=closed(m['lower_back'] + m['upper_back']), theta=closed(tg.theta), elbow=closed(m['elbow']))


def passage(w, p0, p1, frac):
    """Where w first completes ``frac`` of its change from source index p0 to p1, interpolated linearly."""
    t = np.arange(p0, p1 + 1)
    f = (w[t] - w[p0]) / (w[p1] - w[p0])
    i = int(np.argmax(f >= frac))
    return float(t[i - 1] + (frac - f[i - 1]) / (f[i] - f[i - 1]))


def windows(W, catch):
    """Per phase, per segment: its measured window (t5, t95) and its coaching window (a, b), in source indices."""
    out = {}
    for phase, (p0, p1) in dict(drive=(catch, 100), recovery=(0, catch)).items():
        meas = {s: tuple(passage(W[LEAD[s]], p0, p1, f) for f in WINDOW) for s in SEQUENCE[phase]}
        lo, hi = min(m[0] for m in meas.values()), max(m[1] for m in meas.values())
        d = np.array([meas[s][1] - meas[s][0] for s in SEQUENCE[phase]])
        edge = lo + (hi - lo) * np.r_[0.0, np.cumsum(d)] / d.sum()
        out[phase] = dict(span=(p0, p1), **{s: (meas[s], (edge[i], edge[i + 1])) for i, s in enumerate(SEQUENCE[phase])})
    return out


def coaching(tg, idx):
    """The targets on the grid in the coaching sequence (errata row 29): (49, 6) in TARGETS' order, the windows,
    the hip's fit (a, b, c, rms: hip = a + b knee + c theta over the measured cycle) and, per segment, the measured
    source index each sample reads (49,). Each curve is warped piecewise linearly in time (phase start, its 5 %, its
    95 %, phase end onto phase start, window start, window end, phase end); the hip is formed from the warped knee
    and trunk line."""
    W = waves(tg)
    catch = tg.events['catch']
    win = windows(W, catch)

    def warp(i, s):
        w = win['drive' if i >= catch else 'recovery']
        (t5, t95), (a, b) = w[s]
        p0, p1 = w['span']
        return float(np.interp(i, [p0, a, b, p1], [p0, t5, t95, p1]))
    src = {s: np.array([warp(i, s) for i in idx]) for s in LEAD}
    T = np.zeros((NS, len(TARGETS)))
    for j, name in enumerate(TARGETS):
        if name != 'hip':
            T[:, j] = np.interp(src[SEGMENT[name]], np.arange(101), W[name])
    A = np.c_[np.ones(100), W['knee'][:100], W['theta'][:100]]
    coef, *_ = np.linalg.lstsq(A, W['hip'][:100], rcond=None)
    rms = float(np.sqrt(np.mean((A @ coef - W['hip'][:100]) ** 2)))
    T[:, 1] = coef[0] + coef[1] * T[:, 0] + coef[2] * T[:, 4]
    T[-1] = T[0]
    return T, win, (*coef, rms), src


def ends(T, col, catch=None, finish=None):
    """T with column ``col`` mapped affinely so that its catch (sample 0) and finish (sample 19) values become
    ``catch`` and ``finish``; None keeps that end. Every sample keeps its share of the way between them,
    (w − w₀) / (w₁₉ − w₀), and sample 48 is sample 0."""
    w = T[:, col]
    w0, w1 = w[0], w[DRIVE]
    c = w0 if catch is None else catch
    f = w1 if finish is None else finish
    out = T.copy()
    out[:, col] = c + (w - w0) * (f - c) / (w1 - w0)
    out[-1] = out[0]
    return out


def elite(T29, hipfit, line_finish):
    """Stroke v2's targets (V1): the coaching targets with the knee's catch at KNEE_CATCH_DEG and the trunk line's
    finish at ``line_finish``, the hip formed again from them by the fit (a + b knee + c theta)."""
    a, b, c = hipfit[:3]
    T = ends(ends(T29, 0, catch=KNEE_CATCH_DEG), 4, finish=line_finish)
    T[:, 1] = a + b * T[:, 0] + c * T[:, 4]
    T[-1] = T[0]
    return T


def _first(w, level, lo, hi, falling):
    """Where w first passes ``level`` between samples lo and hi, in samples, by linear interpolation. Falling:
    from above it to it or below; else from below it to it or above. None when it never does."""
    for k in range(lo, hi):
        a, b = w[k], w[k + 1]
        if (a > level >= b) if falling else (a < level <= b):
            return k + (a - level) / (a - b)
    return None


def events(T):
    """The six events' cycle positions (6,), in EVENTS' order, from the targets on the grid. A rule that never
    fires is an error, and so is either phase out of the coaching order (errata row 29): a drive whose trunk opens
    before its legs are flat, or a recovery whose body is over before its arms are out. The measured targets fail
    both (the module's docstring)."""
    knee, theta, elbow = T[:, 0], T[:, 4], T[:, 5]
    at = dict(trunkOpen=_first(theta, 0.0, 0, DRIVE, False), legsFlat=_first(knee, LEGS_FLAT_KNEE, 0, DRIVE, True),
              armsOut=_first(elbow, ARMS_OUT_ELBOW, DRIVE, NS - 1, True), bodyOver=_first(theta, 0.0, DRIVE, NS - 1, True))
    for name, pos in at.items():
        if pos is None:
            raise EngstromDataError(f'{name} never happens: no {RULES[name].split("first ")[1]}')
    if not at['legsFlat'] < at['trunkOpen']:          # the coaching order in both phases (errata row 29)
        raise EngstromDataError(f'the drive\'s events are out of order: legsFlat at sample {at["legsFlat"]:.2f}, '
                                f'trunkOpen at {at["trunkOpen"]:.2f}')
    if not at['armsOut'] < at['bodyOver']:
        raise EngstromDataError(f'the recovery\'s events are out of order: armsOut at sample {at["armsOut"]:.2f}, '
                                f'bodyOver at {at["bodyOver"]:.2f}')
    at.update(catch=0.0, finish=float(DRIVE))
    u = np.array([at[e] for e in EVENTS]) / (NS - 1)
    if u.max() >= 1:
        raise EngstromDataError(f'{EVENTS[int(np.argmax(u))]} falls on the closing sample: outside the cycle')
    return u


def pull(T, tg, idx, win, src):
    """The drive's pull from trunkOpen (spec-759-stroke-v2 V9), as Concept2 teaches the drive (row/references.py,
    concept2Technique): "Start the drive by pressing with your legs, and then swing the back through the vertical
    position before finally adding the arm pull."

    The drive's arms window starts where the trunk-line target passes vertical (trunkOpen's own rule, on these
    targets) and ends where the elbow's measured pull ends, its 95 % passage; inside it the elbow keeps its measured
    shape. Its first 5 % is spread from the catch to the window's start, its last 5 % runs to the finish as
    measured. Returns new targets (only the elbow moves, and only in the drive), the windows with the drive's arms
    window moved, and the source indices; the inputs are not changed. A trunk line that does not pass vertical in
    the drive before the elbow's measured pull ends is refused."""
    catch = tg.events['catch']
    (t5, t95), _ = win['drive']['arms']
    s = _first(T[:, TARGETS.index('theta')], 0.0, 0, DRIVE, False)
    a = None if s is None else catch + (100 - catch) * s / DRIVE
    if a is None or a >= t95:
        when = 'never passes vertical in the drive' if s is None else f'passes vertical at sample {s:.2f}'
        raise EngstromDataError(f'the pull cannot start at trunkOpen: the trunk line {when}, and the elbow\'s '
                                f'measured pull ends at sample {(t95 - catch) * DRIVE / (100 - catch):.2f}')
    W = waves(tg)['elbow']
    arms, out = src['arms'].copy(), T.copy()
    for k, i in enumerate(idx):
        if i >= catch:
            arms[k] = float(np.interp(i, [catch, a, t95, 100], [catch, t5, t95, 100]))
            out[k, TARGETS.index('elbow')] = np.interp(arms[k], np.arange(101), W)
    out[-1] = out[0]
    drive = dict(win['drive'], arms=((t5, t95), (a, t95)))
    return out, dict(win, drive=drive), dict(src, arms=arms)


def line(measured):
    """drive = a + b · spm, by least squares on the measured rows (n, ≥ 2 columns: strokes a minute, drive s)."""
    x, y = measured[:, 0], measured[:, 1]
    b = float(((x - x.mean()) * (y - y.mean())).sum() / ((x - x.mean()) ** 2).sum())
    return float(y.mean() - b * x.mean()), b


def rates(a, b):
    """(6, 5) per rate of RATES: strokes a minute, drive s, recovery s, the fraction of the period at which the
    finish falls, and recovery over drive. Recovery is the rest of the period."""
    spm = np.array(RATES, float)
    drive = a + b * spm
    recovery = 60 / spm - drive
    return np.stack([spm, drive, recovery, drive * spm / 60, recovery / drive], axis=1)


def basis(spm, measured):
    """A rate inside the measured range is interpolated, one outside it extrapolated."""
    return 'interpolated' if measured[:, 0].min() <= spm <= measured[:, 0].max() else 'extrapolated'


def girdle(T):
    """Shoulder-girdle retraction (°) at each sample (49,), modelled, following the trunk (spec-759-stroke-v2 V4):
    at every sample its share of the way from GIRDLE_CATCH to GIRDLE_FINISH is the trunk-line target's share of the
    way from its catch value to its finish value, clipped to [0, 1]. Sample 48 is sample 0. ``ends`` keeps every
    share, so the targets ``elite`` makes from T have T's schedule."""
    w = T[:, TARGETS.index('theta')]
    p = np.clip((w - w[0]) / (w[DRIVE] - w[0]), 0.0, 1.0)
    g = GIRDLE_CATCH + (GIRDLE_FINISH - GIRDLE_CATCH) * p
    g[-1] = g[0]
    return g


# ---------------------------------------------------------------- the model on the erg

@dataclass(frozen=True, eq=False)
class Setup:
    model: object            # row.model.fk.FkModel, fitted to the squat, with the row's two leg parameters
    starts: tuple            # the squat's standing and deepest samples as unknowns: where sample 0 starts from
    hip_ar: np.ndarray       # the squat's standing hip adduction and rotation (°): the soft targets of the two
    ankle_off: float         # readout ankle minus the joint model's hinge angle
    foot: dict               # heel-down on the footplate: calcn (4x4), talus point, MTP axis point and direction
    ischial: np.ndarray      # pelvis rest-space vertices of the ischial tuberosities
    crest: np.ndarray        # iliac-crest landmark, pelvis rest space
    fax_c: np.ndarray        # heel-to-toe axis in calcaneus-local space
    epi: np.ndarray          # femoral epicondyle centre, femur-local (the knee point)
    seat_y: float            # where the ischial tuberosities rest: seat top plus soft tissue
    girdle: np.ndarray       # (49,) retraction (°)
    acromion: np.ndarray     # (49, 3) the acromion in thorax rest space at each sample's girdle position
    shoulder: np.ndarray     # (3,) the squat's shoulder centre in thorax rest space: the trunk readout's (D8)


def pitch(Tc, fax_c):
    a = Tc[:3, :3] @ fax_c
    return np.degrees(np.arctan2(a[1], a[0]))


def acromion(base, girdle_model, gp0, retraction):
    """The acromion in thorax rest space at a girdle retraction: of the top tenth of the scapula by height, the
    vertex furthest to the side. The scapula is posed by the squat's girdle model, its five parameters scaled
    together from the squat's own (gp0)."""
    _, Rs = girdle_model.girdle(retraction / gp0[0] * np.asarray(gp0, float))
    S = tpts(Rs, base.pr[base.pidr == 37])
    up = S[S[:, 1] >= np.percentile(S[:, 1], 90)]
    return up[np.argmax(up[:, 2])]


def foot_bones(sh, H=np.eye(4)):
    """The foot's bones (calcaneus group and toes) at the squat's static pose, then moved by H: (n, 3) world."""
    return np.vstack([tpts(H @ sh.static[g], sh.bone(g)[0]) for g in ('calcn_r', 'toes_r')])


def _heel_down(sh, model, T, ergt, fax):
    """The foot on its footrest, heel down (errata row 23). The squat's static foot, flat on the floor, is turned
    about the vertical until its heel-to-toe axis (``fax``, world, static) runs TOE_OUT_DEG from the rail, moved
    across until its bones' extent is centred on the footrest's centre line, turned about world z through the MTP
    point to the footrest's angle, then moved along the rail and up so that the talus origin sits on the ankle
    point. Its sole is then flat on the board. ``board``: the talus's z range that keeps the whole foot on the
    board; across the board the foot is free to slide."""
    Tc = sh.static['calcn_r']
    talus0 = T['talus_r'][0, :3, 3]
    Y = rot_about([0, 1, 0], np.radians(np.degrees(np.arctan2(fax[2], fax[0])) - TOE_OUT_DEG), talus0)
    z = foot_bones(sh, Y)[:, 2]
    A = np.eye(4)
    A[2, 3] = v(ergt, 'footrest_spacing') / 2 - (z.min() + z.max()) / 2
    A = A @ Y
    mtp_w = Tc[:3, :3] @ model.mtp_p + Tc[:3, 3]
    R = rot_about([0, 0, 1], np.radians(v(ergt, 'footplate_deg')), A[:3, :3] @ mtp_w + A[:3, 3])
    t = (R @ A)[:3, :3] @ talus0 + (R @ A)[:3, 3]
    M = np.eye(4)
    M[:3, 3] = [v(ergt, 'ankle_x') - t[0], v(ergt, 'ankle_y') - t[1], 0]
    H = M @ R @ A
    talus = H[:3, :3] @ talus0 + H[:3, 3]
    z = foot_bones(sh, H)[:, 2]
    half = v(ergt, 'footrest_width') / 2
    centre = v(ergt, 'footrest_spacing') / 2
    return dict(calcn=H @ Tc, talus=talus, mtp_p=H[:3, :3] @ mtp_w + H[:3, 3],
                mtp_d=H[:3, :3] @ (Tc[:3, :3] @ model.mtp_d),
                board=(centre - half + talus[2] - z.min(), centre + half - (z.max() - talus[2])))


def _start(coords, i, off):
    q, q0 = coords.q(i), coords.q(0)
    return np.array([q['pelvis'][0], q['pelvis'][1], q['pelvis'][3], q['lumbar'], q['hip'][0], q['ankle'] + off, 0.0,
                     q0['hip'][1], q0['hip'][2], 0.0])


def setup(sh, ctx, ergt, sched):
    """Everything the solve and the readouts need that is not the stroke itself: the joint model, the erg's
    contact points and the body's landmarks. ``ctx``: the squat's Context (its readouts, girdle and base page; no
    STL is read). ``ergt``: the erg table with its two data values filled in. ``sched``: the girdle's schedule
    (49,), whose acromion is read at each sample (``girdle``; a stroke.npz carries the one it was solved on).

    The joint model takes the row's two leg parameters (ANKLE_YAW_DEG, TIBIA_ROT_DEG) once it is fitted; all else
    comes from the fit, made without them: the fit's frames, whose talus at sample 0 places the foot on its footrest,
    and the coordinates behind the starts, the standing hip and the ankle's offset. So the foot's placement, the
    board and the solve's starts do not move with them."""
    model, coords, T = fk.fit(sh.frames3, sh.meta['readout'], sh.static, sh.fn, fk.foot_axis(sh, ctx.readouts.fax))
    model = replace(model, ank_yaw=ANKLE_YAW_DEG, tib_rot=TIBIA_ROT_DEG)
    Pp = sh.bone('pelvisR')[0]
    c0 = model.hip_c0
    ilium = Pp[Pp[:, 0] < c0[0] + 0.08]
    off = float(sh.meta['readout'][0]['ankle'] - coords.ankle[0])
    gp0 = np.load(ctx.paths.require('v3/girdle_p.npy', 'fixed'))
    sched = np.asarray(sched, float)
    acr = np.array([acromion(ctx.base, ctx.girdle, gp0, r) for r in sched])
    acr[-1] = acr[0]
    shoulder = ctx.kin.arm_points(np.load(ctx.paths.require('v3/armik4_x.npy', 'cache')))[0]
    return Setup(model=model, starts=(_start(coords, 0, off), _start(coords, 40, off)), hip_ar=coords.q(0)['hip'][1:],
                 ankle_off=off, foot=_heel_down(sh, model, T, ergt, ctx.readouts.fax),
                 ischial=Pp[(Pp[:, 1] < Pp[:, 1].min() + 0.03) & (Pp[:, 0] < c0[0])], crest=ilium[np.argmax(ilium[:, 1])],
                 fax_c=sh.static['calcn_r'][:3, :3].T @ ctx.readouts.fax, epi=ctx.readouts.epi,
                 seat_y=v(ergt, 'seat_top_y') + v(ergt, 'ischial_tissue'), girdle=sched, acromion=acr,
                 shoulder=np.asarray(shoulder, float))


def _coordinates(setup, u, knee):
    return dict(pelvis=np.array([u[0], u[1], PELVIS_Z, u[2]]), lumbar=u[3], hip=np.array([u[4], u[7], u[8]]), knee=knee,
                ankle=u[5] - setup.ankle_off, heel_lift=u[6], subtalar=u[9])


def unknowns(q):
    """A row of q's ten unknowns: the first nine and the subtalar."""
    return np.r_[q[:9], q[10]]


def frames(setup, q):
    """World 4x4 per frame (name -> matrix) for one row of q. A pose that asks the ankle for more plantarflexion
    than is modelled is refused: the joint model would go on turning the hinge, with nothing behind it."""
    if q[5] < ANKLE_MIN_DEG:
        raise StrokeRefused(f'the pose asks for {-q[5]:.1f}° of ankle plantarflexion; the ankle is modelled to '
                            f'{-ANKLE_MIN_DEG:g}°')
    return fk.fk(setup.model, _coordinates(setup, unknowns(q), q[9]))


def trunk_line(F, setup, k):
    """Iliac crest to acromion from vertical (°), + back, at sample k's girdle position."""
    d = (F['thorax'][:3, :3] @ setup.acromion[k] + F['thorax'][:3, 3]
         - F['pelvis_rest'][:3, :3] @ setup.crest - F['pelvis_rest'][:3, 3])
    return float(np.degrees(np.arctan2(-d[0], d[1])))


def trunk(F, setup):
    """The trunk's lean (°) from vertical, + back: the line from the hip centre (the femur's origin) to the squat's
    shoulder centre (``setup.shoulder``, carried by the thorax). Spec-759's D8 readout, on which the layback is
    judged."""
    h = F['femur_r'][:3, 3]
    g = F['thorax'][:3, :3] @ setup.shoulder + F['thorax'][:3, 3]
    return float(-np.degrees(np.arctan2(g[0] - h[0], g[1] - h[1])))


def hard(setup, u, knee):
    """The hard conditions' misses at unknowns u, and the frames: the talus from its target on the footrest along
    the rail and up (m), and how far the foot is off its board across it (m, 0 while the whole foot is on it); the
    foot's turn from its target's orientation (a rotation vector, rad); the lowest ischial vertex from the seat (m).
    The heel lifts by turning the calcaneus about the MTP axis; the forefoot stays. u: the ten unknowns."""
    F = fk.fk(setup.model, _coordinates(setup, u, knee))
    f = setup.foot
    L = rot_about(f['mtp_d'], -np.radians(u[6]), f['mtp_p'])
    tal = F['talus_r'][:3, 3]
    lo, hi = f['board']
    off = max(0.0, tal[2] - hi) + min(0.0, tal[2] - lo)
    turn = Rot.from_matrix((L @ f['calcn'])[:3, :3].T @ F['calcn_r'][:3, :3]).as_rotvec()
    seat = (setup.ischial @ F['pelvis_rest'][:3, :3].T + F['pelvis_rest'][:3, 3])[:, 1].min() - setup.seat_y
    return np.r_[tal[:2] - (L[:3, :3] @ f['talus'] + L[:3, 3])[:2], off, turn, seat], F


def closure_mm(h):
    """How far the talus is from its target on the footrest (mm): the first three of the hard misses."""
    return float(np.linalg.norm(h[:3]) * 1e3)


def residuals(u, setup, k, tg):
    """Hard misses × 1000, then the soft ones in σ: hip, ankle, spinal flexion, trunk line, heel lift, and hip
    adduction and rotation about the squat's standing values. ``tg``: the sample's row of targets."""
    h, F = hard(setup, u, tg[0])
    soft = np.r_[(u[4] - tg[1]) / SIGMA['hip'], (u[5] - tg[2]) / SIGMA['ankle'], (u[3] - tg[3]) / SIGMA['spinal'],
                 (trunk_line(F, setup, k) - tg[4]) / SIGMA['theta'], u[6] / SIGMA['heel'],
                 (u[7:9] - setup.hip_ar) / SIGMA['hip_ar']]
    return np.r_[HARD * h, soft]


def _solve(setup, k, tg, starts):
    best = None
    for u0 in starts:
        r = least_squares(residuals, np.clip(u0, LO + 1e-9, HI - 1e-9), args=(setup, k, tg), bounds=(LO, HI),
                          method='trf', x_scale='jac', max_nfev=MAX_NFEV)
        if best is None or r.cost < best.cost:
            best = r
    if best.status <= 0:
        raise PoseSolveError(f'the pose solve did not converge at sample {k} (optimiser status {best.status})')
    return best.x


def _lap(setup, T, starts):
    out = []
    for k in range(NS - 1):
        out.append(_solve(setup, k, T[k], starts if k == 0 else [out[-1]]))
    return np.array(out)


def solve(setup, T, log=print):
    """The stroke's poses for targets T (49, 6): q (49, 12), frames (49, 13, 4, 4) in FRAMES' order, and each
    sample's closure (49,) in mm. Sample 0 starts from the squat's standing and deepest poses and every other
    sample from its predecessor; then a second lap starts sample 0 from sample 47, and must give the first lap's
    poses again. The second lap is the one kept; sample 48 is sample 0."""
    k = int(np.argmin(T[:, 2]))
    if T[k, 2] < ANKLE_MIN_DEG:
        raise StrokeRefused(f'the data ask for {-T[k, 2]:.1f}° of ankle plantarflexion at sample {k}; the ankle is '
                            f'modelled to {-ANKLE_MIN_DEG:g}°')
    first = _lap(setup, T, setup.starts)
    U = _lap(setup, T, [first[-1]])
    q = np.zeros((NS, len(Q)))
    q[:-1, :9], q[:-1, 9], q[:-1, 10] = U[:, :9], T[:-1, 0], U[:, 9]
    F = np.zeros((NS, len(FRAMES), 4, 4))
    closure = np.zeros(NS)
    lap_mm = lap_deg = 0.0
    for k in range(NS - 1):
        if U[k, 5] < ANKLE_MIN_DEG + ON_LIMIT_DEG:
            raise StrokeRefused(f'the pose at sample {k} sits on the ankle\'s limit of {-ANKLE_MIN_DEG:g}° of '
                                'plantarflexion')
        h, Fk = hard(setup, U[k], T[k, 0])
        closure[k] = closure_mm(h)
        if closure[k] > CLOSURE_MM:
            raise PoseSolveError(f'the pose solve did not close at sample {k} (closure {closure[k]:.3f} mm)')
        F[k] = [Fk[n] for n in FRAMES]
        F1 = hard(setup, first[k], T[k, 0])[1]
        mm = max(np.abs(U[k, :2] - first[k, :2]).max(), max(np.linalg.norm(Fk[n][:3, 3] - F1[n][:3, 3]) for n in FRAMES)) * 1e3
        deg = max(np.abs(U[k, 2:] - first[k, 2:]).max(), max(fk.ang(Fk[n][:3, :3] @ F1[n][:3, :3].T) for n in FRAMES))
        if mm > LAP_MM or deg > LAP_DEG:
            raise PoseSolveError(f'the pose solve did not repeat at sample {k} on its second lap '
                                 f'({mm:.4f} mm, {deg:.4f}° from the first)')
        lap_mm, lap_deg = max(lap_mm, mm), max(lap_deg, deg)
    q[-1], F[-1], closure[-1] = q[0], F[0], closure[0]
    log('pose solve: 48 samples twice round; largest closure %.4f mm (sample %d); the second lap within %.5f mm '
        'and %.5f° of the first' % (closure.max(), int(np.argmax(closure)), lap_mm, lap_deg))
    return q, F, closure


def layback(setup, T29, hipfit, log=print):
    """Stroke v2's targets and their poses (V1, V2): (T, q, frames, closure), with the trunk (``trunk``) leaning
    back LAYBACK_DEG at the finish to within LAYBACK_TOL_DEG. The lean back is the solved pose's, so the trunk line's
    finish target is set, the stroke solved and the target moved by the miss, at most LAYBACK_SOLVES times; the first
    guess takes the coaching line's finish LAYBACK_START_DEG to the layback. Still missing after the last, refused."""
    th = T29[DRIVE, 4] + (LAYBACK_DEG - LAYBACK_START_DEG)
    for n in range(1, LAYBACK_SOLVES + 1):
        T = elite(T29, hipfit, th)
        q, F, closure = solve(setup, T, log)
        t = trunk(frames(setup, q[DRIVE]), setup)
        log('layback, solve %d: the trunk line %.2f° at the finish; the trunk %.2f° (%+.2f° from %g°)' % (
            n, th, t, t - LAYBACK_DEG, LAYBACK_DEG))
        if abs(t - LAYBACK_DEG) < LAYBACK_TOL_DEG:
            return T, q, F, closure
        th -= t - LAYBACK_DEG
    raise StrokeRefused(f'the trunk leans back {t:.2f}° at the finish after {LAYBACK_SOLVES} solves, '
                        f'{t - LAYBACK_DEG:+.2f}° from the {LAYBACK_DEG:g}° asked (within {LAYBACK_TOL_DEG:g}°)')
