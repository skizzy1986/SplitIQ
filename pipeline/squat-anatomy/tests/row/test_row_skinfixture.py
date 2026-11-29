"""The skinning fixture committed for the web runtime is what row/skinfixture.py writes (#757).

Needs no STLs and no rowing data. The manifest and each bin's raw bytes are compared exactly; the expected
positions to one rounding step (1e-9 m), because they pass through libm (slerp) and BLAS."""
import gzip
import hashlib
import json

import numpy as np
import pytest

from core import datafile
from row import skinfixture as sf
from row.cli import FIXTURE_DIR, main
from row.model import curveskin as cs


@pytest.fixture(scope='module')
def committed(paths):
    return paths.repo / FIXTURE_DIR


@pytest.fixture(scope='module')
def written(tmp_path_factory):
    out = tmp_path_factory.mktemp('cycle')
    return out, sf.write_fixture(out)


@pytest.fixture(scope='module')
def data():
    return sf.build_synthetic()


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
    assert [f.name for f in files] == [sf.MANIFEST_NAME, *sf.BIN_NAMES.values(), sf.EXPECTED_NAME]
    assert sorted(p.name for p in out.iterdir()) == sorted(f.name for f in files)


def test_regeneration_matches_the_committed_inputs_byte_for_byte(written, committed):
    out, _ = written
    assert (out / sf.MANIFEST_NAME).read_bytes() == (committed / sf.MANIFEST_NAME).read_bytes()
    for name in sf.BIN_NAMES.values():
        assert gzip.decompress((out / name).read_bytes()) == gzip.decompress((committed / name).read_bytes()), name


def test_regeneration_matches_the_committed_expected_values(written, committed):
    out, _ = written
    new = json.loads((out / sf.EXPECTED_NAME).read_text(encoding='utf-8'))
    old = json.loads((committed / sf.EXPECTED_NAME).read_text(encoding='utf-8'))
    numeric = ('sets', 'frames')
    assert {k: v for k, v in new.items() if k not in numeric} == {k: v for k, v in old.items() if k not in numeric}
    assert {n: s['deform'] for n, s in new['sets'].items()} == {n: s['deform'] for n, s in old['sets'].items()}
    a, b = _flat(new), _flat(old)
    assert a.shape == b.shape and len(a) > 5000
    # 1.5e-9, not 1e-9: the values are rounded to 1e-9, so a last-bit difference on another CPU that straddles a
    # rounding boundary shows as one whole step, which float subtraction can put a hair over 1e-9
    assert np.abs(a - b).max() <= 1.5e-9


def test_expected_names_the_bytes_it_was_computed_from(committed):
    doc = json.loads((committed / sf.EXPECTED_NAME).read_text(encoding='utf-8'))
    man = (committed / sf.MANIFEST_NAME).read_bytes()
    assert doc['inputs']['manifest_sha256'] == hashlib.sha256(man).hexdigest()
    for lock in json.loads(man)['bins']:
        raw = gzip.decompress((committed / sf.BIN_NAMES[lock['id']]).read_bytes())
        assert doc['inputs']['bins'][lock['id']] == {'rawBytes': len(raw), 'rawSha256': hashlib.sha256(raw).hexdigest()}
        assert (lock['rawBytes'], lock['rawSha256']) == (len(raw), hashlib.sha256(raw).hexdigest())
    assert doc['tolerance_m'] == 1e-5 and doc['positions'] == list(sf.POSITIONS)


def test_written_files_pass_the_data_file_reader(written):
    out, _ = written
    man, arrs = datafile.read(out / sf.MANIFEST_NAME, {i: out / n for i, n in sf.BIN_NAMES.items()})
    meta = man['meta']
    assert meta['timeline'] == 'cycle' and list(man)[-1] == 'bins'
    assert [b['id'] for b in man['bins']] == ['body', 'motion']
    assert {k for k, e in man.items() if isinstance(e, dict) and e.get('b') == 'motion'} == {'frames', 'cv_pos', 'cv_quat'}
    assert arrs['frames'].shape == (sf.NS, len(sf.FRAMES), 7) and arrs['frames'].dtype == np.float32
    assert list(meta['sets']) == ['sk', 'sh', 'mu', 'tr', 'cu']
    assert [s['deform'] for s in meta['sets'].values()] == ['dqs', 'dqs', 'rigid', 'blend2', 'curve']
    assert sum(s['nv'] for s in meta['sets'].values()) == 270


