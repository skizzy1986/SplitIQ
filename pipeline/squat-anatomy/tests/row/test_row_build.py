"""python -m row build (spec-759 §2.12, D6, D13; #759 AC3): the same bytes from every build, the #757 contract's list
the web does not check holding on the files as read back, the arrays the stroke shares with the squat as the squat's
bytes, the meta as the caches have it, and a self-check that misses writing nothing."""
import copy
import gzip
import json
import os
import subprocess
import sys

import numpy as np
import pytest

from row import build, licence, targets, withheld
from row import paths as rowpaths
from row.cli import main
from row.model import erg, judge, stroke
from row.model import motion as motion_model
from row.skinfixture import MIN_PIVOT_DOT, dense, min_pivot_dot
from row.stages import PINS
from squat.cli import GOLDEN_RAW_SHA256
from squat.model.kinetics import BW

FILES = (build.MANIFEST_NAME, *build.BIN_NAMES.values(), licence.NAME)


def _tables(paths):
    return json.loads((rowpaths.caches(paths) / 'tables.json').read_text(encoding='utf-8'))


def test_two_builds_are_the_same_bytes_whatever_the_hash_seed(paths, row_build, tmp_path):
    out = tmp_path / 'again'
    env = {**os.environ, 'PYTHONPATH': str(paths.project), 'PYTHONHASHSEED': '4242', 'PYTHONDONTWRITEBYTECODE': '1'}
    r = subprocess.run([sys.executable, '-m', 'row', 'build', '--out', str(out)], cwd=tmp_path, env=env,
                       capture_output=True, text=True)
    assert r.returncode == 0, r.stderr
    assert all((out / f).read_bytes() == (row_build[0] / f).read_bytes() for f in FILES)
    assert sorted(p.name for p in out.iterdir()) == sorted(FILES)
    assert 'first visit' in r.stdout and r.stderr == ''


def test_the_files_read_back_and_every_entry_carries_only_the_writers_fields(row_build):
    _, man, arrays = row_build
    entries = {k: e for k, e in man.items() if k not in ('meta', 'bins')}
    assert set(entries) == set(arrays) and [b['id'] for b in man['bins']] == list(build.BIN_NAMES)
    assert all(set(e) == {'o', 'n', 't', 'shape', 'b'} for e in entries.values())
    assert {k for k, e in entries.items() if e['b'] == 'motion'} == {'frames', 'cv_pos', 'cv_quat'}


def test_what_the_stroke_shares_with_the_squat_is_the_squats_bytes(row_build, shipped):
    _, _, arrays = row_build
    shared = [f'cm_{k}' for k in build.CM] + [f'sa_{k}' for k in build.SA] + [
        f'bone_{g}_{k}' for g in build.LEG_GROUPS for k in ('pos', 'idx')]
    for k in shared:
        assert arrays[k].dtype == shipped.arr[k].dtype and arrays[k].tobytes() == shipped.arr[k].tobytes(), k
    bones = row_build[1]['meta']['bones']
    for g in build.LEG_GROUPS:
        bm = shipped.meta['bones'][g]
        assert (bones[g]['c'], bones[g]['s'], bones[g]['nv']) == (bm['c'], bm['s'], bm['nv']), g
        assert bones[g]['frame'] == bm['frame'].lstrip('@') and bones[g]['mirror'] == bm['mirror'], g
    assert list(bones) == [*build.LEG_GROUPS, 'thoraxR', *judge.ARM_GROUPS]
    assert all(bones[g]['mirror'] is True for g in ('thoraxR', *judge.ARM_GROUPS))
    assert {g for g, b in bones.items() if not b['mirror']} == {'pelvis', 'L1', 'L2', 'L3', 'L4', 'L5', 'thorax'}
    assert {b['frame'] for b in bones.values()} <= set(row_build[1]['meta']['frames'])


def test_the_contract_the_web_does_not_check(row_build, motion_cache):
    """docs/onboarding/NEW_MOVEMENT.md: the arrays close, quaternions are unit, slots keep their order; and §2.12's
    adjacent dots, pivot dots, curve range, event ids and no left frame."""
    _, man, arrays = row_build
    meta = man['meta']
    ns = len(meta['S'])
    fr = arrays['frames'].astype(float)
    assert fr.shape == (ns, len(meta['frames']), 7) and np.array_equal(fr[-1], fr[0])
    q = fr[..., 3:]
    assert np.abs(np.sqrt((q ** 2).sum(-1)) - 1).max() <= build.UNIT_TOL
    assert ((q[1:] * q[:-1]).sum(-1) > 0).all()
    o = 0
    for c in meta['curves']:
        n = c['n']
        for key, k in (('cv_pos', 3), ('cv_quat', 4)):
            a = arrays[key][o * k:(o + ns * n) * k].reshape(ns, n, k)
            assert np.array_equal(a[-1], a[0])
        assert c['sig'][-1] == c['sig'][0]
        o += ns * n
    back = arrays['cv_pos'].reshape(-1, 3) * build.CV_STEP + motion_model.CENTRE
    assert np.abs(back - motion_cache['cv_pos']).max() <= build.CV_STEP / 2 * (1 + 1e-9)
    positions = [k / (ns - 1) for k in range(ns)] + [(k + 0.5) / (ns - 1) for k in range(ns - 1)]
    assert min_pivot_dot(man, arrays, positions) > MIN_PIVOT_DOT
    for name in ('st', 'lb'):
        W = dense(arrays[f'{name}_bi'], arrays[f'{name}_bw'], len(meta['sets'][name]['frames']))
        assert np.allclose(W.sum(1), 1.0)
    assert all(build.EVENT_ID.fullmatch(e) for e in meta['stroke']['events'])
    assert not [f for f in meta['frames'] if f.endswith('_l') or 'left' in f]


