"""The row's stage registry, and what stage paths writes where: a model only when it passes its gate. The fit
itself (most of an hour) is replaced here by the committed model; tests/row/test_row_pathfit.py runs the real one
on three curves."""
import hashlib
import json
import warnings
from pathlib import Path

import pytest
from _compare import _Max, _walk, compare
from threadpoolctl import threadpool_info

from row import licence
from row import paths as rowpaths
from row.cli import main
from row.model import armrow, pathfit, pathmodel, rowarm
from row.model import stroke as stroke_model
from row.stages import PINS, STAGES
from row.stages import armik as armik_stage
from row.stages import paths as stage
from row.stages import stroke as stroke_stage
from row.stages import motion as motion_stage
from row.stages import tables as tables_stage
from row.stages import upper as upper_stage
from row.stages._io import quiet
from squat.inputs import STL_BUILD


def test_registry():
    assert list(STAGES) == ['paths', 'stroke', 'armik', 'upper', 'motion', 'tables']
    s = STAGES['paths']
    assert s.fn is stage.run and s.outputs == stage.OUTPUTS == ('pathmodel.json',) and s.ci is False
    s = STAGES['stroke']
    assert s.fn is stroke_stage.run and s.outputs == stroke_stage.OUTPUTS == ('stroke.npz',) and s.ci is False
    assert s.needs == 'the rowing data'
    s = STAGES['armik']
    assert s.fn is armik_stage.run and s.outputs == armik_stage.OUTPUTS == ('armik.npz',) and s.ci is False
    assert s.needs == 'the STLs' and 'stroke.npz' in s.inputs
    s = STAGES['upper']
    assert s.fn is upper_stage.run and s.outputs == upper_stage.OUTPUTS == ('upper.npz',) and s.ci is False
    assert s.needs == 'the STLs' and {'stroke.npz', 'armik.npz'} <= set(s.inputs)
    s = STAGES['motion']
    assert s.fn is motion_stage.run and s.outputs == motion_stage.OUTPUTS == ('motion.npz',) and s.ci is False
    assert {'pathmodel.json', 'stroke.npz', 'armik.npz'} <= set(s.inputs)
    s = STAGES['tables']
    assert s.fn is tables_stage.run and s.outputs == tables_stage.OUTPUTS == ('tables.json',) and s.ci is False
    assert s.needs == 'the STLs' and {'stroke.npz', 'armik.npz', 'motion.npz'} <= set(s.inputs)
    assert set(PINS) == {name for s in STAGES.values() for name in s.outputs}
    assert all(len(sha) == 64 and set(sha) <= set('0123456789abcdef') for sha in PINS.values())


def _table(depth, vol_gap, deep, vol):
    """A two-muscle, three-sample judge table (stage upper's form) from per-muscle columns."""
    import numpy as np
    return dict(mids=np.array([0, 1]), depth=np.array(depth, float).T, dv=np.array(vol_gap, float).T,
                dl=np.zeros((3, 2)), deep=np.array(deep, bool).T, vol=np.array(vol, bool).T)


def test_a_miss_on_the_pinned_list_and_no_worse_passes_any_other_refuses():
    """Errata row 21: the stage passes when every miss is pinned and no worse than its figure (2 dp); a new miss
    or a worse one refuses. A pinned miss that has gone is no refusal."""
    names = ['biceps', 'deltoid']
    t = _table(depth=[[2.0, 4.384, 4.1], [1.0, 1.0, 1.0]], vol_gap=[[0.0, 0.0, 0.0], [12.0, 31.27, 3.0]],
               deep=[[False, True, True], [False, False, False]], vol=[[False, False, False], [True, True, False]])
    found = upper_stage.misses(t, names)
    assert found == {('biceps', 'depth'): (4.38, 1), ('deltoid', 'volume'): (31.27, 1)}
    pinned = (('biceps', 'depth', 4.38, 1), ('deltoid', 'volume', 31.27, 1), ('teres', 'depth', 5.0, 3))
    assert upper_stage.beyond(found, pinned) == []
    assert upper_stage.beyond(found, (('biceps', 'depth', 4.37, 1), pinned[1])) == [('biceps', 'depth', 4.38, 1, 4.37)]
    assert upper_stage.beyond(found, pinned[:1]) == [('deltoid', 'volume', 31.27, 1, None)]
    assert upper_stage.beyond(found, (('biceps', 'volume', 50.0, 1), pinned[1])) == [('biceps', 'depth', 4.38, 1, None)]


def test_the_cached_upper_body_misses_nothing_but_its_pinned_list(upper_cache, shipped):
    """From the committed cache: every miss after the repair is pinned at its figure, and nothing else misses."""
    from row import upper_misses
    names = [m['name'] for m in shipped.meta['muscles']]
    t = dict(mids=upper_cache['mids'], depth=upper_cache['after_depth'], dv=upper_cache['after_dv'],
             dl=upper_cache['after_dl'], deep=upper_cache['after_deep'], vol=upper_cache['after_vol'])
    found = upper_stage.misses(t, names)
    assert upper_stage.beyond(found, upper_misses.MISSES) == []
    assert {(m, r): (w, s) for m, r, w, s in upper_misses.MISSES} == found


