"""row/model/renders.py (spec-759 §7 V11). The renders limited to sample 0 and the views side and medial, into
tmp_path: two PNGs of 1600 x 1000 px, one GLB, and renders.json whose entries match the files; the spike's renderer
keeps its two views (skips without matplotlib). Without matplotlib: where each view looks from, and which samples
are drawn and why."""
import hashlib
import json

import numpy as np
import pytest

from row.model import renders
from row.spike import render
from row.upper_misses import MISSES


def test_renders_of_one_sample_in_two_views(shipped, stroke_cache, motion_cache, upper_cache, tmp_path):
    pytest.importorskip('matplotlib')
    from matplotlib.image import imread
    out = tmp_path / 'renders'
    entries = renders.run(shipped, stroke_cache, motion_cache, upper_cache, out, samples=(0,), views=('side', 'medial'),
                          squat=False, log=lambda *a: None)
    assert sorted(p.name for p in tmp_path.rglob('*') if p.is_file()) == ['00.glb', '00_medial.png', '00_side.png',
                                                                           'renders.json']
    for name in ('00_side.png', '00_medial.png'):
        assert imread(out / name).shape[:2] == (1000, 1600)
    assert json.loads((out / 'renders.json').read_text()) == entries and len(entries) == 3
    for e in entries:
        data = (out / e['file']).read_bytes()
        assert e['sha256'] == hashlib.sha256(data).hexdigest() and e['bytes'] == len(data) and e['sample'] == 0
        assert e['why'] == renders.why(motion_cache)[0] and e['why'][0] == renders.SAMPLES[0]
    assert set(render.VIEWS) == {'side', 'three'}


def _looks_from(view):
    """The unit vector toward the camera, in the body's axes (+x anterior, +y up, +z right)."""
    via, deg, _ = renders.VIEWS[view]
    T = renders.turned([(np.eye(3), None, None)], deg)[0][0]
    return (T @ render.view_matrix(*render.VIEWS[via]).T)[:, 2]


def test_each_view_looks_from_where_v11_says():
    assert np.allclose(_looks_from('side'), [0, 0, 1])                  # from the rower's right
    assert np.allclose(_looks_from('medial'), [0, 0, -1])               # the right leg from the inside
    c, s = np.cos(np.radians(20)), np.sin(np.radians(20))
    r = np.sqrt(0.5)
    assert np.allclose(_looks_from('three'), [c * r, s, c * r])         # front right, 20 degrees up
    assert np.allclose(_looks_from('back'), [-c * r, s, c * r])         # rear right, 20 degrees up
    assert renders.VIEWS['medial'][2] and not any(renders.VIEWS[v][2] for v in ('side', 'three', 'back'))


def test_the_samples_drawn_and_why(motion_cache):
    why = renders.why(motion_cache)
    assert list(why)[:6] == [0, 5, 10, 14, 19, 34]
    twist = {int(s) for _, _, s, e in motion_cache['twist'] if e > 5.0}
    worst = {s for rule in ('depth', 'volume') for _, _, _, s in sorted((m for m in MISSES if m[1] == rule),
                                                                         key=lambda m: -m[2])[:3]}
    assert set(why) == {0, 5, 10, 14, 19, 34} | twist | worst
    assert any('pinned depth miss: Pectoralis major (clavicular part), 11.28 mm' in w for w in why[5])
    assert all(why[k] for k in why)


def test_renders_without_matplotlib_exits_3(monkeypatch, tmp_path, capsys):
    from row.cli import main

    def missing():
        raise renders.RendersUnavailable('renders need matplotlib, which the pipeline venv has')
    monkeypatch.setattr(renders, 'require_matplotlib', missing)
    assert main(['renders', '--out', str(tmp_path / 'out')]) == 3
    err = capsys.readouterr().err
    assert err.startswith('row: renders need matplotlib') and len(err.strip().splitlines()) == 1
    assert not (tmp_path / 'out').exists()
