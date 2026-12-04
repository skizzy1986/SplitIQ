"""The row cut fixture (spec-759 §2.15, D7): python -m row rowfixture cuts about 300 vertices out of the built
rowing data for the web runtime's test (web/src/anatomy/utils/__tests__/rowCutFixture.test.js).

Regenerated from a build of the committed caches it equals the committed files: the manifest and each bin's raw bytes
exactly, the expected positions to one rounding step. Every cut array is the written one sliced by the picks but
the triangle strips, the curve indices and the curves kept, and the cut poses as the whole data does at the picked
vertices, so what the web test proves of the cut it proves of the stroke."""
import gzip
import hashlib
import json

import numpy as np
import pytest

from core import datafile
from row import skinfixture as sf
from row.cli import FIXTURE_DIR, main
from row.model import curveskin as cs

FILES = [sf.ROW_MANIFEST_NAME, *sf.ROW_BIN_NAMES.values(), sf.ROW_EXPECTED_NAME]


@pytest.fixture(scope='module')
def written(row_build, tmp_path_factory):
    out = tmp_path_factory.mktemp('row-cut')
    return out, sf.write_row_fixture(row_build[0], out)


@pytest.fixture(scope='module')
def the_cut(row_build):
    _, real, arrs = row_build
    chosen = sf.picks(real, arrs)
    return (chosen, *sf.cut(real, arrs, chosen))


def _flat(doc):
    """Every number in the expected document, in order."""
    out = []
    for x in range(len(doc['positions'])):
        for s in doc['sets'].values():
            out.extend(np.ravel(s['expected'][x]))
        for m in doc['frames'][x].values():
            out.extend(m)
    return np.array(out)


def test_writes_the_four_files(written):
    out, files = written
    assert [f.name for f in files] == FILES
    assert sorted(p.name for p in out.iterdir()) == sorted(FILES)


def test_regeneration_matches_the_committed_files(paths, written):
    out, _ = written
    committed = paths.repo / FIXTURE_DIR
    assert (out / sf.ROW_MANIFEST_NAME).read_bytes() == (committed / sf.ROW_MANIFEST_NAME).read_bytes()
    for name in sf.ROW_BIN_NAMES.values():
        assert gzip.decompress((out / name).read_bytes()) == gzip.decompress((committed / name).read_bytes()), name
    new = json.loads((out / sf.ROW_EXPECTED_NAME).read_text(encoding='utf-8'))
    old = json.loads((committed / sf.ROW_EXPECTED_NAME).read_text(encoding='utf-8'))
    numeric = ('sets', 'frames')
    assert {k: v for k, v in new.items() if k not in numeric} == {k: v for k, v in old.items() if k not in numeric}
    assert {n: s['deform'] for n, s in new['sets'].items()} == {n: s['deform'] for n, s in old['sets'].items()}
    a, b = _flat(new), _flat(old)
    assert a.shape == b.shape and len(a) > 5000
    # one rounding step: the values pass through libm (slerp) and BLAS, as the synthetic fixture's do
    assert np.abs(a - b).max() <= 1.5e-9


def test_the_fixture_names_the_data_it_was_cut_from(row_build, written, the_cut):
    out, man, _ = row_build
    doc = json.loads((written[0] / sf.ROW_EXPECTED_NAME).read_text(encoding='utf-8'))
    cut_bytes = (written[0] / sf.ROW_MANIFEST_NAME).read_bytes()
    assert doc['inputs']['manifest_sha256'] == hashlib.sha256(cut_bytes).hexdigest()
    for lock in json.loads(cut_bytes)['bins']:
        raw = gzip.decompress((written[0] / sf.ROW_BIN_NAMES[lock['id']]).read_bytes())
        assert doc['inputs']['bins'][lock['id']] == {'rawBytes': len(raw), 'rawSha256': hashlib.sha256(raw).hexdigest()}
    from row import build
    src = doc['source']
    assert src['manifest_sha256'] == hashlib.sha256((out / build.MANIFEST_NAME).read_bytes()).hexdigest()
    assert src['bins'] == {b['id']: {'rawBytes': b['rawBytes'], 'rawSha256': b['rawSha256']} for b in man['bins']}
    assert src['picks'] == the_cut[0] and src['curves'] == sf.cut_curves(man, row_build[2], the_cut[0])
    assert doc['tolerance_m'] == 1e-5 and doc['positions'] == list(sf.ROW_POSITIONS)
    assert list(doc['sets']) == ['cm', 'lb', 'st', 'sa'] and list(doc['frames'][0]) == man['meta']['frames']


