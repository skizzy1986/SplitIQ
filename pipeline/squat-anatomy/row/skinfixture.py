"""The skinning fixture the web runtime is tested against: a small seeded cycle dataset written by core.datafile,
and the positions the runtime must pose from it (web/src/anatomy/utils/__tests__/fixtures/cycle/, #757).

Two things are pinned from both sides. pytest regenerates the files and compares them with the committed ones;
Vitest poses the committed files with the web's own code and compares with ``cycle-expected.json`` to 1e-5 m. The
expected positions come from the validated port of the runtime (row/model/curveskin.py) for frames, rigid, blend
and curve sets, and from core/dqs.py for dual-quaternion sets, in float64 from the stored bytes.

A dual-quaternion set stores four influence slots per vertex (``pack_slots``): indices into the set's frame list
and uint8 weights that sum to 255, largest first, ties to the lower frame index, so slot 0 is the pivot
core/dqs.py picks with argmax. Every influence frame maps the set's rest space straight to the scene; nothing is
applied afterwards.

The stored inputs use seeded uniform draws, elementwise arithmetic and sqrt only (no libm trig, no BLAS sums), so
the manifest and the raw bins are the same bytes on every machine. This lives in row/ because the runtime port
does, and core/ never imports row/.

The rowing cut (#759, spec-759 §2.15, D7) is the same proof on the real stroke: ``write_row_fixture`` cuts about 300
vertices out of the files python -m row build writes, with their real weights, rest positions, frames and curves,
and writes them with the positions they pose to beside the synthetic fixture (``row-cut-*``,
``row-skinning-fixture.json``).
"""
import hashlib
import json
from pathlib import Path
from types import SimpleNamespace

import numpy as np

from core import datafile
from core.dqs import dqs
from row.model import curveskin as cs

SEED = 757
SLOTS = 4
POSITIONS = (0, 0.125, 0.3, 0.5, 0.8125, 1)
TOLERANCE_M = 1e-5
DECIMALS = 9
MIN_PIVOT_DOT = 1e-6
LIVE_TIE_MIN_M = 1e-3
MANIFEST_NAME = 'cycle-manifest.json'
BIN_NAMES = {'body': 'cycle-body.bin', 'motion': 'cycle-motion.bin'}
EXPECTED_NAME = 'cycle-expected.json'
FRAMES = ('root', 'trunk', 'chest', 'arm_r', 'arm_l', 'fore_r', 'flip', 'ta', 'tb', 'tc')
NS = 5
CENTRE = [0, 0.8, 0]
POS_SCALE = 2.5e-5
CURVE_SPAN = 4000           # curveSkin.js: 4000 per spline span
LQ = 0.00002
# cos of half of 170 degrees, to seven places: two frames this far apart are near the 180 degrees where the sign
# rule has nothing to go on, and well clear of it
NEAR_OPPOSITE_W = 0.0871557
# (label, {frame: weight out of 255}): the first vertices of ``sk``
SK_CASES = (
    ('identity_root', {'root': 255}),
    ('single_trunk', {'trunk': 255}),
    ('single_chest', {'chest': 255}),
    ('single_arm_r', {'arm_r': 255}),
    ('single_fore_r', {'fore_r': 255}),
    ('single_flip', {'flip': 255}),
    ('single_ta', {'ta': 255}),
    ('single_tb', {'tb': 255}),
    ('single_tc', {'tc': 255}),
    ('two_influences', {'trunk': 170, 'chest': 85}),
    ('two_with_root', {'root': 128, 'chest': 127}),
    ('three_influences', {'trunk': 128, 'chest': 85, 'arm_r': 42}),
    ('four_influences', {'chest': 100, 'arm_r': 80, 'fore_r': 50, 'trunk': 25}),
    ('smallest_weight', {'chest': 254, 'arm_r': 1}),
    ('tie_102_102_51', {'chest': 102, 'arm_r': 102, 'trunk': 51}),
    ('tie_64_64_64_63', {'trunk': 64, 'chest': 64, 'arm_r': 64, 'fore_r': 63}),
    ('tie_85_85_85_chain', {'root': 85, 'trunk': 85, 'chest': 85}),
    ('live_tie_85_85_85', {'ta': 85, 'tb': 85, 'tc': 85}),
    ('live_tie_with_root', {'ta': 64, 'tb': 64, 'tc': 64, 'root': 63}),
    ('flip_secondary', {'trunk': 153, 'flip': 102}),
    ('flip_pivot', {'flip': 153, 'trunk': 102}),
    ('flip_tie', {'chest': 100, 'flip': 100, 'trunk': 55}),
    ('near_opposite_arm_pivot', {'arm_r': 128, 'fore_r': 127}),
    ('near_opposite_fore_pivot', {'fore_r': 128, 'arm_r': 127}),
)
LIVE_TIE = 'live_tie_85_85_85'
# in ``sh``: vertex i rides arm_r alone, vertex j is its mirror image on arm_l alone
MIRROR_SET = 'sh'
MIRROR_PAIRS = ((0, 1), (2, 3))


class SkinFixtureError(ValueError):
    """Slots that break the storage rule, or a fixture that would not prove what it is for."""


