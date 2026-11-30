"""row/model/pathmodel.py: the path model's file form, what it generates at a pose, and the squat it is fitted to.
The first part needs only the shipped squat (a model with knots and no cylinders); the last reads the committed
cache, pipeline/row/pathmodel.json."""
import hashlib
import json

import numpy as np
import pytest
from scipy.spatial.transform import Rotation as Rot

from core import wrap
from row import inputs
from row import paths as rowpaths
from row.model import pathfit, pathmodel
from row.model.pathmodel import PathModelError
from row.model.squatdata import TRUNK
from row.stages import PINS
from squat.cli import GOLDEN_RAW_SHA256


@pytest.fixture(scope='module')
def sh(shipped):
    return shipped


@pytest.fixture(scope='module')
def draft(sh):
    coef, lo, hi = pathfit.pelvis(sh)
    return pathmodel.assemble(sh, coef, lo, hi, pathfit.knots(sh), pathfit.bind_lengths(sh), [[]] * len(sh.cv))


# ---------------------------------------------------------------- the squat, un-balanced

def test_the_ramp_undone_and_redone_is_the_shipped_curve(sh):
    sq = pathmodel.squat(sh)
    ramped = [ci for ci in range(54) if np.any(np.asarray(sh.alpha[ci]) > 0)]
    assert 10 < len(ramped) < 54
    for ci in range(54):
        P, Q = sh.curve(ci)
        assert np.abs(pathmodel.ramp(sh, ci, sq.P[ci]) - P).max() < 1e-12
        back = pathmodel.ramp_quat(sh, ci, pathmodel.ramp_quat(sh, ci, Q, back=True))
        assert np.minimum(np.abs(back - Q), np.abs(back + Q)).max() < 1e-12
        assert (sq.P[ci] is P or np.array_equal(sq.P[ci], P)) == (ci not in ramped)


def test_the_trunk_is_unbalanced_about_the_hip_and_the_leg_is_left_alone(sh):
    sq = pathmodel.squat(sh)
    assert list(sq.T) == [*sh.fn, 'calcn_r', 'toes_r'] and sq.flex.shape == (41,)
    for i in (0, 20, 40):
        Rz = Rot.from_rotvec([0, 0, sh.deltas3[i]]).as_matrix()
        for f in TRUNK:
            shipped = pathmodel.frame_stack(sh)[f][i]
            assert np.allclose(Rz @ sq.T[f][i][:3, :3], shipped[:3, :3], atol=1e-12)
            assert np.allclose(Rz @ (sq.T[f][i][:3, 3] - sh.hips3[i]) + sh.hips3[i], shipped[:3, 3], atol=1e-12)
        assert np.array_equal(sq.T['femur_r'][i], pathmodel.frame_stack(sh)['femur_r'][i])
    # hip flexion read from these frames is the shipped frames' plus the balance angle: 1.47 to 123.07 degrees
    # over the squat, where the shipped (balanced) frames read 3.07 to 118.95
    shipped = np.array([pathmodel.hip_flexion(pathmodel.pose(pathmodel.frame_stack(sh), i)) for i in range(41)])
    assert np.abs(sq.flex - (shipped + np.degrees(sh.deltas3))).max() < 1e-9
    assert (round(sq.flex.min(), 2), round(sq.flex.max(), 2)) == (1.47, 123.07)
    assert (round(shipped.min(), 2), round(shipped.max(), 2)) == (3.07, 118.95)


# ---------------------------------------------------------------- knots, the pelvis frame, bind lengths

def test_knots_are_the_curves_corners_fixed_in_one_bone(sh, draft):
    sq = pathmodel.squat(sh)
    assert len(draft.curves) == 54
    on = {}
    stiff = loose = 0.0
    for ci, c in enumerate(draft.curves):
        assert len(c.knots) == sh.cv[ci]['K'] + 1 and c.nseg == sh.cv[ci]['nseg']
        for k, (bone, X) in enumerate(c.knots):
            assert bone in pathmodel.FRAMES
            on[bone] = on.get(bone, 0) + 1
            world = np.array([G[bone][:3, :3] @ X + G[bone][:3, 3]
                              for G in (pathmodel.frames_for(draft, pathmodel.pose(sq.T, i)) for i in range(41))])
            miss = np.linalg.norm(world - sq.P[ci][:, k * c.nseg], axis=1).max() * 1e3
            if bone in ('femur_r', 'patella_r', 'tibia_r', 'talus_r', 'calcn_r', 'toes_r'):
                stiff = max(stiff, miss)
            else:
                loose = max(loose, miss)
    assert on['toes_r'] == 14 and 'thorax' not in on           # thorax and L1 are one frame; L1 comes first
    assert stiff < 0.1          # mm: leg and foot knots are rigid in their bone to the data's quantisation
    assert loose < 2.5          # mm: pelvis knots in the curves' pelvis frame; the psoas's lumbar knots are the worst


