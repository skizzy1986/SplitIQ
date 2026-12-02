"""Stage upper: the stroke's upper body (row/model/upper.py) judged with the squat's own weights, the muscles that
miss repaired by D10's method, judged again, and written as upper.npz (spec-759 §2.9).

Reads stroke.npz and armik.npz, the shipped squat, and the squat's arm and rebuilt parts (six BodyParts3D STLs:
scripts/fetch_stl.sh). The tables before and after the repair go to out/row/upper.json either way, with each
muscle's worst surface growth over the stroke with the squat's weights and with the weights written. The repair
takes only an (a, b) that grows its muscle's surface no more than the squat's weights do (errata row 22); a muscle
with none keeps the squat's weights. D10's repair does not bring every muscle inside D11 (errata row 21):
upper.npz is written only when every miss after the repair is on the pinned list of row/upper_misses.py and no
worse than its pinned figure, and no muscle grows more than with the squat's weights; anything else refuses (exit
6), and what the run computed goes to out/row/upper-refused.npz. CI does not run it (it judges collisions); CI
reads the committed cache.
"""
from dataclasses import dataclass, fields

import numpy as np

from row import paths as rowpaths
from row import upper_misses
from row.model import judge, stroke, upper
from row.model.squatdata import load_shipped
from row.stages._io import cache, out_path, write_json
from squat.context import Context

OUTPUTS = ('upper.npz',)
REPORT = 'upper.json'
REFUSED = 'upper-refused.npz'           # what a refused run computed, under out/row/, for a look or a comparison


@dataclass(frozen=True, eq=False)
class Result:
    # field order is the np.savez keyword order, which is the zip member order
    st_rest: np.ndarray         # (n, 3) float64, thorax rest space with the arm at its base configuration
    st_bi: np.ndarray           # (n, 4) slots: indices into st_frames
    st_bw: np.ndarray           # (n, 4) and weights out of 255
    st_idx: np.ndarray          # (m, 3) triangles
    st_mid: np.ndarray          # (n,) muscle id
    st_tw: np.ndarray           # (n,) tendon weight
    st_frames: np.ndarray       # the seven frames st is posed by
    lb_rest: np.ndarray         # (n, 3) float64, the trunk's rest space
    lb_bi: np.ndarray
    lb_bw: np.ndarray
    lb_idx: np.ndarray
    lb_mid: np.ndarray
    lb_frames: np.ndarray       # the seven trunk frames, then the arm frames lb touches
    bone_groups: np.ndarray     # thoraxR (what the arm leaves of it), then the six arm groups
    bone_V: np.ndarray          # (n, 3) their rest vertices, group after group
    bone_F: np.ndarray          # (m, 3) their triangles, into bone_V
    bone_pid: np.ndarray        # (n,) part id
    bone_gid: np.ndarray        # (n,) index into bone_groups
    mids: np.ndarray            # the muscles of the two tables, in their column order
    before_depth: np.ndarray    # (48, k) deepest judged vertex inside bone (mm), with the squat's weights
    before_dv: np.ndarray       # (48, k) volume change against the shipped squat at sample 0 (%)
    before_dl: np.ndarray       # (48, k) length change (%), §2.9's, where the muscle has two ends
    before_deep: np.ndarray     # (48, k) the depth rule missed
    before_vol: np.ndarray      # (48, k) the volume rule missed (a watertight muscle)
    before_growth: np.ndarray   # (k,) worst surface growth over the samples (posed area / rest area)
    before_growth_at: np.ndarray    # (k,) the sample of it
    after_depth: np.ndarray     # the same after the repair
    after_dv: np.ndarray
    after_dl: np.ndarray
    after_deep: np.ndarray
    after_vol: np.ndarray
    after_growth: np.ndarray
    after_growth_at: np.ndarray
    repaired: np.ndarray        # the muscles repaired
    repaired_a: np.ndarray      # their (a, b) of §2.9's grid; nan where both ends ride the trunk blend
    repaired_b: np.ndarray
    repaired_worst: np.ndarray  # their worst miss over the samples with it (<= 0 inside every rule)
    kept: np.ndarray            # muscles that miss with the squat's weights and keep them: every (a, b) grows more
    recast: np.ndarray          # (2,) points trimesh re-cast in the judgements before and after


def poses(zs, za):
    """The stroke's 48 poses (the 49th is the first) with the six arm frames."""
    return [upper.arm_frames({n: zs['frames'][s, j] for j, n in enumerate(stroke.FRAMES)}, za['C'][s])
            for s in range(stroke.NS - 1)]