def test_the_pinned_upper_body_misses_keep_v7s_caps(upper_cache, shipped):
    """Stroke v2's V7: every pinned miss at or under 11.28 mm and 104.06 points. #956: the one depth miss that was
    held past the cap (pectoralis major's sternocostal part, 11.31 mm at sample 35, in humerus_r:0) was a muscle the
    row's data now leaves out (row/withheld.py), so it is judged no more and no row is past the cap."""
    from row import upper_misses, withheld
    assert not [row for row in upper_misses.MISSES if row[1] == 'depth' and row[2] > 11.28]
    assert max(w for m, r, w, s in upper_misses.MISSES if r == 'volume') <= 104.06
    names = [m['name'] for m in shipped.meta['muscles']]
    assert 'Pectoralis major (sternocostal part)' in withheld.MUSCLES
    assert names.index('Pectoralis major (sternocostal part)') not in upper_cache['mids']


def test_the_old_exception_to_v7s_cap_that_is_still_judged_is_a_row_of_the_thigh_list(upper_cache):
    """#906: each depth pin errata row 34 accepted past V7's cap was the thigh at the catch, and became a row of
    row/thigh_contact.py at the same figure and sample. #956: two of the three were pectoralis major's (16.29 mm at
    sample 1 and 14.71 mm at 2), which the row's data leaves out; the external oblique's stays where it landed."""
    from row import thigh_contact, withheld
    for muscle in ('Pectoralis major (sternocostal part)', 'Pectoralis major (abdominal part)'):
        assert muscle in withheld.MUSCLES and muscle not in {r[0] for r in thigh_contact.THIGH}
    muscle, worst, sample = 'External oblique', 15.19, 1
    j = [r[0] for r in thigh_contact.THIGH].index(muscle)
    _, part, samples, w = thigh_contact.THIGH[j]
    assert part.split(':')[0] == 'femur_r' and sample in samples and w == worst, muscle
    assert round(float(upper_cache['thigh_depth'][sample, j]), 2) == worst, muscle


def test_a_muscles_surface_growth_is_its_posed_area_over_its_rest_area_at_its_worst_pose():
    import numpy as np
    from row.model import upper
    rest = np.array([[0.0, 0.0, 0.0], [1.0, 0.0, 0.0], [0.0, 1.0, 0.0]])
    faces = np.array([[0, 1, 2]])
    W = np.array([[1.0, 0.0], [1.0, 0.0], [0.0, 1.0]])            # the third corner on the second frame
    up = np.eye(4)
    up[1, 3] = 1.0
    assert upper.area(rest, faces) == pytest.approx(0.5)
    g, s = upper.surface_growth(rest, W, faces, [[np.eye(4), np.eye(4)], [np.eye(4), up], [np.eye(4), np.eye(4)]])
    assert g == pytest.approx(2.0) and s == 1


def test_the_growth_guard_admits_no_more_than_the_squats_growth_at_2_dp():
    """Spec-759 errata row 22: an (a, b) is admissible only if its muscle's worst surface growth is no more than with
    the squat's own weights, both at 2 dp; with none admissible the muscle keeps the squat's weights."""
    import numpy as np
    from row.model import upper
    assert upper.GROWTH_DP == 2
    assert upper.admissible([2.664, 2.666, 2.67, 1.0], 2.66) == [0, 3]
    assert upper.admissible([3.0, 4.0], 2.0) == []
    # the stage's check on what it writes: a muscle grown past the squat's weights at 2 dp refuses
    before = dict(mids=np.array([0, 1, 2]), growth=np.array([2.0, 1.5, 3.004]))
    after = dict(mids=np.array([0, 1, 2]), growth=np.array([2.004, 1.52, 2.0]))
    assert upper_stage.grown(before, after, ['a', 'b', 'c']) == [('b', 1.52, 1.5)]


def test_no_committed_muscle_grows_more_than_with_the_squats_weights(upper_cache, stroke_cache, armik_cache, shipped):
    """Errata row 22, on the committed cache: each muscle's worst surface growth over the stroke, recomputed from
    upper.npz's own slots and the stroke's poses, is the cached figure and no more than the squat's weights give
    (the squat's figure is checked against the rig itself in test_row_upper.py, which needs the STLs). A muscle
    kept on the squat's weights is not also repaired, and the stage refuses any that grows more."""
    from types import SimpleNamespace

    import numpy as np

    from row.model import upper
    from row.skinfixture import dense
    z = upper_cache
    assert tuple(str(n) for n in z['st_frames']) == upper.ST_FRAMES
    lbf = tuple(str(n) for n in z['lb_frames'])
    rig = SimpleNamespace(st=z['st_rest'], st_W=dense(z['st_bi'], z['st_bw'], len(upper.ST_FRAMES)),
                          st_idx=z['st_idx'], st_mid=z['st_mid'], lb=z['lb_rest'],
                          lb_W=dense(z['lb_bi'], z['lb_bw'], len(lbf)), lb_idx=z['lb_idx'], lb_mid=z['lb_mid'],
                          lb_frames=lbf)
    poses = upper_stage.poses(stroke_cache, armik_cache)
    G, S = upper.growth_table(rig, poses, z['mids'])
    assert np.allclose(G, z['after_growth'], rtol=0, atol=1e-12)
    # The cached sample is checked by value: where samples tie in the last bits, argmax may name another (CI, #940).
    for j, m in enumerate(z['mids']):
        s = int(z['after_growth_at'][j])
        assert abs(upper.growth_at(rig, poses, m, s) - G[j]) <= 1e-12, (int(m), int(S[j]), s)
    assert all(upper.admissible([g], g0) for g, g0 in zip(z['after_growth'], z['before_growth']))
    assert not set(z['kept'].tolist()) & set(z['repaired'].tolist())
    names = [m['name'] for m in shipped.meta['muscles']]
    assert upper_stage.grown(dict(mids=z['mids'], growth=z['before_growth']),
                             dict(mids=z['mids'], growth=z['after_growth']), names) == []