def pack_slots(W):
    """Dense weights (N, K) to four slots per vertex: ``bi`` (N, 4) uint8 frame indices and ``bw`` (N, 4) uint8
    weights summing to 255. Keeps the four largest (ties keep frame order), renormalises, quantises by largest
    remainder, orders by weight then frame index. An unused slot has weight 0 and repeats slot 0's index."""
    W = np.asarray(W, float)
    if W.ndim != 2 or not 1 <= W.shape[1] <= 256:
        raise SkinFixtureError(f'weights must be (N, K) with 1 <= K <= 256, got {W.shape}')
    bi = np.zeros((len(W), SLOTS), np.uint8)
    bw = np.zeros((len(W), SLOTS), np.uint8)
    for r, row in enumerate(W):
        keep = [int(k) for k in np.argsort(-row, kind='stable')[:SLOTS] if row[k] > 0]
        if not keep:
            raise SkinFixtureError(f'vertex {r} has no positive weight')
        total = 0.0
        for k in keep:
            total += float(row[k])
        scaled = [float(row[k]) / total * 255 for k in keep]
        units = [int(np.floor(q)) for q in scaled]
        by_remainder = sorted(range(len(keep)), key=lambda j: (-(scaled[j] - units[j]), keep[j]))
        for j in by_remainder[:255 - sum(units)]:
            units[j] += 1
        slots = sorted(((u, k) for u, k in zip(units, keep) if u > 0), key=lambda s: (-s[0], s[1]))
        bi[r] = slots[0][1]
        for j, (u, k) in enumerate(slots):
            bi[r, j], bw[r, j] = k, u
    return bi, bw


def dense(bi, bw, k):
    """Slots back to dense float64 weights (N, k) of bw/255, refusing slots that break the storage rule: a frame
    named twice by one vertex, or a slot 0 that is not the pivot argmax picks."""
    bi = np.asarray(bi).reshape(-1, SLOTS)
    bw = np.asarray(bw).reshape(-1, SLOTS)
    W = np.zeros((len(bi), k))
    for r in range(len(bi)):
        used = [int(bi[r, j]) for j in range(SLOTS) if bw[r, j] > 0]
        if len(set(used)) != len(used):
            raise SkinFixtureError(f'vertex {r} names a frame twice: {used}')
        for j in range(SLOTS):
            if bw[r, j] > 0:
                W[r, bi[r, j]] = bw[r, j] / 255
        if int(np.argmax(W[r])) != int(bi[r, 0]):
            raise SkinFixtureError(f'vertex {r}: slot 0 is frame {int(bi[r, 0])}, argmax is {int(np.argmax(W[r]))}')
    return W


def _rest(arrays, name, spec):
    return np.asarray(arrays[f'{name}_pos'], np.float64).reshape(-1, 3) * spec['s'] + np.array(spec['c'], float)


def _frames(manifest, arrays):
    meta = manifest['meta']
    return np.asarray(arrays['frames'], np.float64).reshape(len(meta['S']), len(meta['frames']), 7)


def _curve_view(manifest, arrays):
    """What curveskin.curves_at reads from the shipped squat data, for this manifest's curve arrays."""
    meta = manifest['meta']
    offs, o = [], 0
    for c in meta['curves']:
        offs.append(o)
        o += len(meta['S']) * c['n']
    arr = {k: np.asarray(arrays[k]).reshape(-1) for k in ('cv_pos', 'cv_quat')}
    return SimpleNamespace(arr=arr, cv=meta['curves'], offs=offs)


def _pose_set(manifest, arrays, name, spec, F, at):
    meta = manifest['meta']
    slot = meta['frames'].index
    deform = spec['deform']
    if deform == 'curve':
        cm = {k: np.asarray(arrays[f'{name}_{k}']) for k in ('c1', 'c2', 'w', 's1', 's2')}
        cm.update({k: np.asarray(arrays[f'{name}_{k}']).reshape(-1, 3) for k in ('l1', 'l2')})
        return cs.skin_curve_set(cs.curves_at(_curve_view(manifest, arrays), *at), meta['curves'], cm, meta['LQ'])
    rest = _rest(arrays, name, spec)
    if deform == 'rigid':
        frame = spec['frame']
        M = np.array(meta['static'][frame[1:]], float) if frame.startswith('@') else F[slot(frame)]
        return rest @ M[:3, :3].T + M[:3, 3]
    mats = F[[slot(f) for f in spec['frames']]]
    if deform == 'blend2':
        return cs.blend_trunk(rest, np.asarray(arrays[f'{name}_i0']), np.asarray(arrays[f'{name}_w']), mats)
    if deform == 'dqs':
        return dqs(rest, dense(arrays[f'{name}_bi'], arrays[f'{name}_bw'], len(mats)), list(mats))
    raise SkinFixtureError(f'set {name}: unknown deform {deform}')


def _rounded(a):
    return (np.round(np.asarray(a, float), DECIMALS) + 0.0).tolist()    # + 0.0 turns -0.0 into 0.0


def expected(manifest, arrays, positions):
    """For every declared set and each position, the posed vertices; and every frame's matrix (16 column-major
    elements). Positions index the lists: nothing is keyed by a float. Values are rounded to 1e-9 m."""
    meta = manifest['meta']
    fr = _frames(manifest, arrays)
    sets = {name: {'deform': spec['deform'], 'expected': []} for name, spec in meta['sets'].items()}
    frames = []
    for x in positions:
        at = cs.depth_index(x, len(meta['S']))
        F = cs.frame_at(fr, *at)
        frames.append({name: _rounded(F[j].T.reshape(-1)) for j, name in enumerate(meta['frames'])})
        for name, spec in meta['sets'].items():
            sets[name]['expected'].append(_rounded(_pose_set(manifest, arrays, name, spec, F, at)))
    return {'sets': sets, 'frames': frames}


