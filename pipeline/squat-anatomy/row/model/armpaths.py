"""The arm path model (#906): where the arm's muscle curves run on the row's own bones.

The legs' curves are the squat's, refitted (row/model/pathmodel.py). The arm has none to refit: in the squat its
muscles ride weights. Its paths come from published arm models instead. A row of a model is a list of points and
wrap surfaces in the model's body frames; each goes onto the row's bones through the registration of the body it
sits on (row/model/armreg.py). This file holds PR 2's part: Holzbaur 2005's rows for five pilot muscles.

A curve serves one muscle and holds one path per rung of the binder's ladder (row/model/bind.py). R0 is the model's
row as registered. R1 is the same row with its two end knots moved to the centroids of the muscle's own two
attachment areas, each fixed in that area's bone frame. Beside the muscles' curves there is one anchor curve per
bone frame an arm curve ends on: short, straight, fixed in that frame. A vertex at an attachment rides it, and so
moves rigidly with its bone.

A model switches some points on and off with a joint coordinate. Such a point keeps its knot either way, so a
curve's point count never changes: while the point is off, its knot sits on the path between its neighbours, at the
share of the way it holds along the straight line through the knots in the bind pose.

Refused in plain words, because not built yet: a point or a surface on a body whose registration is not accepted
(the thorax), a point switched by a coordinate the pose map does not read (pro_sup), a point on a segment that slides
with a coordinate, and any wrap surface but a cylinder.

The file (pipeline/row/armpaths.json) is compact JSON with sorted keys and a trailing newline, as pathmodel.json is,
and does not depend on the stroke.
"""
import dataclasses
import json
from dataclasses import dataclass
from pathlib import Path as FilePath
from types import SimpleNamespace

import numpy as np
from scipy import sparse
from scipy.sparse.csgraph import dijkstra
from scipy.spatial.transform import Rotation as Rot

from core import wrap
from row.model import armreg, motion, pathmodel, posemap
from row.model.upper import NEAR_M, ST_FRAMES
from row.thresholds import ARM_SEAT_MM, ARM_STEP_MM, JUMP_MM, SWITCH_JUMP_MM, SWITCH_MARGIN_MM

VERSION = 1
# model body -> the frame its points and surfaces ride
FRAMES = dict(thorax='thorax', clavicle='clavicle_r', scapula='scapula_r', humerus='humerus_r', ulna='ulna_r',
              radius='radius_r')
KNOT_FRAMES = ST_FRAMES         # what a knot may be fixed in: the thorax and the six arm groups
RUNGS = ('R0', 'R1')            # the ladder's rungs that have a path of their own (row/model/bind.py)
ANCHOR = 'anchor'               # an anchor curve's source, and the key of its one path
# muscle -> the row of Holzbaur 2005's model its curve is traced from: the five pilot muscles
ROWS = {'Brachialis': 'BRA', 'Triceps brachii (lateral head)': 'TRIlat', 'Triceps brachii (medial head)': 'TRImed',
        'Supinator': 'SUP', 'Pronator quadratus': 'PQ'}
NSEG = (6, 32)                  # a span's intervals: the fewest the squat ships, the most the step rule may ask for
K_MAX, CURVES_MAX = 16, 256     # the runtime's array types: spans per curve, curves in the table
ANCHOR_M, ANCHOR_NSEG = 0.020, 6
BISECTIONS = 50                 # a switch angle is found between two samples by this many halvings


class ArmPathError(ValueError):
    """The file is not an arm path model this code can read."""


class ArmPathRefused(ValueError):
    """A row cannot be built, or a path fails one of its checks (CLI exit 6, one line)."""


@dataclass(frozen=True, eq=False)
class Knot:
    frame: str                  # the bone frame it is fixed in
    X: np.ndarray               # (3,) its rest position (m)
    on: object = None           # (coordinate, low, high) rad: the model has the point only inside this range


@dataclass(frozen=True, eq=False)
class Surface:
    kind: str                   # 'cylinder', the one type built so far
    active: bool                # the file's flag: a surface switched off is kept in the record and never traced
    shape: wrap.Cylinder        # in its frame's rest space; lo and hi count the path's knots


