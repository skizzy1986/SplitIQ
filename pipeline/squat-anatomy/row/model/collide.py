"""Muscle-in-bone penetration depth and per-muscle volume for a posed body (right side + axial).

Depth per bone part (split by part id): a watertight part uses trimesh's contains() and the closest-point distance;
an open part uses the closest point and the sign of its face normal (normals oriented outward by signed volume).
An AABB prefilter keeps it fast. A part is open when an edge of it is not shared by exactly two of its triangles:
trimesh's is_watertight is that edge test (trimesh 5.2.0, graph.py: is_watertight), which bone_parts() records.
"""
import contextlib
import logging

import numpy as np
import trimesh

from row.spike.thresholds import NOGO_DEEP_MM, NOGO_FRAC_PCT, T_PEN

DEEP, NOGO_DEEP, NOGO_FRAC = T_PEN / 1e3, NOGO_DEEP_MM / 1e3, NOGO_FRAC_PCT / 100   # metres, fraction

# trimesh's contains() casts two rays per point and builds its arrays over every ray-and-triangle pair its broad
# phase keeps: 7.5 million for the squat's deepest sample against the femur, which made one judgement peak at
# 3.3 GB. Each point is tested by its own two rays, so the points go in slices, each small enough that a call
# stays under this many pairs even if every ray kept every face.
CONTAINS_PAIRS = 1_000_000
RECAST_SEED = 759                   # the fixed seed of _seeded
# Open parts judged on a stricter normal side (spec-759 errata row 21): the parietal bone (thoraxR part 30) is an
# open, thin plate, and the bare sign read a vertex 33.61 mm from it as inside, its offset nearly along the nearest
# face (88 degrees from the normal), in the shipped squat's own upper body at one sample. Near these parts a vertex
# is inside only when its offset lies within STRICT_SIDE_DEG of the face's inward normal.
STRICT_SIDE = frozenset({'thoraxR:30'})
STRICT_SIDE_DEG = 60.0


@contextlib.contextmanager
def _seeded():
    """A point whose two rays disagree, neither in free space, trimesh casts again along a direction it draws from
    its module's shared generator, seeded by the operating system (trimesh 5.2.0: ray/ray_util.py:105-118,
    util.py:78-104, where random_generator() returns the module's _RANDOM_DEFAULT). Inside this block that
    generator is a fresh one with a fixed seed, so such a point gets the same answer on every run; a point whose
    rays agree is answered as before. The stroke's upper body has such points at every sample (the B2 report)."""
    keep = trimesh.util._RANDOM_DEFAULT
    trimesh.util._RANDOM_DEFAULT = np.random.default_rng(RECAST_SEED)
    try:
        yield
    finally:
        trimesh.util._RANDOM_DEFAULT = keep


