"""row/model/pathfit.py against the pinned OpenSim model: where the cylinders start, and the fit and placement of
three curves. The whole stage takes most of an hour, so the slow test does one curve of each kind."""
import numpy as np
import pytest

from row.model import osim, pathfit, pathmodel, register
from row.stages._io import quiet
from row.thresholds import GATE, PLACE_EDGE_MM, PLACE_MIN_WINDOW_MM

pytestmark = pytest.mark.osim_model

# an inside-radius abort on the pelvis (upper gluteus maximus), a side flip at the knee (vastus lateralis), and
# the switch the fit leaves a whole sample late (medial gastrocnemius)
CURVES = (0, 16, 32)
TWO = (31, 32, 34, 35, 37)          # the gastrocnemius curves: two wrap objects each in the model


@pytest.fixture(scope='module')
def setup(shipped, need_model):
    om = osim.read(need_model())
    return shipped, om, register.fit(shipped, om), pathfit.knots(shipped)


def test_cylinders_start_from_the_model_through_the_registration(setup):
    sh, om, reg, kn = setup
    start = [pathfit.registered(sh, om, reg, ci) for ci in range(54)]
    assert sum(len(row) for row in start) == 30 and sum(1 for row in start if row) == 25
    assert [ci for ci, row in enumerate(start) if len(row) == 2] == list(TWO)
    assert all(c.adjust == (ci in TWO) and c.fixed == 0 and not c.keep for ci, row in enumerate(start) for c in row)
    assert start[13] == [] and start[36] == [] and start[42] == []         # no wrap in the model, or no muscle
    name = {ci: [c.name for c in row] for ci, row in enumerate(start) if row}
    assert name[0] == ['Gmax1_at_pelvis_r'] and name[16] == ['KnExtVL_at_fem_r'] and name[25] == name[24]
    assert name[32] == ['GasMed_at_shank_r', 'GasMed_at_condyles_r'] and name[37] == name[31]
    # sides: -x, all, -y and y as the model states them
    side = {c.name: (c.axis, c.sign) for row in start for c in row}
    assert side['Gmax1_at_pelvis_r'] == (0, -1) and side['KnExt_at_fem_r'] == (None, 0)
    assert side['GasLat_at_shank_r'] == (1, -1) and side['BF_at_gastroc_r'] == (1, 1)
    # a wrap's range of path points becomes a range of knots; without one it may wrap any segment
    assert (start[10][0].lo, start[10][0].hi) == (1, 2) and (start[16][0].lo, start[16][0].hi) == (0, sh.cv[16]['K'])
    # placed on its bone at the bone's scale
    knee = start[16][0]
    assert knee.bone == 'femur_r' and knee.r == pytest.approx(0.025 * reg.bones['femur_r'][0])
    assert np.allclose(knee.R.T @ knee.R, np.eye(3), atol=1e-12) and abs(np.linalg.det(knee.R) - 1) < 1e-12
    assert {c.bone for row in start for c in row} == {'pelvis_rest', 'femur_r', 'tibia_r'}


def test_a_cylinder_that_never_engages_is_dropped_and_no_point_moves(setup):
    sh, om, reg, kn = setup
    curve = pathfit.problem(sh, kn, 19)                                    # adductor longus at the femoral shaft
    start = pathfit.registered(sh, om, reg, 19)
    assert curve.engaged(start).tolist() == [0]
    kept, dropped = pathfit._drop_idle(curve, start, must_be_free=True)
    assert kept == [] and dropped == ['AL_at_femshaft_r']
    assert np.array_equal(curve.points([]), curve.points(start)) and curve.error([]).max() < GATE['point_max']
    cyls, report = pathfit._recipe(sh, om, reg, kn, 19)
    assert cyls == [] and report['fit'] is None and report['placed'] == [] and report['dropped'] == ['AL_at_femshaft_r']


def _same(a, b):
    return (a.name == b.name and np.array_equal(a.R, b.R) and np.array_equal(a.o, b.o) and a.r == b.r
            and a.length == b.length and (a.axis, a.sign, a.lo, a.hi, a.adjust) == (b.axis, b.sign, b.lo, b.hi, b.adjust))


def _generated(model, sh, ci):
    sq = pathmodel.squat(sh)
    return np.array([pathmodel.points(model, ci, pathmodel.frames_for(model, pathmodel.pose(sq.T, i)))[0]
                     for i in range(sh.ns)])


@pytest.mark.slow
def test_three_curves_fit_and_place_the_same_way_twice(setup, committed_model):
    sh, om, reg, kn = setup
    rows = []
    serial = pathfit.cylinders(sh, om, reg, kn, curves=CURVES, log=quiet, report=rows)
    pooled = pathfit.cylinders(sh, om, reg, kn, curves=CURVES, workers=2, log=quiet)
    assert [ci for ci, c in enumerate(serial) if c is not None] == list(CURVES)
    for ci in CURVES:
        assert len(serial[ci]) == len(pooled[ci]) == 1 and _same(serial[ci][0], pooled[ci][0]), ci
        for what, c in (('refitted ', serial[ci][0]), ('committed', committed_model.curves[ci].cylinders[0])):
            print('curve %2d %-18s %s o %s  axis %s  r %.6f' % (ci, c.name, what, np.round(c.o, 6), np.round(c.R[:, 2], 6), c.r))
    rep = {r['curve']: r for r in rows}
    # the fit alone leaves the medial gastrocnemius switching a sample late; placing it is what brings it in
    assert rep[32]['fit']['max_after'] > 20 and rep[16]['fit']['max_after'] < 1 and all(rep[ci]['fit']['kept'] for ci in CURVES)
    assert rep[32]['dropped'] == ['GasMed_at_condyles_r'] and rep[0]['dropped'] == [] and rep[16]['dropped'] == []
    for ci in CURVES:
        (row,) = rep[ci]['placed']
        assert row['max_err_mm'] < 2.5 and row['margin_mm'] > 0.4, row
        curve = pathfit.problem(sh, kn, ci)
        assert curve.error(serial[ci]).max() == row['max_err_mm']
        # the committed bytes rule: a refit must generate the committed model's points, to 0.05 mm on every sample.
        # Its cylinder is printed above and not compared: a centre can move along a direction the samples cannot see
        apart = np.linalg.norm(curve.points(serial[ci]) - _generated(committed_model, sh, ci), axis=-1).max() * 1e3
        assert apart <= 0.05, (ci, apart)
        closed = 0
        for w in row['windows']:
            if not (w['open_lo'] or w['open_hi']):                         # in the middle of a window 0.2 mm or wider
                closed += 1
                assert w['hi'] - w['lo'] >= PLACE_MIN_WINDOW_MM and abs(w['lo'] + w['hi']) / 2 <= 0.03, (ci, w)
            elif not w['open_lo']:
                assert -w['lo'] >= PLACE_EDGE_MM - 0.01
            elif not w['open_hi']:
                assert w['hi'] >= PLACE_EDGE_MM - 0.01
        assert closed >= 1, ci                                             # each of the three has a switch to hold
