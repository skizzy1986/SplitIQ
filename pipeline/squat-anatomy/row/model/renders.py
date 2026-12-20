"""Renders of the stroke for the eye (#759, spec §7 V11): the body posed from the committed caches at chosen
samples, drawn by the #754 spike's renderer (row/spike/render.py, called and not changed), as PNGs in four views
and as GLBs to turn in any 3D viewer, with the shipped squat at its deepest sample in the same views for scale.
The erg is the machine the solve rows on, from its erg table (spec-759 errata row 23): the bent handle and the two
footrests as the solve placed them, the seat, rail and chain as the spike drew them.

What is drawn is what the web runtime will draw, to the quantisation step: the curve-skinned set through the
runtime port, the dual-quaternion sets through core/dqs.py from their slots, bones and the rigid set by their
frames. The left side is the mirror of the right. The stroke's dual-quaternion sets hold no muscle of the arm or the
shoulder (row/withheld.py, #956), so the stroke is drawn with those bones bare; the squat beside it has them.

The samples: V11's six; then, if not listed already, the sample at which each curve named by the twist table is
worst; then the samples of the worst upper-body misses that row/upper_misses.py pins, three under each rule. Each
file's entry in renders.json says why its sample is drawn. Beside them, the trunk alone at the catch from the front
and from the side (#906): the trunk blend moves three trunk muscles along their own length, so neighbours can now
shift against each other where they meet, and no rule judges muscle against muscle.

Nothing here is pinned: matplotlib's rasteriser is not bit-stable between versions, so renders.json records each
file's sha256 and size for the run that made it and no test compares them.
"""
import json
from pathlib import Path

import numpy as np

from core.dqs import dqs
from row.model import curveskin as cs
from row.model import erg, judge, motion, stroke
from row.model.squatdata import TRUNK
from row.skinfixture import dense
from row.spike import render
from row.upper_misses import MISSES

SAMPLES = {0: 'catch: all ten held curves at their deepest',
           4: "knee about 108 degrees: every held curve past where the squat's flips or lets go",
           8: 'legs flat', 10: 'mid-drive', 19: 'finish', 34: 'mid-recovery'}
SQUAT_SAMPLE = 40                       # the squat's deepest: the reference
MISSES_SHOWN = 3                        # the worst pinned upper-body misses drawn, under each rule
UNIT = {'depth': 'mm inside bone', 'volume': 'points between volume and length change'}
# name -> (the spike's view it is drawn with, the turn about +y given to the scene first (deg), right half only).
# The spike's 'three' looks from front right; the scene turned -90 degrees puts that camera behind the rower's
# right, and 'side' turned half a turn looks at the right leg from the inside.
VIEWS = dict(side=('side', 0.0, False), three=('three', 0.0, False), back=('three', -90.0, False),
             medial=('side', 180.0, True))
TRUNK_SAMPLE = 0                        # the catch, where the trunk bends most
# The trunk views (#906): the scene turned a quarter turn, so that the spike's side camera looks at the front, and as
# it is, from the rower's right
TRUNK_VIEWS = dict(front=('side', 90.0, False), side=('side', 0.0, False))
JSON = 'renders.json'
BOARD_T = 0.015                         # m: the footrests' thickness as drawn, below the sole's plane (drawing only:
                                        # a board seen along its own plane, as from the side, is otherwise a line)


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
    """upper.npz's bone groups (thoraxR, the arm's, then the fingers' and the thumb's, each on the frame of its own
    name) at the frames F: group -> (V, F)."""
    gid, out = zu['bone_gid'], {}
    for i, g in enumerate(str(n) for n in zu['bone_groups']):
        sel = gid == i
        local = np.full(len(gid), -1, np.int64)
        local[sel] = np.arange(sel.sum())
        faces = local[zu['bone_F'][(gid[zu['bone_F']] == i).all(1)]]
        out[g] = (judge.apply(F['thorax' if g == 'thoraxR' else g], zu['bone_V'][sel]), faces)
    return out