def min_pivot_dot(manifest, arrays, positions):
    """The smallest |pivot . influence| over every dual-quaternion vertex, non-zero slot and position. Near zero the
    two frames are 180 degrees apart and the sign rule is rounding noise on both sides, which is out of contract."""
    meta = manifest['meta']
    fr = _frames(manifest, arrays)
    low = 1.0
    for x in positions:
        i0, i1, t = cs.depth_index(x, len(meta['S']))
        q = np.stack([cs.slerp_r128(fr[i0, j, 3:], fr[i1, j, 3:], t) for j in range(fr.shape[1])])
        for name, spec in meta['sets'].items():
            if spec['deform'] != 'dqs':
                continue
            slots = np.array([meta['frames'].index(f) for f in spec['frames']])
            bi = np.asarray(arrays[f'{name}_bi']).reshape(-1, SLOTS)
            bw = np.asarray(arrays[f'{name}_bw']).reshape(-1, SLOTS)
            dots = np.abs(np.einsum('nk,nsk->ns', q[slots[bi[:, 0]]], q[slots[bi]]))
            low = min(low, float(dots[bw > 0].min()))
    return low


# The furthest apart a pivot and an influence may stand in written data (#956): NEAR_OPPOSITE_W's 170 degrees, the
# runtime's nearest tested case to the 180 at which the sign rule has nothing to go on. A design number, tied to
# that case.
APART_MAX_DEG = 170.0


def apart_deg(dot):
    """The angle between two frames from the |dot| of their quaternions, degrees: 0 when they stand as at rest."""
    return float(np.degrees(2 * np.arccos(min(1.0, abs(dot)))))


def where(at):
    """blend_sides' ``at`` as text: a sample, or the half-way point of the step after it."""
    k = int(at)
    return f'at sample {k}' if at == k else f'half-way from sample {k} to {k + 1}'


def blend_sides(manifest, arrays, name):
    """How the runtime blends each pair of frames in the dual-quaternion set ``name`` (#956). A pair is a vertex's
    pivot (slot 0) with another of its non-zero slots, and the runtime takes the influence on the pivot's side: it
    negates the influence's quaternion where its dot with the pivot's is negative. Between two samples each frame's
    quaternion is r128's slerp, which runs to the stored end or to its negative, whichever is nearer; so through a
    step the dot is read at its start, half-way, and at its end as the slerps arrive there. A sign that differs
    among the three is a change of side inside the step: the two frames pass half a turn apart there, and the
    vertices that blend them jump. No instant of a step is more than a quarter of it from a reading, and the dot
    changes no faster than the two slerps turn (the sum of their arcs, radians a step); so a step whose smallest
    reading is not above a quarter of that sum is too coarse for the three to show that the side holds. Returns one
    dict per pair, in frame order: ``pivot`` and ``influence`` (frame names), ``vertices`` (those that blend the
    pair), ``steps`` (each k with a change of side between samples k and k + 1), ``coarse`` (each k whose readings
    agree and cannot show it), ``dot`` (the smallest |dot| over every sample and half-way point) and ``at`` (where:
    k, or k + 0.5)."""
    meta = manifest['meta']
    q = _frames(manifest, arrays)[:, :, 3:]
    ns, nf = q.shape[:2]
    half = np.array([[cs.slerp_r128(q[k, j], q[k + 1, j], 0.5) for j in range(nf)] for k in range(ns - 1)])
    along = (q[:-1] * q[1:]).sum(-1)
    arrives = np.where(along < 0, -1.0, 1.0)
    arc = np.arccos(np.minimum(1.0, np.abs(along)))
    frames = meta['sets'][name]['frames']
    slots = [meta['frames'].index(f) for f in frames]
    bi, bw = _slots(arrays, name)
    blended = {}
    for s in range(1, SLOTS):
        for v in np.flatnonzero(bw[:, s] > 0):
            blended.setdefault((int(bi[v, 0]), int(bi[v, s])), []).append(int(v))
    out = []
    for (p, m), vertices in sorted(blended.items()):
        P, M = slots[p], slots[m]
        d0 = (q[:, P] * q[:, M]).sum(-1)
        dh = (half[:, P] * half[:, M]).sum(-1)
        d1 = arrives[:, P] * arrives[:, M] * d0[1:]
        readings = np.stack([d0[:-1], dh, d1])
        changes = ((readings < 0) != (readings[0] < 0)).any(0)
        unshown = ~changes & (np.abs(readings).min(0) <= (arc[:, P] + arc[:, M]) / 4)
        size = np.abs(np.concatenate([d0, dh]))
        j = int(np.argmin(size))
        out.append(dict(pivot=frames[p], influence=frames[m], vertices=np.array(sorted(vertices)),
                        steps=[int(k) for k in np.flatnonzero(changes)],
                        coarse=[int(k) for k in np.flatnonzero(unshown)], dot=float(size[j]),
                        at=float(j) if j < ns else j - ns + 0.5))
    return out