def test_the_curves_pelvis_frame_is_a_cubic_in_hip_flexion(sh, draft):
    sq = pathmodel.squat(sh)
    D = pathfit.pelvis_motion(sh)
    assert np.array_equal(D[0], np.zeros(3)) and abs(np.degrees(D[:, 0])).max() == pytest.approx(0.862, abs=0.001)
    fitted = np.array([[np.polynomial.polynomial.polyval(h, c) for c in draft.coef] for h in sq.flex])
    assert np.degrees(np.abs(fitted[:, 0] - D[:, 0])).max() < 0.014
    assert np.linalg.norm(fitted[:, 1:] - D[:, 1:], axis=1).max() * 1e3 < 0.22
    assert (draft.lo, draft.hi) == (sq.flex.min(), sq.flex.max()) and draft.coef.shape == (3, 4)


def test_frames_for_moves_the_pelvis_only(sh, draft):
    sq = pathmodel.squat(sh)
    for i in (0, 17, 40):
        F = pathmodel.pose(sq.T, i)
        G = pathmodel.frames_for(draft, F)
        assert all(G[f] is F[f] for f in F if f != 'pelvis_rest') and set(G) == set(F)
        M = np.linalg.inv(F['pelvis_rest']) @ G['pelvis_rest']
        assert np.allclose(M, pathmodel.drift(draft.coef, draft.lo, draft.hi, sq.flex[i]), atol=1e-12)
        assert np.allclose(M[2], [0, 0, 1, 0], atol=1e-12) and np.allclose(M[:, 2], [0, 0, 1, 0], atol=1e-12)
    # at sample 0 it is the cubic's value there: small, and not the identity the raw motion is
    d0 = pathmodel.drift(draft.coef, draft.lo, draft.hi, sq.flex[0])
    assert 0 < abs(np.degrees(np.arctan2(d0[1, 0], d0[0, 0]))) < 0.014 and 0 < np.linalg.norm(d0[:2, 3]) * 1e3 < 0.22
    # clamped outside the squat's range
    assert np.array_equal(pathmodel.drift(draft.coef, draft.lo, draft.hi, -40.0), d0)
    assert np.array_equal(pathmodel.drift(draft.coef, draft.lo, draft.hi, 150.0),
                          pathmodel.drift(draft.coef, draft.lo, draft.hi, draft.hi))


def test_bind_lengths_give_the_shipped_sig_at_standing(sh, draft):
    sq = pathmodel.squat(sh)
    Lb = np.array([c.Lb for c in draft.curves])
    assert np.all(Lb > 0)
    free = sh.sig[:, 0] > 0.8201
    L0 = np.array([pathmodel.length(sq.P[ci])[0] for ci in range(54)])
    assert np.abs(np.sqrt(Lb / L0)[free] - sh.sig[free, 0]).max() < 0.001


# ---------------------------------------------------------------- points

def test_points_without_cylinders_are_straight_spans_at_equal_spacing(sh, draft):
    sq = pathmodel.squat(sh)
    G = pathmodel.frames_for(draft, pathmodel.pose(sq.T, 25))
    for ci in (3, 12, 27, 40, 50):
        c = draft.curves[ci]
        P, state = pathmodel.points(draft, ci, G)
        assert P.shape == (sh.cv[ci]['n'], 3) and state == {}
        for k, (bone, X) in enumerate(c.knots):
            assert np.allclose(P[k * c.nseg], G[bone][:3, :3] @ X + G[bone][:3, 3], atol=1e-15)
        steps = np.linalg.norm(np.diff(P, axis=0), axis=1).reshape(-1, c.nseg)
        assert np.allclose(steps, steps[:, :1], rtol=1e-9)
        assert np.abs(P - sq.P[ci][25]).max() * 1e3 < 2.5       # and that is already the shipped curve, to its knots