def test_each_committed_cache_is_the_bytes_its_pin_names(paths):
    """Beside the caches, only their licence file (tests/row/test_row_licence.py holds it to row/licence.py)."""
    caches = rowpaths.caches(paths)
    assert sorted(p.name for p in caches.iterdir()) == sorted([*PINS, licence.NAME])
    for name, sha in PINS.items():
        assert hashlib.sha256((caches / name).read_bytes()).hexdigest() == sha, name


def _stamps(d):
    return sorted((p.name, p.stat().st_mtime_ns, p.stat().st_size) for p in d.iterdir())


@pytest.mark.rowing_data
def test_stage_stroke_rewrites_its_cache(paths, need_rowing, tmp_path):
    """Byte for byte on the machine that wrote the cache. On another CPU the solve differs in its last bits, so
    a sha mismatch falls back to tests/_compare.py, within tolerance, and a warning records the drift: the
    squat's pattern (tests/test_stages.py). Nothing is written into pipeline/row/."""
    need_rowing()
    caches = rowpaths.caches(paths)
    before = _stamps(caches)
    lines = []
    out = STAGES['stroke'].fn(paths, caches, tmp_path / 'out', log=lines.append)
    assert list(out) == ['stroke.npz'] and _files(tmp_path / 'out') == ['stroke.npz']
    if hashlib.sha256(out['stroke.npz'].read_bytes()).hexdigest() != PINS['stroke.npz']:
        d, r = compare(out['stroke.npz'], caches / 'stroke.npz')
        warnings.warn(f'stroke/stroke.npz: not bit-exact on this machine (max|diff| {d:.3e}, max rel {r:.3e}); '
                      'matched within tolerance')
    assert _stamps(caches) == before, 'stage stroke wrote into pipeline/row'
    assert any(ln.startswith('events, in the order they fall: catch 0.0000, legsFlat 0.16') for ln in lines)
    assert any(ln.startswith('drive = 1.50647 -0.019648 * spm') for ln in lines)


@pytest.mark.parametrize('error, code', [
    (stroke_model.PoseSolveError('the pose solve did not close at sample 7 (closure 0.250 mm)'), 7),
    (stroke_model.PoseSolveError('the pose solve did not repeat at sample 30 on its second lap (0.0400 mm, 0.0020° '
                                 'from the first)'), 7),
    (stroke_model.StrokeRefused('the data ask for 51.0° of ankle plantarflexion at sample 19; the ankle is modelled '
                                'to 50°'), 6),
])
def test_a_stroke_that_is_refused_writes_nothing_and_says_why_in_one_line(error, code, tmp_path, monkeypatch, capsys):
    def refuse(sh, ctx, root, log=print):
        raise error
    monkeypatch.setattr(stroke_stage, 'require_rowing', lambda paths: tmp_path)
    monkeypatch.setattr(stroke_stage, 'compute', refuse)
    assert main(['stage', 'stroke', '--out-dir', str(tmp_path / 'out')]) == code
    out, err = capsys.readouterr()
    assert out == '' and err == f'row: {error}\n' and not (tmp_path / 'out').exists()


def _json_compare(produced, committed):
    """tests/_compare.py's walk on two JSON files: the same keys, lengths, strings and integers, the floats within
    its tolerance."""
    m = _Max()
    read = lambda p: json.loads(Path(p).read_text(encoding='utf-8'))
    _walk(read(produced), read(committed), Path(committed).name, m)
    return m.abs, m.rel


def _rerun(name, paths, tmp_path, lines, drift=None):
    """One stage re-run from the committed caches into tmp_path: byte for byte on the machine that wrote the
    cache, else within tests/_compare.py's tolerance, or ``drift``'s (which says what it found), with a warning.
    Nothing is written into pipeline/row/. True if every output is the committed bytes."""
    caches = rowpaths.caches(paths)
    before = _stamps(caches)
    out = STAGES[name].fn(paths, caches, tmp_path / 'out', log=lines.append)
    exact = True
    for cache in STAGES[name].outputs:
        if hashlib.sha256(out[cache].read_bytes()).hexdigest() != PINS[cache]:
            exact = False
            if drift:
                found = drift(out[cache], caches / cache)
            else:
                d, r = _json_compare(out[cache], caches / cache) if cache.endswith('.json') else compare(
                    out[cache], caches / cache)
                found = f'max|diff| {d:.3e}, max rel {r:.3e}'
            warnings.warn(f'{name}/{cache}: not bit-exact on this machine ({found}); matched within tolerance')
    assert _files(tmp_path / 'out') == sorted(STAGES[name].outputs)
    assert _stamps(caches) == before, f'stage {name} wrote into pipeline/row'
    return exact


