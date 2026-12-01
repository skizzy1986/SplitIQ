"""Renders of the stroke for the eye (#759, spec §7 V11): the body posed from the committed caches at chosen
samples, drawn by the #754 spike's renderer (row/spike/render.py, called and not changed), as PNGs in four views
and as GLBs to turn in any 3D viewer, with the shipped squat at its deepest sample in the same views for scale.

What is drawn is what the web runtime will draw, to the quantisation step: the curve-skinned set through the
runtime port, the dual-quaternion sets through core/dqs.py from their slots, bones and the rigid set by their
frames. The left side is the mirror of the right.

The samples: V11's six; then, if not listed already, the sample at which each curve named by the twist table is
worst; then the samples of the worst upper-body misses that row/upper_misses.py pins, three under each rule. Each
file's entry in renders.json says why its sample is drawn.

Nothing here is pinned: matplotlib's rasteriser is not bit-stable between versions, so renders.json records each
file's sha256 and size for the run that made it and no test compares them.
"""
import json
from pathlib import Path

import numpy as np

from core.dqs import dqs
from row.model import curveskin as cs
from row.model import erg, judge, motion
from row.skinfixture import dense
from row.spike import render
from row.upper_misses import MISSES

SAMPLES = {0: 'catch: all ten held curves at their deepest',
           5: "knee about 108 degrees: every held curve past where the squat's flips or lets go",
           10: 'mid-drive', 14: 'legs flat', 19: 'finish', 34: 'mid-recovery'}
SQUAT_SAMPLE = 40                       # the squat's deepest: the reference
MISSES_SHOWN = 3                        # the worst pinned upper-body misses drawn, under each rule
UNIT = {'depth': 'mm inside bone', 'volume': 'points between volume and length change'}
# name -> (the spike's view it is drawn with, the turn about +y given to the scene first (deg), right half only).
# The spike's 'three' looks from front right; the scene turned -90 degrees puts that camera behind the rower's
# right, and 'side' turned half a turn looks at the right leg from the inside.
VIEWS = dict(side=('side', 0.0, False), three=('three', 0.0, False), back=('three', -90.0, False),
             medial=('side', 180.0, True))
JSON = 'renders.json'


class RendersUnavailable(RuntimeError):
    """matplotlib is not installed (CLI exit 3, one line)."""


def require_matplotlib():
    try:
        import matplotlib  # noqa: F401
    except ImportError:
        raise RendersUnavailable('renders need matplotlib, which the pipeline venv has') from None


def turned(layers, deg):
    """The scene turned about +y."""
    a = np.radians(deg)
    R = np.array([[np.cos(a), 0, -np.sin(a)], [0, 1, 0], [np.sin(a), 0, np.cos(a)]])
    return [(V @ R.T, F, c) for V, F, c in layers]


def axial(sh):
    """The bone groups on the mid-line, drawn once: the shipped ones without the mirror flag. Every other group,
    the arm's included, is a right side and is drawn mirrored too."""
    return {g for g, b in sh.meta['bones'].items() if not b.get('mirror')}


def layers(bones, sets, mid, extra=(), right_only=False):
    """[(V, F, colour)]: ``bones`` group -> (V, F), mirrored unless the group is in ``mid``; ``sets`` name -> (V, F),
    mirrored when the spike mirrors it. ``right_only`` leaves the mirror copies out."""
    out = []
    for g, (V, F) in bones.items():
        out.append((V, F, render.COL['bone']))
        if g not in mid and not right_only:
            out.append((*render.mirrored(V, F), render.COL['bone']))
    for k, (V, F) in sets.items():
        out.append((V, F, render.COL['muscle']))
        if k in render.MIRROR_SETS and not right_only:
            out.append((*render.mirrored(V, F), render.COL['muscle']))
    return out + list(extra)


def frames_at(zm, k):
    """Sample k of the baked motion as matrices: frame name -> 4x4."""
    return {n: cs.compose(zm['frames'][k, j, :3], zm['frames'][k, j, 3:]) for j, n in enumerate(motion.FRAMES)}


def curves_at(sh, zm, k):
    """Sample k's curves [(P, Q, sig)] from the baked arrays, laid out [curve][sample][point]."""
    out, o = [], 0
    ns = zm['frames'].shape[0]
    for ci, c in enumerate(sh.cv):
        n = c['n']
        a = o + k * n
        out.append((zm['cv_pos'][a:a + n], zm['cv_quat'][a:a + n], float(zm['sig'][ci, k])))
        o += ns * n
    return out


def split_bones(zu, F):
    """upper.npz's bone groups (thoraxR, then the arm's) at the frames F: group -> (V, F)."""
    gid, out = zu['bone_gid'], {}
    for i, g in enumerate(str(n) for n in zu['bone_groups']):
        sel = gid == i
        local = np.full(len(gid), -1, np.int64)
        local[sel] = np.arange(sel.sum())
        faces = local[zu['bone_F'][(gid[zu['bone_F']] == i).all(1)]]
        out[g] = (judge.apply(F['thorax' if g == 'thoraxR' else g], zu['bone_V'][sel]), faces)
    return out


