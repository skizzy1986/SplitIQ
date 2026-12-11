"""Judging a posed body against the row's thresholds (#759, D11; row/thresholds.py).

Legs (the curve-skinned set): the deepest vertex inside bone, the share of vertices more than 5 mm inside, and
each watertight muscle's volume against its own range over the squat. Two exclusions, the #754 spike's: a vertex
already more than 3 mm inside bone in the shipped squat at sample 0, and a vertex within 1 cm of an end of a curve
it is bound to. The arm's bones are left out: the legs do not meet them.

Upper body (the dual-quaternion sets): the deepest vertex inside any bone, with the first exclusion only, and each
watertight muscle's volume change against its own length change. Nothing in the data's contract thins a muscle as
it lengthens, so one the stroke stretches by a quarter shows about a quarter more volume however good its weights
are; what is judged is the difference.

Everything is measured against what /squat itself ships: the reference is the shipped squat at sample 0, posed as
the runtime poses it. A volume of a muscle whose mesh is not watertight is a centroid proxy and is reported, never
judged. Comparisons use values rounded to 2 decimals.

The stricter normal side is judged on collide.STRICT_SIDE's one part. ``every_open`` puts every open part on it,
found by collide.open_parts() (#906): it measures what that would move, and no pin is set with it.

Two records of #906 for the upper body. The thigh rows (row/thigh_contact.py): at a row's samples its femur part is
left out of that muscle's depth (``skip``), and every other part is held to the limit. A muscle the row holds rigid
(upper.rigid) is judged against its own rest volume (rest_reference): it keeps its rest shape through the stroke, so
against the shipped squat's volume it would measure the squat, not the stroke.

The arm's curve set (#906, arm()) is judged as the upper body is, with the legs' second exclusion as well, and against
its own bind pose: a curve muscle is bound in the rest pose, where the source meshes already overlap bone at their
attachments, so both the baseline and each muscle's volume are taken there (arm_reference). Its volume has no length
to be set against, so it is held to the band alone. The stricter normal side is on every open part.
"""
from dataclasses import dataclass, replace

import numpy as np

from row.model import collide
from row.model import curveskin as cs
from row.thresholds import (ATTACH_M, BASELINE_MM, DEEP_MM, LEGS_DEEP_PCT, LEGS_MAX_DEPTH_MM, UPPER_MAX_DEPTH_MM,
                            VOLUME_BAND_PTS)

ARM_GROUPS = ('clavicle_r', 'scapula_r', 'humerus_r', 'ulna_r', 'radius_r', 'hand_r')
ARM_PIDS = frozenset(range(30)) | {37, 38}      # the arm's parts inside the squat's own thoraxR group
SETS = ('cm', 'lb', 'st', 'sa')


@dataclass(frozen=True, eq=False)
class Body:
    """A posed body, right side and axial."""
    bones: dict             # group -> (V (n, 3) world, F (m, 3), part id (n,))
    sets: dict              # 'cm' | 'lb' | 'st' | 'sa' | 'ca' -> (V world, F, muscle id per vertex)
    curve_ends: object      # (curves, 2, 3) the two end points of each curve, or None when there is no curve set


@dataclass(frozen=True, eq=False)
class Reference:
    """The shipped squat, as the measure of everything judged here."""
    names: list             # muscle id -> name
    cm: dict                # the curve-skinned set's binding: c1, c2, w
    baseline: dict          # set -> the vertices already more than BASELINE_MM inside bone at sample 0
    volume: dict            # set -> {muscle: volume at sample 0}
    watertight: dict        # set -> {muscle: its mesh is closed}
    range: dict             # {muscle of cm: (lowest, highest volume change over the squat's 41 samples, %)}


def apply(M, V):
    return V @ M[:3, :3].T + M[:3, 3]


def is_arm(part):
    """Whether a bone part (named 'group:part id') belongs to the arm."""
    group, pid = part.split(':')
    return group in ARM_GROUPS or (group == 'thoraxR' and int(pid) in ARM_PIDS)


def over(value, limit):
    return round(float(value), 2) > limit


def shipped_bones(sh, F):
    """The squat's bone groups as shipped, at the frames F (name -> 4x4). The arm inside thoraxR stays in the
    squat's position on the thorax; is_arm() names its parts."""
    out = {}
    for g, bm in sh.meta['bones'].items():
        V, pid, faces, _ = sh.bone(g)
        out[g] = (apply(F[bm['frame'].lstrip('@')], V), faces, pid)
    return out


def topology(sh, name):
    return sh.arr[f'{name}_idx'].reshape(-1, 3).astype(np.int64), sh.arr[f'{name}_mid'].astype(int)