def test_trace_bends_a_span_over_a_cylinder(sh, draft):
    sq = pathmodel.squat(sh)
    G = pathmodel.frames_for(draft, pathmodel.pose(sq.T, 5))
    c = draft.curves[27]                                        # pelvis to tibia, two straight spans
    a, b = (G[bone][:3, :3] @ X + G[bone][:3, 3] for bone, X in c.knots[:2])
    mid = np.linalg.inv(G['femur_r']) @ np.r_[(a + b) / 2, 1]
    cyl = wrap.Cylinder(bone='femur_r', R=np.eye(3), o=mid[:3] + [0.004, 0, 0], r=0.02, length=0.2, lo=0, hi=1)
    P, state = pathmodel.trace(c.knots, [cyl], c.nseg, G)
    straight, _ = pathmodel.trace(c.knots, [], c.nseg, G)
    assert set(state) == {0} and P.shape == straight.shape
    assert pathmodel.length(P) > pathmodel.length(straight) + 1e-3
    assert np.array_equal(P[[0, c.nseg, -1]], straight[[0, c.nseg, -1]])           # the knots stay
    assert np.array_equal(P[c.nseg:], straight[c.nseg:])                            # and so does the other span


# ---------------------------------------------------------------- step departure

def test_departure_is_small_for_smooth_motion_and_the_jump_for_a_switch():
    s = np.arange(12.0)
    X = np.zeros((12, 5, 3))
    X[:, :, 0] = 0.004 * s[:, None] + 0.0002 * s[:, None] ** 2          # a few mm a step, accelerating
    X[:, :, 1] = np.linspace(0, 0.1, 5)
    J = pathmodel.departure(X)
    assert J.shape == (11,) and J.max() < 0.5 and pathmodel.peaks(J, 15.0) == []
    X[7:, 2, 2] += 0.030                                                 # one point steps 30 mm between 6 and 7
    J = pathmodel.departure(X)
    assert J[6] == pytest.approx(30.0, abs=0.5) and pathmodel.peaks(J, 15.0) == [6]
    assert J[5] == pytest.approx(15.0, abs=0.5) and J[7] == pytest.approx(15.0, abs=0.5)    # half, either side


def test_departure_at_the_ends_and_around_a_cycle():
    X = np.zeros((6, 1, 3))
    X[:, 0, 0] = [0, 0.001, 0.002, 0.003, 0.004, 0.044]                  # the last step jumps 40 mm
    J = pathmodel.departure(X)
    assert J[4] == pytest.approx(39.0) and pathmodel.peaks(J, 15.0) == [4]      # one neighbour stands in at an end
    X[:, 0, 0] = [0, 0.001, 0.002, 0.003, 0.002, 0.0]                    # closes on itself
    assert pathmodel.departure(X, cyclic=True)[0] == pytest.approx(abs(1 - (1 - 2) / 2))


def test_peaks_are_local_maxima_over_the_limit():
    assert pathmodel.peaks(np.array([1, 20, 30, 20, 1, 16, 1.0]), 15.0) == [2, 5]
    assert pathmodel.peaks(np.array([40.0, 1, 1]), 15.0) == [0] and pathmodel.peaks(np.array([1.0, 14.9]), 15.0) == []


# ---------------------------------------------------------------- the file

def _cyl(**kw):
    base = dict(bone='femur_r', R=Rot.from_rotvec([0.3, -1.1, 0.4]).as_matrix(), o=np.array([0.01, -0.4, 0.002]), r=0.025,
                length=0.1, axis=1, sign=-1, lo=1, hi=3, fixed=-1, adjust=True, keep=True, name='A_at_fem_r')
    return wrap.Cylinder(**{**base, **kw})


def test_a_cylinder_goes_to_the_file_and_back():
    c = _cyl()
    rec = pathmodel.record(c)
    assert list(rec) == ['name', 'bone', 'o', 'rotvec', 'r', 'length', 'axis', 'sign', 'lo', 'hi', 'fixed', 'adjust', 'keep']
    assert json.loads(json.dumps(rec)) == rec and np.allclose(rec['rotvec'], [0.3, -1.1, 0.4], atol=1e-15)
    back = pathmodel.cylinder(rec)
    assert np.allclose(back.R, c.R, atol=1e-15) and np.array_equal(back.o, c.o)
    assert (back.bone, back.r, back.length, back.axis, back.sign, back.lo, back.hi, back.fixed, back.adjust, back.keep,
            back.name) == ('femur_r', 0.025, 0.1, 1, -1, 1, 3, -1, True, True, 'A_at_fem_r')
    assert pathmodel.record(_cyl(axis=None, sign=0))['axis'] is None


