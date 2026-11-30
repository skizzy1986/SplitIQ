"""The muscle-path model (#759): pipeline/row/pathmodel.json, and the curve points it gives at a pose.

A curve is a chain of knots, each fixed in one bone's rest space, joined by straight spans except where a wrap
cylinder riding a bone bends the path (core/wrap.py). Each span is resampled to equal arc length, as the shipped
squat curves are. Knots on the pelvis ride the curves' own pelvis frame, which turns a little against pelvis_rest
as the hip flexes (up to 0.86 degrees over the squat): three cubics in hip flexion, clamped to the squat's range.

The file is compact JSON with sorted keys and a trailing newline; Python writes each float by repr, so
dump(load(x)) == x. It does not hold nseg, the number of intervals per span: that is the shipped squat's, whose
vertex binding every movement reuses, so load() takes the squat's curve table.

Also here: the shipped squat with its v3 balance step undone (squat, ramp), which is what the model is fitted to
and gated on, and the step departure that says where a path jumps.
"""
import dataclasses
import functools
import hashlib
import json
from dataclasses import dataclass
from pathlib import Path

import numpy as np
from scipy.spatial.transform import Rotation as Rot

from core import wrap
from row import inputs
from row.model.squatdata import TRUNK, frame_stack
from squat.cli import GOLDEN_RAW_SHA256

VERSION = 1
FRAMES = TRUNK + ('femur_r', 'patella_r', 'tibia_r', 'talus_r', 'calcn_r', 'toes_r')


class PathModelError(ValueError):
    """The file is not a path model for this squat (CLI exit 3, one line)."""


@dataclass(frozen=True, eq=False)
class Curve:
    knots: tuple        # ((bone, X (3,)), ...): K + 1 knots in bone rest space (pelvis knots: the curves' pelvis frame)
    Lb: float           # bind length: sig = max(0.82, sqrt(Lb / L))
    cylinders: tuple    # core.wrap.Cylinder
    switch: object      # None, or {'after': s, 'before': [shape], 'behind': [shape]}: where the squat curve jumps
    nseg: int           # intervals per span, from the shipped squat


@dataclass(frozen=True, eq=False)
class PathModel:
    data: dict          # the file's content
    coef: np.ndarray    # (3, 4): the pelvis frame's angle (rad), tx, ty (m) as cubics in hip flexion (deg), lowest power first
    lo: float           # the hip flexion range the cubics were fitted on; clamped outside it
    hi: float
    curves: tuple


@dataclass(frozen=True, eq=False)
class Squat:
    """The shipped squat as its curves were generated, before the v3 balance step."""
    T: dict             # frame name -> (41, 4, 4): the trunk chain with the balance rotation undone
    P: list             # per curve (41, n, 3): the shipped points with the balance ramp undone
    flex: np.ndarray    # (41,) hip flexion (deg)


# ---------------------------------------------------------------- the squat, un-balanced

def _unbalance(sh, i):
    Rz = Rot.from_rotvec([0, 0, -sh.deltas3[i]]).as_matrix()
    A = np.eye(4)
    A[:3, :3] = Rz
    A[:3, 3] = sh.hips3[i] - Rz @ sh.hips3[i]
    return A


def _ramp_rotation(sh, ci, i, back):
    a = (-1.0 if back else 1.0) * np.asarray(sh.alpha[ci], float)
    return Rot.from_rotvec(np.c_[np.zeros(len(a)), np.zeros(len(a)), a * sh.deltas3[i]])


def ramp(sh, ci, P, back=False):
    """The squat's balance ramp on curve points P (41, n, 3): point j of sample i turns by alpha_j * delta_i
    about z through hip_i (squat/model/curves.py:corrected_curves). ``back`` undoes it."""
    if not np.any(np.asarray(sh.alpha[ci]) > 0):
        return P
    out = P.copy()
    for i in range(sh.ns):
        out[i] = _ramp_rotation(sh, ci, i, back).apply(P[i] - sh.hips3[i]) + sh.hips3[i]
    return out


def ramp_quat(sh, ci, Q, back=False):
    """The same ramp on the points' quaternions Q (41, n, 4), xyzw."""
    if not np.any(np.asarray(sh.alpha[ci]) > 0):
        return Q
    out = Q.copy()
    for i in range(sh.ns):
        out[i] = (_ramp_rotation(sh, ci, i, back) * Rot.from_quat(Q[i])).as_quat()
    return out


