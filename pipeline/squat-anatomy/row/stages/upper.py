"""Stage upper: the stroke's upper body (row/model/upper.py) judged with the squat's own weights, the muscles that
miss repaired by D10's method, three trunk muscles put on the trunk blend (#906), judged again, and written as
upper.npz (spec-759 §2.9). "The squat's weights", here and in what the stage logs, are the rig's: the squat's own
less the shares of upper.NO_SHARE (#956, #998), which are out before anything is judged. So the surface growth a
muscle of NO_SHARE is held to is its growth without the share. For the five of #998 that is less than their growth
with it; for the trapezius's transverse part it is 1.1392 against 1.1390 with it, the same at the two decimals the
rule compares (upper.admissible; tests/row/test_row_upper.py holds the six pairs).

Reads stroke.npz and armik.npz, the shipped squat, and the squat's arm and rebuilt parts (six BodyParts3D STLs:
scripts/fetch_stl.sh). The tables before and after go to out/row/upper.json either way, with each muscle's worst
surface growth over the stroke with the squat's weights and with the weights written. The repair takes only an
(a, b) that grows its muscle's surface no more than the squat's weights do (errata row 22); a muscle with none keeps
the squat's weights. Then the external oblique, the internal oblique and quadratus lumborum are judged on each rung
of the trunk blend (row/model/trunkblend.py: the quadratic, then the cubic) and end on the first that passes every
rule at every sample without growing their surface more than the squat's weights do; a muscle with none keeps the
weights it had. The table after leaves out the thigh rows of row/thigh_contact.py at their samples, and judges a
muscle the row holds rigid (upper.rigid) against its own rest volume. D10's repair does not bring every muscle
inside D11 (errata row 21): upper.npz is written only when every miss after is on the pinned list of
row/upper_misses.py and no worse than its pinned figure, every thigh row is what the judge finds, and no muscle
grows more than with the squat's weights; anything else refuses (exit 6), and what the run computed goes to
out/row/upper-refused.npz. CI does not run it (it judges collisions); CI reads the committed cache.

The muscles of row/withheld.py (#956: the arm and the shoulder, whose skin cannot follow the stroke's arm) are none
of this: they are not judged, repaired, blended, held or gated, and no list pins them. upper.npz's st and lb hold
the other muscles only, their triangles re-indexed, which is what python -m row build writes. Each muscle left out
is kept under ``withheld_*`` as the row's rig first builds it (row/model/upper.py:rig), for #906's rig to read: its
triangles, ids and tendon weights; the squat's own weights as the rig packs them (four slots out of 255 over the
frame lists above, a finger's share counted to the hand); and the rig's rest positions. That rest is the squat's
but for the vertices weighted to a finger. The muscles' sets have no finger frames, so those 1,013 vertices of st,
in seven muscles of the forearm, stand where the recorded catch grip puts them, up to 50.1 mm from the squat's
rest. No vertex of lb is weighted to a finger. Nothing draws these arrays, and a rig that gives the fingers' muscles
frames starts from the squat's rest and its finger weights, not from those 1,013 (tests/row/test_row_upper.py
holds the counts).
"""
from dataclasses import dataclass, fields, replace

import numpy as np
from scipy.spatial import cKDTree

from row import paths as rowpaths
from row import thigh_contact, upper_misses, withheld
from row.model import judge, stroke, trunkblend, upper
from row.model.squatdata import load_shipped
from row.skinfixture import dense
from row.stages._io import cache, out_path, write_json
from row.thresholds import THIGH_DEEPER_MM, UPPER_MAX_DEPTH_MM
from squat.context import Context

OUTPUTS = ('upper.npz',)
REPORT = 'upper.json'
REFUSED = 'upper-refused.npz'           # what a refused run computed, under out/row/, for a look or a comparison
FEMUR = 'femur_r'                       # the bone group a thigh row may name a part of
RUNG = {0: 'the weights it had', 2: 'the quadratic', 3: 'the cubic'}


