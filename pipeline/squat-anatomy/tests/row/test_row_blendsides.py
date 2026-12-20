"""The build's gate against half a turn (#956): row/skinfixture.py:blend_sides on hand-made frames, then on what
python -m row build writes and on the deltoid it leaves out. Needs no STLs and no rowing data."""
import copy
import re

import numpy as np
import pytest

from row import build
from row import skinfixture as sf

ST = ('thorax', 'clavicle_r', 'scapula_r', 'humerus_r')


def _turned(deg, axis=(0.0, 0.0, 1.0), sign=1.0):
    """A frame at the origin turned ``deg`` about ``axis``: its position, then its xyzw quaternion times ``sign``."""
    h = np.radians(deg) / 2
    return [0.0, 0.0, 0.0, *(sign * np.sin(h) * np.asarray(axis)), sign * np.cos(h)]


def _two(turns, bi=((0, 1, 0, 0),), bw=((128, 127, 0, 0),)):
    """A set 'x' on two frames over len(turns) samples: 'still', the identity, and 'turns', one frame of _turned a
    sample; one vertex with 'still' as its pivot unless ``bi`` and ``bw`` say otherwise."""
    frames = np.array([[_turned(0.0), t] for t in turns], '<f4')
    meta = dict(S=[k / (len(turns) - 1) for k in range(len(turns))], frames=['still', 'turns'],
                sets=dict(x=dict(deform='dqs', frames=['still', 'turns'])))
    return dict(meta=meta), dict(frames=frames, x_bi=np.array(bi, np.uint8), x_bw=np.array(bw, np.uint8))


def test_two_frames_that_stay_on_one_side_have_no_step_and_their_widest_angle():
    (b,) = sf.blend_sides(*_two([_turned(a) for a in (0, 60, 100, 60, 0)]), 'x')
    assert (b['pivot'], b['influence'], b['vertices'].tolist()) == ('still', 'turns', [0])
    assert b['steps'] == [] and b['coarse'] == [] and b['at'] == 2.0
    assert sf.apart_deg(b['dot']) == pytest.approx(100.0, abs=1e-4)
    assert sf.apart_deg(1.0) == 0.0 and sf.apart_deg(-1.0) == 0.0 and sf.apart_deg(0.0) == pytest.approx(180.0)
    assert sf.apart_deg(sf.NEAR_OPPOSITE_W) == pytest.approx(sf.APART_MAX_DEG, abs=1e-5)


def test_a_pair_that_passes_half_a_turn_apart_changes_side_in_that_step():
    """170 to 190 degrees passes 180 between samples 1 and 2, and 210 back to 150 passes it again between 3 and 4;
    at the samples themselves the two are never nearer than 10 degrees to it."""
    (b,) = sf.blend_sides(*_two([_turned(a) for a in (150, 170, 190, 210, 150)]), 'x')
    assert b['steps'] == [1, 3] and b['coarse'] == []
    assert b['at'] in (1.5, 3.5) and sf.apart_deg(b['dot']) == pytest.approx(180.0, abs=1e-3)
    assert sf.where(1.5) == 'half-way from sample 1 to 2' and sf.where(2.0) == 'at sample 2'


def test_a_frame_stored_with_its_sign_turned_over_is_the_same_rotation_and_no_change_of_side():
    """The stored dot changes sign at every sample; the slerp runs to the nearer of the stored end and its negative,
    so the blend's side never changes."""
    man, arrays = _two([_turned(100, sign=s) for s in (1, -1, 1, -1, 1)])
    stored = (arrays['frames'][:, 0, 3:] * arrays['frames'][:, 1, 3:]).sum(-1)
    assert (np.sign(stored) == [1, -1, 1, -1, 1]).all()
    (b,) = sf.blend_sides(man, arrays, 'x')
    assert b['steps'] == [] and b['coarse'] == [] and sf.apart_deg(b['dot']) == pytest.approx(100.0, abs=1e-4)