def hip_flexion(F):
    """Hip flexion (deg) at a pose: the intrinsic ZXY flexion of R_pelvis^T R_femur, as row/model/fk.py reads it."""
    return Rot.from_matrix(F['pelvis_rest'][:3, :3].T @ F['femur_r'][:3, :3]).as_euler('ZXY', degrees=True)[0]


@functools.lru_cache(maxsize=2)
def squat(sh):
    T = frame_stack(sh)
    for f in TRUNK:
        T[f] = np.array([_unbalance(sh, i) @ T[f][i] for i in range(sh.ns)])
    P = [ramp(sh, ci, sh.curve(ci)[0], back=True) for ci in range(len(sh.cv))]
    return Squat(T=T, P=P, flex=np.array([hip_flexion(pose(T, i)) for i in range(sh.ns)]))


def pose(T, i):
    """Sample i of a frame stack as a pose: frame name -> 4x4."""
    return {f: M[i] for f, M in T.items()}


# ---------------------------------------------------------------- the model at a pose

def drift(coef, lo, hi, flexion):
    """The curves' pelvis frame in pelvis_rest: a turn about z and a shift in x and y."""
    h = float(np.clip(flexion, lo, hi))
    a, tx, ty = (float(np.polynomial.polynomial.polyval(h, c)) for c in coef)
    M = np.eye(4)
    c, s = np.cos(a), np.sin(a)
    M[:2, :2] = [[c, -s], [s, c]]
    M[:2, 3] = [tx, ty]
    return M


def curve_frames(coef, lo, hi, F):
    G = dict(F)
    G['pelvis_rest'] = F['pelvis_rest'] @ drift(coef, lo, hi, hip_flexion(F))
    return G


def frames_for(model, F):
    """The frames the curves ride at pose F (name -> 4x4): F, with pelvis_rest replaced by the curves' pelvis frame."""
    return curve_frames(model.coef, model.lo, model.hi, F)


def trace(knots, cylinders, nseg, G, held=False):
    """One curve at the frames G: its points (K * nseg + 1, 3) and the wrap state. Knots to the scene, the path
    over the cylinders, each span resampled to nseg intervals, the last knot appended."""
    kw = [G[b][:3, :3] @ X + G[b][:3, 3] for b, X in knots]
    spans, state = wrap.path(kw, cylinders, G, held)
    return np.vstack([wrap.resample(s, nseg)[:-1] for s in spans] + [kw[-1][None]]), state


def points(model, ci, G, hold=()):
    """Curve ci at the frames G (from frames_for): (n, 3) points and the wrap state. ``hold`` lists the curves
    that are held: their cylinders use their fixed direction and their keep flag. The squat passes none."""
    c = model.curves[ci]
    return trace(c.knots, c.cylinders, c.nseg, G, held=ci in hold)


def shifted(c, axis, mm):
    """Cylinder c with its centre moved mm along its own x (axis 0) or y (1)."""
    return dataclasses.replace(c, o=c.o + c.R[:, axis] * mm * 1e-3)


def length(P):
    return np.linalg.norm(np.diff(P, axis=-2), axis=-1).sum(-1)


def departure(X, cyclic=False):
    """Step departure (mm) of point sets X (samples, n, 3): for each step between adjacent samples, how far its
    worst point leaves the mean of the two neighbouring steps. Smooth motion gives a few millimetres; a path that
    switches between s and s + 1 gives about the size of the jump at index s. At the two ends of a range the one
    neighbouring step stands in; ``cyclic`` wraps round instead (the last sample is then the first again)."""
    D = np.diff(X, axis=0)
    m = len(D)
    J = np.zeros(m)
    for i in range(m):
        near = [D[k % m] for k in (i - 1, i + 1) if cyclic or 0 <= k < m]
        J[i] = np.linalg.norm(D[i] - np.mean(near, axis=0), axis=-1).max() * 1e3
    return J


def peaks(J, limit):
    """Where a path switches: the local maxima of a step departure over ``limit``."""
    return [i for i in range(len(J)) if J[i] > limit and all(J[i] >= J[k] for k in (i - 1, i + 1) if 0 <= k < len(J))]


# ---------------------------------------------------------------- the file

