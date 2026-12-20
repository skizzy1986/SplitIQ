"""python -m row build: the rowing stroke's data files (spec-759 §2.12), ``anatomy-body.bin``, ``row-motion.bin`` and
``row-manifest.json``, written by core.datafile.write, with LICENSE.md beside them.

A packing step only (D6). It reads the committed caches and the shipped squat, and every float that reaches the
files comes from them through copy, cast, add, subtract, multiply, divide, round, min and max: no libm, no BLAS, no
solver. So the files are the same bytes on any CPU, and row/golden.py pins them. Every self-check runs before any
file is written (exit 6, one line), and the writer writes the manifest last.

What the files hold is labelled for what it is: the pose is a modelled pose, the coaching sequence shaped from
measured curves with elite ends; the kinetics and the activation are modelled estimates, never EMG.

The files hold no vertex of the arm's and the shoulder's 46 muscles (row/withheld.py, #956): upper.npz's two blended
sets come without them, and a self-check holds the muscles with no vertex to exactly that list. Each keeps its entry
in meta.muscles, because a vertex names its muscle by its place there. Another self-check is on the blend itself: no
pair of frames that a written vertex blends may change the side the runtime takes it on at any step of the cycle, or
stand more than 170 degrees from rest (skinfixture.blend_sides).
"""
import hashlib
import json
import re

import numpy as np

from core import datafile
from core.repack import gz, pack_entries, quant
from row import inputs, licence, references, targets, withheld
from row.model import engstrom, erg, judge, stroke
from row.model import motion as motion_model
from row.model.squatdata import load_shipped
from row.skinfixture import (APART_MAX_DEG, MIN_PIVOT_DOT, NEAR_OPPOSITE_W, SkinFixtureError, apart_deg, blend_sides,
                             dense, min_pivot_dot, where)
from row.stages._io import cache
from squat.cli import GOLDEN_RAW_SHA256
from squat.model.kinetics import BW

MANIFEST_NAME = 'row-manifest.json'
BIN_NAMES = {'body': 'anatomy-body.bin', 'motion': 'row-motion.bin'}
BODY_GZIP_CAP = 2_300_000           # bytes: #759 AC3, spec-759 D13
# the squat's bone groups the stroke carries as they are shipped; thoraxR and the arm come from upper.npz
LEG_GROUPS = ('femur_r', 'tibia_r', 'patella_r', 'talus_r', 'calcn_r', 'toes_r', 'pelvisR', 'pelvis', 'L1', 'L2',
              'L3', 'L4', 'L5', 'thorax')
CM = ('c1', 'c2', 'w', 'mid', 'tw', 's1', 's2', 'l1', 'l2', 'idx')
SA = ('pos', 'idx', 'mid', 'tw')
CV_STEP = 5e-5                      # m: the squat's curve points, int16 about motion.CENTRE
QUAT_SCALE = 32767
SIG_DP = 4
EVENT_ID = re.compile(r'[a-z][A-Za-z0-9]*')
UNIT_TOL = 1e-6                     # a stored frame quaternion's norm, float32
LABEL = ('modelled pose: the coaching sequence shaped from measured curves (Engstrom et al. 2023, 22 spm group '
         'mean, n = 11), with elite ends (Rios 2024)')
GENERATOR = 'python -m row build (pipeline/squat-anatomy/row/build.py, #759)'


class BuildRefused(ValueError):
    """A self-check failed; nothing is written (CLI exit 6, one line)."""


def load_caches(paths, in_dir):
    """The committed caches the build reads: the three npz as arrays, tables.json parsed, pathmodel.json's bytes."""
    z = {}
    for name in ('stroke.npz', 'motion.npz', 'upper.npz'):
        with np.load(cache(paths, in_dir, name)) as f:
            z[name] = {k: f[k] for k in f.files}
    z['tables.json'] = json.loads(cache(paths, in_dir, 'tables.json').read_text(encoding='utf-8'))
    z['pathmodel.json'] = cache(paths, in_dir, 'pathmodel.json').read_bytes()
    return z


def _narrow(a, dtype, what):
    """``a`` cast to ``dtype``, refused if a value does not fit."""
    info = np.iinfo(dtype)
    if a.size and (a.min() < info.min or a.max() > info.max):
        raise BuildRefused(f'{what}: values {a.min()} to {a.max()} do not fit {np.dtype(dtype).str}')
    return a.astype(dtype)