def ends(curves):
    return np.array([[P[0], P[-1]] for P, _, _ in curves])


def squat_frames(sh, i):
    F = {n: sh.T[n][i] for n in sh.fn}
    F.update({k: sh.static[k] for k in ('calcn_r', 'toes_r')})
    return F


def squat_body(sh, i, sets=SETS):
    """The shipped squat at sample i, exactly as the runtime poses it."""
    F = squat_frames(sh, i)
    posed, curve_ends = {}, None
    if 'cm' in sets:
        curves = cs.curves_at(sh, i, i, 0.0)
        posed['cm'] = cs.skin_curve_set(curves, sh.cv, cs.cm_arrays(sh), sh.meta['LQ'])
        curve_ends = ends(curves)
    if 'lb' in sets:
        lbm = sh.meta['lbs']
        posed['lb'] = cs.blend_trunk(sh.deq('lb', lbm), sh.arr['lb_i0'], sh.arr['lb_w'],
                                     np.stack([F[n] for n in lbm['frames']]))
    for k in ('st', 'sa'):
        if k in sets:
            posed[k] = apply(F['thorax'], sh.deq(k, sh.man[f'{k}_meta']))
    return Body(bones=shipped_bones(sh, F), sets={k: (V, *topology(sh, k)) for k, V in posed.items()},
                curve_ends=curve_ends)


def legs_body(sh, F, curves, V=None):
    """The legs at the frames F with the curves ``curves`` [(P, Q, sig) per curve]: the curve-skinned set through
    the runtime port (or V, when the caller has skinned it already), and the squat's bones."""
    V = cs.skin_curve_set(curves, sh.cv, cs.cm_arrays(sh), sh.meta['LQ']) if V is None else V
    return Body(bones=shipped_bones(sh, F), sets={'cm': (V, *topology(sh, 'cm'))}, curve_ends=ends(curves))


def strict_side(parts, every_open):
    """The parts judged on the stricter normal side: collide.STRICT_SIDE, or with ``every_open`` every open part."""
    return collide.open_parts(parts) if every_open else collide.STRICT_SIDE


def reference(sh, sets=('cm',), every_open=False):
    """The reference from the shipped squat, for the named sets. For the legs this poses all 41 samples (each
    muscle's volume range); the baseline is one collision judgement at sample 0, against the leg and trunk bones
    for the legs and against every bone for the upper body."""
    body = squat_body(sh, 0, sets)
    parts = collide.bone_parts(body.bones)
    legs_parts = [p for p in parts if not is_arm(p[0])]
    strict = strict_side(parts, every_open)
    baseline, volume, watertight, rng = {}, {}, {}, {}
    for k in sets:
        V, F, mid = body.sets[k]
        baseline[k] = collide.depth(V, legs_parts if k == 'cm' else parts, strict=strict)[0] > BASELINE_MM / 1e3
        volume[k] = collide.muscle_volumes(V, F, mid)
        watertight[k] = collide.watertight_muscles(V, F, mid)
    if 'cm' in sets:
        _, F, mid = body.sets['cm']
        change = {m: [0.0, 0.0] for m in volume['cm']}
        for i in range(1, sh.ns):
            Vi = squat_body(sh, i, ('cm',)).sets['cm'][0]
            for m, v in collide.muscle_volumes(Vi, F, mid).items():
                dv = 100 * (v / volume['cm'][m] - 1)
                change[m] = [min(change[m][0], dv), max(change[m][1], dv)]
        rng = {m: tuple(v) for m, v in change.items()}
    cm = cs.cm_arrays(sh)
    return Reference(names=[m['name'] for m in sh.meta['muscles']], cm={k: cm[k] for k in ('c1', 'c2', 'w')},
                     baseline=baseline, volume=volume, watertight=watertight, range=rng)


def near_ends(cm, curve_ends, V):
    """The curve-skinned vertices within ATTACH_M of either end of a curve they are bound to (the second curve
    only when the vertex is bound to two)."""
    d1 = np.linalg.norm(V[:, None] - curve_ends[cm['c1']], axis=-1).min(1)
    d2 = np.linalg.norm(V[:, None] - curve_ends[cm['c2']], axis=-1).min(1)
    d2[cm['w'] >= 255] = np.inf
    return np.minimum(d1, d2) < ATTACH_M