# #956's acceptance list, T-12: two poses within SAME are one pose (deg in any angle, mm in the handle's place). A
# pose of the same cost may be FAR from the committed one and no further. At a sample the committed stroke itself
# reports as a twin, where the rule is flat between two poses, it may be as far as TWIN_FAR. One such pose has been
# measured, OTHER_TWIN_7, 1.887 degrees and 0.988 mm from the committed one, and it is the far end of its flat:
# further along the same line the wrist would bend back past its pin and the pose does not stand. TWIN_FAR is that
# pose's distance and what another arithmetic path has been seen to add to a pose of the same cost (0.32 degrees, at
# sample 8 on eight BLAS threads; 0.2 mm allowed for the handle): a design number. A twin that only the re-run
# reports earns nothing, so a re-run cannot excuse itself.
SAME, FAR, TWIN_FAR = (0.05, 0.1), (1.0, 1.0), (2.2, 1.2)
# Where a solve of the stroke on eight BLAS threads ended at sample 14 (the 23 angles, rad, and the handle's place,
# m): 0.136 degrees from the committed pose in the forearm's turn and the upper arm's, its cost 2.2e-5 higher
OTHER_PATH_14 = (
    -1.1592144291859847, 2.6961005687409747, -0.6524719114950663, -1.9316456250845198, 0.7569512069472504,
    -0.0005452005944799659, -0.20182171570340618, 0.19652906571537762, -0.23645060462278308, -0.07318772200361105,
    0.04883500119040338, 0.10922361192091566, -0.7189800095887189, 0.11216734103690011, -0.02377956204583719,
    -0.2827452374301849, 0.15032536790956533, 0.06104632459765382, -0.3291197461065832, -0.4813861381853003,
    0.06609099857495364, 0.4629042891162138, -0.78415640867584, -0.39956145353577194,
)
# The other pose the rule is flat to at sample 7, which the committed stroke reports as a twin: where a solve of the
# same rule that reached the finish by another route ended (docs/SIMPLIFICATIONS.md, row 24). Its wrist is 1.9
# degrees from the committed pose's and the handle 1 mm away, its cost 2.6e-5 lower
OTHER_TWIN_7 = (
    -2.3017852143342603, 1.058974029905101, -1.3212550329563215, -2.2948207906319062, 0.29071171020074277,
    0.09768360689306271, -0.022966924747911874, 0.19393221743368186, -0.23645060462278308, -0.07318772200351661,
    0.04869924450219559, 0.10910348082142804, -0.7182705765290542, 0.11216734103499552, -0.023510720796938646,
    -0.28267183443525523, 0.15152576030452625, 0.06104632459534101, -0.32911974610636885, -0.48153150628765645,
    0.066281319479513, 0.4625532995864286, -0.7831980876101498, 0.14486236748403192,
)


def _same_stroke(st, grip, produced, committed, far=FAR, twin_far=TWIN_FAR):
    """A solved stroke that is not the committed bytes, held to #956's acceptance list, T-12, against the committed
    one. At each sample its pose is the committed one within SAME, or another pose of the same cost: one that stands
    under the rule in the committed stroke's own context (its neighbours and their forearm turns), costs within
    START_LOWER of the committed pose there and is no further than ``far`` from it, or than ``twin_far`` where the
    committed stroke reports the sample as a twin. The twins the produced stroke reports are not read. Says what it
    found."""
    import numpy as np
    with np.load(produced) as f, np.load(committed) as g:
        assert f.files == g.files, f'armik.npz: members {f.files} != {g.files}'
        assert np.array_equal(f['grip_x'], g['grip_x']), 'armik.npz: the catch grip is not the recorded one'
        new, old = (np.c_[z['x'], z['thumb_base'], z['handle_x']][:-1] for z in (f, g))
        rise = 1e3 * np.abs(f['handle_y'] - g['handle_y'])[:-1]
        fore = g['info'][:-1, armrow.INFO.index('forearm')]
        twin = (g['twin'] > 0)[:-1]
    others = []
    for k in range(len(old)):
        deg = float(np.degrees(np.abs(new[k, :23] - old[k, :23])).max())
        mm = max(1e3 * abs(float(new[k, 23] - old[k, 23])), float(rise[k]))
        if deg <= SAME[0] and mm <= SAME[1]:
            continue
        p = armrow.problem(st, k, grip, armrow.near_of(old, fore, k))
        J, room, _, _ = armrow.rule(new[k], p)
        cost = abs(J - armrow.rule(old[k], p)[0])
        stands = bool(room.min() >= 0.0 and rowarm.finger_margins(p.arm, new[k]).min() >= -1e-6
                      and armrow.outside_bounds(new[k], armrow.bounds(st, k, grip)).max() <= armrow.BOUND_TOL)
        reach = twin_far if twin[k] else far
        assert stands and cost <= armrow.START_LOWER and deg <= reach[0] and mm <= reach[1], (
            f'armik.npz, sample {k}: {deg:.3f} deg and {mm:.3f} mm from the committed pose, '
            f'{"standing" if stands else "not standing"}, its cost {cost:.1e} from the committed pose\'s; '
            f'{"a twin of the committed stroke" if twin[k] else "no twin of the committed stroke"}, so no further '
            f'than {reach[0]:g} deg and {reach[1]:g} mm')
        others.append((deg, mm, cost, k))
    if not others:
        return 'every sample within %g deg and %g mm of the committed stroke' % SAME
    deg, mm, _, k = max(others)
    return (f'{len(others)} of {len(old)} samples on another pose of the same cost (within '
            f'{max(o[2] for o in others):.1e}), the furthest {deg:.3f} deg and {mm:.3f} mm from the committed one, '
            f'at sample {k}')