@dataclass(frozen=True, eq=False)
class Path:
    knots: tuple                # of Knot
    surfaces: tuple             # of Surface, in the row's order
    Lb: float                   # the curve's length in the bind pose (m)
    nseg: int                   # intervals per span

    @property
    def K(self):
        return len(self.knots) - 1


@dataclass(frozen=True, eq=False)
class Curve:
    muscles: tuple              # the muscles it serves, by name; none for an anchor curve
    source: str                 # 'holzbaur', or ANCHOR
    row: str                    # the model's row; for an anchor curve, the frame it is fixed in
    paths: dict                 # rung -> Path for each rung that could be built; an anchor curve's one under ANCHOR


@dataclass(frozen=True, eq=False)
class ArmPaths:
    data: dict                  # the file's content
    curves: tuple               # of Curve: the muscles' in the order of their ids, then the anchors
    fits: dict                  # model body -> armreg.Fit
    accepted: dict              # model body -> whether its fit is accepted
    bind: dict                  # coordinate -> its value in the bind pose (rad)


def rest_frames():
    """The bind pose: every frame a knot may ride, at the identity."""
    return {f: np.eye(4) for f in KNOT_FRAMES}


def on_rung(curve, rung):
    """A curve's path on ``rung``, or None where that rung could not be built. An anchor curve has the one path."""
    return curve.paths[ANCHOR] if curve.source == ANCHOR else curve.paths.get(rung)


# ---------------------------------------------------------------- a model row, through the registration

def _registered(row, what, body, accepted):
    if body not in accepted:
        raise ArmPathRefused(f'{row}: {what} is on {body}, which is not a registered body (a point on a segment that '
                             'slides with a coordinate is not built yet)')
    if not accepted[body]:
        raise ArmPathRefused(f'{row}: {what} is on the {body}, whose registration is not accepted')


def model_path(row, muscles, wraps, fits, accepted):
    """Row ``row`` of Holzbaur's model as registered: (knots, surfaces). ``muscles`` and ``wraps``: the rows and the
    wrap objects as core.simm reads them; ``fits``, ``accepted``: armreg's, by model body."""
    points = muscles[row]['points']
    knots = []
    for i, p in enumerate(points):
        _registered(row, 'a point', p['segment'], accepted)
        on = None
        if p['range'] is not None:
            coord, low, high = p['range']
            if coord not in posemap.JOINTS:
                raise ArmPathRefused(f'{row}: a point is switched by {coord}, which the pose map does not read yet '
                                     f'(it reads {", ".join(posemap.JOINTS)})')
            if i in (0, len(points) - 1):
                raise ArmPathRefused(f'{row}: an end point is switched on and off, and has no neighbours to sit between')
            on = (coord, float(low), float(high))
        knots.append(Knot(frame=FRAMES[p['segment']], X=fits[p['segment']].apply(p['location']), on=on))
    surfaces = []
    for w in muscles[row]['wraps']:
        obj = wraps[w['object']]
        if obj['type'] != 'cylinder':
            raise ArmPathRefused(f'{row}: surface {w["object"]} is of type {obj["type"]}; only a cylinder is built yet')
        _registered(row, f'surface {w["object"]}', obj['segment'], accepted)
        q = obj['quadrant']
        if q[-1] == 'z':
            raise ArmPathRefused(f'{row}: cylinder {w["object"]} is limited to a side along its own axis ({q})')
        f = fits[obj['segment']]
        lo, hi = (0, len(knots) - 1) if w['range'] is None else (w['range'][0] - 1, w['range'][1] - 1)
        surfaces.append(Surface(kind='cylinder', active=bool(obj['active']), shape=wrap.Cylinder(
            bone=FRAMES[obj['segment']], R=f.R @ Rot.from_euler('XYZ', obj['rotation']).as_matrix(),
            o=f.apply(obj['translation']), r=obj['radii'][0] * f.scale, length=obj['height'] * f.scale,
            axis=None if q == 'all' else 'xyz'.index(q[-1]), sign=0 if q == 'all' else (-1 if q[0] == '-' else 1),
            lo=lo, hi=hi, name=w['object'])))
    return tuple(knots), tuple(surfaces)