def test_the_picks_follow_the_rules(row_build, the_cut):
    _, man, arrs = row_build
    meta, chosen = man['meta'], the_cut[0]
    assert {n: len(p) for n, p in chosen.items()} == {'cm': 60, 'lb': 110, 'st': 110, 'sa': 20}
    for name, p in chosen.items():
        assert p == sorted(set(p)) and 0 <= p[0] and p[-1] < meta['sets'][name]['nv'], name
    for name in ('lb', 'st'):
        bi = arrs[f'{name}_bi'].reshape(-1, 4)
        used = arrs[f'{name}_bw'].reshape(-1, 4) > 0
        must = [np.flatnonzero(m) for j in range(len(meta['sets'][name]['frames']))
                for m in (bi[:, 0] == j, ((bi == j) & used).any(1))]
        must += [np.flatnonzero(used.sum(1) == k) for k in range(1, 5)]
        assert {int(m[0]) for m in must if len(m)} <= set(chosen[name]), name
        dots = sf.pivot_dots(man, arrs, name, sf.ROW_POSITIONS)
        assert {int(v) for v in np.argsort(dots, kind='stable')[:5]} <= set(chosen[name]), name
    nv = meta['sets']['sa']['nv']
    assert chosen['sa'] == list(range(0, nv, -(-nv // 20)))
    c1, c2 = (arrs[f'cm_{k}'].astype(int).reshape(-1) for k in ('c1', 'c2'))
    points = [c['n'] for c in meta['curves']]
    binding = [i for i in range(len(points)) if ((c1 == i) | (c2 == i)).sum() >= 10]
    six = sorted(binding, key=lambda i: (points[i], i))[:6]
    p = chosen['cm']
    assert set(c1[p]) | set(c2[p]) <= set(six)
    assert sf.cut_curves(man, arrs, chosen) == sorted(set(c1[p]) | set(c2[p]))


def test_every_cut_array_is_the_written_one_sliced_by_the_picks(row_build, the_cut):
    _, man, arrs = row_build
    chosen, cman, carrs = the_cut
    meta, cmeta = man['meta'], cman['meta']
    kept = sf.cut_curves(man, arrs, chosen)
    assert set(carrs) == {k for k in arrs if not k.startswith('bone_')}
    for name, spec in meta['sets'].items():
        p, nv = chosen[name], spec['nv']
        for k in (k for k in arrs if k.startswith(f'{name}_')):
            a, b = arrs[k], carrs[k]
            if k == f'{name}_idx':
                assert np.array_equal(b, [v for i in range(len(p) - 2) for v in (i, i + 1, i + 2)]), k
            elif k in (f'{name}_c1', f'{name}_c2'):
                assert np.array_equal(np.array(kept)[b.astype(int)], a.reshape(-1)[p]), k
            else:
                assert b.tobytes() == a.reshape(nv, -1)[p].tobytes(), k
            assert b.dtype == a.dtype and cman[k]['b'] == man[k]['b'], k
        assert cmeta['sets'][name] == {**spec, 'nv': len(p)}
    assert carrs['frames'].tobytes() == arrs['frames'].tobytes()
    ns, o, offs = len(meta['S']), 0, []
    for c in meta['curves']:
        offs.append(o)
        o += ns * c['n']
    for key, k in (('cv_pos', 3), ('cv_quat', 4)):
        flat = arrs[key].reshape(-1)
        want = b''.join(flat[offs[c] * k:(offs[c] + ns * meta['curves'][c]['n']) * k].tobytes() for c in kept)
        assert carrs[key].tobytes() == want, key
    assert cmeta['curves'] == [meta['curves'][c] for c in kept] and cmeta['bones'] == {}
    assert {k: v for k, v in cmeta.items() if k not in ('sets', 'curves', 'bones')} == {
        k: v for k, v in meta.items() if k not in ('sets', 'curves', 'bones')}


def test_the_cut_poses_as_the_whole_data_at_the_picks(row_build, the_cut):
    """Unrounded: expected() rounds to 1e-9 m, so its lists are compared through the same posing before rounding."""
    _, man, arrs = row_build
    chosen, cman, carrs = the_cut
    for x in sf.ROW_POSITIONS:
        at = cs.depth_index(x, len(man['meta']['S']))
        F = cs.frame_at(sf._frames(man, arrs), *at)
        Fc = cs.frame_at(sf._frames(cman, carrs), *at)
        assert np.array_equal(F, Fc)
        for name, spec in man['meta']['sets'].items():
            whole = sf._pose_set(man, arrs, name, spec, F, at)[chosen[name]]
            part = sf._pose_set(cman, carrs, name, cman['meta']['sets'][name], Fc, at)
            assert np.abs(part - whole).max() <= 1e-12, (name, x)


def test_the_cut_passes_the_data_file_reader(written):
    out, _ = written
    man, arrs = datafile.read(out / sf.ROW_MANIFEST_NAME, {i: out / n for i, n in sf.ROW_BIN_NAMES.items()})
    assert [b['id'] for b in man['bins']] == ['body', 'motion'] and man['meta']['timeline'] == 'cycle'
    assert {k for k, e in man.items() if isinstance(e, dict) and e.get('b') == 'motion'} == {'frames', 'cv_pos', 'cv_quat'}
    assert sum(s['nv'] for s in man['meta']['sets'].values()) == 300


def test_cli_rowfixture_writes_under_out(row_build, tmp_path, capsys):
    out = tmp_path / 'fx'
    assert main(['rowfixture', '--data', str(row_build[0]), '--out', str(out)]) == 0
    assert sorted(p.name for p in out.iterdir()) == sorted(FILES)
    assert len(capsys.readouterr().out.strip().splitlines()) == 4


def test_cli_rowfixture_without_a_built_folder_exits_3(tmp_path, capsys):
    assert main(['rowfixture', '--data', str(tmp_path / 'none'), '--out', str(tmp_path / 'fx')]) == 3
    err = capsys.readouterr().err
    assert len(err.splitlines()) == 1 and err.startswith('row: missing file ') and err.endswith(' — check the path\n')
    assert not (tmp_path / 'fx').exists()
