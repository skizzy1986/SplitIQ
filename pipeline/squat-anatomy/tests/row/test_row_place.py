"""Placing a wrap cylinder in its window (row/model/pathfit.py: window, target, place), on made-up error
functions: no data. A wrap switch is a step in the error, so the toy errors are steps. And the recipe's two other
refusals, which must come out as one line each."""
import pickle
import re

import numpy as np
import pytest

from core import wrap
from row.fetch import RowDataError
from row.model import pathfit, register
from row.model.pathfit import PlacementError, Window
from row.thresholds import PLACE_EDGE_MM, PLACE_MIN_WINDOW_MM, PLACE_SCAN_MM

FAR, FINE = 40.0, 1.0       # a point error (mm) that fails the gate's 5 mm, and one that passes


class Toy:
    """A curve whose per-sample error is a made-up function of where its one cylinder sits, in mm along the
    cylinder's own x and y."""
    ci = 7

    def __init__(self, fn):
        self.fn = fn
        self.cylinders = (wrap.Cylinder(bone='b', R=np.eye(3), o=np.zeros(3), r=0.02, length=0.1, name='toy'),)

    def error(self, cylinders=None):
        c = (self.cylinders if cylinders is None else cylinders)[0]
        return np.asarray(self.fn(c.o[0] * 1e3, c.o[1] * 1e3), float)


def steps(lo, hi, ylo=None, yhi=None):
    """Sample 0 fails below ``lo``, sample 1 above ``hi`` (along x); samples 2 and 3 the same along y."""
    def fn(x, y):
        return [FAR if x < lo else FINE, FAR + 10 if x > hi else FINE,
                FAR if ylo is not None and y < ylo else FINE, FAR + 10 if yhi is not None and y > yhi else FINE]
    return fn


def test_window_finds_both_edges_of_a_step_on_each_side():
    w = pathfit.window(Toy(steps(-1.3, 0.7)), 0, 0)
    assert not w.open_lo and not w.open_hi
    assert -1.3 <= w.lo <= -1.3 + 0.005 and 0.7 - 0.005 <= w.hi <= 0.7
    assert w.out_lo == (0, FAR) and w.out_hi == (1, FAR + 10)       # the sample that fails just outside each edge


def test_window_is_open_where_nothing_fails_within_the_scan():
    toy = Toy(steps(-1.3, 0.7))
    assert pathfit.window(toy, 0, 1) == Window(-PLACE_SCAN_MM, PLACE_SCAN_MM, True, True)       # y does not matter here
    w = pathfit.window(Toy(steps(-1.3, 99)), 0, 0)
    assert not w.open_lo and w.open_hi and w.hi == PLACE_SCAN_MM and w.out_hi is None
    assert -1.3 <= w.lo <= -1.3 + 0.005


def test_window_is_none_when_nothing_passes():
    assert pathfit.window(Toy(lambda x, y: [FAR]), 0, 0) is None


def test_window_takes_the_nearest_passing_run_when_where_it_is_fails():
    def fn(x, y):
        return [FINE if (1.0 < x < 2.0 or x < -2.6) else FAR]
    w = pathfit.window(Toy(fn), 0, 0)
    assert 1.0 <= w.lo <= 1.005 and 1.995 <= w.hi <= 2.0 and not w.open_lo and not w.open_hi


def test_window_moves_only_the_named_cylinder_along_its_own_axis():
    seen = []

    class Two(Toy):
        def error(self, cylinders=None):
            seen.append([c.o.copy() for c in cylinders])
            return np.array([FINE])
    turned = np.array([[0.0, -1.0, 0.0], [1.0, 0.0, 0.0], [0.0, 0.0, 1.0]])        # own x is the bone's y
    toy = Two(None)
    toy.cylinders = (toy.cylinders[0], wrap.Cylinder(bone='b', R=turned, o=np.array([0.1, 0.2, 0.3]), r=0.02, length=0.1))
    pathfit.window(toy, 1, 0)
    assert all(np.array_equal(cyls[0].tolist(), [0, 0, 0]) for cyls in seen)
    moved = np.array([cyls[1] for cyls in seen]) - [0.1, 0.2, 0.3]
    assert np.allclose(moved[:, [0, 2]], 0, atol=1e-18) and np.isclose(moved[:, 1].min(), -PLACE_SCAN_MM * 1e-3)


def test_target():
    assert pathfit.target(Window(-1.0, 0.6, False, False)) == pytest.approx(-0.2)           # the middle
    assert pathfit.target(Window(-0.3, 3.0, False, True)) == pytest.approx(PLACE_EDGE_MM - 0.3)
    assert pathfit.target(Window(-3.0, 0.3, True, False)) == pytest.approx(0.3 - PLACE_EDGE_MM)
    assert pathfit.target(Window(-2.0, 3.0, False, True)) == 0.0                           # already further in
    assert pathfit.target(Window(-3.0, 0.9, True, False)) == 0.0
    assert pathfit.target(Window(-3.0, 3.0, True, True)) == 0.0                            # open on both sides
    assert pathfit.target(Window(-0.51, 0.49, False, False)) == 0.0                        # under 0.02 mm
    assert pathfit.target(Window(-0.53, 0.47, False, False)) == pytest.approx(-0.03)


def test_place_ends_in_the_middle_of_its_window():
    toy = Toy(steps(-1.3, 0.7))
    cyls, row = pathfit.place(toy, 0)
    assert abs(cyls[0].o[0] * 1e3 - (-0.3)) <= 0.005 and cyls[0].o[1] == 0
    assert row['moved_mm'] == [pytest.approx(-0.3, abs=0.005), 0.0]
    wx, wy = row['windows']
    assert abs(wx['lo'] + wx['hi']) <= 0.01 and wx['hi'] - wx['lo'] == pytest.approx(2.0, abs=0.01)
    assert wy['open_lo'] and wy['open_hi']
    assert row['margin_mm'] == pytest.approx(1.0, abs=0.01) and row['narrowest_mm'] == pytest.approx(2.0, abs=0.01)
    assert (row['curve'], row['cylinder'], row['max_err_mm']) == (7, 'toy', FINE)