def contains(m, P, pairs=CONTAINS_PAIRS):
    """Which of the points P (n, 3) lie inside the watertight mesh m: trimesh's contains(), fed in slices, each
    with the re-cast direction fixed (``_seeded``). ``pairs=None`` hands all the points over in one call. Measured
    on the shipped squat's deepest sample, the two give the same array for every bone part."""
    if pairs is None:
        with _seeded():
            return m.contains(P)
    step = max(1, pairs // (2 * len(m.faces)))
    out = []
    for a in range(0, len(P), step):
        with _seeded():
            out.append(m.contains(P[a:a + step]))
    return np.concatenate(out)


class _Recasts(logging.Handler):
    """Counts the points trimesh's contains() cast again along a direction drawn at random (ray/ray_util.py:105-118
    in trimesh 5.2.0): those whose two rays disagreed with neither in free space. trimesh logs each batch at debug
    level, "detected %d broken contains test, attempted to fix"."""

    def __init__(self):
        super().__init__(logging.DEBUG)
        self.points = 0

    def emit(self, record):
        if str(record.msg).startswith('detected %d broken contains test'):
            self.points += int(record.args[0])


@contextlib.contextmanager
def recasts():
    """Inside the block, count re-cast points (``.points`` of what it yields) from trimesh's own debug record."""
    log, handler = trimesh.constants.log, _Recasts()
    level = log.level
    log.addHandler(handler)
    log.setLevel(logging.DEBUG)
    try:
        yield handler
    finally:
        log.removeHandler(handler)
        log.setLevel(level)


def bone_parts(bones):
    """(name, trimesh, watertight) per bone part."""
    out = []
    for g, (V, F, pid) in bones.items():
        for p in np.unique(pid):
            fm = np.all(pid[F] == p, axis=1)
            if fm.sum() < 4:
                continue
            used = np.unique(F[fm])
            remap = -np.ones(len(V), np.int64)
            remap[used] = np.arange(len(used))
            m = trimesh.Trimesh(V[used], remap[F[fm]], process=False)
            if m.volume < 0:
                m.invert()
            out.append((f'{g}:{p}', m, bool(m.is_watertight)))
    return out


def open_parts(parts):
    """The names of the open parts among ``parts`` (bone_parts()), found by the edge test, not by a list."""
    return frozenset(name for name, _, wt in parts if not wt)


def inside(V, parts, force_sign=False, pairs=CONTAINS_PAIRS, strict=STRICT_SIDE):
    """Per bone part, in the order of ``parts``: the indices of the vertices of V inside it and how deep each is (m).
    force_sign and pairs: as depth(). strict: the names of the open parts judged on the stricter normal side
    (STRICT_SIDE; open_parts() puts every open part on it)."""
    out = []
    empty = (np.zeros(0, np.int64), np.zeros(0))
    for name, m, wt in parts:
        lo, hi = m.bounds
        c = np.where(np.all((V >= lo) & (V <= hi), axis=1))[0]
        if not len(c):
            out.append(empty)
            continue
        if wt and not force_sign:
            c = c[contains(m, V[c], pairs)]
            if not len(c):
                out.append(empty)
                continue
            _, dist, _ = trimesh.proximity.closest_point(m, V[c])
        else:
            cp, dist, fi = trimesh.proximity.closest_point(m, V[c])
            sgn = np.einsum('ij,ij->i', V[c] - cp, m.face_normals[fi])
            keep = sgn < (-np.cos(np.radians(STRICT_SIDE_DEG)) * dist if name in strict else 0)
            c, dist = c[keep], dist[keep]
        out.append((c, dist))
    return out


def depth(V, parts, force_sign=False, pairs=CONTAINS_PAIRS, strict=STRICT_SIDE):
    """Per-vertex penetration depth (m, 0 = outside every bone) and the part each deepest value is in.
    force_sign: use the open-mesh method (closest point + face-normal sign) on watertight parts too (for checks).
    pairs: the slice size of contains(); None tests each part's points in one call (for checks: it is the 3.3 GB).
    strict: as inside()."""
    d = np.zeros(len(V))
    who = np.full(len(V), -1)
    for k, (c, dist) in enumerate(inside(V, parts, force_sign, pairs, strict)):
        better = dist > d[c]
        d[c[better]] = dist[better]
        who[c[better]] = k
    return d, who


def penetration(sets, parts, excl_attach, baseline, D=None):
    """Q3-pen rows per set. excl_attach / baseline: set -> bool masks (None: no such exclusion). D: precomputed
    depths per set (depths())."""
    rows = {}
    raw_all, use_all = [], []
    for k, (V, F, mid) in sets.items():
        d = D[k][0] if D is not None else depth(V, parts)[0]
        ea = excl_attach.get(k)
        ea = np.zeros(len(V), bool) if ea is None else ea
        bl = baseline.get(k)
        bl = np.zeros(len(V), bool) if bl is None else bl
        use = ~(ea | bl)
        du = d[use]
        rows[k] = dict(tested=int(len(V)), excl_attach=int(ea.sum()), excl_baseline=int((bl & ~ea).sum()),
                       deep=int((du > DEEP).sum()), frac=float((du > DEEP).mean()) if len(du) else 0.0,
                       max_depth=float(du.max() * 1e3) if len(du) else 0.0,
                       nogo_frac=float((du > NOGO_DEEP).mean()) if len(du) else 0.0,
                       raw_nogo_frac=float((d > NOGO_DEEP).mean()))
        raw_all.append(d)
        use_all.append(use)
    d = np.concatenate(raw_all)
    u = np.concatenate(use_all)
    rows['all'] = dict(tested=int(len(d)), excl_attach=sum(r['excl_attach'] for r in rows.values()),
                       excl_baseline=sum(r['excl_baseline'] for r in rows.values()), deep=int((d[u] > DEEP).sum()),
                       frac=float((d[u] > DEEP).mean()), max_depth=float(d[u].max() * 1e3),
                       nogo_frac=float((d[u] > NOGO_DEEP).mean()), raw_nogo_frac=float((d > NOGO_DEEP).mean()))
    return rows


def depths(sets, parts):
    """set -> (depth, part index) per vertex."""
    return {k: depth(V, parts) for k, (V, F, mid) in sets.items()}


def muscle_volumes(V, F, mid, closed=None):
    """Per muscle |Σ (v0−c)·((v1−c)×(v2−c))/6| about the posed centroid (the signed volume when closed)."""
    fm = mid[F]
    same = (fm[:, 0] == fm[:, 1]) & (fm[:, 1] == fm[:, 2])
    out = {}
    for m in np.unique(fm[same, 0]):
        f = F[same & (fm[:, 0] == m)]
        c = V[np.unique(f)].mean(0)
        a, b, e = V[f[:, 0]] - c, V[f[:, 1]] - c, V[f[:, 2]] - c
        out[int(m)] = float(abs(np.einsum('ij,ij->i', a, np.cross(b, e)).sum() / 6))
    return out


def watertight_muscles(V, F, mid):
    fm = mid[F]
    same = (fm[:, 0] == fm[:, 1]) & (fm[:, 1] == fm[:, 2])
    out = {}
    for m in np.unique(fm[same, 0]):
        f = F[same & (fm[:, 0] == m)]
        out[int(m)] = bool(trimesh.Trimesh(V, f, process=False).is_watertight)
    return out


def deep_muscles(sets, parts, excl_attach, baseline, names, D, top=8):
    """The muscles with the most non-excluded vertices more than 5 mm inside bone."""
    rows = []
    for k, (V, F, mid) in sets.items():
        d, who = D[k]
        ea = excl_attach.get(k)
        use = ~(baseline.get(k, np.zeros(len(V), bool)) | (np.zeros(len(V), bool) if ea is None else ea))
        deep = use & (d > NOGO_DEEP)
        for m in np.unique(mid[deep]):
            sel = deep & (mid == m)
            bone = np.bincount(who[sel]).argmax()
            rows.append(dict(set=k, muscle=names.get(int(m), str(m)) if isinstance(names, dict) else str(m),
                             n=int(sel.sum()), max_depth=float(d[sel].max() * 1e3), bone=parts[bone][0]))
    return sorted(rows, key=lambda r: (-r['n'], r['muscle']))[:top]
