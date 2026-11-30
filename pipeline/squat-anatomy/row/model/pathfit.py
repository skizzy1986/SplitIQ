"""Fitting the muscle-path model to the shipped squat (#759): knots, the curves' pelvis frame, bind lengths, and
the wrap cylinders. python -m row stage paths runs this once; what it writes is committed, and everything
downstream, the gate in CI included, reads the committed file and fits nothing.

Every step sees all 41 squat samples and draws no random number. The cylinders of one curve depend on no other
curve, so curves may be run side by side.

The cylinders, per curve (cylinders): they start from the OpenSim model through the registration; those that
engage at no sample are dropped; the rest are fitted by least squares to the shipped arcs; and then each one is
placed. A wrap switch is a step in the error, not a slope, so a fit stops against one as readily as away from
one: placing measures the window of positions in which every sample still passes and puts the cylinder in the
middle of it. A cylinder with no passing position, or a window under 0.2 mm, is refused, never worked round.
"""
import dataclasses
import functools
import time
from concurrent.futures import ProcessPoolExecutor
from dataclasses import dataclass

import numpy as np
from scipy.optimize import least_squares
from scipy.spatial.transform import Rotation as Rot

from core import wrap
from row.fetch import RowDataError
from row.model import pathmodel, register
from row.model.orient import SIG_FLOOR
from row.model.squatdata import TRUNK
from row.thresholds import GATE, JUMP_MM, PLACE_EDGE_MM, PLACE_MIN_WINDOW_MM, PLACE_SCAN_MM

KNOT_FRAMES = TRUNK + ('femur_r', 'patella_r', 'tibia_r', 'talus_r', 'calcn_r')
KNOT_TIE_M = 1e-7                       # a later frame must hold a knot this much stiller to take it
BODY_FRAME = {'pelvis': 'pelvis_rest', 'femur_r': 'femur_r', 'patella_r': 'patella_r', 'tibia_r': 'tibia_r',
              'calcn_r': 'calcn_r'}
FIT_X_SCALE = (1e-3, 1e-3, 1e-3, 0.02, 0.02, 0.02, 0.02)   # centre (m), rotation vector (rad), log radius
FIT_MAX_NFEV = 40
SCAN_STEP_MM, EDGE_TOL_MM, MOVE_TOL_MM, MAX_MOVES = 0.25, 0.005, 0.02, 4
QUADRICEPS = (15, 16, 17, 18)           # the curves held to one side of the knee cylinder in the row (D3)
HOLD_SAMPLE = 20                        # their direction is read here, before any of them flips in the squat


class PlacementError(Exception):
    """The recipe refuses a cylinder: it cannot be placed by the rule, or dropping it as idle moved a point. The
    builder stops (CLI exit 6)."""


@dataclass(frozen=True)
class Window:
    lo: float               # mm along the cylinder's own axis, from where it is
    hi: float
    open_lo: bool           # the run reaches the end of the scan on that side
    open_hi: bool
    out_lo: object = None   # (sample, its error in mm) just outside a closed edge
    out_hi: object = None


@dataclass(frozen=True, eq=False)
class Fit:
    """One curve against the shipped squat: its knots, the 41 poses and the points to reproduce."""
    ci: int
    knots: tuple
    nseg: int
    frames: tuple           # the frames the curves ride at each squat sample
    shipped: np.ndarray     # (41, n, 3), the balance ramp undone
    cylinders: tuple

    def points(self, cylinders=None, held=False):
        cyls = self.cylinders if cylinders is None else cylinders
        return np.array([pathmodel.trace(self.knots, cyls, self.nseg, G, held)[0] for G in self.frames])

    def error(self, cylinders=None):
        """Per sample, the largest distance (mm) of a generated point from its shipped one."""
        return np.linalg.norm(self.points(cylinders) - self.shipped, axis=-1).max(1) * 1e3

    def engaged(self, cylinders=None):
        """Per cylinder, the number of samples at which it bends the path."""
        cyls = self.cylinders if cylinders is None else cylinders
        n = np.zeros(len(cyls), int)
        for G in self.frames:
            for wi in pathmodel.trace(self.knots, cyls, self.nseg, G)[1]:
                n[wi] += 1
        return n