def test_place_moves_along_the_narrower_window_first():
    seen = []
    fn = steps(-1.3, 0.7, -0.4, 0.2)                    # x window 2.0 mm wide, y window 0.6

    def recording(x, y):
        seen.append((x, y))
        return fn(x, y)
    cyls, row = pathfit.place(Toy(recording), 0)
    assert np.allclose(cyls[0].o[:2] * 1e3, [-0.3, -0.1], atol=0.005)
    assert row['narrowest_mm'] == pytest.approx(0.6, abs=0.01) and row['margin_mm'] == pytest.approx(0.3, abs=0.01)
    # y went first: x was scanned again from (0, -0.1), and never from (-0.3, 0)
    assert any(x == 0 and abs(y + 0.1) <= 0.005 for x, y in seen)
    assert not any(abs(x + 0.3) <= 0.005 and y == 0 for x, y in seen)


def test_place_stops_after_four_moves(monkeypatch):
    # a window along x that is never centred, whatever the cylinder does: every measurement asks for 0.3 mm more
    monkeypatch.setattr(pathfit, 'window', lambda curve, wi, axis, cylinders=None: (
        Window(-0.2, 0.8, False, False, (0, FAR), (1, FAR)) if axis == 0 else Window(-3.0, 3.0, True, True)))
    cyls, row = pathfit.place(Toy(lambda x, y: [FINE]), 0)
    assert pathfit.MAX_MOVES == 4 and cyls[0].o[0] * 1e3 == pytest.approx(1.2)
    assert row['moved_mm'] == [pytest.approx(1.2), 0.0]


def test_place_leaves_a_cylinder_that_is_already_well_inside():
    cyls, row = pathfit.place(Toy(steps(-2.0, 99)), 0)
    assert np.array_equal(cyls[0].o, np.zeros(3)) and row['moved_mm'] == [0.0, 0.0]
    assert row['margin_mm'] == pytest.approx(2.0, abs=0.005) and row['narrowest_mm'] is None


def test_place_moves_half_a_millimetre_inside_a_single_edge():
    cyls, row = pathfit.place(Toy(steps(-0.2, 99)), 0)
    assert cyls[0].o[0] * 1e3 == pytest.approx(0.3, abs=0.005) and row['margin_mm'] == pytest.approx(0.5, abs=0.01)


def test_place_refuses_a_window_under_the_floor():
    assert PLACE_MIN_WINDOW_MM == 0.2
    with pytest.raises(PlacementError) as e:
        pathfit.place(Toy(steps(-0.05, 0.10)), 0)
    msg = str(e.value)
    # the curve, the cylinder, the axis, the width (0.15 mm less the bisection's 0.005 at each edge), and the
    # two samples that fail either side
    assert re.fullmatch(r'curve 7 cylinder toy: its window along its own x is 0\.1[45]\d mm wide, under 0\.2: '
                        r'sample 0 fails below it \(40\.0 mm\) and sample 1 above \(50\.0 mm\)', msg)


def test_place_refuses_when_no_position_passes():
    with pytest.raises(PlacementError, match='curve 7 cylinder toy: no position within 3 mm either way along its own x'):
        pathfit.place(Toy(lambda x, y: [FAR, FINE]), 0)


# ---------------------------------------------------------------- the recipe's other refusals: one line each

class Idle:
    """A curve whose second cylinder bends the path at no sample, and yet dropping it moves a point (as the
    tangent re-adjustment does when a cylinder is left alone)."""
    ci = 31

    def engaged(self, cyls):
        return np.array([41, 0][:len(cyls)])

    def points(self, cyls):
        return np.full((41, 3, 3), float(len(cyls)))


def test_dropping_an_idle_cylinder_that_moves_a_point_is_a_refusal():
    """Before the fit, dropping a cylinder that never engages must change nothing. If it does the recipe stops
    with its own error (CLI exit 6, one line), not an AssertionError's traceback."""
    a, b = (wrap.Cylinder(bone='b', R=np.eye(3), o=np.zeros(3), r=0.02, length=0.1, name=n) for n in ('A_r', 'B_r'))
    with pytest.raises(PlacementError) as e:
        pathfit._drop_idle(Idle(), [a, b], must_be_free=True)
    assert str(e.value) == 'curve 31: dropping B_r (engaged at no squat sample) moved a point'
    # after the placement the same finding is no refusal: the cylinders stay as they are
    assert pathfit._drop_idle(Idle(), [a, b], must_be_free=False) == ([a, b], [])


def test_a_wrap_object_the_model_file_does_not_define_is_a_bad_model_file():
    """The row's error for a bad model file (CLI exit 5, one line), not a StopIteration from inside the recipe.
    A stage's worker process hands its errors back by pickle, so it must survive that trip."""
    reg = register.Registration(bones={}, curves={3: ('muscle_r', ())})
    osim = dict(muscles={'muscle_r': dict(wraps=[dict(object='Nowhere_r', range=(-1, -1))])}, bodies={'pelvis': []})
    with pytest.raises(RowDataError) as e:
        pathfit.registered(None, osim, reg, 3)
    assert str(e.value) == "model file: muscle_r wraps over 'Nowhere_r', which no body defines" and e.value.kind == 'model'
    back = pickle.loads(pickle.dumps(e.value))
    assert type(back) is RowDataError and (str(back), back.kind) == (str(e.value), 'model')