def skeleton_height(sh):
    """The squat's bones standing (its sample 0): the highest point less the lowest, to the millimetre. Only the
    second row of each frame is used, element by element (D6: no matrix product)."""
    F = judge.squat_frames(sh, 0)
    ys = []
    for g, bm in sh.meta['bones'].items():
        V = sh.arr[f'bone_{g}_pos'].astype(float) * bm['s'] + np.array(bm['c'])
        M = F[bm['frame'].lstrip('@')]
        ys.append(V[:, 0] * M[1, 0] + V[:, 1] * M[1, 1] + V[:, 2] * M[1, 2] + M[1, 3])
    y = np.concatenate(ys)
    return round(float(y.max() - y.min()), 3)


def _target(t):
    """A Gate 1 record as meta.stroke.targets takes it: a band stated as value ± tol is written as its low and
    high beside the value."""
    out = {'id': t['id']}
    low, high = targets.band(t) if 'tol' in t else (t.get('low'), t.get('high'))
    out.update({k: v for k, v in (('low', low), ('high', high)) if v is not None})
    out.update({k: t[k] for k in ('value', 'sd') if k in t})
    out.update(unit=t['unit'], type=t['type'], refs=list(t['refs']), convention=t['convention'])
    return out


def stroke_meta(tables, table):
    """meta.stroke (§2.13) from tables.json, the Gate 1 table, row/references.py and the erg table ``table``."""
    events = dict(tables['events'])
    measured = tables['timing']['measured']
    knee = next(t for t in targets.TARGETS if t['id'] == 'kneeCatch')
    at32 = next(e for e in knee['shown'] if e.get('at') == '32 spm')
    force = tables['force']
    shape = dict(trial=engstrom.TRIAL.removesuffix('.c3d'), spm=measured[0]['spm'], n=measured[0]['n'],
                 driveIntervals=stroke.DRIVE, recoveryIntervals=stroke.RECOVERY, ref='engstrom2023', label=LABEL,
                 note=f'one shape at every rate; the model\'s catch knee is Rios\'s {stroke.KNEE_CATCH_DEG}° (20 spm, '
                      f'rios2024) at every rate; the measured group reads {at32["value"]} ± {at32["sd"]}° at 32 spm '
                      f'({at32["ref"]})')
    out = dict(
        version=1, start='catch', events=events, eventRules={e: stroke.RULES[e] for e in events},
        rates=tables['rates'], timing=tables['timing'], shape=shape,
        labels=dict(angles=LABEL, trunkLine='modelled, against one subject\'s measured line at the catch',
                    handleHeight='inferred', pose='modelled', kinetics='modelled', activation='modelled'),
        force=dict(form=force['form'], a=force['a'], b=force['b'], peakAt=force['peakAt'],
                   meanOverPeak=force['meanOverPeak'], over=force['over'], peakN=force['peakN'],
                   refs=sorted(set(force['refs'].values()))),
        targets=[_target(t) for t in targets.TARGETS])
    used = {*out['force']['refs'], out['timing']['ref'], shape['ref'], 'rios2024', at32['ref'],
            *(k for t in out['targets'] for k in t['refs']), *(e['ref'] for e in table.values())}
    out['refs'] = {k: {f: references.resolve(k)[f] for f in ('citation', 'locator', 'read')} for k in sorted(used)}
    return out