# ---------------------------------------------------------------- knots, pelvis frame, bind lengths

def _positions(T, P):
    """Points P (41, 3) in the frames T (41, 4, 4): (41, 3)."""
    Ti = np.linalg.inv(T)
    return np.einsum('iab,ib->ia', Ti[:, :3, :3], P) + Ti[:, :3, 3]


@functools.lru_cache(maxsize=2)
def _knot_frames(sh):
    """Per curve, per knot: the frame in which it moves least over the 41 samples."""
    sq = pathmodel.squat(sh)
    out = []
    for ci, cv in enumerate(sh.cv):
        row = []
        for k in range(cv['K'] + 1):
            best = None
            for f in KNOT_FRAMES:
                X = _positions(sq.T[f], sq.P[ci][:, k * cv['nseg']])
                spread = np.linalg.norm(X - X.mean(0), axis=1).max()
                if best is None or spread < best[1] - KNOT_TIE_M:
                    best = (f, spread)
            row.append(best[0])
        out.append(row)
    return out


def _planar(X0, X):
    """The rigid motion about z (angle, (tx, ty)) with X ~ Rz X0 + t, least squares in the xy plane."""
    a, b = X0[:, :2] - X0[:, :2].mean(0), X[:, :2] - X[:, :2].mean(0)
    angle = np.arctan2((a[:, 0] * b[:, 1] - a[:, 1] * b[:, 0]).sum(), (a * b).sum())
    c, s = np.cos(angle), np.sin(angle)
    return angle, X[:, :2].mean(0) - np.array([[c, -s], [s, c]]) @ X0[:, :2].mean(0)


def pelvis_motion(sh):
    """Per squat sample, the planar rigid motion (angle about z, tx, ty) that best maps the pelvis knots at
    sample 0 onto that sample, in pelvis_rest coordinates: (41, 3)."""
    sq = pathmodel.squat(sh)
    X = np.array([_positions(sq.T['pelvis_rest'], sq.P[ci][:, k * sh.cv[ci]['nseg']])
                  for ci, row in enumerate(_knot_frames(sh)) for k, f in enumerate(row) if f == 'pelvis_rest'])
    D = np.zeros((sh.ns, 3))
    for i in range(sh.ns):
        D[i, 0], D[i, 1:] = _planar(X[:, 0], X[:, i])
    return D


@functools.lru_cache(maxsize=2)
def pelvis(sh):
    """The curves' pelvis frame: (coef (3, 4), lo, hi), each of angle, tx, ty as a cubic in hip flexion (deg)
    over all 41 samples, lowest power first, and the flexion range fitted."""
    sq = pathmodel.squat(sh)
    D = pelvis_motion(sh)
    coef = np.array([np.polynomial.polynomial.polyfit(sq.flex, D[:, k], 3) for k in range(3)])
    return coef, float(sq.flex.min()), float(sq.flex.max())