def pose_with_pivot(manifest, arrays, name, vertex, x, pivot_slot):
    """One dual-quaternion vertex posed with ``pivot_slot`` as the pivot instead of slot 0: what a wrong tie rule
    would draw. The slot's weight is nudged up so argmax picks it; the blend is otherwise the same."""
    meta = manifest['meta']
    spec = meta['sets'][name]
    F = cs.frame_at(_frames(manifest, arrays), *cs.depth_index(x, len(meta['S'])))
    mats = F[[meta['frames'].index(f) for f in spec['frames']]]
    bi = np.asarray(arrays[f'{name}_bi']).reshape(-1, SLOTS)[vertex]
    bw = np.asarray(arrays[f'{name}_bw']).reshape(-1, SLOTS)[vertex]
    W = np.zeros((1, len(mats)))
    for j in range(SLOTS):
        if bw[j] > 0:
            W[0, bi[j]] = bw[j] / 255
    W[0, bi[pivot_slot]] += 1e-12
    return dqs(_rest(arrays, name, spec)[vertex:vertex + 1], W, list(mats))[0]


def fixture_cases():
    """The named vertices, {label: {set, vertex}}: what each one proves is in docs/squat/SKINNING.md."""
    cases = {label: {'set': 'sk', 'vertex': v} for v, (label, _) in enumerate(SK_CASES)}
    for k, (i, j) in enumerate(MIRROR_PAIRS):
        cases[f'mirror_{k}_right'] = {'set': MIRROR_SET, 'vertex': i}
        cases[f'mirror_{k}_left'] = {'set': MIRROR_SET, 'vertex': j}
    return cases


def _unit(v):
    """Rows of ``v`` to unit length, by elementwise arithmetic only (a BLAS norm can differ in the last bit)."""
    n = v[..., 0] * v[..., 0]
    for k in range(1, v.shape[-1]):
        n = n + v[..., k] * v[..., k]
    return v / np.sqrt(n)[..., None]


def _qmul(a, b):
    """Hamilton product of xyzw quaternions, elementwise."""
    ax, ay, az, aw = a[..., 0], a[..., 1], a[..., 2], a[..., 3]
    bx, by, bz, bw = b[..., 0], b[..., 1], b[..., 2], b[..., 3]
    return np.stack([aw * bx + ax * bw + ay * bz - az * by,
                     aw * by - ax * bz + ay * bw + az * bx,
                     aw * bz + ax * by - ay * bx + az * bw,
                     aw * bw - ax * bx - ay * by - az * bz], -1)


def _closed(a):
    """Samples 0..NS-2 with the closing duplicate appended: the last sample repeats the first."""
    return np.concatenate([a, a[:1]])


def _frame_table(rng):
    """(NS, 10, 7) float32: position then xyzw quaternion per sample and frame, closing."""
    n = NS - 1

    def signed(size):
        return rng.random(size) * 2 - 1

    q = {f: np.zeros((n, 4)) for f in FRAMES}
    p = {f: signed((n, 3)) * 0.25 + np.array([0.0, 0.9, 0.0]) for f in FRAMES}
    p['root'] = np.zeros((n, 3))
    q['root'][:, 3] = 1
    for f in ('trunk', 'chest', 'arm_r'):
        q[f] = _unit(signed((n, 4)))
    # the stored mirror of arm_r in the sagittal plane: F_L = M F_R M with M = diag(1, 1, -1)
    p['arm_l'] = p['arm_r'] * np.array([1.0, 1.0, -1.0])
    q['arm_l'] = q['arm_r'] * np.array([-1.0, -1.0, 1.0, 1.0])
    # fore_r turns 170 degrees from arm_r at every sample, stored in the other hemisphere at samples 2 and 3
    axis = _unit(signed(3))
    w = NEAR_OPPOSITE_W
    turn = np.concatenate([axis * np.sqrt(1 - w * w), [w]])
    q['fore_r'] = _qmul(q['arm_r'], turn) * np.array([1.0, 1.0, -1.0, -1.0])[:, None]
    # one rotation, stored with opposite signs at alternate samples
    q['flip'] = _unit(signed(4))[None, :] * np.array([1.0, -1.0, 1.0, -1.0])[:, None]
    # 0, 240 and 480 degrees about one axis: half angles 0, 120 and 240, so all three pairwise dots are -0.5
    axis = _unit(signed(3))
    h = np.sqrt(3.0) / 2
    q['ta'][:, 3] = 1
    q['tb'][:] = np.concatenate([axis * h, [-0.5]])
    q['tc'][:] = np.concatenate([axis * -h, [-0.5]])
    table = np.stack([np.concatenate([p[f], q[f]], 1) for f in FRAMES], 1)
    return _closed(table).astype('<f4')


def _triangles(nv):
    return np.array([[i, i + 1, i + 2] for i in range(nv - 2)], '<u2').reshape(-1)


def _points(rng, nv, half=12000):
    return rng.integers(-half, half + 1, size=(nv, 3)).astype('<i2')


def _random_weights(rng, nv, k, most):
    W = np.zeros((nv, k))
    for r in range(nv):
        m = int(rng.integers(1, most + 1))
        W[r, rng.permutation(k)[:m]] = rng.random(m) + 0.05
    return W