def assemble(sh, z):
    """(manifest, arrays) for core.datafile.write, from the shipped squat ``sh`` and the caches ``z``."""
    zs, zm, zu, tables = z['stroke.npz'], z['motion.npz'], z['upper.npz'], z['tables.json']
    arrays, entries, bones, sets = {}, {}, {}, {}

    def put(name, a, b='body'):
        a = np.ascontiguousarray(a)
        arrays[name] = a
        entries[name] = {'o': 0, 'n': int(a.size), 't': a.dtype.str, 'shape': list(a.shape), 'b': b}

    for g in LEG_GROUPS:
        bm = sh.meta['bones'][g]
        put(f'bone_{g}_pos', sh.arr[f'bone_{g}_pos'])
        put(f'bone_{g}_idx', sh.arr[f'bone_{g}_idx'])
        bones[g] = dict(frame=bm['frame'].lstrip('@'), c=bm['c'], s=bm['s'], nv=bm['nv'], mirror=bm['mirror'])
    gid, faces = zu['bone_gid'], zu['bone_F']
    owner = gid[faces]
    if not (owner == owner[:, :1]).all():
        raise BuildRefused('upper.npz: a bone triangle joins two groups')
    for i, g in enumerate(str(n) for n in zu['bone_groups']):
        sel = gid == i
        local = np.cumsum(sel) - 1
        pos, c, s = quant(zu['bone_V'][sel])
        put(f'bone_{g}_pos', pos)
        put(f'bone_{g}_idx', _narrow(local[faces[owner[:, 0] == i]].reshape(-1), '<u2', f'bone_{g}_idx'))
        bones[g] = dict(frame='thorax' if g == 'thoraxR' else g, c=c, s=s, nv=int(sel.sum()), mirror=True)

    for k in CM:
        put(f'cm_{k}', sh.arr[f'cm_{k}'])
    sets['cm'] = dict(deform='curve', layer='muscles', mirror=True, nv=sh.meta['cm_nv'])
    for name in ('st', 'lb'):
        pos, c, s = quant(zu[f'{name}_rest'])
        put(f'{name}_pos', pos)
        put(f'{name}_bi', zu[f'{name}_bi'])
        put(f'{name}_bw', zu[f'{name}_bw'])
        put(f'{name}_idx', _narrow(zu[f'{name}_idx'].reshape(-1), '<u2', f'{name}_idx'))
        put(f'{name}_mid', _narrow(zu[f'{name}_mid'], '|u1', f'{name}_mid'))
        if name == 'st':
            put('st_tw', zu['st_tw'])
        sets[name] = dict(deform='dqs', layer='muscles', mirror=True, nv=len(pos),
                          frames=[str(f) for f in zu[f'{name}_frames']], c=c, s=s)
    for k in SA:
        put(f'sa_{k}', sh.arr[f'sa_{k}'])
    sa = sh.man['sa_meta']
    sets['sa'] = dict(deform='rigid', layer='muscles', mirror=False, nv=sa['nv'], frame='thorax', c=sa['c'], s=sa['s'])
    sets = {name: sets[name] for name in ('cm', 'lb', 'st', 'sa')}

    put('frames', zm['frames'].astype('<f4'), 'motion')
    put('cv_pos', _narrow(np.round((zm['cv_pos'] - motion_model.CENTRE) / CV_STEP).reshape(-1), '<i2',
                          'cv_pos, the curve range'), 'motion')
    put('cv_quat', _narrow(np.round(zm['cv_quat'] * QUAT_SCALE).reshape(-1), '<i2', 'cv_quat'), 'motion')

    value = dict(zip(erg.ERG, zs['erg']))
    table = {**erg.check(erg.erg(float(value['ankle_y']), float(value['handle_y']))), **erg.check(dict(erg.CHAIN))}
    muscles = []
    for i, m in enumerate(sh.meta['muscles']):
        act = tables['act'][str(i)]
        rec = dict(name=m['name'], tendon=m['tendon'], act=None if act is None else [act])
        if str(i) in tables['len']:
            rec['len'] = tables['len'][str(i)]
        muscles.append(rec)
    meta = dict(
        timeline='cycle', S=[i / (stroke.NS - 1) for i in range(stroke.NS)], frames=list(motion_model.FRAMES),
        bones=bones, muscles=muscles, sets=sets,
        curves=[dict(n=c['n'], K=c['K'], nseg=c['nseg'], sig=[round(float(x), SIG_DP) for x in zm['sig'][ci]])
                for ci, c in enumerate(sh.cv)],
        LQ=sh.meta['LQ'], readout=tables['readout'], stroke=stroke_meta(tables, table),
        erg={k: {f: e[f] for f in ('value', 'unit', 'status', 'ref')} for k, e in table.items()},
        body=dict(skeletonHeight=skeleton_height(sh), mass=BW, basis='modelled'),
        source=dict(generator=GENERATOR, pathModelSha256=hashlib.sha256(z['pathmodel.json']).hexdigest(),
                    squatRawSha256=GOLDEN_RAW_SHA256, engstromCommit=inputs.ENGSTROM_COMMIT,
                    hold=dict(front=zm['hold_front'].tolist(), keep=zm['hold_keep'].tolist())))
    return {**entries, 'meta': meta}, arrays


def _closes(a, what):
    if not np.array_equal(a[-1], a[0]):
        raise BuildRefused(f'{what} does not close: its last sample is not its first')


def _left_out(manifest, arrays):
    """#956: the muscles with no vertex in any set are row/withheld.py's, and no others."""
    meta = manifest['meta']
    names = [m['name'] for m in meta['muscles']]
    count = {}
    for name, spec in meta['sets'].items():
        if spec['layer'] == 'muscles':
            for m, n in zip(*np.unique(arrays[f'{name}_mid'], return_counts=True)):
                count[int(m)] = count.get(int(m), 0) + int(n)
    out = withheld.ids(names)
    for m in out:
        if m in count:
            raise BuildRefused(f'{names[m]} is written ({count[m]} vertices), and row/withheld.py leaves it out')
    for m in range(len(names)):
        if m not in count and m not in out:
            raise BuildRefused(f'{names[m]} has no vertex in any set, and row/withheld.py does not leave it out')