def test_the_body_pack_is_under_its_cap(row_build):
    raw = gzip.decompress((row_build[0] / build.BIN_NAMES['body']).read_bytes())
    assert (row_build[0] / build.BIN_NAMES['body']).stat().st_size <= build.BODY_GZIP_CAP
    assert len(raw) == next(b['rawBytes'] for b in row_build[1]['bins'] if b['id'] == 'body')


def test_the_sets_are_the_upper_bodys_and_the_squats(row_build, upper_cache, shipped):
    meta = row_build[1]['meta']
    sets = meta['sets']
    assert list(sets) == ['cm', 'lb', 'st', 'sa']
    assert sets['cm'] == dict(deform='curve', layer='muscles', mirror=True, nv=shipped.meta['cm_nv'])
    assert (sets['sa']['deform'], sets['sa']['frame'], sets['sa']['mirror'], sets['sa']['nv']) == (
        'rigid', 'thorax', False, shipped.man['sa_meta']['nv'])
    arrays = row_build[2]
    for name in ('st', 'lb'):
        s = sets[name]
        assert (s['deform'], s['layer'], s['mirror']) == ('dqs', 'muscles', True)
        assert s['frames'] == [str(f) for f in upper_cache[f'{name}_frames']]
        assert s['nv'] == len(upper_cache[f'{name}_rest'])
        rest = arrays[f'{name}_pos'].astype(float) * s['s'] + np.array(s['c'])
        assert np.abs(rest - upper_cache[f'{name}_rest']).max() <= s['s'] / 2 * (1 + 1e-9)
        assert np.array_equal(arrays[f'{name}_bi'], upper_cache[f'{name}_bi'])
        assert np.array_equal(arrays[f'{name}_idx'], upper_cache[f'{name}_idx'].reshape(-1))
    assert sets['st']['frames'] == ['thorax', *judge.ARM_GROUPS]


def test_the_arm_and_the_shoulders_muscles_have_no_vertex_and_every_other_has_all_of_its_own(row_build, shipped):
    """#956 (row/withheld.py): the manifest lists all 118 muscles, since a vertex names its muscle by its place in
    that list. The 46 left out keep their name, tendon flag and activation (test_the_meta_is_the_caches) and have no
    vertex in any set; every other muscle has the vertices and the triangles the squat's four sets give it. So 4,680
    of st's 20,275 vertices and 6,477 of lb's 7,759 are written, and 16,877 are not."""
    meta, arrays = row_build[1]['meta'], row_build[2]
    names = [m['name'] for m in meta['muscles']]
    out = np.zeros(len(names), bool)
    out[withheld.ids(names)] = True
    assert len(names) == 118 and out.sum() == 46
    assert all(len(meta['muscles'][i]['act'][0]) == stroke.NS for i in np.flatnonzero(out))
    left = {}
    for name in ('cm', 'lb', 'st', 'sa'):
        mid, faces = arrays[f'{name}_mid'].reshape(-1), arrays[f'{name}_idx'].reshape(-1, 3)
        was, tri = shipped.arr[f'{name}_mid'].reshape(-1), shipped.arr[f'{name}_idx'].reshape(-1, 3)
        assert len(mid) == meta['sets'][name]['nv'] and faces.max() < len(mid) and not out[mid].any(), name
        assert (mid[faces] == mid[faces][:, :1]).all(), name
        for got, squats in ((np.bincount(mid, minlength=118), np.bincount(was, minlength=118)),
                            (np.bincount(mid[faces[:, 0]], minlength=118), np.bincount(was[tri[:, 0]], minlength=118))):
            assert np.array_equal(got[~out], squats[~out]) and not got[out].any(), name
        left[name] = (len(mid), int(out[was].sum()))
    assert left == dict(cm=(21394, 0), lb=(6477, 1282), st=(4680, 15595), sa=(691, 0))
    for name in ('lb', 'st'):
        assert np.array_equal(np.unique(arrays[f'{name}_idx']), np.arange(left[name][0])), name


