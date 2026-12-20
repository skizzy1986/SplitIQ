"""Stage motion: bake the stroke's frames and muscle-path curves from the committed caches (row/model/motion.py),
judge the legs at all 49 samples, and write motion.npz.

Reads pathmodel.json, stroke.npz and armik.npz, the shipped squat and the squat's fixed inputs; no STL, no rowing
data, no model file. It refuses to bake from a path model that does not pass its gate, and writes nothing to
pipeline/row/ unless the bake passes its self-checks and the legs their limits; the report goes to
out/row/motion.json either way. About 10 minutes, most of it the 49 collision judgements, one at a time; CI does
not run it and reads the committed cache.
"""
from dataclasses import dataclass, fields

import numpy as np

from row import paths as rowpaths
from row.model import curveskin as cs
from row.model import erg, gate, judge, motion, orient, pathmodel, stroke
from row.model.squatdata import load_shipped
from row.stages._io import cache, out_path, write_json
from row.thresholds import JUMP_MM, LEGS_DEEP_PCT, LEGS_MAX_DEPTH_MM
from squat.context import Context

OUTPUTS = ('motion.npz',)
REPORT = 'motion.json'


@dataclass(frozen=True, eq=False)
class Result:
    # field order is the np.savez keyword order, which is the zip member order
    frames: np.ndarray              # (49, 36, 7) position then xyzw quaternion, in motion.FRAMES' order
    cv_pos: np.ndarray              # (sum of n * 49, 3) curve points, [curve][sample][point]
    cv_quat: np.ndarray             # (sum of n * 49, 4) xyzw, sign-continuous along each curve and round the cycle
    sig: np.ndarray                 # (54, 49) cross-section scale
    mlen: np.ndarray                # (43, 49) muscle length, % of the squat's standing length
    mlen_ids: np.ndarray            # (43,) the muscle each row of mlen is for
    hold_front: np.ndarray          # the curves held to their fixed winding direction
    hold_keep: np.ndarray           # the curves whose dropped wraps are kept
    legs_depth: np.ndarray          # (49,) the deepest judged vertex inside bone (mm)
    legs_deep: np.ndarray           # (49,) the share of judged vertices more than 5 mm inside (%)
    legs_muscle: np.ndarray         # (49,) the muscle that vertex belongs to
    legs_bone: np.ndarray           # (49,) the bone part it is in
    legs_volume_out: np.ndarray     # (49,) watertight muscles outside their squat range by more than 10 points
    legs_recast: np.ndarray         # (49,) points trimesh's contains() re-cast in each sample's judgement
    departure_points: np.ndarray    # (54, 48) step departure of each curve's points (mm)
    departure_vertices: np.ndarray  # (54, 48) and of the vertices bound first to it
    departure_knots: np.ndarray     # (54, 48) and of its knots alone; the rule judges the two above beyond it
    twist: np.ndarray              # (54, 4) largest twist between adjacent points: stroke, squat, sample, excess
    turn: np.ndarray                # (54,) the largest least turn onto a tangent (deg)
    read_pairs: np.ndarray          # the joint pairs whose squat frames are read, 'bone A-bone B'
    read_deg: np.ndarray            # per pair, the farthest a stroke pose sits from the squat sample it reads (deg)


def load(paths, in_dir, name):
    with np.load(cache(paths, in_dir, name)) as f:
        return {k: f[k] for k in f.files}


def seat_x(sh, ctx, zs):
    """The x of the lowest ischial-tuberosity vertex at each sample (49,): where the pelvis rests on the seat."""
    value = dict(zip(erg.ERG, zs['erg']))
    st = stroke.setup(sh, ctx, erg.erg(value['ankle_y'], value['handle_y']), zs['girdle'])
    j = stroke.FRAMES.index('pelvis_rest')
    out = []
    for T in zs['frames'][:, j]:
        W = judge.apply(T, st.ischial)
        out.append(W[np.argmin(W[:, 1]), 0])
    return np.array(out)