# ---------------------------------------------------------------- a path at a pose

def is_on(knot, coords):
    """Whether the model has the knot's point at the coordinates ``coords``: always, or inside its range, ends included."""
    return knot.on is None or bool(knot.on[1] <= coords[knot.on[0]] <= knot.on[2])


def _cut(polyline, shares):
    """The polyline in len(shares) + 1 pieces, cut at those shares of its length (ascending, inside 0 to 1)."""
    poly = np.array(polyline)
    d = np.r_[0.0, np.cumsum(np.linalg.norm(np.diff(poly, axis=0), axis=1))]
    at = [0.0, *(float(s) * d[-1] for s in shares), d[-1]]
    ends = [np.array([np.interp(a, d, poly[:, j]) for j in range(3)]) for a in at]
    return [np.vstack([ends[i][None], poly[(d > at[i]) & (d < at[i + 1])], ends[i + 1][None]])
            for i in range(len(at) - 1)]


def trace(path, G, coords, held=False):
    """One path at the frames G (name -> 4x4) and the model coordinates ``coords`` (name -> rad): its points
    (K * nseg + 1, 3), and each active surface's result (core.wrap.codes; INSIDE: no wrap was taken because a path
    point lay inside its radius). The knots that are on go to the scene and the path runs over the surfaces between
    them; a knot that is off is then put on that path, between its two nearest neighbours that are on, at its share
    of the straight line through the rest positions of the knots from the one neighbour to the other; and each span
    is resampled to nseg intervals."""
    idx = [i for i, k in enumerate(path.knots) if is_on(k, coords)]
    world = [G[path.knots[i].frame][:3, :3] @ path.knots[i].X + G[path.knots[i].frame][:3, 3] for i in idx]
    cyls = []
    for s in path.surfaces:
        if s.active:
            if s.shape.lo not in idx or s.shape.hi not in idx:
                raise ArmPathRefused(f'surface {s.shape.name}: its range ends on a point that is switched off, which '
                                     'is not built yet')
            cyls.append(dataclasses.replace(s.shape, lo=idx.index(s.shape.lo), hi=idx.index(s.shape.hi)))
    spans, _ = wrap.path(world, cyls, G, held)
    rest = np.array([k.X for k in path.knots])
    out = []
    for a, b, span in zip(idx[:-1], idx[1:], spans):
        d = np.r_[0.0, np.cumsum(np.linalg.norm(np.diff(rest[a:b + 1], axis=0), axis=1))]
        out += [wrap.resample(piece, path.nseg)[:-1] for piece in _cut(span, d[1:-1] / d[-1])]
    return np.vstack(out + [world[-1][None]]), wrap.codes(world, cyls, G, held)


def build(row, knots, surfaces, coords):
    """The Path of ``knots`` and ``surfaces``: nseg the smallest of NSEG that leaves no step of the bind-pose curve
    longer than ARM_STEP_MM, and Lb that curve's length. The bind pose is every frame at the identity and the model
    coordinates ``coords``. A path with a point inside a surface there is refused."""
    if not 1 <= len(knots) - 1 <= K_MAX:
        raise ArmPathRefused(f'{row}: {len(knots) - 1} spans; a curve holds 1 to {K_MAX}')
    for nseg in range(NSEG[0], NSEG[1] + 1):
        path = Path(knots=tuple(knots), surfaces=tuple(surfaces), Lb=0.0, nseg=nseg)
        P, codes = trace(path, rest_frames(), coords)
        if wrap.INSIDE in codes:
            inside = [s.shape.name for s in surfaces if s.active][codes.index(wrap.INSIDE)]
            raise ArmPathRefused(f'{row}: a point of the path is inside surface {inside} in the bind pose')
        if np.linalg.norm(np.diff(P, axis=0), axis=1).max() <= ARM_STEP_MM / 1e3:
            return dataclasses.replace(path, Lb=float(pathmodel.length(P)))
    raise ArmPathRefused(f'{row}: a step of the bind-pose curve is longer than {ARM_STEP_MM:g} mm even at nseg {NSEG[1]}')