def knots(sh):
    """Per curve [(bone, X)]: a knot is every nseg-th point of the un-ramped curve, its bone the frame in which
    it moves least and X its mean position there. Pelvis knots are in the curves' pelvis frame. A foot knot rides
    toes_r when the toes' bone vertices are nearer than the calcaneus's (the squat's foot does not move, so the
    squat cannot tell them apart; the row's heel lifts)."""
    sq = pathmodel.squat(sh)
    coef, lo, hi = pelvis(sh)
    Tp = np.array([sq.T['pelvis_rest'][i] @ pathmodel.drift(coef, lo, hi, sq.flex[i]) for i in range(sh.ns)])
    Tc, Tt = sh.static['calcn_r'], sh.static['toes_r']
    Vc = sh.bone('calcn_r')[0] @ Tc[:3, :3].T + Tc[:3, 3]
    Vt = sh.bone('toes_r')[0] @ Tt[:3, :3].T + Tt[:3, 3]
    Tti = np.linalg.inv(Tt)
    out = []
    for ci, row in enumerate(_knot_frames(sh)):
        kn = []
        for k, f in enumerate(row):
            X = _positions(Tp if f == 'pelvis_rest' else sq.T[f], sq.P[ci][:, k * sh.cv[ci]['nseg']]).mean(0)
            if f == 'calcn_r':
                w = Tc[:3, :3] @ X + Tc[:3, 3]
                if np.linalg.norm(Vt - w, axis=1).min() < np.linalg.norm(Vc - w, axis=1).min():
                    f, X = 'toes_r', Tti[:3, :3] @ w + Tti[:3, 3]
            kn.append((f, X))
        out.append(kn)
    return out


def bind_lengths(sh):
    """Per curve, Lb: the median of sig^2 * L over the samples whose shipped sig is above its floor, L being
    the un-ramped length."""
    sq = pathmodel.squat(sh)
    out = []
    for ci in range(len(sh.cv)):
        free = sh.sig[ci] > SIG_FLOOR + 1e-4
        if not free.any():
            raise ValueError(f'curve {ci}: sig is on its floor at every sample, so its bind length is not defined')
        out.append(float(np.median(sh.sig[ci][free] ** 2 * pathmodel.length(sq.P[ci])[free])))
    return out


# ---------------------------------------------------------------- cylinders: from the model

def registered(sh, osim, reg, ci):
    """Curve ci's cylinders as the model has them, through the registration. A wrap's range of path points
    becomes a range of knots through the pairs; a curve whose muscle has two wrap objects marks both ``adjust``,
    so that dropping one later leaves OpenSim's tangent re-adjustment on for the other."""
    muscle, pairs = reg.curves.get(ci, (register.FOLLOWS.get(ci), ()))
    if muscle is None:
        return []
    knot_of = {p: k for k, p in pairs}
    out = []
    for w in osim['muscles'][muscle]['wraps']:
        body, obj = next(((b, x) for b, ws in osim['bodies'].items() for x in ws if x['name'] == w['object']),
                         (None, None))
        if obj is None:
            raise RowDataError(f'model file: {muscle} wraps over {w["object"]!r}, which no body defines', 'model')
        if obj['type'] != 'WrapCylinder':
            raise ValueError(f'{muscle}: {obj["type"]} {obj["name"]} is not a wrap cylinder')
        if body not in reg.bones:
            continue
        s, R, t = reg.bones[body]
        lo, hi = 0, sh.cv[ci]['K']
        if w['range'][0] >= 1 and knot_of:
            lo, hi = knot_of.get(w['range'][0] - 1, 0), knot_of.get(w['range'][1] - 1, sh.cv[ci]['K'])
        q = obj['quadrant'].lower()
        out.append(wrap.Cylinder(
            bone=BODY_FRAME[body], R=R @ Rot.from_euler('XYZ', obj['xyz_body_rotation']).as_matrix(),
            o=s * R @ np.array(obj['translation']) + t, r=obj['radius'] * s, length=obj['length'] * s,
            axis=None if q == 'all' else 'xyz'.index(q[-1]), sign=0 if q == 'all' else (-1 if q[0] == '-' else 1),
            lo=lo, hi=hi, name=obj['name']))
    return [dataclasses.replace(c, adjust=len(out) > 1) for c in out]


def problem(sh, knots, ci, cylinders=()):
    """Curve ci as a fitting problem against the shipped squat."""
    sq = pathmodel.squat(sh)
    coef, lo, hi = pelvis(sh)
    frames = tuple(pathmodel.curve_frames(coef, lo, hi, pathmodel.pose(sq.T, i)) for i in range(sh.ns))
    return Fit(ci=ci, knots=tuple(knots[ci]), nseg=sh.cv[ci]['nseg'], frames=frames, shipped=sq.P[ci],
               cylinders=tuple(cylinders))