def record(c):
    """A cylinder as the file holds it. Its axes go in as a rotation vector."""
    return dict(name=c.name, bone=c.bone, o=[float(v) for v in c.o],
                rotvec=[float(v) for v in Rot.from_matrix(c.R).as_rotvec()], r=float(c.r), length=float(c.length),
                axis=None if c.axis is None else int(c.axis), sign=int(c.sign), lo=int(c.lo), hi=int(c.hi),
                fixed=int(c.fixed), adjust=bool(c.adjust), keep=bool(c.keep))


def cylinder(rec):
    return wrap.Cylinder(bone=rec['bone'], R=Rot.from_rotvec(rec['rotvec']).as_matrix(), o=np.array(rec['o'], float),
                         r=rec['r'], length=rec['length'], axis=rec['axis'], sign=rec['sign'], lo=rec['lo'],
                         hi=rec['hi'], fixed=rec['fixed'], adjust=rec['adjust'], keep=rec['keep'], name=rec['name'])


def from_data(data, cv):
    """The model a file's content describes, for the shipped squat's curve table ``cv`` (meta.curves)."""
    if data.get('version') != VERSION:
        raise PathModelError(f'path model version {data.get("version")!r}, expected {VERSION}')
    if len(data['curves']) != len(cv):
        raise PathModelError(f'path model has {len(data["curves"])} curves, the squat {len(cv)}')
    curves = []
    for ci, (c, shipped) in enumerate(zip(data['curves'], cv)):
        if len(c['knots']) != shipped['K'] + 1:
            raise PathModelError(f'curve {ci}: {len(c["knots"])} knots, the squat has {shipped["K"] + 1}')
        cyls = tuple(cylinder(r) for r in c['cylinders'])
        for bone in [k[0] for k in c['knots']] + [w.bone for w in cyls]:
            if bone not in FRAMES:
                raise PathModelError(f'curve {ci}: {bone!r} is not a frame')
        curves.append(Curve(knots=tuple((k[0], np.array(k[1:], float)) for k in c['knots']), Lb=c['Lb'],
                            cylinders=cyls, switch=c['switch'], nseg=shipped['nseg']))
    p = data['pelvis']
    squat = data['squat']['rawSha256']      # the gate compares it: a file without it is refused here, in one line
    if not isinstance(squat, str):
        raise PathModelError(f'path model squat.rawSha256 is {squat!r}, expected the sha256 of the squat data')
    return PathModel(data=data, coef=np.array(p['coef'], float), lo=p['lo'], hi=p['hi'], curves=tuple(curves))


def assemble(sh, coef, lo, hi, knots, Lb, cylinders, switches=None):
    """A model from fitted parts, exactly as reading its file back would give it. ``switches`` (per curve, or
    None for none yet) are the records pathfit.switches finds."""
    curves = [dict(knots=[[b, *(float(v) for v in X)] for b, X in knots[ci]], Lb=float(Lb[ci]),
                   cylinders=[record(c) for c in cylinders[ci]], switch=None if switches is None else switches[ci])
              for ci in range(len(sh.cv))]
    data = dict(version=VERSION, squat=dict(rawSha256=GOLDEN_RAW_SHA256),
                model=dict(repo=inputs.OSIM_REPO, commit=inputs.OSIM_COMMIT, path=inputs.OSIM_PATH,
                           sha256=inputs.OSIM_SHA256),
                pelvis=dict(coef=[[float(v) for v in row] for row in coef], lo=float(lo), hi=float(hi)), curves=curves)
    return parse(dump_data(data), sh.cv)


def dump_data(data):
    return json.dumps(data, sort_keys=True, separators=(',', ':'), allow_nan=False) + '\n'


def dump(model):
    """The file's text."""
    return dump_data(model.data)


def sha256(model):
    return hashlib.sha256(dump(model).encode('utf-8')).hexdigest()


def parse(text, cv):
    try:
        return from_data(json.loads(text), cv)
    except (KeyError, TypeError, IndexError, json.JSONDecodeError) as e:
        raise PathModelError(f'not a path model ({type(e).__name__}: {e})') from None


def load(path, cv):
    """The model in ``path``, for the shipped squat's curve table ``cv`` (sh.cv)."""
    return parse(Path(path).read_text(encoding='utf-8'), cv)