def anchor(frame, bone):
    """The anchor curve of ``frame``: straight, two knots ANCHOR_M apart along rest-space +y, centred on the centroid
    of the frame's bone vertices ``bone`` (n, 3), both fixed in the frame."""
    c, half = np.asarray(bone, float).mean(0), np.array([0.0, ANCHOR_M / 2, 0.0])
    knots = (Knot(frame=frame, X=c - half), Knot(frame=frame, X=c + half))
    P = trace(Path(knots=knots, surfaces=(), Lb=0.0, nseg=ANCHOR_NSEG), rest_frames(), {})[0]
    return Curve(muscles=(), source=ANCHOR, row=frame,
                 paths={ANCHOR: Path(knots=knots, surfaces=(), Lb=float(pathmodel.length(P)), nseg=ANCHOR_NSEG)})


# ---------------------------------------------------------------- a muscle's own attachments

def _graph(V, F, as_handover=False):
    """A mesh as the graph of its edges, each as long as it is. ``as_handover``: as upper.handover builds it, with
    one entry per triangle side, so that an edge two triangles share counts twice as long (the two entries add up)."""
    e = np.vstack([F[:, [0, 1]], F[:, [1, 2]], F[:, [2, 0]]])
    if not as_handover:
        e = np.unique(np.sort(e, axis=1), axis=0)
    w = np.linalg.norm(V[e[:, 0]] - V[e[:, 1]], axis=1)
    return sparse.coo_matrix((np.r_[w, w], (np.r_[e[:, 0], e[:, 1]], np.r_[e[:, 1], e[:, 0]])),
                             shape=(len(V), len(V))).tocsr()


def end_groups(V, F, d_origin, d_insertion):
    """A muscle's two end groups, found exactly as upper.handover finds them, and each vertex's way to each over the
    muscle's own mesh: (origin, insertion, d_o, d_i), two masks and two distances (m). The insertion group is the
    vertices within NEAR_M of the insertion frame's bones (fewer than five: the nearest 3 %); the origin group the
    same for the origin's (fewer than five: the 6 % farthest along the mesh from the insertion). d_origin,
    d_insertion: each vertex's distance to those bones. upper.handover's two special cases, a deltoid part and the
    abdominal part of pectoralis major, are not here: no pilot muscle is either.

    handover's own graph is kept for the one step of finding a group that reads it, the farthest 6 %. The distances
    returned are over the mesh as it is: handover needs only their ratio, the binder needs them in metres."""
    ins = d_insertion < NEAR_M
    if ins.sum() < 5:
        ins = d_insertion <= np.percentile(d_insertion, 3)
    ori = d_origin < NEAR_M
    if ori.sum() < 5:
        di = dijkstra(_graph(V, F, as_handover=True), indices=np.flatnonzero(ins), min_only=True)
        ori = di >= np.percentile(di[np.isfinite(di)], 94)
    G = _graph(V, F)
    d_o = dijkstra(G, indices=np.flatnonzero(ori), min_only=True)
    d_i = dijkstra(G, indices=np.flatnonzero(ins), min_only=True)
    big = np.nanmax(np.r_[d_o[np.isfinite(d_o)], d_i[np.isfinite(d_i)]])
    d_o[~np.isfinite(d_o)] = big
    d_i[~np.isfinite(d_i)] = big
    return ori, ins, d_o, d_i


def attached(knots, V, origin, insertion, pair):
    """Rung R1's knots: the row's, its two end knots moved to the centroids of the muscle's two end groups and fixed
    in those groups' frames (``pair``: the origin's frame, then the insertion's). The row end nearer the origin
    group's centroid in the bind pose takes the origin; the other takes the insertion."""
    co, ci = V[origin].mean(0), V[insertion].mean(0)
    o, i = Knot(frame=pair[0], X=co), Knot(frame=pair[1], X=ci)
    first = np.linalg.norm(knots[0].X - co) <= np.linalg.norm(knots[-1].X - co)
    return ((o,) + tuple(knots[1:-1]) + (i,)) if first else ((i,) + tuple(knots[1:-1]) + (o,))


# ---------------------------------------------------------------- how a curve sits in its muscle