@pytest.mark.stl
def test_a_stroke_from_another_arithmetic_path_is_the_same_stroke_where_its_poses_cost_the_same(
        arm_stroke, catch_grip, armik_cache, tmp_path):
    """_same_stroke's known answers. At sample 14 the elbow is 30 degrees bent, and the forearm's turn and the upper
    arm's turn about its own length trade at almost no cost: the committed stroke itself; the same with the pose
    another path ended on, 0.136 degrees away at the same cost; that pose with no more than 0.1 degrees allowed
    (refused); and the committed pose with the forearm alone turned half a degree, which does not stand (refused).
    At sample 7, which the committed stroke reports as a twin, its other pose stands at the same cost 1.887 degrees
    away and passes. Three refusals there: the same pose with a twin allowed no more than 1.5 degrees; a pose a
    quarter further along the same line, 2.358 degrees away, which is past the bound and does not stand; and the
    other pose again, reported as a twin by the re-run alone, against a committed stroke that reports none."""
    import math

    import numpy as np
    z = armik_cache

    def stroke(name, k=None, v=None, twins=True):
        x, base, handle = z['x'].copy(), z['thumb_base'].copy(), z['handle_x'].copy()
        if v is not None:
            x[k], base[k], handle[k] = v[:21], v[21:23], v[23]
        np.savez(tmp_path / name, **{**z, 'x': x, 'thumb_base': base, 'handle_x': handle,
                                     'twin': z['twin'] * twins})
        return tmp_path / name
    committed = stroke('committed.npz')
    same = _same_stroke(arm_stroke, catch_grip, committed, committed)
    assert same == 'every sample within 0.05 deg and 0.1 mm of the committed stroke'
    other = stroke('other.npz', 14, np.array(OTHER_PATH_14))
    assert _same_stroke(arm_stroke, catch_grip, other, committed) == (
        '1 of 48 samples on another pose of the same cost (within 2.2e-05), the furthest 0.136 deg and 0.007 mm '
        'from the committed one, at sample 14')
    refused = r'sample %d: %s from the committed pose, %s, its cost %s from'
    with pytest.raises(AssertionError, match=refused % (14, r'0\.136 deg and 0\.007 mm', 'standing', r'2\.2e-05')):
        _same_stroke(arm_stroke, catch_grip, other, committed, far=(0.1, 1.0))
    turned = np.r_[z['x'][14], z['thumb_base'][14], z['handle_x'][14]]
    turned[4] += math.radians(0.5)
    with pytest.raises(AssertionError,
                       match=refused % (14, r'0\.500 deg and 0\.000 mm', 'not standing', r'4\.7e-04')):
        _same_stroke(arm_stroke, catch_grip, stroke('turned.npz', 14, turned), committed)
    assert z['twin'][7] > 0.0
    held, there = np.r_[z['x'][7], z['thumb_base'][7], z['handle_x'][7]], np.array(OTHER_TWIN_7)
    twin = stroke('twin.npz', 7, there)
    assert _same_stroke(arm_stroke, catch_grip, twin, committed) == (
        '1 of 48 samples on another pose of the same cost (within 2.6e-05), the furthest 1.887 deg and 0.988 mm '
        'from the committed one, at sample 7')
    a_twin = r" the committed pose's; a twin of the committed stroke, so no further than %s deg and %s mm"
    no_twin = r" the committed pose's; no twin of the committed stroke, so no further than 1 deg and 1 mm"
    with pytest.raises(AssertionError, match=refused % (7, r'1\.887 deg and 0\.988 mm', 'standing', r'2\.6e-05')
                       + a_twin % (r'1\.5', r'1\.5')):
        _same_stroke(arm_stroke, catch_grip, twin, committed, twin_far=(1.5, 1.5))
    with pytest.raises(AssertionError, match=refused % (7, r'2\.358 deg and 1\.236 mm', 'not standing', r'\S+')
                       + a_twin % (r'2\.2', r'1\.2')):
        _same_stroke(arm_stroke, catch_grip, stroke('further.npz', 7, held + 1.25 * (there - held)), committed)
    # the re-run reports sample 7 as a twin and the committed stroke does not: the re-run's word is not read
    with pytest.raises(AssertionError, match=refused % (7, r'1\.887 deg and 0\.988 mm', 'standing', r'2\.6e-05')
                       + no_twin):
        _same_stroke(arm_stroke, catch_grip, twin, stroke('committed-unreported.npz', twins=False))


@pytest.mark.slow
@pytest.mark.stl
def test_stage_armik_rewrites_its_cache(paths, need_stl, tmp_path, arm_stroke, catch_grip):
    """About half an hour (#956's acceptance list, T-12): the recorded catch grip, the finish by stages from its built
    start,
    the chain outward, the rounds to the forearm's fixed point and the three starts, solved with BLAS on one thread
    as the committed cache was. Byte for byte on the machine that wrote the cache, with that path's own rounds and
    twins. On another arithmetic path the solver takes other steps to the stroke, which _same_stroke then holds to
    the committed one."""
    need_stl(STL_BUILD)
    lines = []
    exact = _rerun('armik', paths, tmp_path, lines,
                   drift=lambda new, old: _same_stroke(arm_stroke, catch_grip, new, old))
    assert any(ln.startswith('catch grip, recorded: objective 0.4890') for ln in lines)
    assert any(ln.startswith("the finish's start, built: 2 of 24 fits end on the pose the rule scores lowest")
               for ln in lines)
    assert any(ln.startswith('the chain outward from the finish: ') for ln in lines)
    starts = [ln for ln in lines if ln.startswith('three starts: ')]
    assert starts[-1].startswith('three starts: 0 lower')
    if exact:
        assert sum(ln.startswith('round ') for ln in lines) == 5 and len(starts) == 2
        assert any(ln.endswith('(sample: degrees apart): 7: 0.20, 8: 0.25, 29: 0.06, 30: 0.05') for ln in lines)


@pytest.mark.slow
@pytest.mark.stl
def test_stage_upper_rewrites_its_cache(paths, need_stl, tmp_path):
    """About a quarter of an hour: the judge with the squat's weights, the repair, the judge again, on the 28
    muscles the row judges (#956: the 46 of row/withheld.py are passed through as the rig is built with them)."""
    need_stl(STL_BUILD)
    lines = []
    _rerun('upper', paths, tmp_path, lines)
    assert 'the row leaves 46 muscles out (row/withheld.py); 28 are judged' in lines
    assert any(ln.startswith('with the squat\'s weights 5 muscles miss a rule') for ln in lines)