@dataclass(frozen=True, eq=False)
class Result:
    # field order is the np.savez keyword order, which is the zip member order. st and lb hold the muscles judged
    # (mids) and no other: what python -m row build writes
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
    withheld: np.ndarray        # the muscles of row/withheld.py, by id: not judged, repaired or written by the build
    withheld_st_rest: np.ndarray    # their meshes at the rig's rest (the squat's, but for 1,013 vertices folded by
    withheld_st_bi: np.ndarray      # the catch grip: the module docstring) with the squat's weights as the rig packs
    withheld_st_bw: np.ndarray      # them, cut as st and lb are above and indexing the same frame lists
    withheld_st_idx: np.ndarray
    withheld_st_mid: np.ndarray
    withheld_st_tw: np.ndarray
    withheld_lb_rest: np.ndarray
    withheld_lb_bi: np.ndarray
    withheld_lb_bw: np.ndarray
    withheld_lb_idx: np.ndarray
    withheld_lb_mid: np.ndarray
    bone_groups: np.ndarray     # upper.BONE_GROUPS: thoraxR (what the arm leaves of it), the six arm groups, the 15
                                # finger groups
    bone_V: np.ndarray          # (n, 3) their rest vertices, group after group
    bone_F: np.ndarray          # (m, 3) their triangles, into bone_V
    bone_pid: np.ndarray        # (n,) part id
    bone_gid: np.ndarray        # (n,) index into bone_groups
    mids: np.ndarray            # the muscles judged: those of the two tables, in their column order
    before_depth: np.ndarray    # (48, k) deepest judged vertex inside bone (mm), with the squat's weights
    before_dv: np.ndarray       # (48, k) volume change against the shipped squat at sample 0 (%)
    before_dl: np.ndarray       # (48, k) length change (%), §2.9's, where the muscle has two ends
    before_deep: np.ndarray     # (48, k) the depth rule missed
    before_vol: np.ndarray      # (48, k) the volume rule missed (a watertight muscle)
    before_growth: np.ndarray   # (k,) worst surface growth over the samples (posed area / rest area)
    before_growth_at: np.ndarray    # (k,) the sample of it
    after_depth: np.ndarray     # the same with the weights written: the thigh rows left out, the rigid rule applied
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
    part_names: np.ndarray      # the judged body's bone parts (group:part id), the same at every sample
    after_part: np.ndarray      # (48, k) the part of each muscle's deepest judged vertex after (index; -1 none)
    blend: np.ndarray           # (3,) the trunk blend's muscles, in row/model/trunkblend.py's order
    blend_rung: np.ndarray      # (3,) the rung each ends on: 2 the quadratic, 3 the cubic, 0 the weights it had
    blend_depth: np.ndarray     # (3, 48, 3) per rung of upper.RUNGS (the weights it had, first), sample, muscle (mm)
    blend_part: np.ndarray      # (3, 48, 3) its bone part (index into part_names; -1 none)
    blend_dv: np.ndarray        # (3, 48, 3) volume change (%)
    blend_dl: np.ndarray        # (3, 48, 3) length change (%), between the rung's own end groups
    blend_thigh: np.ndarray     # (3, 48, 3) its thigh rows' femur part inside it (mm; 0 for a muscle with none)
    blend_growth: np.ndarray    # (3, 3) worst surface growth over the stroke, per rung and muscle
    blend_growth0: np.ndarray   # (3,) with the squat's weights
    thigh_depth: np.ndarray     # (48, rows) each row/thigh_contact.py row's part inside its muscle, after (mm)
    rigid: np.ndarray           # the muscles the row holds rigid, judged against their own rest volume
    rigid_volume: np.ndarray    # their rest volume (m^3)
    rigid_squat_volume: np.ndarray  # their volume in the shipped squat at sample 0, the reference before #906 (m^3)


def poses(zs, za):
    """The stroke's 48 poses (the 49th is the first) with the six arm frames and the 15 finger frames."""
    return [upper.arm_frames({n: zs['frames'][s, j] for j, n in enumerate(stroke.FRAMES)}, za['C'][s], za['mc1'][s])
            for s in range(stroke.NS - 1)]


def thigh_skip(names, ns):
    """Per sample, {muscle: the femur parts row/thigh_contact.py leaves out of its depth there}."""
    skip = [{} for _ in range(ns)]
    for muscle, part, samples, _ in thigh_contact.THIGH:
        for s in samples:
            skip[s].setdefault(names.index(muscle), set()).add(part)
    return skip


def judged(rig, names):
    """The muscles of the rig's two sets that this stage judges, repairs and gates: all but row/withheld.py's."""
    return sorted((set(rig.st_mid.tolist()) | set(rig.lb_mid.tolist())) - set(withheld.ids(names)))