def test_a_step_that_turns_too_far_for_its_three_readings_is_named_coarse():
    """169 degrees about x to 169 about y: the dot reads the same sign at the step's start, half-way and end, but
    the frame sweeps a quarter turn of its quaternion between them, far more than four times the smallest reading."""
    (b,) = sf.blend_sides(*_two([_turned(169, (1.0, 0.0, 0.0)), _turned(169, (0.0, 1.0, 0.0))]), 'x')
    assert b['steps'] == [] and b['coarse'] == [0]
    # the same sweep with the pair well clear of half a turn is shown to keep its side
    (b,) = sf.blend_sides(*_two([_turned(40, (1.0, 0.0, 0.0)), _turned(40, (0.0, 1.0, 0.0))]), 'x')
    assert b['steps'] == [] and b['coarse'] == []


def test_a_pair_is_a_vertexs_pivot_with_each_other_slot_that_has_weight():
    man, arrays = _two([_turned(a) for a in (0, 30, 0)], bi=((0, 1, 0, 0), (1, 0, 0, 0), (1, 0, 0, 0), (0, 1, 0, 0)),
                       bw=((128, 127, 0, 0), (200, 55, 0, 0), (255, 0, 0, 0), (130, 125, 0, 0)))
    pairs = sf.blend_sides(man, arrays, 'x')
    assert [(b['pivot'], b['influence'], b['vertices'].tolist()) for b in pairs] == [
        ('still', 'turns', [0, 3]), ('turns', 'still', [1])]


@pytest.mark.parametrize('turns, message', [
    ([_turned(a) for a in (150, 170, 190, 210, 150)],
     'set x: turns and its pivot still pass half a turn apart between samples 1 and 2, where the blend changes side '
     r'\(vertices that blend them: 1\)'),
    ([_turned(171)] * 3,
     r'set x: turns and its pivot still stand 171\.0 degrees apart at sample 0, over 170 \(vertices that blend '
     r'them: 1\)'),
    ([_turned(a) for a in (150, 160, 172, 160, 150)],
     r'set x: turns and its pivot still stand 172\.0 degrees apart at sample 2, over 170 \(vertices that blend '
     r'them: 1\)'),
    ([_turned(169, (1.0, 0.0, 0.0)), _turned(169, (0.0, 1.0, 0.0))],
     'set x: turns and its pivot still turn too far between samples 0 and 1 to show that the blend keeps its side '
     r'\(vertices that blend them: 1\)'),
])
def test_the_build_refuses_a_change_of_side_a_pair_too_far_apart_and_a_step_too_coarse(turns, message):
    with pytest.raises(build.BuildRefused, match=message):
        build._blend(*_two(turns), 'x')
    build._blend(*_two([_turned(a) for a in (0, 60, 100, 60, 0)]), 'x')
    build._blend(*_two([_turned(169.9)] * 3), 'x')


def test_what_the_build_writes_keeps_its_side_at_every_step(row_build):
    """Both blended sets of a build from the committed caches: no pair of frames a written vertex blends changes
    side or is too coarse to tell, and the widest stands 27.9 degrees from rest."""
    _, man, arrays = row_build
    widest = {}
    for name in ('st', 'lb'):
        pairs = sf.blend_sides(man, arrays, name)
        assert pairs and all(b['steps'] == [] and b['coarse'] == [] for b in pairs), name
        b = min(pairs, key=lambda b: b['dot'])
        widest[name] = (b['pivot'], b['influence'], round(sf.apart_deg(b['dot']), 1), b['at'])
        assert sum(len(b['vertices']) for b in pairs) >= (arrays[f'{name}_bw'].reshape(-1, 4)[:, 1] > 0).sum()
    assert widest == {'st': ('thorax', 'scapula_r', 17.3, 20.0), 'lb': ('pelvis_rest', 'L4', 27.9, 3.0)}
    assert {f for name in ('st', 'lb') for b in sf.blend_sides(man, arrays, name)
            for f in (b['pivot'], b['influence'])} == {'pelvis_rest', 'L5', 'L4', 'L3', 'L2', 'L1', 'thorax',
                                                       'clavicle_r', 'scapula_r'}


def _with_st(row_build, bi, bw):
    """The build's manifest and arrays with st's slots replaced."""
    man, arrays = copy.deepcopy(row_build[1]), dict(row_build[2])
    arrays['st_bi'], arrays['st_bw'] = np.ascontiguousarray(bi), np.ascontiguousarray(bw)
    return man, arrays