# ---------------------------------------------------------------- cylinders: fit

def _with_params(cylinders, x):
    """Seven numbers per cylinder: a shift of the centre (m), a turn (rotation vector, rad) and a log radius."""
    return [dataclasses.replace(c, o=c.o + p[:3], R=c.R @ Rot.from_rotvec(p[3:6]).as_matrix(), r=c.r * np.exp(p[6]))
            for c, p in zip(cylinders, np.reshape(x, (-1, 7)))]


def fit(curve):
    """Least squares on the curve's cylinders against the shipped points; kept only if the RMS or the largest
    error improves. Ending on the evaluation cap is not an error. Returns (cylinders, a report row)."""
    start = list(curve.cylinders)

    def residual(x):
        return ((curve.points(_with_params(start, x)) - curve.shipped) * 1e3).ravel()
    x0 = np.zeros(7 * len(start))
    r0 = residual(x0)
    # diff_step is relative: the Jacobian's step is x * diff_step (least_squares' docstring), and where that is
    # zero scipy takes its default step instead, sqrt(eps) * max(1, |x|) (scipy 1.18.1, optimize/_numdiff.py,
    # _compute_absolute_step). The fit starts at x = 0, so the first Jacobian is taken at 1.5e-8 and the later
    # ones at 1 % of each parameter's shift so far. The committed model was fitted this way, with the scipy that
    # requirements.txt pins.
    sol = least_squares(residual, x0, method='trf', loss='soft_l1', f_scale=1.0,
                        x_scale=np.tile(FIT_X_SCALE, len(start)), diff_step=1e-2, max_nfev=FIT_MAX_NFEV)
    r1 = residual(sol.x)
    kept = bool(np.sqrt((r1 ** 2).mean()) <= np.sqrt((r0 ** 2).mean()) or np.abs(r1).max() < np.abs(r0).max())
    row = dict(curve=curve.ci, cylinder=start[0].name, rms_before=float(np.sqrt((r0 ** 2).mean())),
               max_before=float(np.abs(r0).max()), rms_after=float(np.sqrt((r1 ** 2).mean())),
               max_after=float(np.abs(r1).max()), kept=kept, nfev=int(sol.nfev), status=int(sol.status))
    return (_with_params(start, sol.x) if kept else start), row


# ---------------------------------------------------------------- cylinders: place

def window(curve, wi, axis, cylinders=None):
    """The run of centre positions of cylinder wi along its own ``axis`` (mm from where it is) over which every
    sample of the curve has its point error under the gate's 5 mm. Scanned at 0.25 mm over +/- 3 mm: the run that
    holds 0, else the nearest one; an end inside the scan is then found by bisection to 0.005 mm, and an end at
    the scan's limit is open. None when no position passes."""
    cyls = list(curve.cylinders if cylinders is None else cylinders)

    def error(mm):
        return curve.error(cyls[:wi] + [pathmodel.shifted(cyls[wi], axis, mm)] + cyls[wi + 1:])

    def passes(mm):
        return bool(error(mm).max() < GATE['point_max'])
    grid = np.round(np.arange(-PLACE_SCAN_MM, PLACE_SCAN_MM + 1e-9, SCAN_STEP_MM), 6)
    good = np.array([passes(v) for v in grid])
    if good.all():
        return Window(-PLACE_SCAN_MM, PLACE_SCAN_MM, True, True)
    if not good.any():
        return None
    runs, k = [], 0
    while k < len(grid):
        if good[k]:
            j = k
            while j + 1 < len(grid) and good[j + 1]:
                j += 1
            runs.append((k, j))
            k = j + 1
        else:
            k += 1
    a, b = min(runs, key=lambda r: 0.0 if grid[r[0]] <= 0 <= grid[r[1]] else min(abs(grid[r[0]]), abs(grid[r[1]])))

    def edge(inside, outside):
        while abs(outside - inside) > EDGE_TOL_MM:
            mid = (inside + outside) / 2
            if passes(mid):
                inside = mid
            else:
                outside = mid
        e = error(outside)
        return float(inside), (int(np.argmax(e)), float(e.max()))
    lo, out_lo = edge(grid[a], grid[a - 1]) if a > 0 else (-PLACE_SCAN_MM, None)
    hi, out_hi = edge(grid[b], grid[b + 1]) if b + 1 < len(grid) else (PLACE_SCAN_MM, None)
    return Window(lo, hi, a == 0, b + 1 == len(grid), out_lo, out_hi)