def table(sh, rig, frames, ref, squat0, names, log, label, only, skip=None):
    """judge.upper at every pose, for the muscles ``only``: per muscle and sample the deepest judged vertex, its bone
    part, the volume and length changes and whether a rule is missed; per (muscle, femur part) its depth at every
    sample; per muscle its worst surface growth over the poses. ``skip``: per sample, the parts judge.upper leaves
    out of a muscle's depth."""
    mids = sorted(only)
    ends = {m: e for m, e in upper.ends(rig, names).items() if m in mids}
    L0 = upper.lengths(ends, {k: squat0.sets[k][0] for k in ('st', 'lb')})
    D, DV, DL = (np.zeros((len(frames), len(mids))) for _ in range(3))
    DEEP, VOL = (np.zeros((len(frames), len(mids)), bool) for _ in range(2))
    B = np.full((len(frames), len(mids)), -1)
    femur, part_names, recast = {}, None, 0
    for s, F in enumerate(frames):
        body = upper.body(sh, rig, F)
        L = upper.lengths(ends, {k: body.sets[k][0] for k in ('st', 'lb')})
        r = judge.upper(body, ref, {m: 100 * (L[m] / L0[m] - 1) for m in L}, skip=None if skip is None else skip[s],
                        only=mids)
        if part_names is None:
            part_names = r['part_names']
        elif r['part_names'] != part_names:
            raise upper.UpperRefused(f'the bone parts at sample {s} are not those at sample 0')
        recast += r['recast']
        for j, m in enumerate(mids):
            row = r['muscles'][m]
            D[s, j], DV[s, j], DL[s, j], DEEP[s, j], VOL[s, j] = (row['depth_mm'], row['volume_pct'],
                                                                   row['length_pct'], row['deep'], row['volume'])
            B[s, j] = -1 if row['bone'] is None else part_names.index(row['bone'])
            for p, mm in row['parts'].items():
                if p.split(':')[0] == FEMUR:
                    femur.setdefault((int(m), p), np.zeros(len(frames)))[s] = mm
        log('  %s, sample %2d: deepest %.2f mm, muscles missing a rule %d, re-cast %d' % (
            label, s, r['max_depth_mm'], (DEEP[s] | VOL[s]).sum(), r['recast']))
    G, GS = upper.growth_table(rig, frames, mids)
    return dict(mids=np.array(mids), depth=D, dv=DV, dl=DL, deep=DEEP, vol=VOL, miss=DEEP | VOL, recast=recast,
                growth=G, growth_at=GS, part=B, part_names=part_names, femur=femur)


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


def thigh_found(femur, names):
    """{(muscle, part): (samples, worst mm at 2 dp)} where the judge finds a femur part more than
    UPPER_MAX_DEPTH_MM inside a muscle, at 2 dp as it compares; ``femur`` as table() returns it."""
    out = {}
    for (m, part), d in sorted(femur.items()):
        at = tuple(s for s in range(len(d)) if judge.over(d[s], UPPER_MAX_DEPTH_MM))
        if at:
            out[(names[m], part)] = (at, round(float(max(d[s] for s in at)), 2))
    return out


def thigh_off(found, rows):
    """Where the thigh rows (row/thigh_contact.py) and the judge (thigh_found()) disagree: [(muscle, part, the
    row's samples or None, the judge's or None)]. A row names only a femur part, and exactly the samples at which
    the judge finds that part more than 3.0 mm inside the muscle; a femur part found so that no row names is a
    disagreement too."""
    listed = {(m, p): tuple(sorted(s)) for m, p, s, _ in rows}
    seen = {k: tuple(sorted(at)) for k, (at, _) in found.items()}
    return [(*k, listed.get(k), seen.get(k)) for k in sorted(set(listed) | set(seen))
            if k[1].split(':')[0] != FEMUR or listed.get(k) != seen.get(k)]


def thigh_deeper(found, rows):
    """The thigh rows the judge finds more than THIGH_DEEPER_MM deeper than their record: [(muscle, part, the row's
    worst, the judge's)], at 2 dp. A row is a record of where the thigh sits, so a smaller move is only re-recorded
    (the cache test holds each row to its figure); a larger one stops the stage."""
    return [(m, p, w, found[(m, p)][1]) for m, p, _, w in rows
            if (m, p) in found and judge.over(found[(m, p)][1] - w, THIGH_DEEPER_MM)]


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