def _curves(rng):
    """Two small curves (n = K * nseg + 1 points), in the squat's layout and quantisation: cv_pos int16 of 5e-5 m
    about (0, 0.8, 0) and raw int16 cv_quat, both [curve][sample][point] and closing."""
    table, pos, quat = [], [], []
    for K, nseg, sig in ((1, 4, [1.0, 0.9, 1.1, 0.95, 1.0]), (2, 3, [1.0, 1.2, 0.8, 1.05, 1.0])):
        n = K * nseg + 1
        start = rng.integers(-3000, 3001, size=3)
        step = rng.integers(300, 901, size=3)
        line = start + np.arange(n)[:, None] * step
        pos.append(_closed(line[None] + rng.integers(-250, 251, size=(NS - 1, n, 3))).astype('<i2').reshape(-1))
        base = _unit(rng.random(4) * 2 - 1)
        q = _unit(base + (rng.random((NS - 1, n, 4)) * 2 - 1) * 0.2)
        quat.append(_closed(np.round(q * 32767)).astype('<i2').reshape(-1))
        table.append({'n': n, 'K': K, 'nseg': nseg, 'sig': sig})
    return table, np.concatenate(pos), np.concatenate(quat)


def build_synthetic(seed=SEED):
    """The synthetic dataset: (manifest, arrays) for core.datafile.write. NS = 5 samples, ten frames, five sets
    (one of each deform kind, and a second dual-quaternion set with a mirrored pair), in two bins."""
    rng = np.random.default_rng(seed)
    arrays, entries = {}, {}

    def put(name, a, b='body'):
        arrays[name] = a
        entries[name] = {'o': 0, 'n': int(a.size), 't': a.dtype.str, 'shape': list(a.shape), 'b': b}

    def mesh(name, nv, layer, mids):
        put(f'{name}_idx', _triangles(nv))
        if layer == 'muscles':
            put(f'{name}_mid', mids.astype('|u1'))

    quantised = {'c': CENTRE, 's': POS_SCALE}
    sets = {}

    # sk: dual quaternions, skin, mirrored, over every frame but the left arm's
    sk_frames = [f for f in FRAMES if f != 'arm_l']
    nv = 160
    W = _random_weights(rng, nv, len(sk_frames), SLOTS)
    for v, (label, weights) in enumerate(SK_CASES):
        W[v] = 0
        for f, w in weights.items():
            W[v, sk_frames.index(f)] = w / 255
    bi, bw = pack_slots(W)
    for v, (label, weights) in enumerate(SK_CASES):
        got = {sk_frames[bi[v, j]]: int(bw[v, j]) for j in range(SLOTS) if bw[v, j]}
        if got != weights:
            raise SkinFixtureError(f'{label}: packed as {got}, wanted {weights}')
    put('sk_pos', _points(rng, nv))
    put('sk_bi', bi)
    put('sk_bw', bw)
    mesh('sk', nv, 'skin', None)
    sets['sk'] = {'deform': 'dqs', 'layer': 'skin', 'mirror': True, 'nv': nv, 'frames': sk_frames, **quantised}

    # sh: dual quaternions, clothes, midline, with two pairs v on arm_r and M v on arm_l
    sh_frames = ['chest', 'arm_r', 'arm_l']
    nv = 40
    W = _random_weights(rng, nv, len(sh_frames), 3)
    pos = _points(rng, nv)
    for i, j in MIRROR_PAIRS:
        W[i], W[j] = [0, 1, 0], [0, 0, 1]
        pos[j] = pos[i] * np.array([1, 1, -1])
    bi, bw = pack_slots(W)
    put('sh_pos', pos)
    put('sh_bi', bi)
    put('sh_bw', bw)
    mesh('sh', nv, 'clothes', None)
    sets['sh'] = {'deform': 'dqs', 'layer': 'clothes', 'mirror': False, 'nv': nv, 'frames': sh_frames, **quantised}

    # mu: rigid on one frame, with tendon weights
    nv = 20
    put('mu_pos', _points(rng, nv))
    mesh('mu', nv, 'muscles', rng.integers(0, 4, size=nv))
    put('mu_tw', rng.integers(0, 256, size=nv).astype('|u1'))
    sets['mu'] = {'deform': 'rigid', 'layer': 'muscles', 'mirror': True, 'nv': nv, 'frame': 'chest', **quantised}

    # tr: two-frame blend along a chain; i0 = 2 is the last frame, where the blend clamps
    nv = 30
    put('tr_pos', _points(rng, nv))
    i0 = rng.integers(0, 3, size=nv).astype('|u1')
    w = rng.integers(0, 256, size=nv).astype('|u1')
    i0[:3], w[:3] = [0, 1, 2], [255, 0, 128]
    put('tr_i0', i0)
    put('tr_w', w)
    mesh('tr', nv, 'muscles', rng.integers(0, 4, size=nv))
    sets['tr'] = {'deform': 'blend2', 'layer': 'muscles', 'mirror': False, 'nv': nv,
                  'frames': ['root', 'trunk', 'chest'], **quantised}

    # cu: curve-skinned; w = 255 skips the second curve, 254 does not
    nv = 20
    curves, cv_pos, cv_quat = _curves(rng)
    c1 = rng.integers(0, 2, size=nv).astype('|u1')
    c2 = rng.integers(0, 2, size=nv).astype('|u1')
    span = np.array([c['K'] * CURVE_SPAN for c in curves])
    s1 = (rng.random(nv) * span[c1]).astype('<u2')
    s2 = (rng.random(nv) * span[c2]).astype('<u2')
    w = rng.integers(0, 256, size=nv).astype('|u1')
    w[:4] = [255, 254, 0, 255]
    s1[:2], s2[:2] = [0, span[c1[1]]], [span[c2[0]], 0]
    put('cu_c1', c1)
    put('cu_c2', c2)
    put('cu_w', w)
    put('cu_s1', s1)
    put('cu_s2', s2)
    put('cu_l1', _points(rng, nv, 1500))
    put('cu_l2', _points(rng, nv, 1500))
    mesh('cu', nv, 'muscles', rng.integers(0, 4, size=nv))
    sets['cu'] = {'deform': 'curve', 'layer': 'muscles', 'mirror': True, 'nv': nv}

    bones = {}
    for group, frame, nv, mirror in (('ba', 'trunk', 6, True), ('bb', '@base', 5, False)):
        put(f'bone_{group}_pos', _points(rng, nv))
        put(f'bone_{group}_idx', _triangles(nv))
        bones[group] = {'frame': frame, **quantised, 'nv': nv, **({'mirror': True} if mirror else {})}

    put('frames', _frame_table(rng).reshape(NS, len(FRAMES), 7), 'motion')
    put('cv_pos', cv_pos, 'motion')
    put('cv_quat', cv_quat, 'motion')

    meta = {
        'timeline': 'cycle',
        'S': [0, 0.25, 0.5, 0.75, 1],
        'readout': [{'sample': i % (NS - 1)} for i in range(NS)],
        'frames': list(FRAMES),
        'static': {'base': [[1, 0, 0, 0.1], [0, 1, 0, 0], [0, 0, 1, 0.05], [0, 0, 0, 1]]},
        'bones': bones,
        'muscles': [
            {'name': 'Synthetic one', 'tendon': False, 'act': [[10, 200, 120, 40, 10]]},
            {'name': 'Synthetic two', 'tendon': False, 'act': [[0, 30, 255, 90, 0]]},
            {'name': 'Synthetic three', 'tendon': False, 'act': [[80, 80, 80, 80, 80]]},
            {'name': 'Synthetic tendon', 'tendon': True},
        ],
        'sets': sets,
        'curves': curves,
        'LQ': LQ,
        'stroke': {
            'events': {'catch': 0, 'finish': 0.4},
            'rates': [{'spm': 20, 'at': {'finish': 0.35}}, {'spm': 28, 'at': {'finish': 0.42}}],
        },
    }
    manifest = {**entries, 'meta': meta}

    low = min_pivot_dot(manifest, arrays, POSITIONS)
    if low <= MIN_PIVOT_DOT:
        raise SkinFixtureError(f'a pivot and an influence are 180 degrees apart (|dot| {low:.3g}): change the seed')
    moved = live_tie_shift(manifest, arrays)
    if moved <= LIVE_TIE_MIN_M:
        raise SkinFixtureError(f'the live tie moves only {moved:.3g} m under another pivot: it proves nothing')
    return manifest, arrays