def stroke_scene(sh, zm, zu, table, k, right_only=False):
    """The stroke at sample k: every bone group, the four muscle sets and the erg."""
    F = frames_at(zm, k)
    bones = {g: (V, faces) for g, (V, faces, _) in judge.shipped_bones(sh, F).items() if g != 'thoraxR'}
    bones.update(split_bones(zu, F))
    sets = {'cm': (cs.skin_curve_set(curves_at(sh, zm, k), sh.cv, cs.cm_arrays(sh), sh.meta['LQ']),
                   judge.topology(sh, 'cm')[0])}
    for name in ('st', 'lb'):
        names = [str(n) for n in zu[f'{name}_frames']]
        V = dqs(zu[f'{name}_rest'], dense(zu[f'{name}_bi'], zu[f'{name}_bw'], len(names)), [F[n] for n in names])
        sets[name] = (V, zu[f'{name}_idx'])
    sets['sa'] = (judge.apply(F['thorax'], sh.deq('sa', sh.man['sa_meta'])), judge.topology(sh, 'sa')[0])
    seat, handle = F['seat'][:3, 3], F['handle'][:3, 3]
    extra = render.erg_parts(table, dict(handle=(float(handle[0]), float(handle[1])), hip_x=float(seat[0])))
    return layers(bones, sets, axial(sh), extra, right_only)


def squat_scene(sh, i, right_only=False):
    """The shipped squat at sample i, as the runtime poses it."""
    body = judge.squat_body(sh, i)
    return layers({g: (V, faces) for g, (V, faces, _) in body.bones.items()},
                  {k: (V, faces) for k, (V, faces, _) in body.sets.items()}, axial(sh), right_only=right_only)


def why(zm):
    """Each stroke sample to draw -> why it is drawn: V11's six, the twist table's worst, the worst pinned misses."""
    out = {k: [v] for k, v in SAMPLES.items()}
    for ci, (_, _, s, excess) in enumerate(zm['twist']):
        if excess > motion.TWIST_OVER_DEG:
            out.setdefault(int(s), []).append('twist table: curve %d at its worst, %.1f degrees past its largest '
                                              'in the squat' % (ci, excess))
    for rule in UNIT:
        worst = sorted((m for m in MISSES if m[1] == rule), key=lambda m: -m[2])[:MISSES_SHOWN]
        for muscle, _, value, s in worst:
            out.setdefault(int(s), []).append('pinned %s miss: %s, %.2f %s' % (rule, muscle, value, UNIT[rule]))
    return out


def run(sh, zs, zm, zu, out, samples=None, views=None, squat=True, log=print):
    """Write the renders into ``out`` and return renders.json's entries. ``samples``: the stroke samples (default
    those of why()); ``views``: names of VIEWS (default all four). A GLB is written for each of V11's six samples
    drawn (7.6 MB each)."""
    require_matplotlib()
    out = Path(out)
    out.mkdir(parents=True, exist_ok=True)
    value = dict(zip(erg.ERG, zs['erg']))
    table = erg.erg(value['ankle_y'], value['handle_y'])
    views = tuple(VIEWS) if views is None else tuple(views)
    reasons = why(zm)
    samples = tuple(reasons) if samples is None else tuple(samples)
    entries = []

    def record(path, **what):
        entries.append(dict(file=path.name, **what, sha256=render.sha(path), bytes=path.stat().st_size))
        log('wrote', path.name)

    def draw(tag, scene, title, **what):
        for v in views:
            via, deg, right_only = VIEWS[v]
            path = out / f'{tag}_{v}.png'
            render.draw(path, turned(scene(right_only), deg), via, f'{title}; view: {v}')
            record(path, view=v, **what)

    for k in samples:
        u = k / (zm['frames'].shape[0] - 1)
        what = dict(sample=int(k), u=float(u), why=reasons.get(k, []))
        draw('%02d' % k, lambda right_only, k=k: stroke_scene(sh, zm, zu, table, k, right_only),
             'rowing stroke, sample %d of 48 (cycle position %.3f); modelled pose, measured joint curves' % (k, u),
             **what)
        if k in SAMPLES:
            path = out / ('%02d.glb' % k)
            render.glb(path, stroke_scene(sh, zm, zu, table, k))
            record(path, view=None, **what)
    if squat:
        draw('squat%02d' % SQUAT_SAMPLE, lambda right_only: squat_scene(sh, SQUAT_SAMPLE, right_only),
             'the shipped squat at its deepest sample (%d): the reference' % SQUAT_SAMPLE,
             sample=f'squat {SQUAT_SAMPLE}', u=None, why=['the reference: what these muscles look like in the '
                                                         'data the page already shows'])
    (out / JSON).write_text(json.dumps(entries, indent=1) + '\n', encoding='utf-8', newline='\n')
    return entries
