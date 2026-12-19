"""row/model/renders.py (spec-759 §7 V11). The renders limited to sample 0 and the views side and medial, into
tmp_path: two PNGs of 1600 x 1000 px, one GLB, and renders.json whose entries match the files; the spike's renderer
keeps its two views (skips without matplotlib). Without matplotlib: where each view looks from, and which samples
are drawn and why. #906: the trunk alone at the catch, from the front and from the side."""
import hashlib
import json

import numpy as np
import pytest

from row.model import renders
from row.spike import render
from row.upper_misses import MISSES


def test_renders_of_one_sample_in_two_views(shipped, ctx, stroke_cache, motion_cache, upper_cache, tmp_path):
    pytest.importorskip('matplotlib')
    from matplotlib.image import imread
    out = tmp_path / 'renders'
    entries = renders.run(shipped, ctx, stroke_cache, motion_cache, upper_cache, out, samples=(0,),
                          views=('side', 'medial'), squat=False, trunk=False, log=lambda *a: None)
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


def test_the_machine_drawn_is_the_erg_tables(shipped, ctx, stroke_cache):
    """Spec-759 errata row 23: the handle 0.495 m across in two straight halves from its centre, each turned 10
    degrees with its end toward the rower; two footrests 0.240 m apart, each 0.133 m wide and 0.32 m long, on the
    footplate's 41 degrees, in the plane the solve laid the sole on (the squat's floor carried with its foot)."""
    from row.model import erg, stroke
    value = dict(zip(erg.ERG, stroke_cache['erg']))
    table = erg.erg(value['ankle_y'], value['handle_y'])
    setup = stroke.setup(shipped, ctx, table, stroke_cache['girdle'])
    parts = renders.machine(table, setup, shipped, (0.5, 0.8), -0.4)
    assert len(parts) == 14 and all(np.array_equal(parts[i][1], parts[i + 1][1][:, ::-1]) for i in range(0, 14, 2))
    seat, rail, right, left, board_r, board_l, chain = (p[0] for p in parts[::2])     # each part twice: two-sided
    b, quarter = np.radians(10.0), 0.495 / 4
    for half, side in ((right, 1.0), (left, -1.0)):
        assert half.mean(0) == pytest.approx([0.5 - quarter * np.tan(b), 0.8, side * quarter], abs=1e-12)
    assert np.ptp(np.r_[right, left][:, 2]) == pytest.approx(0.495 + 2 * 0.016 * np.sin(b), abs=1e-9)
    H = setup.foot['calcn'] @ np.linalg.inv(shipped.static['calcn_r'])
    n = H[:3, :3] @ [0.0, 1.0, 0.0]
    sole = (stroke.foot_bones(shipped, H) - H[:3, 3]) @ n
    for board, side in ((board_r, 1.0), (board_l, -1.0)):
        P = board[:4]                                                            # the top face
        assert np.allclose(board[4:], P - renders.BOARD_T * n, rtol=0, atol=1e-15) and renders.BOARD_T == 0.015
        assert P[:, 2].mean() == pytest.approx(side * 0.120, abs=1e-12)
        assert np.linalg.norm(P[1] - P[0]) == pytest.approx(0.133) and np.linalg.norm(P[2] - P[0]) == pytest.approx(0.32)
        assert np.abs((P - H[:3, 3]) @ n).max() < 1e-12                          # flat, in the sole's plane
        assert np.degrees(np.arctan2(*(P[2] - P[0])[[1, 0]])) % 180 == pytest.approx(41.0)
    # the foot stands on the board as on the squat's floor (y = 0): its lowest bone the same height above it, the
    # plantar soft tissue between
    static = stroke.foot_bones(shipped)[:, 1].min()
    assert sole.min() == pytest.approx(static, abs=1e-9) and 0.005 < static < 0.015
    assert chain[1, 0] == pytest.approx(table['ankle_x']['value'] + table['flywheel_dx']['value'])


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
    assert list(why)[:6] == [0, 4, 8, 10, 19, 34]
    twist = {int(s) for _, _, s, e in motion_cache['twist'] if e > 5.0}
    worst = {s for rule in ('depth', 'volume') for _, _, _, s in sorted((m for m in MISSES if m[1] == rule),
                                                                         key=lambda m: -m[2])[:3]}
    assert set(why) == {0, 4, 8, 10, 19, 34} | twist | worst
    # #956: the pinned list holds three rows of two trunk muscles (the arm's and the shoulder's are left out)
    assert worst == {37, 3}
    assert any('pinned depth miss: External oblique, 5.39 mm' in w for w in why[37])
    assert sum('pinned volume miss: ' in w for w in why[3]) == 2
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


def test_the_trunk_views_look_from_the_front_and_from_the_right():
    """#906: the trunk alone at the catch, from the front and from the rower's right."""
    for view, toward in (('front', [1, 0, 0]), ('side', [0, 0, 1])):
        via, deg, right_only = renders.TRUNK_VIEWS[view]
        T = renders.turned([(np.eye(3), None, None)], deg)[0][0]
        assert np.allclose((T @ render.view_matrix(*render.VIEWS[via]).T)[:, 2], toward) and not right_only
    assert renders.TRUNK_SAMPLE == 0


def test_the_trunk_scene_is_the_lb_set_and_the_bones_on_the_trunks_frames(shipped, motion_cache, upper_cache):
    """#906: what the trunk views draw: the bone groups the trunk's frames carry (thoraxR as upper.npz splits it), the
    lb set, and the mirror of each but the axial groups; nothing of the arm, the legs or the erg."""
    from row.model.squatdata import TRUNK
    groups = {g for g, b in shipped.meta['bones'].items() if b['frame'].lstrip('@') in TRUNK}
    scene = renders.trunk_scene(shipped, motion_cache, upper_cache, 0, right_only=True)
    bones = [L for L in scene if L[2] == render.COL['bone']]
    muscles = [L for L in scene if L[2] == render.COL['muscle']]
    assert len(bones) == len(groups) and len(muscles) == 1
    assert len(muscles[0][0]) == len(upper_cache['lb_rest']) and np.array_equal(muscles[0][1], upper_cache['lb_idx'])
    both = renders.trunk_scene(shipped, motion_cache, upper_cache, 0)
    assert len(both) == len(scene) + 1 + sum(g not in renders.axial(shipped) for g in groups)


def test_the_trunk_views_are_drawn_with_why(shipped, ctx, stroke_cache, motion_cache, upper_cache, tmp_path):
    pytest.importorskip('matplotlib')
    from matplotlib.image import imread
    out = tmp_path / 'renders'
    entries = renders.run(shipped, ctx, stroke_cache, motion_cache, upper_cache, out, samples=(), views=(),
                          squat=False, log=lambda *a: None)
    assert sorted(p.name for p in out.iterdir()) == ['renders.json', 'trunk00_front.png', 'trunk00_side.png']
    assert [e['view'] for e in entries] == ['front', 'side'] and all(e['sample'] == 0 for e in entries)
    for e in entries:
        assert imread(out / e['file']).shape[:2] == (1000, 1600) and 'trunk blend (#906)' in e['why'][0]