def test_the_cycle_closes(data):
    """Sample NS - 1 repeats sample 0 in every per-sample table (the cycle contract)."""
    manifest, arrays = data
    meta = manifest['meta']
    assert meta['S'] == [i / (sf.NS - 1) for i in range(sf.NS)]
    assert meta['readout'][-1] == meta['readout'][0] and len(meta['readout']) == sf.NS
    assert np.array_equal(arrays['frames'][-1], arrays['frames'][0])
    o = 0
    for c in meta['curves']:
        n = c['n']
        for k, width in (('cv_pos', 3), ('cv_quat', 4)):
            a = arrays[k].reshape(-1, width)[o:o + sf.NS * n].reshape(sf.NS, n, width)
            assert np.array_equal(a[-1], a[0]), k
        assert len(c['sig']) == sf.NS and c['sig'][-1] == c['sig'][0] and n == c['K'] * c['nseg'] + 1
        o += sf.NS * n
    assert o * 3 == arrays['cv_pos'].size and o * 4 == arrays['cv_quat'].size
    for m in meta['muscles']:
        assert m['tendon'] or (len(m['act']) == 1 and len(m['act'][0]) == sf.NS and m['act'][0][-1] == m['act'][0][0])


def test_frames_are_what_the_cases_need(data):
    manifest, arrays = data
    fr = arrays['frames'].astype(float)
    q = {f: fr[:, j, 3:] for j, f in enumerate(sf.FRAMES)}
    p = {f: fr[:, j, :3] for j, f in enumerate(sf.FRAMES)}
    assert np.abs(np.linalg.norm(fr[..., 3:], axis=-1) - 1).max() < 1e-6
    assert np.array_equal(p['root'], np.zeros((sf.NS, 3))) and np.array_equal(q['root'], [[0, 0, 0, 1]] * sf.NS)
    # the stored mirror: p -> (px, py, -pz), q -> (-qx, -qy, qz, qw)
    assert np.array_equal(p['arm_l'], p['arm_r'] * [1, 1, -1])
    assert np.array_equal(q['arm_l'], q['arm_r'] * [-1, -1, 1, 1])
    # 170 degrees from arm_r at every sample, in both hemispheres
    dots = np.einsum('ij,ij->i', q['arm_r'], q['fore_r'])
    assert np.abs(np.abs(dots) - sf.NEAR_OPPOSITE_W).max() < 1e-6
    assert (np.sign(dots) == [1, 1, -1, -1, 1]).all()
    # one rotation, stored with alternating signs
    assert np.array_equal(q['flip'], q['flip'][0] * np.array([1, -1, 1, -1, 1])[:, None])
    # every pair of ta, tb, tc is in opposite hemispheres
    for a, b in (('ta', 'tb'), ('ta', 'tc'), ('tb', 'tc')):
        assert np.abs(np.einsum('ij,ij->i', q[a], q[b]) + 0.5).max() < 1e-6
    assert sf.min_pivot_dot(manifest, arrays, sf.POSITIONS) > sf.MIN_PIVOT_DOT


def test_slots_obey_the_storage_rule(data):
    manifest, arrays = data
    for name in ('sk', 'sh'):
        k = len(manifest['meta']['sets'][name]['frames'])
        bi = arrays[f'{name}_bi'].astype(int)
        bw = arrays[f'{name}_bw'].astype(int)
        assert bi.shape == bw.shape == (manifest['meta']['sets'][name]['nv'], 4)
        assert (bw.sum(1) == 255).all() and bi.max() < k
        assert (np.diff(bw, axis=1) <= 0).all()                        # largest first
        tied = (np.diff(bw, axis=1) == 0) & (bw[:, 1:] > 0)
        assert (np.diff(bi, axis=1)[tied] > 0).all()                    # ties to the lower frame index
        assert (bi[bw == 0] == np.repeat(bi[:, :1], 4, 1)[bw == 0]).all()   # an unused slot repeats slot 0
        W = sf.dense(bi, bw, k)
        assert np.abs(W.sum(1) - 1).max() < 1e-12 and (np.argmax(W, 1) == bi[:, 0]).all()
        used = (bw > 0).sum(1)
        assert set(used) == ({1, 2, 3, 4} if name == 'sk' else {1, 2, 3})


def test_named_cases_carry_their_weights(data):
    manifest, arrays = data
    frames = manifest['meta']['sets']['sk']['frames']
    cases = sf.fixture_cases()
    for label, want in sf.SK_CASES:
        v = cases[label]['vertex']
        got = {frames[arrays['sk_bi'][v, j]]: int(arrays['sk_bw'][v, j]) for j in range(4) if arrays['sk_bw'][v, j]}
        assert got == want, label
    tie = cases[sf.LIVE_TIE]['vertex']
    assert [frames[i] for i in arrays['sk_bi'][tie, :3]] == ['ta', 'tb', 'tc']
    assert [frames[i] for i in arrays['sk_bi'][cases['tie_102_102_51']['vertex'], :3]] == ['chest', 'arm_r', 'trunk']