def machine(table, setup, sh, handle, seat_x):
    """The erg the solve rows on (spec-759 errata row 23), drawn from the erg table: the seat and the rail as the
    spike drew them; the handle in two straight halves from its centre, each turned by the table's bend with its end
    toward the rower; two footrest boards, BOARD_T thick as drawn, their tops on the plane the solve laid the foot's
    sole on (the squat's floor, y = 0, carried with its static foot: the foot's bones stand above it by the squat's
    own plantar tissue, about 10 mm), centred across the rail at the table's spacing, the table's width across and
    its length along the slope about the foot; the chain from the handle's centre to the flywheel."""
    v = lambda k: table[k]['value']
    parts = [render.box((seat_x, v('seat_top_y') - 0.025, 0), (0.30, 0.05, 0.28)),
             render.box((-0.55, v('seat_top_y') - 0.09, 0), (v('rail_len'), 0.04, 0.07))]
    hx, hy = handle
    b = np.radians(v('handle_bend'))
    for turn in (-b, np.pi + b):                          # the right half, then the left
        V, F = render.cylinder_z(0.0, 0.0, v('handle_r'), 0.0, v('handle_len') / 2 / np.cos(b))
        R = np.array([[np.cos(turn), 0, np.sin(turn)], [0, 1, 0], [-np.sin(turn), 0, np.cos(turn)]])
        parts.append((V @ R.T + [hx, hy, 0.0], F))
    H = setup.foot['calcn'] @ np.linalg.inv(sh.static['calcn_r'])
    n = H[:3, :3] @ [0.0, 1.0, 0.0]                      # the floor's normal, carried
    d = np.cross([0.0, 0.0, 1.0], n)                      # along the board's slope
    foot = stroke.foot_bones(sh, H)
    o = H[:3, 3]                                          # the squat's floor (y = 0) origin, carried onto the board
    s = (foot - o) @ d
    mid = 0.5 * (s.min() + s.max())
    for side in (1.0, -1.0):
        c = o + mid * d + [0.0, 0.0, side * v('footrest_spacing') / 2 - o[2]]
        P = np.array([c + a * d + w * np.array([0.0, 0.0, 1.0]) for a in (-v('footrest_len') / 2, v('footrest_len') / 2)
                      for w in (-v('footrest_width') / 2, v('footrest_width') / 2)])
        parts.append((np.vstack([P, P - BOARD_T * n]), render.box(np.zeros(3), np.ones(3))[1]))    # its top the sole's
    fly = v('ankle_x') + v('flywheel_dx')
    parts.append((np.array([[hx, hy - 0.003, 0], [fly, hy - 0.003, 0], [fly, hy + 0.003, 0], [hx, hy + 0.003, 0]]),
                  np.array([[0, 1, 2], [0, 2, 3]])))
    return [(V, F2, render.COL['erg']) for V, F in parts for F2 in (F, F[:, ::-1])]          # two-sided


def stroke_scene(sh, zm, zu, table, setup, k, right_only=False):
    """The stroke at sample k: every bone group, the four muscle sets and the erg (``setup``: the stroke's,
    row.model.stroke.setup, where the solve placed the footrests)."""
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
    extra = machine(table, setup, sh, (float(handle[0]), float(handle[1])), float(seat[0]))
    return layers(bones, sets, axial(sh), extra, right_only)


def trunk_scene(sh, zm, zu, k, right_only=False):
    """The trunk at sample k: the bone groups on the trunk's frames (thoraxR as upper.npz splits it) and the lb set,
    which holds the trunk muscles."""
    F = frames_at(zm, k)
    bones = {g: (V, faces) for g, (V, faces, _) in judge.shipped_bones(sh, F).items()
             if g != 'thoraxR' and sh.meta['bones'][g]['frame'].lstrip('@') in TRUNK}
    bones['thoraxR'] = split_bones(zu, F)['thoraxR']
    names = [str(n) for n in zu['lb_frames']]
    V = dqs(zu['lb_rest'], dense(zu['lb_bi'], zu['lb_bw'], len(names)), [F[n] for n in names])
    return layers(bones, {'lb': (V, zu['lb_idx'])}, axial(sh), right_only=right_only)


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


def run(sh, ctx, zs, zm, zu, out, samples=None, views=None, squat=True, trunk=True, log=print):
    """Write the renders into ``out`` and return renders.json's entries. ``ctx``: the squat's Context, for the
    stroke's setup (where the footrests are); ``samples``: the stroke samples (default those of why()); ``views``:
    names of VIEWS (default all four); ``trunk``: the trunk at TRUNK_SAMPLE in TRUNK_VIEWS too. A GLB is written for
    each of V11's six samples drawn (7.6 MB each)."""
    require_matplotlib()
    out = Path(out)
    out.mkdir(parents=True, exist_ok=True)
    value = dict(zip(erg.ERG, zs['erg']))
    table = erg.erg(value['ankle_y'], value['handle_y'])
    setup = stroke.setup(sh, ctx, table, zs['girdle'])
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
        draw('%02d' % k, lambda right_only, k=k: stroke_scene(sh, zm, zu, table, setup, k, right_only),
             'rowing stroke, sample %d of 48 (cycle position %.3f)\nmodelled pose: coaching sequence, shaped from '
             'measured curves, elite ends (Rios 2024)' % (k, u),
             **what)
        if k in SAMPLES:
            path = out / ('%02d.glb' % k)
            render.glb(path, stroke_scene(sh, zm, zu, table, setup, k))
            record(path, view=None, **what)
    if trunk:
        u = TRUNK_SAMPLE / (zm['frames'].shape[0] - 1)
        for v, (via, deg, right_only) in TRUNK_VIEWS.items():
            path = out / f'trunk{TRUNK_SAMPLE:02d}_{v}.png'
            render.draw(path, turned(trunk_scene(sh, zm, zu, TRUNK_SAMPLE, right_only), deg), via,
                        'the trunk at sample %d of 48, the catch: the bones on its frames and the lb muscles; view: %s'
                        % (TRUNK_SAMPLE, v))
            record(path, view=v, sample=TRUNK_SAMPLE, u=float(u),
                   why=['the trunk blend (#906): the seams between the trunk muscles, which no rule judges'])
    if squat:
        draw('squat%02d' % SQUAT_SAMPLE, lambda right_only: squat_scene(sh, SQUAT_SAMPLE, right_only),
             'the shipped squat at its deepest sample (%d): the reference' % SQUAT_SAMPLE,
             sample=f'squat {SQUAT_SAMPLE}', u=None, why=['the reference: what these muscles look like in the '
                                                         'data the page already shows'])
    (out / JSON).write_text(json.dumps(entries, indent=1) + '\n', encoding='utf-8', newline='\n')
    return entries