def nearest(P, V):
    """Per vertex of V (m, 3): its nearest point on the polyline P (n, 3), as a place along it in point units (0 to
    n - 1), and its distance from that point (m)."""
    A, d = P[:-1], np.diff(P, axis=0)
    L2 = (d * d).sum(1)
    t = np.clip(((V[:, None] - A[None]) * d[None]).sum(-1) / np.where(L2 > 0, L2, 1.0), 0.0, 1.0)
    dist = np.linalg.norm(V[:, None] - (A[None] + t[..., None] * d[None]), axis=-1)
    j = dist.argmin(1)
    rows = np.arange(len(V))
    return j + t[rows, j], dist[rows, j]


def seat(P, V):
    """How a curve sits in its muscle: the mean distance (m) from the muscle's vertices V to the bind-pose curve P."""
    return float(nearest(P, V)[1].mean())


def chord(row, fits, accepted, coords):
    """A model row as the seat check compares rows: the straight line through its points in the bind pose. Points on
    bodies that are not accepted are left out, and so is a point that is off at the bind pose's ``coords`` (one
    switched by a coordinate that is not in ``coords`` is taken as on). None when fewer than two points are left."""
    pts = []
    for p in row['points']:
        if not accepted.get(p['segment'], False):
            continue
        if p['range'] is not None and p['range'][0] in coords:
            coord, low, high = p['range']
            if not low <= coords[coord] <= high:
                continue
        pts.append(fits[p['segment']].apply(p['location']))
    return np.array(pts) if len(pts) >= 2 else None


def seat_check(muscle, row, muscles, fits, accepted, coords, V):
    """The pairing of ``muscle`` with ``row``, checked by its seat. Every row of the model is measured the same way,
    as its chord(): no surface, so that the rows whose surfaces are not built yet are compared like for like. If
    another row seats better than ``row`` by more than ARM_SEAT_MM the pairing is refused. Returns the figures (mm):
    the row's own, the best other row and its, and how many rows were compared and how many could not be placed."""
    seats, skipped = {}, 0
    for name, r in muscles.items():
        P = chord(r, fits, accepted, coords)
        if P is None:
            skipped += 1
        else:
            seats[name] = seat(P, V) * 1e3
    if row not in seats:
        raise ArmPathRefused(f'{muscle}: its row {row} cannot be placed for the seat check')
    other = min((n for n in seats if n != row), key=lambda n: (seats[n], n), default=None)
    out = dict(own_mm=float(seats[row]), other=other, other_mm=None if other is None else float(seats[other]),
               compared=len(seats), skipped=skipped, limit_mm=ARM_SEAT_MM)
    if other is not None and seats[row] - seats[other] > ARM_SEAT_MM:
        raise ArmPathRefused(f'{muscle}: row {other} seats {seats[row] - seats[other]:.2f} mm better than its own row '
                             f'{row} ({seats[other]:.2f} against {seats[row]:.2f} mm; limit {ARM_SEAT_MM:g})')
    return out


# ---------------------------------------------------------------- the file

def _path_record(p):
    return dict(knots=[dict(frame=k.frame, x=[float(v) for v in k.X],
                            on=None if k.on is None else [k.on[0], float(k.on[1]), float(k.on[2])]) for k in p.knots],
                surfaces=[dict(pathmodel.record(s.shape), type=s.kind, active=bool(s.active)) for s in p.surfaces],
                Lb=float(p.Lb), K=int(p.K), nseg=int(p.nseg))


def _path(rec):
    knots = tuple(Knot(frame=k['frame'], X=np.array(k['x'], float), on=None if k['on'] is None else tuple(k['on']))
                  for k in rec['knots'])
    surfaces = tuple(Surface(kind=s['type'], active=s['active'], shape=pathmodel.cylinder(s)) for s in rec['surfaces'])
    return Path(knots=knots, surfaces=surfaces, Lb=rec['Lb'], nseg=rec['nseg'])