def live_tie_shift(manifest, arrays):
    """The least the live-tie vertex moves, over the positions, when either other slot is taken as the pivot."""
    tie = fixture_cases()[LIVE_TIE]['vertex']
    least = np.inf
    for x in POSITIONS:
        base = pose_with_pivot(manifest, arrays, 'sk', tie, x, 0)
        for slot in (1, 2):
            least = min(least, float(np.abs(pose_with_pivot(manifest, arrays, 'sk', tie, x, slot) - base).max()))
    return least


def write_fixture(out_dir):
    """Write the four fixture files into ``out_dir`` and return their paths. The expected positions are computed
    from what core.datafile.read gives back, so they describe the stored bytes, not the arrays in memory."""
    out = Path(out_dir)
    manifest, arrays = build_synthetic()
    res = datafile.write(manifest, arrays, out, MANIFEST_NAME, BIN_NAMES)
    man, arrs = datafile.read(res.manifest, {b.id: b.path for b in res.bins})
    doc = {
        'description': 'What the web runtime must pose from cycle-manifest.json and its two bins: a seeded, '
                       'synthetic cycle dataset with one mesh set of each deform kind. Written by '
                       'pipeline/squat-anatomy/row/skinfixture.py; never edited by hand.',
        'generator': f'python -m row fixture (seed {SEED})',
        'units': 'metres; +y up, +z to the right; frames are 16 column-major matrix elements',
        'tolerance_m': TOLERANCE_M,
        'precision': f'float64 from the stored bytes, rounded to 1e-{DECIMALS} m',
        'inputs': {
            'manifest_sha256': res.manifest_sha256,
            'bins': {b.id: {'rawBytes': b.raw_bytes, 'rawSha256': b.raw_sha256} for b in res.bins},
        },
        'positions': list(POSITIONS),
        **expected(man, arrs, POSITIONS),
        'cases': fixture_cases(),
        'mirror_set': MIRROR_SET,
        'mirror_pairs': [list(pair) for pair in MIRROR_PAIRS],
    }
    ep = out / EXPECTED_NAME
    ep.write_text(json.dumps(doc, separators=(',', ':')) + '\n', encoding='utf-8')
    return [res.manifest, *(b.path for b in res.bins), ep]