@pytest.mark.stl
def test_stage_tables_rewrites_its_cache(paths, need_stl, tmp_path):
    """Seconds: the force, the kinetics, the activation and the readout from the committed caches (the squat's arm
    reads its STLs). The quasi-static moments are in the log, labelled, and Gate 1 is graded there."""
    need_stl(STL_BUILD)
    lines = []
    _rerun('tables', paths, tmp_path, lines)
    assert sum('quasi-static, inertia left out' in ln for ln in lines) == 6
    assert any(ln.startswith('handle force: b 0.700955 puts the peak at s = 0.372') for ln in lines)
    assert sum(ln.endswith(': OUTSIDE') for ln in lines) == 3
    assert all(any(ln.startswith(f'{t}: ') and ln.endswith(': OUTSIDE') for ln in lines)
               for t in ('trunkFinishCoaching', 'hipRange', 'drive32'))


def test_tables_without_the_handle_forces_source_write_nothing_and_say_so(tmp_path, monkeypatch, capsys):
    """Spec-759 W1 step 7: the force's source missing from row/references.py exits 6 with one line."""
    from row import references
    monkeypatch.delitem(references.REFS, 'cerne2012')
    assert main(['stage', 'tables', '--out-dir', str(tmp_path / 'out')]) == 6
    out, err = capsys.readouterr()
    assert out == '' and err == 'row: the handle-force source is not recorded\n' and not (tmp_path / 'out').exists()


def test_tables_with_a_force_that_cannot_be_fitted_write_nothing_and_say_so(tmp_path, monkeypatch, capsys):
    """Errata row 42 (3): a failed fit of the handle force exits 6 with one line. The squat and its context are not
    loaded; compute fits a drive whose handle travels in its first interval (tests/row/test_row_tables.py)."""
    import numpy as np

    from row.model import kinetics
    from row.stages import tables
    monkeypatch.setattr(tables, 'load_shipped', lambda paths: None)
    monkeypatch.setattr(tables, 'Context', lambda paths: None)
    monkeypatch.setattr(tables, 'compute', lambda *args: kinetics.fit(np.r_[0.0, np.ones(19)]))
    assert main(['stage', 'tables', '--out-dir', str(tmp_path / 'out')]) == 6
    out, err = capsys.readouterr()
    assert out == '' and err.startswith('row: the handle force cannot be fitted: ') and err.count('\n') == 1
    assert not (tmp_path / 'out').exists()


@pytest.mark.slow
def test_stage_motion_rewrites_its_cache(paths, tmp_path):
    """About 10 minutes, nothing fetched: the bake from the committed caches, the legs judged at every sample, and
    the self-checks, point by point included (errata rows 34 and 35)."""
    lines = []
    _rerun('motion', paths, tmp_path, lines)
    assert any(ln.startswith('the path model passes its gate') for ln in lines)
    assert any(ln.startswith('point by point, beyond each point\'s own chord point: ') for ln in lines)


NO_POOL = 'no BLAS thread pool here that threadpoolctl can limit: stage armik does not run'


def _blas_threads():
    return [p['num_threads'] for p in threadpool_info() if p['user_api'] == 'blas']


def test_blas_is_on_one_thread_inside_the_arm_solves_limit_and_as_it_was_after():
    """SLSQP's path follows SciPy's BLAS thread count, and the committed cache was solved on one."""
    before = _blas_threads()
    if not before:
        pytest.skip(NO_POOL)
    with armrow.one_blas_thread():
        assert set(_blas_threads()) == {1}
    assert _blas_threads() == before
    with pytest.raises(ZeroDivisionError):
        with armrow.one_blas_thread():
            1 / 0
    assert _blas_threads() == before


@pytest.mark.parametrize('pools, why', [([], 'found no BLAS thread pool to limit'),
                                        ([1, 4], 'one BLAS thread pool stayed on 4 threads')])
def test_an_arm_stage_that_cannot_put_blas_on_one_thread_writes_nothing_and_says_so_in_one_line(
        pools, why, tmp_path, monkeypatch, capsys):
    monkeypatch.setattr(armrow, 'threadpool_info', lambda: [dict(user_api='blas', num_threads=n) for n in pools])
    monkeypatch.setattr(armik_stage, 'compute', lambda *a, **k: pytest.fail('the stage went on to solve'))
    assert main(['stage', 'armik', '--out-dir', str(tmp_path / 'out')]) == 6
    out, err = capsys.readouterr()
    assert out == '' and err == f'row: the arm solve runs with BLAS on one thread and {why}\n'
    assert not (tmp_path / 'out').exists()


def test_an_arm_solve_that_is_refused_leaves_its_partial_solution_and_one_line(tmp_path, monkeypatch, capsys):
    import numpy as np
    if not _blas_threads():
        pytest.skip(NO_POOL)
    found = dict(status=0, pen=0.1834, snug=1.8174, elbow=111.1, target=124.7, edge=0.24, edge_max=0.2513, thumb=-0.02)
    threads = []

    def refuse(sh, ctx, z, log=print, keep=None):
        threads.append(_blas_threads())
        e = armrow.IkNotConverged(19, found)
        e.partial = dict(x=np.zeros((49, 21)), status=np.where(np.arange(49) == 19, 1, 0))
        raise e
    monkeypatch.setattr(armik_stage, 'compute', refuse)
    monkeypatch.setattr(rowpaths, 'out', lambda paths: tmp_path / 'reports')
    assert main(['stage', 'armik', '--out-dir', str(tmp_path / 'out')]) == 7
    out, err = capsys.readouterr()
    assert out == '' and err == ('row: the arm solve did not converge at sample 19: status 0, penetration 0.1834, '
                                 'snug 1.8174, elbow 111.1 against 124.7, ulnar edge 0.2400 of 0.2513 m, thumb -20.0 mm\n')
    assert not (tmp_path / 'out').exists() and _files(tmp_path / 'reports') == ['armik-partial.npz']
    with np.load(tmp_path / 'reports' / 'armik-partial.npz') as z:
        assert z['x'].shape == (49, 21) and z['status'].sum() == 1
    assert len(threads) == 1 and set(threads[0]) == {1}        # the solve ran inside the limit