def to_data(curves, notes, fits, accepted, shared, bind, source):
    """The file's content. ``curves``: Curve per muscle (in the order of their ids), then per anchor; ``notes``: per
    curve, what is kept beside its paths (a muscle's seat figures and the rungs that could not be built, with why);
    ``shared``: armreg.shared()'s rows; ``bind``: per coordinate, the pose map's reading of the bind pose (joint,
    range, fitted, value, remainder_deg, gap_m); ``source``: the hashes of what was read."""
    if len(curves) > CURVES_MAX:
        raise ArmPathRefused(f'{len(curves)} arm curves; the curve table holds {CURVES_MAX}')
    return dict(version=VERSION, source=source, registration=armreg.record(fits, accepted), shared=shared, bind=bind,
                curves=[dict(note, muscles=list(c.muscles), source=c.source, row=c.row,
                             paths={r: _path_record(p) for r, p in c.paths.items()})
                        for c, note in zip(curves, notes)])


def from_data(data):
    """The arm path model a file's content describes."""
    if data.get('version') != VERSION:
        raise ArmPathError(f'arm path model version {data.get("version")!r}, expected {VERSION}')
    if len(data['curves']) > CURVES_MAX:
        raise ArmPathError(f'arm path model has {len(data["curves"])} curves; the curve table holds {CURVES_MAX}')
    curves = []
    for ci, c in enumerate(data['curves']):
        paths = {r: _path(rec) for r, rec in c['paths'].items()}
        # a muscle's curve holds the rungs that could be built, which may be none; an anchor curve its one path
        if not (set(paths) == {ANCHOR} if c['source'] == ANCHOR else set(paths) <= set(RUNGS)):
            raise ArmPathError(f'curve {ci}: paths {sorted(paths)} are not what a curve from {c["source"]!r} holds')
        for r in sorted(paths):
            p, rec = paths[r], c['paths'][r]
            if not 1 <= p.K <= K_MAX or p.K != rec['K']:
                raise ArmPathError(f'curve {ci}, {r}: {len(p.knots)} knots for K {rec["K"]} (1 to {K_MAX})')
            for frame in [k.frame for k in p.knots] + [s.shape.bone for s in p.surfaces]:
                if frame not in KNOT_FRAMES:
                    raise ArmPathError(f'curve {ci}, {r}: {frame!r} is not a frame')
            if p.knots[0].on is not None or p.knots[-1].on is not None:
                raise ArmPathError(f'curve {ci}, {r}: an end knot is switched on and off')
        curves.append(Curve(muscles=tuple(c['muscles']), source=c['source'], row=c['row'], paths=paths))
    fits, accepted = armreg.from_record(data['registration'])
    return ArmPaths(data=data, curves=tuple(curves), fits=fits, accepted=accepted,
                    bind={k: float(v['value']) for k, v in data['bind'].items()})


def dump(model):
    """The file's text."""
    return pathmodel.dump_data(model.data)


def parse(text):
    try:
        return from_data(json.loads(text))
    except (KeyError, TypeError, IndexError, AttributeError, json.JSONDecodeError) as e:
        raise ArmPathError(f'not an arm path model ({type(e).__name__}: {e})') from None


def load(path):
    return parse(FilePath(path).read_text(encoding='utf-8'))


# ---------------------------------------------------------------- over the stroke

def bake(path, frames, values):
    """One path over the stroke: its points (49, n, 3), the closing sample a copy of the first, and per solved sample
    each active surface's result (48, surfaces). ``frames``: the 48 poses (name -> 4x4); ``values``: per pose, the
    model coordinates (name -> rad)."""
    got = [trace(path, G, c) for G, c in zip(frames, values)]
    P = np.array([p for p, _ in got])
    active = sum(s.active for s in path.surfaces)
    return np.concatenate([P, P[:1]]), np.array([c for _, c in got], int).reshape(len(got), active)


def _screw(A, B, share):
    """The rigid transform ``share`` of the way from A to B along the one screw motion that joins them."""
    D = np.linalg.inv(A) @ B
    w = Rot.from_matrix(D[:3, :3]).as_rotvec()

    def V(w):
        th = np.linalg.norm(w)
        K = np.array([[0.0, -w[2], w[1]], [w[2], 0.0, -w[0]], [-w[1], w[0], 0.0]])
        if th < 1e-9:
            return np.eye(3) + K / 2
        return np.eye(3) + (1 - np.cos(th)) / th ** 2 * K + (th - np.sin(th)) / th ** 3 * K @ K
    S = np.eye(4)
    S[:3, :3] = Rot.from_rotvec(share * w).as_matrix()
    S[:3, 3] = share * V(share * w) @ np.linalg.solve(V(w), D[:3, 3])
    return A @ S