def compute(sh, ctx, model, zs, za, log=print):
    """The bake, its checks and the legs table. Returns (Result or None, report, failures): a Result only when
    nothing failed."""
    verdict = gate.run(model, sh)
    if not verdict['ok']:
        raise gate.GateError(verdict)
    log('the path model passes its gate (sha256 %s)' % verdict['model']['sha256'])
    value = dict(zip(erg.ERG, zs['erg']))
    ns = stroke.NS
    poses = [{n: zs['frames'][k, j] for j, n in enumerate(stroke.FRAMES)} for k in range(ns - 1)]
    refs = orient.refs(model, sh)
    P, Q, sig, shapes, hold, G, read, turn = motion.bake(model, refs, poses, log)
    front, keep = motion.held(model)
    frames = motion.frame_table(zs['frames'], za['C'], za['mc1'], seat_x(sh, ctx, zs), value['seat_top_y'],
                                za['handle_x'], za['handle_y'], ctx.skin.gk)
    cm, lq = cs.cm_arrays(sh), sh.meta['LQ']
    ref = judge.reference(sh, ('cm',))
    rows, V = [], []
    for k in range(ns - 1):
        curves = [(P[ci][k], Q[ci][k], float(sig[ci][k])) for ci in range(len(P))]
        Vk = cs.skin_curve_set(curves, sh.cv, cm, lq)
        rows.append(judge.legs(judge.legs_body(sh, poses[k], curves, Vk), ref))
        V.append(Vk)
        log('sample %2d: deepest %.2f mm (%s in %s), over 5 mm %.2f %%, volume misses %d, re-cast %d' % (
            k, rows[-1]['max_depth_mm'], rows[-1]['muscle'], rows[-1]['bone'], rows[-1]['deep_pct'],
            len(rows[-1]['volume_out']), rows[-1]['recast']))
    rows.append(rows[0])
    points, vertices = motion.departures(model, sh, P, np.array(V), G)
    knots = motion.knot_departures(model, G)
    excess = motion.chord_excess(model, P, G)
    failures = motion.self_checks(P, Q, frames, points, vertices, knots, excess)
    depth = np.array([r['max_depth_mm'] for r in rows])
    deep = np.array([r['deep_pct'] for r in rows])
    for k, r in enumerate(rows[:-1]):
        if not r['ok']:
            failures.append('the legs miss a limit at sample %d: deepest %.2f mm (limit %g), over 5 mm %.2f %% (limit '
                            '%g), %d volume misses' % (k, r['max_depth_mm'], LEGS_MAX_DEPTH_MM, r['deep_pct'],
                                                      LEGS_DEEP_PCT, len(r['volume_out'])))
    tw = motion.twist_table(Q, refs)
    pairs = {}
    for ci, k, span, A, B, x, deg in read:
        if deg > pairs.get((A, B), (-1.0,))[0]:
            pairs[(A, B)] = (deg, k, ci, x)
    order = sorted(pairs, key=lambda p: -pairs[p][0])
    ids, mlen = motion.muscle_lengths(sh, P)
    names = [m['name'] for m in sh.meta['muscles']]
    wp, wv, ep, ev = (np.unravel_index(np.argmax(J), J.shape) for J in (points, vertices, points - knots,
                                                                         vertices - knots))
    report = dict(
        pathModelSha256=verdict['model']['sha256'], hold=dict(front=list(front), keep=list(keep)),
        departure=dict(limit_mm=JUMP_MM,
                       points=dict(mm=float(points.max()), curve=int(wp[0]), sample=int(wp[1])),
                       vertices=dict(mm=float(vertices.max()), curve=int(wv[0]), sample=int(wv[1])),
                       beyond_knots=dict(
                           points=dict(mm=float((points - knots).max()), curve=int(ep[0]), sample=int(ep[1])),
                           vertices=dict(mm=float((vertices - knots).max()), curve=int(ev[0]), sample=int(ev[1])))),
        twist=[dict(curve=ci, stroke_deg=float(a), squat_deg=float(b), sample=int(s), excess_deg=float(e))
               for ci, (a, b, s, e) in enumerate(tw)],
        twist_over=[int(ci) for ci in np.argsort(-tw[:, 3]) if tw[ci, 3] > motion.TWIST_OVER_DEG],
        read=[dict(pair=f'{A}-{B}', deg=float(pairs[(A, B)][0]), sample=int(pairs[(A, B)][1]), curve=int(pairs[(A, B)][2]),
                   squat_sample=float(pairs[(A, B)][3])) for A, B in order],
        turn=dict(deg=float(turn.max()), curve=int(np.argmax(turn))),
        legs=dict(limit_mm=LEGS_MAX_DEPTH_MM, limit_pct=LEGS_DEEP_PCT, recast=int(sum(r['recast'] for r in rows[:-1])),
                  deepest=dict(mm=float(depth.max()), sample=int(np.argmax(depth)), muscle=rows[int(np.argmax(depth))]['muscle'],
                               bone=rows[int(np.argmax(depth))]['bone']),
                  largest_share=dict(pct=float(deep.max()), sample=int(np.argmax(deep))),
                  samples=[dict(sample=k, **{key: r[key] for key in ('max_depth_mm', 'deep_pct', 'muscle', 'bone',
                                                                    'volume_out', 'judged', 'deep')})
                           for k, r in enumerate(rows)]),
        failures=failures)
    log('largest step departure: points %.1f mm (curve %d, samples %d and %d), vertices %.1f mm (curve %d, samples %d '
        'and %d)' % (points.max(), wp[0], wp[1], wp[1] + 1, vertices.max(), wv[0], wv[1], wv[1] + 1))
    log('beyond the knots, as the rule judges it: points %.1f mm (curve %d, samples %d and %d), vertices %.1f mm '
        '(curve %d, samples %d and %d); limit %g' % ((points - knots).max(), ep[0], ep[1], ep[1] + 1,
                                                     (vertices - knots).max(), ev[0], ev[1], ev[1] + 1, JUMP_MM))
    ec, ek = np.unravel_index(np.argmax(excess), excess.shape)
    log('point by point, beyond each point\'s own chord point: %.1f mm (curve %d, samples %d and %d); limit %g' % (
        excess.max(), ec, ek, ek + 1, JUMP_MM))
    log('legs over the stroke: deepest %.2f mm at sample %d (limit %g); largest share over 5 mm %.2f %% at sample %d '
        '(limit %g)' % (depth.max(), int(np.argmax(depth)), LEGS_MAX_DEPTH_MM, deep.max(), int(np.argmax(deep)),
                        LEGS_DEEP_PCT))
    if failures:
        return None, report, failures
    res = Result(
        frames=frames, cv_pos=np.concatenate([p.reshape(-1, 3) for p in P]),
        cv_quat=np.concatenate([q.reshape(-1, 4) for q in Q]), sig=sig, mlen=mlen, mlen_ids=ids,
        hold_front=np.array(front), hold_keep=np.array(keep), legs_depth=depth, legs_deep=deep,
        legs_muscle=np.array([names.index(r['muscle']) for r in rows]), legs_bone=np.array([r['bone'] for r in rows]),
        legs_volume_out=np.array([len(r['volume_out']) for r in rows]),
        legs_recast=np.array([r['recast'] for r in rows]), departure_points=points,
        departure_vertices=vertices, departure_knots=knots, twist=tw, turn=turn, read_pairs=np.array([f'{A}-{B}' for A, B in order]),
        read_deg=np.array([pairs[p][0] for p in order]))
    return res, report, failures


def run(paths, in_dir, out_dir, log=print, workers=1):
    """Reads the three caches from ``in_dir``. Writes motion.npz to ``out_dir`` only when every check passes;
    out/row/motion.json holds what was measured either way."""
    sh = load_shipped(paths)
    model = pathmodel.load(cache(paths, in_dir, 'pathmodel.json'), sh.cv)
    zs, za = load(paths, in_dir, 'stroke.npz'), load(paths, in_dir, 'armik.npz')
    res, report, failures = compute(sh, Context(paths), model, zs, za, log)
    write_json(out_path(rowpaths.out(paths), REPORT), report)
    if failures:
        raise motion.MotionRefused(failures, report)
    out = out_path(out_dir, OUTPUTS[0])
    np.savez(out, **{f.name: getattr(res, f.name) for f in fields(res)})
    return {OUTPUTS[0]: out}