@pytest.fixture
def fitted(committed_model, tmp_path, monkeypatch):
    """Stage paths with the fit replaced by the committed model, no model file needed, and its reports sent to
    tmp_path instead of out/row/."""
    def compute(sh, om, workers=1, log=print, report=None):
        report.update(curves=[], sha256=pathmodel.sha256(committed_model), seconds=1.0)
        return stage.Result(model=committed_model, report=report)
    monkeypatch.setattr(stage, 'require_model', lambda paths: tmp_path / 'absent.osim')
    monkeypatch.setattr(stage.osim, 'read', lambda path: {})
    monkeypatch.setattr(stage, 'compute', compute)
    monkeypatch.setattr(rowpaths, 'out', lambda paths: tmp_path / 'reports')
    return committed_model


def _files(d):
    return sorted(p.name for p in d.iterdir()) if d.is_dir() else []


def test_a_model_that_passes_is_written_with_its_reports(paths, fitted, gate_report, tmp_path, monkeypatch, capsys):
    seen = []
    monkeypatch.setattr(stage.gate, 'run', lambda model, sh: seen.append(model) or gate_report)
    cache = rowpaths.caches(paths) / 'pathmodel.json'
    before = (cache.stat().st_mtime_ns, hashlib.sha256(cache.read_bytes()).hexdigest())
    assert main(['stage', 'paths', '--out-dir', str(tmp_path / 'out')]) == 0
    out, err = capsys.readouterr()
    assert err == '' and 'GATE: PASS' in out and out.strip().splitlines()[-1].startswith('wrote ')
    assert len(seen) == 1 and seen[0] is fitted
    assert _files(tmp_path / 'out') == ['pathmodel.json'] and _files(tmp_path / 'reports') == ['gate.json', 'paths.json']
    assert (tmp_path / 'out' / 'pathmodel.json').read_bytes() == cache.read_bytes()
    assert json.loads((tmp_path / 'reports' / 'gate.json').read_text(encoding='utf-8'))['ok'] is True
    assert json.loads((tmp_path / 'reports' / 'paths.json').read_text(encoding='utf-8'))['sha256'] == PINS['pathmodel.json']
    # with --out-dir given, the committed cache is not touched
    assert (cache.stat().st_mtime_ns, hashlib.sha256(cache.read_bytes()).hexdigest()) == before


def test_a_model_that_fails_its_gate_is_not_written(fitted, gate_failing, tmp_path, monkeypatch, capsys):
    monkeypatch.setattr(stage.gate, 'run', lambda model, sh: gate_failing)
    out_dir = tmp_path / 'out'
    out_dir.mkdir()
    (out_dir / 'pathmodel.json').write_text('the one before\n', encoding='utf-8')
    assert main(['stage', 'paths', '--out-dir', str(out_dir)]) == 6
    out, err = capsys.readouterr()
    assert 'GATE: FAIL' in out and 'wrote' not in out
    assert len(err.strip().splitlines()) == 1 and err.startswith('row: the gate failed: ') and 'Traceback' not in err
    assert (out_dir / 'pathmodel.json').read_text(encoding='utf-8') == 'the one before\n'       # untouched
    assert _files(tmp_path / 'reports') == ['gate.json', 'pathmodel.failed.json', 'paths.json']
    assert (tmp_path / 'reports' / 'pathmodel.failed.json').read_text(encoding='utf-8') == pathmodel.dump(fitted)
    assert json.loads((tmp_path / 'reports' / 'gate.json').read_text(encoding='utf-8'))['ok'] is False


def test_the_model_is_written_with_its_own_newline_on_any_platform(fitted, gate_report, gate_failing, tmp_path,
                                                                  monkeypatch):
    """The file's bytes are pinned, and Path.write_text turns each newline into the platform's line ending unless
    told otherwise: a run on Windows would write CRLF. Both writes of the model say newline='\\n'."""
    written = {}
    real = Path.write_text

    def spy(self, data, *args, **kw):
        written[self.name] = kw
        return real(self, data, *args, **kw)
    monkeypatch.setattr(Path, 'write_text', spy)
    monkeypatch.setattr(stage.gate, 'run', lambda model, sh: gate_report)
    assert main(['stage', 'paths', '--out-dir', str(tmp_path / 'passed')]) == 0
    monkeypatch.setattr(stage.gate, 'run', lambda model, sh: gate_failing)
    assert main(['stage', 'paths', '--out-dir', str(tmp_path / 'failed')]) == 6
    assert written['pathmodel.json'] == written['pathmodel.failed.json'] == dict(encoding='utf-8', newline='\n')