def test_dump_is_compact_sorted_and_round_trips(sh, draft):
    cyls = [[] for _ in sh.cv]
    cyls[16] = [_cyl(lo=0, hi=sh.cv[16]['K'])]
    switches = [None] * 54
    switches[16] = dict(after=28, before=['straight', 'wrapped+-'], behind=['wrapped--'])
    kn = [list(c.knots) for c in draft.curves]
    model = pathmodel.assemble(sh, draft.coef, draft.lo, draft.hi, kn, [c.Lb for c in draft.curves], cyls, switches)
    text = pathmodel.dump(model)
    assert text.endswith('}\n') and text.count('\n') == 1 and ' ' not in text.replace('wrapped+-', '')
    assert pathmodel.dump(pathmodel.parse(text, sh.cv)) == text
    data = json.loads(text)
    assert list(data) == sorted(data) == ['curves', 'model', 'pelvis', 'squat', 'version'] and data['version'] == 1
    assert list(data['curves'][16]) == ['Lb', 'cylinders', 'knots', 'switch'] and data['curves'][3]['switch'] is None
    assert data['squat'] == {'rawSha256': 'eb15d943be022632eb6a799d53c41b27d857ece4cc21f842d7a9c7b6bc93b6be'}
    assert data['model'] == {'repo': 'stanfordnmbl/opencap-core', 'commit': 'e5d29f12e725a2e14e6e4e85617834685f738753',
                             'path': 'opensimPipeline/Models/LaiUhlrich2022.osim',
                             'sha256': '7499645500d4bca9269f27fd669bd3ed3abbeccd549d87f86cd01119a1a24366'}
    # floats by repr: reading the text back gives the same numbers, to the bit
    assert np.array_equal(pathmodel.parse(text, sh.cv).coef, draft.coef)
    assert all(np.array_equal(a[1], b[1]) for a, b in zip(model.curves[16].knots, draft.curves[16].knots))
    again = model.curves[16].cylinders[0]
    assert again.name == 'A_at_fem_r' and model.curves[16].switch == switches[16]
    assert np.array_equal(again.R, Rot.from_rotvec(data['curves'][16]['cylinders'][0]['rotvec']).as_matrix())
    assert len(pathmodel.sha256(model)) == 64 and pathmodel.sha256(model) != pathmodel.sha256(draft)


def test_load_reads_a_file(sh, draft, tmp_path):
    p = tmp_path / 'pathmodel.json'
    p.write_text(pathmodel.dump(draft), encoding='utf-8')
    assert pathmodel.dump(pathmodel.load(p, sh.cv)) == pathmodel.dump(draft)


@pytest.mark.parametrize('edit, reason', [
    (lambda d: d.update(version=2), 'path model version 2, expected 1'),
    (lambda d: d['curves'].pop(), 'path model has 53 curves, the squat 54'),
    (lambda d: d['curves'][5]['knots'].pop(), 'curve 5: '),
    (lambda d: d['curves'][5]['knots'][0].__setitem__(0, 'humerus_r'), "curve 5: 'humerus_r' is not a frame"),
    (lambda d: d.pop('pelvis'), "not a path model (KeyError: 'pelvis')"),
], ids=['version', 'curve count', 'knot count', 'unknown bone', 'missing key'])
def test_a_file_that_is_not_this_squats_model_is_refused(sh, draft, edit, reason):
    data = json.loads(pathmodel.dump(draft))
    edit(data)
    with pytest.raises(PathModelError) as e:
        pathmodel.parse(json.dumps(data), sh.cv)
    assert reason in str(e.value) and '\n' not in str(e.value)
    with pytest.raises(PathModelError, match='not a path model'):
        pathmodel.parse('{not json', sh.cv)


def test_a_file_that_does_not_name_its_squat_is_refused(sh, draft):
    """The gate compares the squat sha the file names with the shipped data's. A file without one is refused when
    it is read, in one line, and never reaches the gate."""
    data = json.loads(pathmodel.dump(draft))
    del data['squat']
    with pytest.raises(PathModelError) as e:
        pathmodel.parse(json.dumps(data), sh.cv)
    assert str(e.value) == "not a path model (KeyError: 'squat')"
    for squat, reason in (({}, "not a path model (KeyError: 'rawSha256')"), ('eb15d943', 'not a path model (TypeError: '),
                          ({'rawSha256': 7}, 'path model squat.rawSha256 is 7, expected the sha256 of the squat data')):
        with pytest.raises(PathModelError) as e:
            pathmodel.parse(json.dumps({**data, 'squat': squat}), sh.cv)
        assert str(e.value).startswith(reason) and '\n' not in str(e.value)


# ---------------------------------------------------------------- the committed cache

DROPPED = {'AL_at_femshaft_r', 'GasMed_at_condyles_r', 'GasLat_at_condyles_r'}      # engage at no squat sample
SWITCHING = {0, 15, 16, 17, 18, 31, 32, 34, 35, 37}                                 # seven muscles, ten curves
QUADRICEPS, KEPT, TWO_WRAPS = {15, 16, 17, 18}, {0, 31, 32, 34, 35, 37}, {31, 32, 34, 35, 37}