def table(sh, rig, frames, ref, squat0, names, log, label):
    """judge.upper at every pose: per muscle and sample the deepest judged vertex, the volume and length changes
    and whether a rule is missed; per muscle its worst surface growth over the poses."""
    ends = upper.ends(rig, names)
    L0 = upper.lengths(ends, {k: squat0.sets[k][0] for k in ('st', 'lb')})
    mids = sorted(set(rig.st_mid.tolist()) | set(rig.lb_mid.tolist()))
    D, DV, DL = (np.zeros((len(frames), len(mids))) for _ in range(3))
    DEEP, VOL = (np.zeros((len(frames), len(mids)), bool) for _ in range(2))
    recast = 0
    for s, F in enumerate(frames):
        body = upper.body(sh, rig, F)
        L = upper.lengths(ends, {k: body.sets[k][0] for k in ('st', 'lb')})
        r = judge.upper(body, ref, {m: 100 * (L[m] / L0[m] - 1) for m in L})
        recast += r['recast']
        for j, m in enumerate(mids):
            row = r['muscles'][m]
            D[s, j], DV[s, j], DL[s, j], DEEP[s, j], VOL[s, j] = (row['depth_mm'], row['volume_pct'],
                                                                   row['length_pct'], row['deep'], row['volume'])
        log('  %s, sample %2d: deepest %.2f mm, muscles missing a rule %d, re-cast %d' % (
            label, s, r['max_depth_mm'], (DEEP[s] | VOL[s]).sum(), r['recast']))
    G, GS = upper.growth_table(rig, frames, mids)
    return dict(mids=np.array(mids), depth=D, dv=DV, dl=DL, deep=DEEP, vol=VOL, miss=DEEP | VOL, recast=recast,
                growth=G, growth_at=GS)


def misses(t, names):
    """{(muscle, rule): (worst, sample)} for each rule a muscle misses at some sample: 'depth' (its deepest judged
    vertex, mm) or 'volume' (|volume change - length change|, points), the worst rounded to 2 dp, as the judge
    compares."""
    out = {}
    for j, m in enumerate(t['mids']):
        for rule, flags, values in (('depth', t['deep'][:, j], t['depth'][:, j]),
                                    ('volume', t['vol'][:, j], np.abs(t['dv'][:, j] - t['dl'][:, j]))):
            if flags.any():
                s = int(np.argmax(np.where(flags, values, -np.inf)))
                out[(names[m], rule)] = (round(float(values[s]), 2), s)
    return out


def beyond(found, pinned):
    """The misses of ``found`` (misses()) that the pinned list does not allow: a (muscle, rule) not on it, or one
    whose worst is above its pinned figure (both at 2 dp). [(muscle, rule, worst, sample, pinned worst or None)]."""
    allowed = {(m, r): w for m, r, w, _ in pinned}
    return [(m, r, w, s, allowed.get((m, r))) for (m, r), (w, s) in sorted(found.items())
            if (m, r) not in allowed or w > allowed[(m, r)]]


def summary(t, names):
    """Per muscle that misses a rule at some sample: its worst figures, as the report prints them."""
    rows = []
    for j, m in enumerate(t['mids']):
        if t['miss'][:, j].any():
            e = np.abs(t['dv'][:, j] - t['dl'][:, j])
            rows.append(dict(muscle=names[m], depth_mm=float(t['depth'][:, j].max()),
                             depth_sample=int(t['depth'][:, j].argmax()), volume_minus_length_pts=float(e.max()),
                             volume_sample=int(e.argmax()), samples_missing=int(t['miss'][:, j].sum())))
    return rows


def compute(sh, ctx, zs, za, log=print):
    names = [m['name'] for m in sh.meta['muscles']]
    rig = upper.rig(sh, ctx, upper.grip_of(za['C'][0], ctx.skin.gk))
    frames = poses(zs, za)
    ref = judge.reference(sh, ('st', 'lb'))
    squat0 = judge.squat_body(sh, 0, ('st', 'lb'))
    before = table(sh, rig, frames, ref, squat0, names, log, 'before')
    failing = [int(m) for j, m in enumerate(before['mids']) if before['miss'][:, j].any()]
    log('with the squat\'s weights %d muscles miss a rule; repairing them (D10)' % len(failing))
    chosen, kept, fixed = upper.repair(sh, rig, frames, ref, squat0, names, failing, log)
    log("the repair keeps the squat's weights for %d muscles: each (a, b) grows their surface more" % len(kept))
    after = table(sh, fixed, frames, ref, squat0, names, log, 'after')
    return fixed, before, after, chosen, kept


def grown(before, after, names):
    """The muscles whose surface grows more with the weights written than with the squat's (2 dp): [(muscle, growth,
    the squat's weights' growth)]. Empty by construction; the stage refuses otherwise."""
    return [(names[m], float(g), float(g0)) for m, g, g0 in zip(after['mids'], after['growth'], before['growth'])
            if not upper.admissible([g], g0)]