def _blend(manifest, arrays, name):
    """#956: no pair of frames that a vertex of the set blends changes the side the runtime takes it on, at any step
    of the cycle, or stands more than APART_MAX_DEG from rest (skinfixture.blend_sides)."""
    for b in blend_sides(manifest, arrays, name):
        pair = f'set {name}: {b["influence"]} and its pivot {b["pivot"]}'
        n = f'vertices that blend them: {len(b["vertices"])}'
        if b['steps']:
            k = b['steps'][0]
            raise BuildRefused(f'{pair} pass half a turn apart between samples {k} and {k + 1}, where the blend '
                               f'changes side ({n})')
        if b['dot'] < NEAR_OPPOSITE_W:
            raise BuildRefused(f'{pair} stand {apart_deg(b["dot"]):.1f} degrees apart {where(b["at"])}, over '
                               f'{APART_MAX_DEG:g} ({n})')
        if b['coarse']:
            k = b['coarse'][0]
            raise BuildRefused(f'{pair} turn too far between samples {k} and {k + 1} to show that the blend keeps '
                               f'its side ({n})')


def check(manifest, arrays):
    """§2.12's self-checks on what would be written, the #757 contract's list the web does not check, and #956's two
    (the muscles left out, the blend's side); the first miss raises BuildRefused."""
    meta = manifest['meta']
    ns = len(meta['S'])
    fr = arrays['frames']
    _closes(fr, 'frames')
    norm = np.sqrt((fr[..., 3:].astype(float) ** 2).sum(-1))
    if np.abs(norm - 1).max() > UNIT_TOL:
        raise BuildRefused(f'a frame quaternion is not unit (|q| off by {np.abs(norm - 1).max():.3g})')
    o = 0
    for ci, c in enumerate(meta['curves']):
        n = c['n']
        _closes(arrays['cv_pos'][o * 3:(o + ns * n) * 3].reshape(ns, n, 3), f'curve {ci}\'s points')
        _closes(arrays['cv_quat'][o * 4:(o + ns * n) * 4].reshape(ns, n, 4), f'curve {ci}\'s orientations')
        _closes(np.array(c['sig']), f'curve {ci}\'s sig')
        o += ns * n
    if o * 3 != arrays['cv_pos'].size or o * 4 != arrays['cv_quat'].size:
        raise BuildRefused('meta.curves does not cover cv_pos and cv_quat')
    positions = [k / (ns - 1) for k in range(ns)] + [(k + 0.5) / (ns - 1) for k in range(ns - 1)]
    low = min_pivot_dot(manifest, arrays, positions)
    if not low > MIN_PIVOT_DOT:
        raise BuildRefused(f'a pivot and an influence are 180 degrees apart (|dot| {low:.3g})')
    _left_out(manifest, arrays)
    for name, spec in meta['sets'].items():
        if spec['deform'] == 'dqs':
            try:
                dense(arrays[f'{name}_bi'], arrays[f'{name}_bw'], len(spec['frames']))
            except SkinFixtureError as e:
                raise BuildRefused(f'set {name}: {e}') from None
            _blend(manifest, arrays, name)
    bad = [e for e in meta['stroke']['events'] if not EVENT_ID.fullmatch(e)]
    if bad:
        raise BuildRefused(f'event ids {bad} do not match {EVENT_ID.pattern}')
    for m in meta['muscles']:
        if m['act'] is not None:
            a = m['act'][0]
            if len(a) != ns or not all(type(v) is int and 0 <= v <= 255 for v in a):
                raise BuildRefused(f'{m["name"]}: act is not {ns} integers in 0 to 255')
            _closes(a, f'{m["name"]}\'s act')
        if 'len' in m:
            _closes(m['len'], f'{m["name"]}\'s len')
    ro = meta['readout']
    if len(ro) != ns or ro[-1]['u'] != 1.0 or {**ro[-1], 'u': ro[0]['u']} != ro[0]:
        raise BuildRefused('the readout does not close: its last sample is not its first but u')


def body_gzip(manifest, arrays):
    """The body pack's gzip bytes, packed as the writer packs it."""
    keys = [k for k, e in manifest.items() if isinstance(e, dict) and e.get('b') == 'body']
    return len(gz(pack_entries([(k, manifest[k]) for k in keys], arrays)[1]))


def build(paths, in_dir, out_dir):
    """Check, then write the three files and LICENSE.md into ``out_dir``. Returns (core.datafile.WriteResult, the
    LICENSE.md path, the body pack's gzip bytes)."""
    manifest, arrays = assemble(load_shipped(paths), load_caches(paths, in_dir))
    check(manifest, arrays)
    size = body_gzip(manifest, arrays)
    if size > BODY_GZIP_CAP:
        raise BuildRefused(f'the body pack is {size} bytes gzip, over the cap of {BODY_GZIP_CAP}')
    res = datafile.write(manifest, arrays, out_dir, MANIFEST_NAME, BIN_NAMES)
    return res, licence.write(out_dir), size