def test_pack_slots():
    bi, bw = sf.pack_slots([[0.5, 0.5], [0.1, 0.2, ], [1, 0]])
    assert bi.tolist() == [[0, 1, 0, 0], [1, 0, 1, 1], [0, 0, 0, 0]]
    assert bw.tolist() == [[128, 127, 0, 0], [170, 85, 0, 0], [255, 0, 0, 0]]
    # five influences: the four largest are kept and renormalised; ties keep frame order
    bi, bw = sf.pack_slots([[0.2, 0.2, 0.2, 0.2, 0.2], [0.05, 0.4, 0.05, 0.3, 0.2]])
    assert bi.tolist() == [[0, 1, 2, 3], [1, 3, 4, 0]]
    assert bw.tolist() == [[64, 64, 64, 63], [107, 81, 54, 13]]
    # a weight too small to keep a unit of 255 leaves its slot unused
    bi, bw = sf.pack_slots([[0.999, 0.001]])
    assert bi.tolist() == [[0, 0, 0, 0]] and bw.tolist() == [[255, 0, 0, 0]]
    rng = np.random.default_rng(1)
    bi, bw = sf.pack_slots(rng.random((500, 21)) * (rng.random((500, 21)) < 0.3) + np.eye(21)[rng.integers(0, 21, 500)] * 0.01)
    assert (bw.astype(int).sum(1) == 255).all() and (np.diff(bw.astype(int), axis=1) <= 0).all()
    sf.dense(bi, bw, 21)
    with pytest.raises(sf.SkinFixtureError, match='no positive weight'):
        sf.pack_slots([[0, 0, 0]])
    with pytest.raises(sf.SkinFixtureError, match=r'\(N, K\)'):
        sf.pack_slots([0.5, 0.5])


def test_dense_refuses_slots_that_break_the_rule():
    assert sf.dense([[1, 0, 1, 1]], [[170, 85, 0, 0]], 3).tolist() == [[85 / 255, 170 / 255, 0]]
    with pytest.raises(sf.SkinFixtureError, match='names a frame twice'):
        sf.dense([[1, 1, 0, 0]], [[128, 127, 0, 0]], 3)
    with pytest.raises(sf.SkinFixtureError, match='slot 0 is frame 1, argmax is 0'):
        sf.dense([[1, 0, 0, 0]], [[100, 155, 0, 0]], 3)
    # tied largest weights: slot 0 must be the lower frame index, which is what argmax picks
    with pytest.raises(sf.SkinFixtureError, match='slot 0 is frame 2, argmax is 0'):
        sf.dense([[2, 0, 1, 2]], [[85, 85, 85, 0]], 3)


def test_the_live_tie_moves_under_another_pivot(data):
    assert sf.live_tie_shift(*data) > sf.LIVE_TIE_MIN_M


def test_the_mirror_pairs_mirror(data):
    manifest, arrays = data
    doc = sf.expected(manifest, arrays, sf.POSITIONS)
    for x in range(len(sf.POSITIONS)):
        posed = np.array(doc['sets'][sf.MIRROR_SET]['expected'][x])
        for i, j in sf.MIRROR_PAIRS:
            assert np.abs(posed[j] - posed[i] * [1, 1, -1]).max() < 1e-8


def test_expected_is_the_runtime_port(data):
    """Spot checks that expected() is wired to the port: identity, a rigid frame, and both ends of the cycle."""
    manifest, arrays = data
    doc = sf.expected(manifest, arrays, sf.POSITIONS)
    cases = sf.fixture_cases()
    rest = arrays['sk_pos'].astype(float) * sf.POS_SCALE + sf.CENTRE
    fr = arrays['frames'].astype(float)
    for x, pos in enumerate(sf.POSITIONS):
        posed = np.array(doc['sets']['sk']['expected'][x])
        v = cases['identity_root']['vertex']
        assert np.abs(posed[v] - rest[v]).max() < 1e-9
        F = cs.frame_at(fr, *cs.depth_index(pos, sf.NS))
        v = cases['single_arm_r']['vertex']
        M = F[sf.FRAMES.index('arm_r')]
        # 1e-7, not 1e-9: a float32 quaternion is not exactly unit, so the composed matrix is a rotation only to
        # about 1e-8, and core/dqs.py takes the rotation nearest to it
        assert np.abs(posed[v] - (M[:3, :3] @ rest[v] + M[:3, 3])).max() < 1e-7
        assert np.abs(np.array(doc['frames'][x]['arm_r']).reshape(4, 4).T - M).max() < 1e-9
    for s in doc['sets'].values():
        assert np.abs(np.array(s['expected'][0]) - np.array(s['expected'][-1])).max() < 1e-6     # x = 0 and x = 1


def test_cli_fixture_writes_under_out(paths, tmp_path, capsys):
    out = tmp_path / 'fx'
    assert main(['fixture', '--out', str(out)]) == 0
    assert sorted(p.name for p in out.iterdir()) == sorted([sf.MANIFEST_NAME, *sf.BIN_NAMES.values(), sf.EXPECTED_NAME])
    assert len(capsys.readouterr().out.strip().splitlines()) == 4
    assert (paths.repo / FIXTURE_DIR).is_dir()