def legs(body, ref, every_open=False):
    """The legs of a posed body against D11: ``max_depth_mm`` (limit LEGS_MAX_DEPTH_MM), ``deep_pct`` (the share
    of judged vertices more than DEEP_MM inside bone; limit LEGS_DEEP_PCT) and ``volume_out``, the watertight
    muscles outside their own squat range by more than VOLUME_BAND_PTS. ``ok`` when all three hold. Also the
    muscle and bone part of the deepest vertex, and the counts."""
    V, F, mid = body.sets['cm']
    parts = [p for p in collide.bone_parts(body.bones) if not is_arm(p[0])]
    with collide.recasts() as rc:
        d, who = collide.depth(V, parts, strict=strict_side(parts, every_open))
    use = ~(near_ends(ref.cm, body.curve_ends, V) | ref.baseline['cm'])
    k = int(np.argmax(np.where(use, d, -1.0)))
    depth, deep = float(d[use].max() * 1e3), float((d[use] > DEEP_MM / 1e3).mean() * 100)
    out = []
    for m, v in collide.muscle_volumes(V, F, mid).items():
        dv = 100 * (v / ref.volume['cm'][m] - 1)
        lo, hi = ref.range[m]
        if ref.watertight['cm'][m] and (over(dv, hi + VOLUME_BAND_PTS) or over(-dv, -(lo - VOLUME_BAND_PTS))):
            out.append(dict(muscle=ref.names[m], change_pct=float(dv), squat_range=[float(lo), float(hi)]))
    return dict(max_depth_mm=depth, deep_pct=deep, volume_out=out, muscle=ref.names[int(mid[k])], bone=parts[who[k]][0],
                judged=int(use.sum()), deep=int((d[use] > DEEP_MM / 1e3).sum()), recast=rc.points,
                ok=not (over(depth, LEGS_MAX_DEPTH_MM) or over(deep, LEGS_DEEP_PCT) or out))


def part_depths(found, judged, mid, n):
    """(len(found), n): per bone part and muscle, the deepest judged vertex inside the part (m; 0 where none).
    ``found``: collide.inside(); ``judged``: per vertex, whether it is judged; ``mid``: each vertex's muscle (< n)."""
    P = np.zeros((len(found), n))
    for p, (c, dist) in enumerate(found):
        keep = judged[c]
        np.maximum.at(P[p], mid[c[keep]], dist[keep])
    return P


def rest_reference(ref, sets, rigid):
    """``ref`` with each muscle of ``rigid`` ({muscle: set}) judged against its own volume in ``sets`` ({set: (V, F,
    mid)}, the rest meshes) in place of the shipped squat's at sample 0."""
    volume = {k: dict(v) for k, v in ref.volume.items()}
    for k in sorted(set(rigid.values())):
        rest = collide.muscle_volumes(*sets[k])
        for m in sorted(m for m, key in rigid.items() if key == k):
            volume[k][m] = rest[m]
    return replace(ref, volume=volume)


def upper(body, ref, lengths, every_open=False, skip=None):
    """The dual-quaternion sets of a posed body against D11. ``lengths``: {muscle: its length change against the
    reference, %}; a muscle with none is judged on its raw volume change. ``skip``: {muscle: bone part names} left
    out of that muscle's depth (the thigh rows at this sample). Returns ``max_depth_mm`` (limit UPPER_MAX_DEPTH_MM),
    ``volume_out`` (the watertight muscles whose volume change is more than VOLUME_BAND_PTS from their length
    change), ``ok``, ``part_names`` (the bone parts, in order), and one row per muscle under ``muscles``: its deepest
    judged vertex (mm), the bone part it is in, ``parts`` (per bone part a judged vertex of the muscle is inside, the
    deepest of them, mm, a part left out included), its volume change, its length change, whether its mesh is
    watertight, and whether it misses either rule."""
    parts = collide.bone_parts(body.bones)
    names = [p[0] for p in parts]
    strict = strict_side(parts, every_open)
    skip = skip or {}
    rows, out, worst, recast = {}, [], 0.0, 0
    for k in ('st', 'lb'):
        if k not in body.sets:
            continue
        V, F, mid = body.sets[k]
        with collide.recasts() as rc:
            found = collide.inside(V, parts, strict=strict)
        recast += rc.points
        P = part_depths(found, ~ref.baseline[k], mid, int(mid.max()) + 1)
        for m, v in collide.muscle_volumes(V, F, mid).items():
            col = np.where(np.isin(names, sorted(skip.get(m, ()))), 0.0, P[:, m])
            p = int(np.argmax(col)) if len(parts) else -1
            depth = float(col[p] * 1e3) if p >= 0 else 0.0
            dv, dl = 100 * (v / ref.volume[k][m] - 1), float(lengths.get(m, 0.0))
            wt = bool(ref.watertight[k][m])
            deep, vol = over(depth, UPPER_MAX_DEPTH_MM), wt and over(abs(dv - dl), VOLUME_BAND_PTS)
            rows[m] = dict(set=k, muscle=ref.names[m], depth_mm=depth, bone=names[p] if depth > 0 else None,
                           parts={names[q]: float(P[q, m] * 1e3) for q in np.flatnonzero(P[:, m] > 0)},
                           volume_pct=float(dv), length_pct=dl, watertight=wt, deep=deep, volume=vol)
            worst = max(worst, depth)
            if vol:
                out.append(dict(muscle=ref.names[m], volume_pct=float(dv), length_pct=dl))
    return dict(max_depth_mm=worst, volume_out=out, muscles=rows, recast=recast, part_names=names,
                ok=not (over(worst, UPPER_MAX_DEPTH_MM) or out))