# The cut of the real rowing data (spec-759 §2.15, D7). Every array of the cut is a slice of the written one but
# each set's _idx (a strip over the cut), the curve-skinned c1 and c2 (re-indexed to the curves kept) and the curve
# arrays (only those curves).
ROW_POSITIONS = (0, 10 / 48, 19 / 48, 34 / 48, 0.3, 0.81)     # catch, mid-drive, finish, mid-recovery, two between
ROW_MANIFEST_NAME = 'row-cut-manifest.json'
ROW_BIN_NAMES = {'body': 'row-cut-body.bin', 'motion': 'row-cut-motion.bin'}
ROW_EXPECTED_NAME = 'row-skinning-fixture.json'
ROW_DQS_PICKS = 110
ROW_LOWEST_DOTS = 5
ROW_RIGID_PICKS = 20
ROW_CURVE_PICKS = 60
ROW_CURVES = 6
ROW_CURVE_MIN_BOUND = 10


def _slots(arrays, name):
    return (np.asarray(arrays[f'{name}_bi']).reshape(-1, SLOTS), np.asarray(arrays[f'{name}_bw']).reshape(-1, SLOTS))


def pivot_dots(manifest, arrays, name, positions):
    """Per vertex of the dual-quaternion set ``name``, the smallest |pivot . influence| over its non-zero slots and
    the positions: min_pivot_dot's figure, kept per vertex."""
    meta = manifest['meta']
    fr = _frames(manifest, arrays)
    slots = np.array([meta['frames'].index(f) for f in meta['sets'][name]['frames']])
    bi, bw = _slots(arrays, name)
    low = np.ones(len(bi))
    for x in positions:
        i0, i1, t = cs.depth_index(x, len(meta['S']))
        q = np.stack([cs.slerp_r128(fr[i0, j, 3:], fr[i1, j, 3:], t) for j in range(fr.shape[1])])
        dots = np.abs(np.einsum('nk,nsk->ns', q[slots[bi[:, 0]]], q[slots[bi]]))
        low = np.minimum(low, np.where(bw > 0, dots, 1.0).min(1))
    return low