def between(F0, F1, share, carrier):
    """The pose ``share`` of the way from F0 to F1 (name -> 4x4): the carrier frame along its own screw motion, and
    every other frame along its screw motion against the carrier, so that a hinge stays a hinge on the way."""
    C0, C1 = F0[carrier], F1[carrier]
    C = _screw(C0, C1, share)
    return {n: C if n == carrier else C @ _screw(np.linalg.inv(C0) @ F0[n], np.linalg.inv(C1) @ F1[n], share)
            for n in F0}


def carrier(path):
    """The frame a path's steps are measured in, as the legs': its first surface's, else its first knot's."""
    shapes = [s.shape for s in path.surfaces if s.active]
    return shapes[0].bone if shapes else path.knots[0].frame


def switches(path, frames, values, read):
    """Every switch of an on-off point round the cycle: one row per pair of neighbouring samples between which a
    coordinate crosses an end of a knot's range. The pose at the switch angle is found between the two samples
    (between(), by halving on ``read(F, coordinate, start)``, the pose map's reading of a pose), and there the path
    is traced with the points on and with them off: ``jump_mm`` is the furthest any curve point lies between the two,
    which may be no more than SWITCH_JUMP_MM. Rows: coordinate, angle (rad), samples (k, k + 1), share, jump_mm."""
    rows = []
    ends = sorted({(k.on[0], e) for k in path.knots if k.on is not None for e in k.on[1:]})
    n = len(frames)
    for coord, angle in ends:
        for k in range(n):
            a, b = values[k][coord], values[(k + 1) % n][coord]
            if (a - angle) * (b - angle) >= 0:
                continue
            F0, F1, lo, hi = frames[k], frames[(k + 1) % n], 0.0, 1.0
            for _ in range(BISECTIONS):
                mid = (lo + hi) / 2
                if (read(between(F0, F1, mid, carrier(path)), coord, a) - angle) * (a - angle) > 0:
                    lo = mid
                else:
                    hi = mid
            G = between(F0, F1, (lo + hi) / 2, carrier(path))
            # the two states, a hair either side of the angle; any other coordinate as at the first of the two samples
            side = [trace(path, G, dict(values[k], **{coord: v}))[0]
                    for v in (np.nextafter(angle, -np.inf), np.nextafter(angle, np.inf))]
            rows.append(dict(coordinate=coord, angle=float(angle), samples=(k, (k + 1) % n), share=float((lo + hi) / 2),
                             jump_mm=float(np.linalg.norm(side[0] - side[1], axis=-1).max() * 1e3)))
    return rows


def margin(path, frames, values, P):
    """The legs' margin test (row/model/gate.py: margin) on one arm path: each active surface's centre moved
    SWITCH_MARGIN_MM along its own x, then its own y, each way, and the path traced again over the stroke. One row
    per surface: the furthest any curve point moves against the path as it is (P, from bake()), which may be no more
    than SWITCH_JUMP_MM, with the direction and the sample of it."""
    rows = []
    for wi, s in enumerate(path.surfaces):
        if not s.active:
            continue
        worst = dict(surface=s.shape.name, value=0.0, direction=None, sample=None)
        for axis in (0, 1):
            for way in (1, -1):
                shifted = dataclasses.replace(s, shape=pathmodel.shifted(s.shape, axis, way * SWITCH_MARGIN_MM))
                moved = dataclasses.replace(path, surfaces=path.surfaces[:wi] + (shifted,) + path.surfaces[wi + 1:])
                d = [np.linalg.norm(trace(moved, G, c)[0] - P[k], axis=-1).max() * 1e3
                     for k, (G, c) in enumerate(zip(frames, values))]
                if max(d) > worst['value']:
                    worst.update(value=float(max(d)), direction=('+' if way > 0 else '-') + 'xy'[axis],
                                 sample=int(np.argmax(d)))
        rows.append(worst)
    return rows