def test_the_deltoid_the_row_leaves_out_is_refused(row_build, upper_cache, shipped):
    """The known answer: with the weights upper.npz keeps for them, 784 of the three deltoid parts' 2,077 vertices
    blend the upper arm with the shoulder blade or the collarbone, which pass half a turn apart twice a stroke."""
    names = [m['name'] for m in shipped.meta['muscles']]
    z = upper_cache
    assert tuple(row_build[1]['meta']['sets']['st']['frames'][:4]) == ST
    changing = {}
    for part in ('acromial', 'clavicular', 'spinal'):
        rows = z['withheld_st_mid'] == names.index(f'Deltoid ({part} part)')
        man, arrays = _with_st(row_build, z['withheld_st_bi'][rows], z['withheld_st_bw'][rows])
        pairs = sf.blend_sides(man, arrays, 'st')
        bad = [b for b in pairs if b['steps']]
        assert bad and all(b['steps'] == [27, 33] and 'humerus_r' in (b['pivot'], b['influence']) for b in bad), part
        assert all(sf.apart_deg(b['dot']) > 179.0 for b in bad), part
        changing[part] = (len(np.unique(np.concatenate([b['vertices'] for b in bad]))), int(rows.sum()))
        with pytest.raises(build.BuildRefused, match='pass half a turn apart between samples 27 and 28, where the '
                                                     'blend changes side'):
            build._blend(man, arrays, 'st')
    assert changing == {'acromial': (247, 603), 'clavicular': (216, 571), 'spinal': (321, 903)}


def test_a_written_vertex_given_a_deltoid_vertexs_weights_stops_the_build(row_build, upper_cache, shipped):
    """Through build.check: one vertex of st with the slots of a deltoid vertex that blends the shoulder blade and
    the upper arm."""
    z = upper_cache
    hum, sca = ST.index('humerus_r'), ST.index('scapula_r')
    deltoid = z['withheld_st_mid'] == [m['name'] for m in shipped.meta['muscles']].index('Deltoid (acromial part)')
    v = int(np.flatnonzero(deltoid & (z['withheld_st_bi'][:, 0] == sca) & (z['withheld_st_bi'][:, 1] == hum)
                           & (z['withheld_st_bw'][:, 1] > 0))[0])
    bi, bw = row_build[2]['st_bi'].reshape(-1, 4).copy(), row_build[2]['st_bw'].reshape(-1, 4).copy()
    bi[0], bw[0] = z['withheld_st_bi'][v], z['withheld_st_bw'][v]
    man, arrays = _with_st(row_build, bi.reshape(row_build[2]['st_bi'].shape), bw.reshape(row_build[2]['st_bw'].shape))
    build.check(row_build[1], row_build[2])
    with pytest.raises(build.BuildRefused, match='set st: humerus_r and its pivot scapula_r pass half a turn apart '
                                                 r'between samples 27 and 28, where the blend changes side '
                                                 r'\(vertices that blend them: 1\)'):
        build.check(man, arrays)


def test_a_muscle_written_that_the_row_leaves_out_or_one_missing_that_it_keeps_stops_the_build(row_build, shipped):
    names = [m['name'] for m in shipped.meta['muscles']]
    man, arrays = copy.deepcopy(row_build[1]), dict(row_build[2])
    mid = arrays['st_mid'].copy()
    kept = int(mid[0])
    mid[mid == kept] = names.index('Deltoid (spinal part)')
    arrays['st_mid'] = mid
    with pytest.raises(build.BuildRefused, match=r'Deltoid \(spinal part\) is written \(\d+ vertices\), and '
                                                 r'row/withheld\.py leaves it out'):
        build.check(man, arrays)
    other = next(int(m) for m in np.unique(row_build[2]['st_mid']) if int(m) != kept)
    mid = row_build[2]['st_mid'].copy()
    mid[mid == kept] = other
    arrays['st_mid'] = mid
    with pytest.raises(build.BuildRefused, match=re.escape(f'{names[kept]} has no vertex in any set, and '
                                                           'row/withheld.py does not leave it out')):
        build.check(man, arrays)