def test_the_meta_is_the_caches(paths, row_build, shipped, stroke_cache, motion_cache):
    meta = row_build[1]['meta']
    tables = _tables(paths)
    assert meta['timeline'] == 'cycle' and meta['S'] == [i / (stroke.NS - 1) for i in range(stroke.NS)]
    assert meta['frames'] == list(motion_model.FRAMES) and len(meta['frames']) == 21
    assert meta['readout'] == tables['readout'] and meta['LQ'] == shipped.meta['LQ']
    assert [m['name'] for m in meta['muscles']] == [m['name'] for m in shipped.meta['muscles']]
    for i, m in enumerate(meta['muscles']):
        assert m['tendon'] == shipped.meta['muscles'][i]['tendon']
        assert m['act'] == (None if tables['act'][str(i)] is None else [tables['act'][str(i)]])
        assert m.get('len') == tables['len'].get(str(i))
    assert [c['sig'] for c in meta['curves']] == [[round(float(x), 4) for x in row] for row in motion_cache['sig']]
    assert [(c['n'], c['K'], c['nseg']) for c in meta['curves']] == [(c['n'], c['K'], c['nseg']) for c in shipped.cv]
    value = dict(zip(erg.ERG, stroke_cache['erg']))
    assert list(meta['erg']) == [*erg.ERG, *erg.CHAIN]
    for k, e in meta['erg'].items():
        want = {**erg.ERG, **erg.CHAIN}[k]
        assert e == dict(value=want['value'] if want['value'] is not None else float(value[k]), unit=want['unit'],
                         status=want['status'], ref=want['ref']), k
    src = meta['source']
    assert (src['pathModelSha256'], src['squatRawSha256']) == (PINS['pathmodel.json'], GOLDEN_RAW_SHA256)
    assert src['hold'] == dict(front=motion_cache['hold_front'].tolist(), keep=motion_cache['hold_keep'].tolist())
    assert meta['body']['basis'] == 'modelled' and meta['body']['mass'] == BW


def test_the_skeleton_height_is_the_standing_squats_bones(row_build, shipped):
    """By the matrix route (judge.shipped_bones) against the build's element-by-element one."""
    bones = judge.shipped_bones(shipped, judge.squat_frames(shipped, 0))
    y = np.concatenate([V[:, 1] for V, _, _ in bones.values()])
    assert row_build[1]['meta']['body']['skeletonHeight'] == round(float(y.max() - y.min()), 3)


@pytest.mark.parametrize('change, message', [
    (lambda m, a: m['meta']['readout'][48].update(knee=0.0), 'the readout does not close'),
    (lambda m, a: m['meta']['muscles'][0]['act'][0].__setitem__(5, 256), 'Gluteus maximus: act is not 49 integers'),
    (lambda m, a: m['meta']['stroke']['events'].update(Drive=0.1), r"event ids \['Drive'\] do not match"),
    (lambda m, a: a['frames'].__setitem__((3, 2, 6), a['frames'][3, 2, 6] * 1.01), 'a frame quaternion is not unit'),
    (lambda m, a: a['cv_pos'].__setitem__(0, a['cv_pos'][0] + 1), "curve 0's points does not close"),
])
def test_a_self_check_refuses_what_breaks_the_contract(row_build, change, message):
    man, arrays = copy.deepcopy(row_build[1]), {k: v.copy() for k, v in row_build[2].items()}
    change(man, arrays)
    with pytest.raises(build.BuildRefused, match=message):
        build.check(man, arrays)


def test_a_body_pack_over_its_cap_writes_nothing(tmp_path, monkeypatch, capsys):
    monkeypatch.setattr(build, 'BODY_GZIP_CAP', 1000)
    assert main(['build', '--out', str(tmp_path / 'out')]) == 6
    out, err = capsys.readouterr()
    assert out == '' and err.startswith('row: the body pack is ')
    assert err.endswith(' bytes gzip, over the cap of 1000\n')
    assert not (tmp_path / 'out').exists()


def test_every_target_is_in_the_manifest_with_its_band(row_build):
    got = {t['id']: t for t in row_build[1]['meta']['stroke']['targets']}
    assert list(got) == [t['id'] for t in targets.TARGETS]
    for t in targets.TARGETS:
        low, high = targets.band(t) if 'tol' in t else (t.get('low'), t.get('high'))
        assert (got[t['id']].get('low'), got[t['id']].get('high')) == (low, high), t['id']
        assert all(got[t['id']].get(k) == t.get(k) for k in ('value', 'sd', 'unit', 'type', 'convention')), t['id']
        assert got[t['id']]['refs'] == list(t['refs']) and not {'row', 'tol', 'shown'} & set(got[t['id']])