def thigh_parts(names):
    """{muscle: the femur parts row/thigh_contact.py names for it}."""
    out = {}
    for muscle, part, _, _ in thigh_contact.THIGH:
        out.setdefault(names.index(muscle), set()).add(part)
    return out


def blend(sh, rig, frames, ref, squat0, names, before, log=print):
    """The trunk blend for row/model/trunkblend.py's three muscles: each judged on every rung of upper.RUNGS (the
    weights it had, the quadratic, the cubic), the thigh left out where it is in the muscle (upper.blend_table), and
    ending on the first of the blend's rungs that passes (upper.blend_rung), else on the weights it had. Returns the
    record and the rig with their slots."""
    ids = [names.index(n) for n in trunkblend.MUSCLES]
    trees = {g: cKDTree(upper.bone_rest(sh, rig, g)) for g in sorted({g for n in trunkblend.MUSCLES
                                                                      for g in upper.ATTACH[n]})}
    cands = [upper.blend_candidates(sh, rig, names, m, trees) for m in ids]
    t = upper.blend_table(sh, rig, frames, ref, squat0, cands, thigh_parts(names), log)
    mids = before['mids'].tolist()
    g0 = np.array([before['growth'][mids.index(m)] for m in ids])
    rungs = np.array([upper.blend_rung(t['depth'][:, :, i], t['dv'][:, :, i], t['dl'][:, :, i],
                                       bool(ref.watertight['lb'][m]), t['growth'][:, i], g0[i])
                      for i, m in enumerate(ids)])
    lb_bi, lb_bw = rig.lb_bi.copy(), rig.lb_bw.copy()
    for c, r in zip(cands, rungs):
        lb_bi[c.rows], lb_bw[c.rows] = c.slots[upper.RUNGS.index(int(r))]
        log('  trunk blend: %s ends on %s' % (names[c.m], RUNG[int(r)]))
    out = replace(rig, lb_bi=lb_bi, lb_bw=lb_bw, lb_W=dense(lb_bi, lb_bw, len(rig.lb_frames)))
    return dict(ids=np.array(ids), rungs=rungs, growth0=g0, **t), out


def held(rig, frames, ref, only):
    """The muscles of ``only`` the row holds rigid (upper.rigid, {muscle: (set, frames)}) and ``ref`` with each
    judged against its own rest volume."""
    rigid = {m: v for m, v in upper.rigid(rig, frames).items() if m in only}
    sets = {'st': (rig.st, rig.st_idx, rig.st_mid), 'lb': (rig.lb, rig.lb_idx, rig.lb_mid)}
    return rigid, judge.rest_reference(ref, sets, {m: k for m, (k, _) in rigid.items()})


def compute(sh, ctx, zs, za, log=print):
    """The rig as built (the weights a muscle left out keeps), then what the stage makes of the muscles judged."""
    names = [m['name'] for m in sh.meta['muscles']]
    rig = upper.rig(sh, ctx, upper.grip_of(za['C'][0], ctx.skin.gk))
    only = judged(rig, names)
    log('the row leaves %d muscles out (row/withheld.py); %d are judged' % (len(withheld.MUSCLES), len(only)))
    frames = poses(zs, za)
    ref = judge.reference(sh, ('st', 'lb'))
    squat0 = judge.squat_body(sh, 0, ('st', 'lb'))
    before = table(sh, rig, frames, ref, squat0, names, log, 'before', only)
    failing = [int(m) for j, m in enumerate(before['mids']) if before['miss'][:, j].any()]
    log('with the squat\'s weights %d muscles miss a rule; repairing them (D10)' % len(failing))
    chosen, kept, fixed = upper.repair(sh, rig, frames, ref, squat0, names, failing, log)
    log("the repair keeps the squat's weights for %d muscles: each (a, b) grows their surface more" % len(kept))
    tb, final = blend(sh, fixed, frames, ref, squat0, names, before, log)
    rigid, after_ref = held(final, frames, ref, only)
    log('the row holds %d muscles rigid: judged against their rest volume' % len(rigid))
    after = table(sh, final, frames, after_ref, squat0, names, log, 'after', only, skip=thigh_skip(names, len(frames)))
    return rig, final, before, after, chosen, kept, tb, (rigid, ref, after_ref)