def loop(path, frames, values, P):
    """The loop check: sample 0 traced again after the last sample, against its first trace (P[0], from bake(), the
    one kept): the furthest any curve point lies between the two (mm), which may be no more than SWITCH_JUMP_MM. A
    cylinder's answer reads nothing from the sample before, so with cylinders alone the two are one and the same
    trace; the check is here for the surfaces whose answer does."""
    return float(np.linalg.norm(trace(path, frames[0], values[0])[0] - P[0], axis=-1).max() * 1e3)


def path_failures(name, switch_rows, margin_rows, loop_mm=0.0):
    """The refusals of switches(), margin() and loop() for one curve, one line each (none: all three pass)."""
    bad = [f'{name}: the path jumps {r["jump_mm"]:.2f} mm where {r["coordinate"]} crosses '
           f'{np.degrees(r["angle"]):.2f} deg, between samples {r["samples"][0]} and {r["samples"][1]} '
           f'(limit {SWITCH_JUMP_MM:g})' for r in switch_rows if r['jump_mm'] > SWITCH_JUMP_MM]
    bad += [f'{name}: surface {r["surface"]} moved {SWITCH_MARGIN_MM:g} mm along its {r["direction"]} moves the path '
            f'{r["value"]:.2f} mm at sample {r["sample"]} (limit {SWITCH_JUMP_MM:g})'
            for r in margin_rows if r['value'] > SWITCH_JUMP_MM]
    if loop_mm > SWITCH_JUMP_MM:
        bad.append(f'{name}: sample 0 traced again after the last sample differs by {loop_mm:.2f} mm from its first '
                   f'trace (limit {SWITCH_JUMP_MM:g})')
    return bad


def as_legs(paths):
    """The paths as the legs' step functions read a path model (row/model/motion.py: departures, knot_departures,
    chord_excess): per curve its knots, each fixed in its frame, its active cylinders and its nseg."""
    return SimpleNamespace(curves=[SimpleNamespace(knots=tuple((k.frame, k.X) for k in p.knots),
                                                   cylinders=tuple(s.shape for s in p.surfaces if s.active),
                                                   nseg=p.nseg) for p in paths])


def steps(paths, P, V, c1, frames):
    """The legs' step test (row/model/motion.py) on the arm's curves, with the legs' own three functions: the step
    departure (mm) round the cycle of every curve's points and of the vertices bound first to it, each beyond the
    departure of the curve's own knots, and of every path point beyond its own chord point; (curves, 48) each, all
    measured in the frame that carries the curve's first surface, else its first knot's. P: per curve (49, n, 3);
    V: (48, vertices, 3), the skinned set; c1: each vertex's first curve."""
    model = as_legs(paths)
    binding = SimpleNamespace(arr={f'cm_{k}': c1 for k in ('c1', 'c2', 'w', 's1', 's2', 'l1', 'l2', 'mid')})
    points, vertices = motion.departures(model, binding, P, V, frames)
    knots = motion.knot_departures(model, frames)
    return points - knots, vertices - knots, motion.chord_excess(model, P, frames)


def step_failures(names, points, vertices, excess):
    """The step test's refusals, one line each (none: it passes): a curve whose points or bound vertices step more
    than JUMP_MM beyond its knots, or whose path steps more than JUMP_MM beyond its chord."""
    bad = []
    for what, E in (('points', points), ('skinned vertices', vertices)):
        for ci in np.flatnonzero(E.max(1) > JUMP_MM):
            k = int(E[ci].argmax())
            bad.append(f'{names[ci]}: its {what} step {E[ci, k]:.1f} mm beyond its knots between samples {k} and '
                       f'{k + 1} (limit {JUMP_MM:g})')
    for ci in np.flatnonzero(excess.max(1) > JUMP_MM):
        k = int(excess[ci].argmax())
        bad.append(f'{names[ci]}: a point of its path steps {excess[ci, k]:.1f} mm beyond its own chord point between '
                   f'samples {k} and {k + 1} (limit {JUMP_MM:g})')
    return bad