def _spread(chosen, nv, count):
    """``chosen`` topped up to ``count`` with every ceil(nv/k)-th vertex, k the number still wanted; k grows by one
    while the stride, less the vertices already chosen, falls short, and the stride's last extras are left out when
    it overshoots."""
    chosen = set(chosen)
    if nv < count:
        raise SkinFixtureError(f'{nv} vertices cannot make {count} picks')
    k = count - len(chosen)
    while k > 0:
        extra = [v for v in range(0, nv, -(-nv // k)) if v not in chosen]
        if len(chosen) + len(extra) >= count:
            return sorted(chosen | set(extra[:count - len(chosen)]))
        k += 1
    return sorted(chosen)


def _dqs_picks(manifest, arrays, name, positions):
    nf = len(manifest['meta']['sets'][name]['frames'])
    bi, bw = _slots(arrays, name)
    used = bw > 0
    masks = ([bi[:, 0] == j for j in range(nf)] + [((bi == j) & used).any(1) for j in range(nf)]
             + [used.sum(1) == k for k in range(1, SLOTS + 1)])
    chosen = {int(np.flatnonzero(m)[0]) for m in masks if m.any()}
    dots = pivot_dots(manifest, arrays, name, positions)
    chosen.update(int(v) for v in np.argsort(dots, kind='stable')[:ROW_LOWEST_DOTS])
    return _spread(chosen, len(bi), ROW_DQS_PICKS)


def _curve_picks(manifest, arrays, name):
    meta = manifest['meta']
    c1, c2 = (np.asarray(arrays[f'{name}_{k}']).reshape(-1).astype(int) for k in ('c1', 'c2'))
    points = [c['n'] for c in meta['curves']]
    binding = [i for i in range(len(points)) if ((c1 == i) | (c2 == i)).sum() >= ROW_CURVE_MIN_BOUND]
    six = sorted(binding, key=lambda i: (points[i], i))[:ROW_CURVES]
    only = np.flatnonzero(np.isin(c1, six) & np.isin(c2, six))
    if len(only) < ROW_CURVE_PICKS:
        raise SkinFixtureError(f'set {name}: {len(only)} vertices are bound only to curves {six}, not '
                               f'{ROW_CURVE_PICKS}')
    return [int(only[i * len(only) // ROW_CURVE_PICKS]) for i in range(ROW_CURVE_PICKS)]


def picks(manifest, arrays, positions=ROW_POSITIONS):
    """{set: sorted vertex indices} (§2.15). A dual-quaternion set: for every frame, the lowest vertex whose slot 0
    is that frame and the lowest that names it in any non-zero slot; the lowest with exactly 1, 2, 3 and 4 non-zero
    slots, where there is one; the five with the smallest pivot dot over ``positions``; then spread to 110. A rigid
    set: every ceil(nv/20)-th. The curve set: 60, evenly spaced, of the vertices bound only to the six curves with
    the fewest points (ties to the lower index) among those that bind at least 10 vertices."""
    out = {}
    for name, spec in manifest['meta']['sets'].items():
        if spec['deform'] == 'dqs':
            out[name] = _dqs_picks(manifest, arrays, name, positions)
        elif spec['deform'] == 'rigid':
            out[name] = list(range(0, spec['nv'], -(-spec['nv'] // ROW_RIGID_PICKS)))
        elif spec['deform'] == 'curve':
            out[name] = _curve_picks(manifest, arrays, name)
        else:
            raise SkinFixtureError(f'set {name}: the cut has no rule for deform {spec["deform"]}')
    return out


def _rows(a, nv, p):
    """The rows ``p`` of a per-vertex array, in the array's own shape (flat stays flat)."""
    a = np.asarray(a)
    out = a.reshape(nv, -1)[p]
    return out.reshape(-1) if a.ndim == 1 else out.reshape((len(p),) + a.shape[1:])


def cut_curves(manifest, arrays, picks):
    """The curves the picked curve-skinned vertices name in ``c1`` or ``c2``, in the real table's order."""
    used = set()
    for name, spec in manifest['meta']['sets'].items():
        if spec['deform'] == 'curve':
            for k in ('c1', 'c2'):
                used.update(int(c) for c in _rows(arrays[f'{name}_{k}'], spec['nv'], picks[name]))
    return sorted(used)


def cut(manifest, arrays, picks):
    """(manifest, arrays) of the cut (§2.15), entries in the written order: each set's arrays sliced to its picks
    and ``nv`` updated, ``_idx`` a strip of whole triangles over the cut, ``meta.curves``, ``cv_pos`` and ``cv_quat``
    reduced to the curves the cut's curve-skinned vertices name with ``c1``, ``c2`` re-indexed, the bones and
    ``meta.bones`` left out, ``frames`` whole, the rest of ``meta`` as written."""
    meta = manifest['meta']
    ns = len(meta['S'])
    kept = cut_curves(manifest, arrays, picks)
    new_index = {c: i for i, c in enumerate(kept)}
    offs, o = [], 0
    for c in meta['curves']:
        offs.append(o)
        o += ns * c['n']
    out, entries = {}, {}
    for key, e in manifest.items():
        if key in ('meta', 'bins') or key.startswith('bone_'):
            continue
        name = key.split('_')[0]
        if name in meta['sets']:
            p, nv = picks[name], meta['sets'][name]['nv']
            if key == f'{name}_idx':
                a = _triangles(len(p))
            elif key in (f'{name}_c1', f'{name}_c2'):
                a = np.array([new_index[int(c)] for c in _rows(arrays[key], nv, p)], arrays[key].dtype)
            else:
                a = _rows(arrays[key], nv, p)
        elif key == 'frames':
            a = arrays[key]
        elif key in ('cv_pos', 'cv_quat'):
            k = 3 if key == 'cv_pos' else 4
            flat = np.asarray(arrays[key]).reshape(-1)
            a = np.concatenate([flat[offs[c] * k:(offs[c] + ns * meta['curves'][c]['n']) * k] for c in kept])
        else:
            raise SkinFixtureError(f'{key}: the cut has no rule for this array')
        out[key] = a = np.ascontiguousarray(a)
        entries[key] = {'o': 0, 'n': int(a.size), 't': a.dtype.str, 'shape': list(a.shape), 'b': e['b']}
    sets = {name: {**spec, 'nv': len(picks[name])} for name, spec in meta['sets'].items()}
    return {**entries, 'meta': {**meta, 'bones': {}, 'sets': sets, 'curves': [meta['curves'][c] for c in kept]}}, out


def write_row_fixture(data_dir, out_dir):
    """Cut the built folder ``data_dir`` (python -m row build) and write the four row fixture files into
    ``out_dir``; return their paths. Reads before it writes, so a missing file writes nothing. The expected
    positions are computed from what core.datafile.read gives back of the cut."""
    from row import build           # row.build imports this module for its self-checks
    d, out = Path(data_dir), Path(out_dir)
    mp = d / build.MANIFEST_NAME
    real, arrs = datafile.read(mp, {i: d / n for i, n in build.BIN_NAMES.items()})
    chosen = picks(real, arrs)
    man, arrays = cut(real, arrs, chosen)
    res = datafile.write(man, arrays, out, ROW_MANIFEST_NAME, ROW_BIN_NAMES)
    back, back_arrs = datafile.read(res.manifest, {b.id: b.path for b in res.bins})
    doc = {
        'description': 'What the web runtime must pose from row-cut-manifest.json and its two bins: 300 vertices '
                       'cut from the rowing data python -m row build writes, with their real weights, rest '
                       'positions, frames and curves. Every array is a slice of the built one but the triangle '
                       'strips, the curve indices and the curves kept. Written by '
                       'pipeline/squat-anatomy/row/skinfixture.py; never edited by hand.',
        'generator': 'python -m row rowfixture',
        'units': 'metres; +y up, +z to the right; frames are 16 column-major matrix elements',
        'tolerance_m': TOLERANCE_M,
        'precision': f'float64 from the stored bytes, rounded to 1e-{DECIMALS} m',
        'inputs': {
            'manifest_sha256': res.manifest_sha256,
            'bins': {b.id: {'rawBytes': b.raw_bytes, 'rawSha256': b.raw_sha256} for b in res.bins},
        },
        'positions': list(ROW_POSITIONS),
        **expected(back, back_arrs, ROW_POSITIONS),
        'source': {
            'manifest_sha256': hashlib.sha256(mp.read_bytes()).hexdigest(),
            'bins': {b['id']: {'rawBytes': b['rawBytes'], 'rawSha256': b['rawSha256']} for b in real['bins']},
            'picks': chosen,
            'curves': cut_curves(real, arrs, chosen),
        },
    }
    ep = out / ROW_EXPECTED_NAME
    ep.write_text(json.dumps(doc, separators=(',', ':')) + '\n', encoding='utf-8')
    return [res.manifest, *(b.path for b in res.bins), ep]