def target(w):
    """Where in its window a cylinder should sit (mm from where it is): the middle when the window is closed on
    both sides; 0.5 mm inside a single closed edge, or where it is if already further in; where it is when the
    window is open on both sides. A move under 0.02 mm is not made."""
    if not w.open_lo and not w.open_hi:
        t = (w.lo + w.hi) / 2
    elif not w.open_lo:
        t = max(0.0, w.lo + PLACE_EDGE_MM)
    elif not w.open_hi:
        t = min(0.0, w.hi - PLACE_EDGE_MM)
    else:
        t = 0.0
    return float(t) if abs(t) > MOVE_TOL_MM else 0.0


def place(curve, wi, cylinders=None):
    """Put cylinder wi in its windows: measure the window along its own x and its own y; while an axis has a
    target other than 0, move along the one with the narrower window and measure both again; four moves at most.
    Returns (cylinders, a report row). Raises PlacementError when an axis has no passing position, when a window
    closed on both sides is under 0.2 mm, or when the curve still fails."""
    cyls = list(curve.cylinders if cylinders is None else cylinders)
    name = cyls[wi].name or f'cylinder {wi}'
    moved = [0.0, 0.0]
    wins = [window(curve, wi, axis, cyls) for axis in (0, 1)]
    for _ in range(MAX_MOVES):
        need = sorted((w.hi - w.lo, axis) for axis, w in enumerate(wins)
                      if w is not None and not (w.open_lo and w.open_hi) and target(w) != 0.0)
        if not need:
            break
        axis = need[0][1]
        step = target(wins[axis])
        cyls[wi] = pathmodel.shifted(cyls[wi], axis, step)
        moved[axis] += step
        wins = [window(curve, wi, a, cyls) for a in (0, 1)]
    error = curve.error(cyls)
    for axis, w in zip('xy', wins):
        if w is None:
            raise PlacementError(f'curve {curve.ci} cylinder {name}: no position within {PLACE_SCAN_MM:g} mm either '
                                 f'way along its own {axis} passes (widest passing run 0 mm; where it is, sample '
                                 f'{int(np.argmax(error))} is {error.max():.1f} mm off)')
        if not (w.open_lo or w.open_hi) and w.hi - w.lo < PLACE_MIN_WINDOW_MM:
            raise PlacementError(f'curve {curve.ci} cylinder {name}: its window along its own {axis} is '
                                 f'{w.hi - w.lo:.3f} mm wide, under {PLACE_MIN_WINDOW_MM:g}: sample {w.out_lo[0]} '
                                 f'fails below it ({w.out_lo[1]:.1f} mm) and sample {w.out_hi[0]} above '
                                 f'({w.out_hi[1]:.1f} mm)')
    if error.max() >= GATE['point_max']:
        raise PlacementError(f'curve {curve.ci} cylinder {name}: sample {int(np.argmax(error))} is still '
                             f'{error.max():.1f} mm off after placing')
    closed = [w for w in wins if not (w.open_lo and w.open_hi)]
    side = 'all' if cyls[wi].axis is None else ('-' if cyls[wi].sign < 0 else '') + 'xyz'[cyls[wi].axis]
    row = dict(curve=curve.ci, cylinder=name, bone=cyls[wi].bone, side=side, moved_mm=[float(m) for m in moved],
               windows=[dataclasses.asdict(w) for w in wins],
               margin_mm=min([m for w in closed for m, is_open in ((-w.lo, w.open_lo), (w.hi, w.open_hi))
                              if not is_open], default=None),
               narrowest_mm=min([w.hi - w.lo for w in closed if not (w.open_lo or w.open_hi)], default=None),
               max_err_mm=float(error.max()), worst_sample=int(np.argmax(error)))
    return cyls, row