def test_the_committed_cache_is_the_pinned_bytes(paths, committed_model):
    raw = (rowpaths.caches(paths) / 'pathmodel.json').read_bytes()
    assert hashlib.sha256(raw).hexdigest() == PINS['pathmodel.json'] == pathmodel.sha256(committed_model)
    assert pathmodel.dump(committed_model) == raw.decode('utf-8') and raw.endswith(b'}\n') and raw.count(b'\n') == 1


def test_the_committed_model_names_the_squat_and_the_model_file_it_was_fitted_from(committed_model):
    assert committed_model.data['version'] == 1
    assert committed_model.data['squat'] == {'rawSha256': GOLDEN_RAW_SHA256}
    assert committed_model.data['model'] == dict(repo=inputs.OSIM_REPO, commit=inputs.OSIM_COMMIT, path=inputs.OSIM_PATH,
                                                 sha256=inputs.OSIM_SHA256)


def test_the_committed_knots_pelvis_frame_and_bind_lengths_are_the_squats(committed_model, draft, sh):
    """These parts need no model file, so CI recomputes them from the shipped squat. Another CPU may differ in
    the last bits, hence a tolerance: metres and radians."""
    assert len(committed_model.curves) == 54
    for ci, (c, d) in enumerate(zip(committed_model.curves, draft.curves)):
        assert len(c.knots) == sh.cv[ci]['K'] + 1 and c.nseg == sh.cv[ci]['nseg']
        assert [b for b, _ in c.knots] == [b for b, _ in d.knots] and all(b in pathmodel.FRAMES for b, _ in c.knots)
        assert np.allclose([X for _, X in c.knots], [X for _, X in d.knots], rtol=0, atol=1e-9)
        assert c.Lb == pytest.approx(d.Lb, rel=1e-9)
    assert (committed_model.lo, committed_model.hi) == pytest.approx((draft.lo, draft.hi), abs=1e-9)
    # the cubics by what they give over the squat's range, not by their coefficients (the cubic terms are 1e-9)
    flexion = np.linspace(draft.lo, draft.hi, 60)
    motion = [np.array([np.polynomial.polynomial.polyval(flexion, c) for c in m.coef]) for m in (committed_model, draft)]
    assert motion[0].shape == (3, 60) and np.abs(motion[0]).max() > 0.005 and np.abs(motion[0] - motion[1]).max() < 1e-9


def test_the_committed_cylinders_flags_and_switches(committed_model):
    cyls = [(ci, w) for ci, c in enumerate(committed_model.curves) for w in c.cylinders]
    assert len(cyls) == 24 and len({ci for ci, _ in cyls}) == 24
    assert not DROPPED & {w.name for _, w in cyls}
    for ci, w in cyls:
        c = committed_model.curves[ci]
        assert w.bone in ('pelvis_rest', 'femur_r', 'tibia_r') and 0 <= w.lo < w.hi <= len(c.knots) - 1
        assert w.r > 0.01 and w.length > 0.05 and (w.axis, w.sign) in ((None, 0), (0, -1), (1, -1), (1, 1))
        assert np.allclose(w.R.T @ w.R, np.eye(3), atol=1e-12)
    records = [r for c in committed_model.data['curves'] for r in c['cylinders']]
    assert all(set(r) == {'name', 'bone', 'o', 'rotvec', 'r', 'length', 'axis', 'sign', 'lo', 'hi', 'fixed', 'adjust',
                          'keep'} for r in records)
    assert all(type(r['adjust']) is bool and type(r['keep']) is bool and r['fixed'] in (-1, 0, 1) for r in records)
    # the holds: a direction on the four quadriceps cylinders, keep on the six that OpenSim's routine drops
    assert {ci for ci, w in cyls if w.fixed} == QUADRICEPS and {ci for ci, w in cyls if w.keep} == KEPT
    assert {ci for ci, w in cyls if w.adjust} == TWO_WRAPS
    # ten curves carry a switch record, and each says which shapes lie on which side
    assert {ci for ci, c in enumerate(committed_model.curves) if c.switch} == SWITCHING
    for ci in SWITCHING:
        sw = committed_model.curves[ci].switch
        assert set(sw) == {'after', 'before', 'behind'} and 0 <= sw['after'] < 40
        assert sw['before'] and sw['behind'] and not set(sw['before']) & set(sw['behind']) - {'straight'}
        if ci in KEPT:
            assert sw['behind'] == ['straight'] and any(s.startswith('wrapped') for s in sw['before'])
        else:
            assert all(s.startswith('wrapped') for s in sw['behind'])        # a side flip: still wrapped, the other way