def arm_ends(curves, anchors):
    """The two end points of each arm curve [(P, Q, sig) per curve], (curves, 2, 3), with those of the anchor curves
    (``anchors``: their indices) put at infinity: an anchor curve's ends are not a muscle's, and near_ends() then
    finds no vertex near one."""
    E = ends(curves)
    E[list(anchors)] = np.inf
    return E


def arm_reference(names, binding, rest, every_open=True):
    """The reference of the arm's curve set (#906): the set in its bind pose. ``rest``: that pose as a Body, every
    frame at the identity, whose 'ca' set is the rest meshes; ``binding``: the set's c1, c2 and w. The baseline is
    the vertices already more than BASELINE_MM inside bone there, and each muscle's volume is its rest volume."""
    V, F, mid = rest.sets['ca']
    parts = collide.bone_parts(rest.bones)
    baseline = collide.depth(V, parts, strict=strict_side(parts, every_open))[0] > BASELINE_MM / 1e3
    return Reference(names=names, cm={k: binding[k] for k in ('c1', 'c2', 'w')}, baseline={'ca': baseline},
                     volume={'ca': collide.muscle_volumes(V, F, mid)},
                     watertight={'ca': collide.watertight_muscles(V, F, mid)}, range={})


def arm(body, ref, every_open=True, skip=None):
    """The arm's curve set of a posed body against its rules (#906). Depth: the deepest judged vertex inside any bone
    part, limit UPPER_MAX_DEPTH_MM. Two kinds of vertex are not judged: one already more than BASELINE_MM inside bone
    in the bind pose, and one within ATTACH_M of an end of a muscle curve it is bound to (near_ends; ``body``'s
    curve_ends come from arm_ends, so an anchor curve's ends do not count). Volume: a watertight muscle's volume
    stays within VOLUME_BAND_PTS of its own rest volume. The stricter normal side is on every open part unless
    ``every_open`` is off. ``skip``: {muscle: bone part names} left out of that muscle's depth (a thigh row at this
    sample). Returns as upper() does; a muscle's row also holds the share of its vertices under each of the two
    allowances (%), and ``parts`` keeps a part that was left out."""
    V, F, mid = body.sets['ca']
    parts = collide.bone_parts(body.bones)
    names = [p[0] for p in parts]
    skip = skip or {}
    with collide.recasts() as rc:
        found = collide.inside(V, parts, strict=strict_side(parts, every_open))
    end = near_ends(ref.cm, body.curve_ends, V)
    P = part_depths(found, ~(ref.baseline['ca'] | end), mid, int(mid.max()) + 1)
    rows, out, worst = {}, [], 0.0
    for m, v in collide.muscle_volumes(V, F, mid).items():
        col = np.where(np.isin(names, sorted(skip.get(m, ()))), 0.0, P[:, m])
        p = int(np.argmax(col)) if len(parts) else -1
        depth = float(col[p] * 1e3) if p >= 0 else 0.0
        dv = 100 * (v / ref.volume['ca'][m] - 1)
        wt = bool(ref.watertight['ca'][m])
        deep, vol = over(depth, UPPER_MAX_DEPTH_MM), wt and over(abs(dv), VOLUME_BAND_PTS)
        rows[m] = dict(muscle=ref.names[m], depth_mm=depth, bone=names[p] if depth > 0 else None,
                       parts={names[q]: float(P[q, m] * 1e3) for q in np.flatnonzero(P[:, m] > 0)},
                       volume_pct=float(dv), watertight=wt, deep=deep, volume=vol,
                       inside_pct=float(100 * ref.baseline['ca'][mid == m].mean()),
                       end_pct=float(100 * end[mid == m].mean()))
        worst = max(worst, depth)
        if vol:
            out.append(dict(muscle=ref.names[m], volume_pct=float(dv)))
    return dict(max_depth_mm=worst, volume_out=out, muscles=rows, recast=rc.points, part_names=names,
                ok=not (over(worst, UPPER_MAX_DEPTH_MM) or out))