# ---------------------------------------------------------------- cylinders: the recipe

def _drop_idle(curve, cyls, must_be_free):
    """Without the cylinders that bend the path at no sample. Dropping one must change no point: a refusal
    (PlacementError) when ``must_be_free``, else the cylinders stay as they are."""
    count = curve.engaged(cyls)
    kept = [c for c, n in zip(cyls, count) if n > 0]
    if len(kept) == len(cyls):
        return cyls, []
    idle = [c.name for c, n in zip(cyls, count) if n == 0]
    same = np.array_equal(curve.points(kept), curve.points(cyls))
    if must_be_free and not same:
        raise PlacementError(f'curve {curve.ci}: dropping {", ".join(idle)} (engaged at no squat sample) moved a '
                             'point')
    return (kept if same else cyls), (idle if same else [])


def _recipe(sh, osim, reg, knots, ci):
    """One curve end to end: (cylinders, a report). Depends on nothing but its own curve."""
    t0 = time.perf_counter()
    start = registered(sh, osim, reg, ci)
    report = dict(curve=ci, registered=[c.name for c in start], fit=None, placed=[], dropped=[])
    if not start:
        return [], report
    curve = problem(sh, knots, ci)
    cyls, report['dropped'] = _drop_idle(curve, start, must_be_free=True)
    if cyls:
        cyls, report['fit'] = fit(dataclasses.replace(curve, cylinders=tuple(cyls)))
        report['fit']['seconds'] = time.perf_counter() - t0
        for wi in range(len(cyls)):
            cyls, row = place(curve, wi, cyls)
            report['placed'].append(row)
        cyls, more = _drop_idle(curve, cyls, must_be_free=False)
        report['dropped'] += more
    report['seconds'] = time.perf_counter() - t0
    return cyls, report


_SHARED = None


def _share(*args):
    global _SHARED
    _SHARED = args


def _recipe_shared(ci):
    return _recipe(*_SHARED, ci)


def fit_line(row):
    return ('fit curve %2d %-20s residual RMS / max mm  %.3f / %.2f -> %.3f / %.2f  %s (nfev %d, status %d, %.0f s)'
            % (row['curve'], row['cylinder'], row['rms_before'], row['max_before'], row['rms_after'],
               row['max_after'], 'kept' if row['kept'] else 'rejected', row['nfev'], row['status'], row['seconds']))


def _window_text(w):
    s = '[%s, %s]' % ('<-%g' % PLACE_SCAN_MM if w['open_lo'] else '%+.3f' % w['lo'],
                      '>+%g' % PLACE_SCAN_MM if w['open_hi'] else '%+.3f' % w['hi'])
    if not (w['open_lo'] or w['open_hi']):
        s += ' width %.3f' % (w['hi'] - w['lo'])
    for side in ('lo', 'hi'):
        if w['out_' + side]:
            s += ' %s: sample %d %.1f mm' % (side, *w['out_' + side])
    return s


def place_line(row):
    margin = 'none closed' if row['margin_mm'] is None else '%.3f' % row['margin_mm']
    return ('placed curve %2d %-20s (%s, %s) moved x %+.3f y %+.3f | x %s | y %s | margin %s | curve max %.2f mm '
            'at sample %d' % (row['curve'], row['cylinder'], row['bone'], row['side'], *row['moved_mm'],
                              *(_window_text(w) for w in row['windows']), margin, row['max_err_mm'],
                              row['worst_sample']))