def grown(before, after, names):
    """The muscles whose surface grows more with the weights written than with the squat's (2 dp): [(muscle, growth,
    the squat's weights' growth)]. Empty by construction; the stage refuses otherwise."""
    return [(names[m], float(g), float(g0)) for m, g, g0 in zip(after['mids'], after['growth'], before['growth'])
            if not upper.admissible([g], g0)]


def part(rig, key, only):
    """The rig's set ``key`` ('st' or 'lb') cut to the muscles ``only`` (judge.cut): rest positions, slots, triangles
    re-indexed, muscle ids, and for st the tendon weights."""
    rest, bi, bw, idx, mid = ((rig.st, rig.st_bi, rig.st_bw, rig.st_idx, rig.st_mid) if key == 'st' else
                              (rig.lb, rig.lb_bi, rig.lb_bw, rig.lb_idx, rig.lb_mid))
    rows, faces = judge.cut(mid, idx, only)
    out = dict(rest=rest[rows], bi=bi[rows], bw=bw[rows], idx=faces, mid=mid[rows])
    if key == 'st':
        out['tw'] = rig.st_tw[rows]
    return out


def result(start, rig, before, after, chosen, kept, tb, rigid, names):
    """What upper.npz holds. ``start``: the rig as built, whose weights a muscle left out keeps; ``rig``: the rig
    with the weights this stage chose for the muscles judged."""
    only = [int(m) for m in before['mids']]
    out = sorted((set(start.st_mid.tolist()) | set(start.lb_mid.tolist())) - set(only))
    st, lb, wst, wlb = part(rig, 'st', only), part(rig, 'lb', only), part(start, 'st', out), part(start, 'lb', out)
    groups = upper.BONE_GROUPS
    off = np.cumsum([0] + [len(rig.bones[g][0]) for g in groups])
    rep = sorted(chosen)
    ab = np.array([[np.nan if chosen[m][0] is None else chosen[m][0], np.nan if chosen[m][1] is None else chosen[m][1]]
                   for m in rep]).reshape(-1, 2)
    if after['part_names'] != tb['part_names']:
        raise upper.UpperRefused('the trunk blend was judged against other bone parts than the table after')
    held_, ref, after_ref = rigid
    rm = sorted(held_)
    thigh = np.array([after['femur'].get((names.index(m), p), np.zeros(len(after['depth'])))
                      for m, p, _, _ in thigh_contact.THIGH]).T.reshape(len(after['depth']), -1)
    return Result(
        st_rest=st['rest'], st_bi=st['bi'], st_bw=st['bw'], st_idx=st['idx'], st_mid=st['mid'], st_tw=st['tw'],
        st_frames=np.array(upper.ST_FRAMES), lb_rest=lb['rest'], lb_bi=lb['bi'], lb_bw=lb['bw'], lb_idx=lb['idx'],
        lb_mid=lb['mid'], lb_frames=np.array(rig.lb_frames), withheld=np.array(out, int),
        withheld_st_rest=wst['rest'], withheld_st_bi=wst['bi'], withheld_st_bw=wst['bw'], withheld_st_idx=wst['idx'],
        withheld_st_mid=wst['mid'], withheld_st_tw=wst['tw'], withheld_lb_rest=wlb['rest'], withheld_lb_bi=wlb['bi'],
        withheld_lb_bw=wlb['bw'], withheld_lb_idx=wlb['idx'], withheld_lb_mid=wlb['mid'],
        bone_groups=np.array(groups),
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
        recast=np.array([before['recast'], after['recast']]), part_names=np.array(after['part_names']),
        after_part=after['part'], blend=tb['ids'], blend_rung=tb['rungs'], blend_depth=tb['depth'],
        blend_part=tb['part'], blend_dv=tb['dv'], blend_dl=tb['dl'], blend_thigh=tb['thigh'], blend_growth=tb['growth'],
        blend_growth0=tb['growth0'], thigh_depth=thigh, rigid=np.array(rm, int),
        rigid_volume=np.array([after_ref.volume[held_[m][0]][m] for m in rm]),
        rigid_squat_volume=np.array([ref.volume[held_[m][0]][m] for m in rm]))