def result(rig, before, after, chosen, kept):
    groups = ('thoraxR',) + judge.ARM_GROUPS
    off = np.cumsum([0] + [len(rig.bones[g][0]) for g in groups])
    rep = sorted(chosen)
    ab = np.array([[np.nan if chosen[m][0] is None else chosen[m][0], np.nan if chosen[m][1] is None else chosen[m][1]]
                   for m in rep]).reshape(-1, 2)
    return Result(
        st_rest=rig.st, st_bi=rig.st_bi, st_bw=rig.st_bw, st_idx=rig.st_idx, st_mid=rig.st_mid, st_tw=rig.st_tw,
        st_frames=np.array(upper.ST_FRAMES), lb_rest=rig.lb, lb_bi=rig.lb_bi, lb_bw=rig.lb_bw, lb_idx=rig.lb_idx,
        lb_mid=rig.lb_mid, lb_frames=np.array(rig.lb_frames), bone_groups=np.array(groups),
        bone_V=np.vstack([rig.bones[g][0] for g in groups]),
        bone_F=np.vstack([rig.bones[g][1] + off[i] for i, g in enumerate(groups)]),
        bone_pid=np.concatenate([rig.bones[g][2] for g in groups]),
        bone_gid=np.concatenate([np.full(len(rig.bones[g][0]), i) for i, g in enumerate(groups)]),
        mids=before['mids'], before_depth=before['depth'], before_dv=before['dv'], before_dl=before['dl'],
        before_deep=before['deep'], before_vol=before['vol'], before_growth=before['growth'],
        before_growth_at=before['growth_at'], after_depth=after['depth'], after_dv=after['dv'], after_dl=after['dl'],
        after_deep=after['deep'], after_vol=after['vol'], after_growth=after['growth'],
        after_growth_at=after['growth_at'], repaired=np.array(rep, int), repaired_a=ab[:, 0], repaired_b=ab[:, 1],
        repaired_worst=np.array([chosen[m][2] for m in rep]), kept=np.array(sorted(kept), int),
        recast=np.array([before['recast'], after['recast']]))


def run(paths, in_dir, out_dir, log=print, workers=1):
    """Reads stroke.npz and armik.npz from ``in_dir``. Writes out/row/upper.json, and upper.npz to ``out_dir`` only
    when every miss after the repair is on the pinned list and no muscle's surface grows more than with the squat's
    weights."""
    with np.load(cache(paths, in_dir, 'stroke.npz')) as f:
        zs = {k: f[k] for k in f.files}
    with np.load(cache(paths, in_dir, 'armik.npz')) as f:
        za = {k: f[k] for k in f.files}
    sh = load_shipped(paths)
    names = [m['name'] for m in sh.meta['muscles']]
    rig, before, after, chosen, kept = compute(sh, Context(paths), zs, za, log)
    report = dict(before=summary(before, names), after=summary(after, names),
                  repaired=[dict(muscle=names[m], a=chosen[m][0], b=chosen[m][1], worst_miss=chosen[m][2])
                            for m in sorted(chosen)],
                  kept=[dict(muscle=names[m], least_growth=kept[m][0], squat_weights_growth=kept[m][1])
                        for m in sorted(kept)],
                  growth=[dict(muscle=names[m], squat_weights=float(g0), squat_weights_sample=int(s0),
                               written=float(g), written_sample=int(s))
                          for m, g0, s0, g, s in zip(before['mids'], before['growth'], before['growth_at'],
                                                     after['growth'], after['growth_at'])],
                  recast=dict(before=int(before['recast']), after=int(after['recast'])))
    found = misses(after, names)
    report['misses'] = [dict(muscle=m, rule=r, worst=w, sample=s) for (m, r), (w, s) in sorted(found.items())]
    bad = beyond(found, upper_misses.MISSES)
    report['beyond_pinned'] = [dict(muscle=m, rule=r, worst=w, sample=s, pinned=p) for m, r, w, s, p in bad]
    up = grown(before, after, names)
    report['grown'] = [dict(muscle=m, written=g, squat_weights=g0) for m, g, g0 in up]
    write_json(out_path(rowpaths.out(paths), REPORT), report)
    r = result(rig, before, after, chosen, kept)
    if bad or up:
        np.savez(out_path(rowpaths.out(paths), REFUSED), **{f.name: getattr(r, f.name) for f in fields(r)})
        if up:
            m, g, g0 = up[0]
            raise upper.UpperRefused(
                "a muscle's surface grows more with the weights written than with the squat's: %d muscles, the "
                'first %s (%.2f against %.2f)' % (len(up), m, g, g0))
        m, rule, w, s, p = bad[0]
        raise upper.UpperRefused(
            'the upper body misses D11 beyond its pinned list after the repair: %d misses not allowed, the first %s '
            '(%s, %.2f at sample %d; pinned %s)' % (len(bad), m, rule, w, s, 'none' if p is None else '%.2f' % p))
    out = out_path(out_dir, OUTPUTS[0])
    np.savez(out, **{f.name: getattr(r, f.name) for f in fields(r)})
    return {OUTPUTS[0]: out}