def cylinders(sh, osim, reg, knots, curves=None, workers=1, log=print, report=None):
    """Every curve's fitted and placed cylinders: a list per curve, None for a curve left out by ``curves``.

    (1) From the model through the registration. (2) Drop every cylinder that engages at no squat sample;
    dropping changes no generated point. (3) Fit. (4) Place each one. (5) Drop again any cylinder that now
    engages at no sample, if that changes no point. A refusal in (4) raises PlacementError.

    ``workers`` > 1 runs curves side by side in that many processes; the result is the serial one. ``log`` gets
    a line per fit and per cylinder with a closed window edge; ``report``, a list, gets one dict per curve."""
    todo = list(range(len(sh.cv))) if curves is None else sorted(curves)
    out = [None] * len(sh.cv)

    def take(ci, cyls, rep):
        out[ci] = cyls
        if report is not None:
            report.append(rep)
        if rep['fit']:
            log(fit_line(rep['fit']))
        for row in rep['placed']:
            if row['margin_mm'] is not None or any(row['moved_mm']):
                log(place_line(row))
        if rep['dropped']:
            log('curve %2d: dropped %s, engaged at no squat sample' % (ci, ', '.join(rep['dropped'])))
    if workers > 1:
        with ProcessPoolExecutor(max_workers=workers, initializer=_share, initargs=(sh, osim, reg, knots)) as pool:
            for ci, (cyls, rep) in zip(todo, pool.map(_recipe_shared, todo)):
                take(ci, cyls, rep)
    else:
        for ci in todo:
            take(ci, *_recipe(sh, osim, reg, knots, ci))
    return out


# ---------------------------------------------------------------- switches and holds

def switches(model, sh):
    """Where the regenerated squat curves jump, and what to keep. Returns (records, keep): per curve None or
    {'after': s, 'before': [shape], 'behind': [shape]}, s being the last sample before the first step departure
    over 15 mm at a local maximum, with the path's shape classes on each side; and the (curve, cylinder) pairs
    engaged at s that return INSIDE at s + 1: the wraps OpenSim's routine drops, which the row keeps."""
    sq = pathmodel.squat(sh)
    frames = [pathmodel.frames_for(model, pathmodel.pose(sq.T, i)) for i in range(sh.ns)]
    records, keep = [], []
    for ci, c in enumerate(model.curves):
        got = [pathmodel.points(model, ci, G) for G in frames] if c.cylinders else None
        at = pathmodel.peaks(pathmodel.departure(np.array([P for P, _ in got])), JUMP_MM) if got else []
        if not at:
            records.append(None)
            continue
        s = at[0]
        shapes = [wrap.shape(state) for _, state in got]
        records.append(dict(after=s, before=sorted(set(shapes[:s + 1])), behind=sorted(set(shapes[s + 1:]))))
        kw = [frames[s + 1][b][:3, :3] @ X + frames[s + 1][b][:3, 3] for b, X in c.knots]
        codes = wrap.codes(kw, c.cylinders, frames[s + 1])
        keep += [(ci, wi) for wi in got[s][1] if wi not in got[s + 1][1] and codes[wi] == wrap.INSIDE]
    return records, keep


def hold_direction(model, sh, ci):
    """The winding direction (+1 or -1) to hold curve ci's cylinder to: the one whose fixed_wrap path is nearer
    the shipped curve at squat sample 20, before the squat's own flip."""
    sq = pathmodel.squat(sh)
    G = pathmodel.frames_for(model, pathmodel.pose(sq.T, HOLD_SAMPLE))
    c = model.curves[ci]

    def miss(sense):
        cyls = [dataclasses.replace(w, fixed=sense) for w in c.cylinders]
        P, _ = pathmodel.trace(c.knots, cyls, c.nseg, G, held=True)
        return np.linalg.norm(P - sq.P[ci][HOLD_SAMPLE], axis=1).max()
    return 1 if miss(1) <= miss(-1) else -1