def run(paths, in_dir, out_dir, log=print, workers=1):
    """Reads stroke.npz and armik.npz from ``in_dir``. Writes out/row/upper.json, and upper.npz to ``out_dir`` only
    when every miss after is on the pinned list, every thigh row is what the judge finds, and no muscle's surface
    grows more than with the squat's weights."""
    with np.load(cache(paths, in_dir, 'stroke.npz')) as f:
        zs = {k: f[k] for k in f.files}
    with np.load(cache(paths, in_dir, 'armik.npz')) as f:
        za = {k: f[k] for k in f.files}
    sh = load_shipped(paths)
    names = [m['name'] for m in sh.meta['muscles']]
    start, rig, before, after, chosen, kept, tb, rigid = compute(sh, Context(paths), zs, za, log)
    held_, ref, after_ref = rigid
    report = dict(withheld=list(withheld.MUSCLES), before=summary(before, names), after=summary(after, names),
                  repaired=[dict(muscle=names[m], a=chosen[m][0], b=chosen[m][1], worst_miss=chosen[m][2])
                            for m in sorted(chosen)],
                  kept=[dict(muscle=names[m], least_growth=kept[m][0], squat_weights_growth=kept[m][1])
                        for m in sorted(kept)],
                  growth=[dict(muscle=names[m], squat_weights=float(g0), squat_weights_sample=int(s0),
                               written=float(g), written_sample=int(s))
                          for m, g0, s0, g, s in zip(before['mids'], before['growth'], before['growth_at'],
                                                     after['growth'], after['growth_at'])],
                  recast=dict(before=int(before['recast']), after=int(after['recast'])),
                  blend=[dict(muscle=names[m], rung=RUNG[int(r)]) for m, r in zip(tb['ids'], tb['rungs'])],
                  rigid=[dict(muscle=names[m], set=k, frames=list(fr), rest_volume=after_ref.volume[k][m],
                              squat_volume=ref.volume[k][m]) for m, (k, fr) in sorted(held_.items())])
    found = misses(after, names)
    report['misses'] = [dict(muscle=m, rule=r, worst=w, sample=s) for (m, r), (w, s) in sorted(found.items())]
    bad = beyond(found, upper_misses.MISSES)
    report['beyond_pinned'] = [dict(muscle=m, rule=r, worst=w, sample=s, pinned=p) for m, r, w, s, p in bad]
    thigh = thigh_found(after['femur'], names)
    report['thigh'] = [dict(muscle=m, part=p, samples=list(at), worst=w) for (m, p), (at, w) in sorted(thigh.items())]
    off = thigh_off(thigh, thigh_contact.THIGH)
    report['thigh_off'] = [dict(muscle=m, part=p, listed=a, found=b) for m, p, a, b in off]
    deeper = thigh_deeper(thigh, thigh_contact.THIGH)
    report['thigh_deeper'] = [dict(muscle=m, part=p, listed=a, found=b) for m, p, a, b in deeper]
    up = grown(before, after, names)
    report['grown'] = [dict(muscle=m, written=g, squat_weights=g0) for m, g, g0 in up]
    write_json(out_path(rowpaths.out(paths), REPORT), report)
    r = result(start, rig, before, after, chosen, kept, tb, rigid, names)
    if bad or up or off or deeper:
        np.savez(out_path(rowpaths.out(paths), REFUSED), **{f.name: getattr(r, f.name) for f in fields(r)})
        if up:
            m, g, g0 = up[0]
            raise upper.UpperRefused(
                "a muscle's surface grows more with the weights written than with the squat's: %d muscles, the "
                'first %s (%.2f against %.2f)' % (len(up), m, g, g0))
        if off:
            m, p, a, b = off[0]
            raise upper.UpperRefused(
                'the thigh rows are not what the judge finds: %d rows, the first %s in %s (listed at samples %s, '
                'found at %s)' % (len(off), p, m, a, b))
        if deeper:
            m, p, a, b = deeper[0]
            raise upper.UpperRefused(
                'the thigh sits more than %.1f mm deeper than its row records: %d rows, the first %s in %s (%.2f mm '
                'against %.2f)' % (THIGH_DEEPER_MM, len(deeper), p, m, b, a))
        m, rule, w, s, p = bad[0]
        raise upper.UpperRefused(
            'the upper body misses D11 beyond its pinned list after the repair: %d misses not allowed, the first %s '
            '(%s, %.2f at sample %d; pinned %s)' % (len(bad), m, rule, w, s, 'none' if p is None else '%.2f' % p))
    out = out_path(out_dir, OUTPUTS[0])
    np.savez(out, **{f.name: getattr(r, f.name) for f in fields(r)})
    return {OUTPUTS[0]: out}