def test_a_placement_that_is_refused_leaves_its_report_and_nothing_else(fitted, tmp_path, monkeypatch, capsys):
    refusal = ('curve 16 cylinder KnExtVL_at_fem_r: its window along its own x is 0.150 mm wide, under 0.2: sample 29 '
               'fails below it (51.5 mm) and sample 28 above (51.1 mm)')

    def refuse(sh, om, workers=1, log=print, report=None):
        report['curves'] = [dict(curve=0)]
        raise pathfit.PlacementError(refusal)
    monkeypatch.setattr(stage, 'compute', refuse)
    assert main(['stage', 'paths', '--out-dir', str(tmp_path / 'out')]) == 6
    out, err = capsys.readouterr()
    assert out == '' and err == f'row: {refusal}\n'
    assert not (tmp_path / 'out').exists() and _files(tmp_path / 'reports') == ['paths.json']
    report = json.loads((tmp_path / 'reports' / 'paths.json').read_text(encoding='utf-8'))
    assert report['refused'] == refusal and report['curves'] == [dict(curve=0)]


def test_a_thigh_row_names_a_femur_part_and_exactly_the_samples_it_is_over_3_mm():
    """#906: the stage's check of row/thigh_contact.py against what the judge finds, at 2 dp as it compares."""
    import numpy as np
    d = np.zeros(6)
    d[[0, 1, 2, 5]] = [4.0, 3.006, 3.004, 9.0]
    femur = {(0, 'femur_r:1'): d, (1, 'femur_r:1'): np.full(6, 2.0)}
    found = upper_stage.thigh_found(femur, ['a', 'b'])
    assert found == {('a', 'femur_r:1'): ((0, 1, 5), 9.0)}
    rows = (('a', 'femur_r:1', (5, 0, 1), 9.0),)
    assert upper_stage.thigh_off(found, rows) == []
    assert upper_stage.thigh_off(found, (('a', 'femur_r:1', (0, 1), 9.0),)) == [('a', 'femur_r:1', (0, 1), (0, 1, 5))]
    assert upper_stage.thigh_off(found, ()) == [('a', 'femur_r:1', None, (0, 1, 5))]
    assert upper_stage.thigh_off(found, rows + (('b', 'pelvis:3', (2,), 4.0),)) == [('b', 'pelvis:3', (2,), None)]


def test_a_thigh_row_more_than_3_mm_deeper_than_its_record_is_named():
    """#906: a thigh row is a record, not a limit, but the stage names one the judge finds more than THIGH_DEEPER_MM
    deeper than its record (2 dp): exactly 3.0 mm deeper is not named, 3.01 is, a shallower one never."""
    from row.thresholds import THIGH_DEEPER_MM
    assert THIGH_DEEPER_MM == 3.0
    found = {('a', 'femur_r:1'): ((0, 1), 9.0), ('b', 'femur_r:1'): ((2,), 7.0)}
    rows = (('a', 'femur_r:1', (0, 1), 6.0), ('b', 'femur_r:1', (2,), 3.99), ('c', 'femur_r:1', (4,), 5.0))
    assert upper_stage.thigh_deeper(found, rows) == [('b', 'femur_r:1', 3.99, 7.0)]
    assert upper_stage.thigh_deeper(found, (('a', 'femur_r:1', (0, 1), 5.99),)) == [('a', 'femur_r:1', 5.99, 9.0)]
    assert upper_stage.thigh_deeper(found, (('a', 'femur_r:1', (0, 1), 12.0),)) == []


def test_a_thigh_row_is_left_out_for_its_own_muscle_part_and_samples_only(monkeypatch):
    """#906: thigh_skip() names a row's part at that row's samples and for its muscle, nowhere else; thigh_parts()
    gives the ladder each muscle's parts."""
    from row import thigh_contact
    monkeypatch.setattr(thigh_contact, 'THIGH', (('b', 'femur_r:0', (0, 3), 5.0), ('c', 'femur_r:0', (3,), 4.0),
                                                 ('c', 'femur_r:1', (1,), 4.0)))
    names = ['a', 'b', 'c']
    assert upper_stage.thigh_skip(names, 4) == [{1: {'femur_r:0'}}, {2: {'femur_r:1'}}, {},
                                                {1: {'femur_r:0'}, 2: {'femur_r:0'}}]
    assert upper_stage.thigh_parts(names) == {1: {'femur_r:0'}, 2: {'femur_r:0', 'femur_r:1'}}


def test_the_trunk_blend_ends_on_its_first_rung_that_passes_else_on_the_weights_it_had():
    """#906: the quadratic, then the cubic, each held to every rule at every sample (2 dp) and to the growth guard;
    a muscle that passes on neither keeps the weights it had (rung 0). Rows: those weights, the quadratic, the
    cubic."""
    import numpy as np
    from row.model import upper
    ok, deep, wide = np.full(4, 2.0), np.array([2.0, 3.006, 1.0, 1.0]), np.array([0.0, 12.0, 0.0, 0.0])
    zero = np.zeros(4)

    def rung(d, dv, wt=True, g=(1.0, 1.0, 1.0)):
        return upper.blend_rung(np.array(d), np.array(dv), np.zeros((3, 4)), wt, np.array(g), 1.0)
    assert upper.RUNGS == (0, 2, 3)
    assert rung([deep, ok, ok], [zero, zero, zero]) == 2
    assert rung([ok, deep, ok], [zero, zero, zero]) == 3
    assert rung([ok, deep, deep], [zero, zero, zero]) == 0
    assert rung([ok, ok, ok], [zero, wide, zero]) == 3
    assert rung([ok, ok, ok], [zero, wide, zero], wt=False) == 2          # a proxy volume is not judged
    assert rung([ok, ok, ok], [zero, zero, zero], g=(1.0, 1.006, 1.0)) == 3       # grows past the squat's 1.00
    assert rung([ok, ok, ok], [zero, zero, zero], g=(1.0, 1.004, 1.0)) == 2       # the same at 2 dp
    assert rung([ok, np.array([1.0, 3.004, 1.0, 1.0]), ok], [zero, zero, zero]) == 2   # 3.00 at 2 dp passes
