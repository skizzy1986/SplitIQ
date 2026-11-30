"""core/wrap.py: one segment over one cylinder (the OpenSim port and this project's two additions), a path over
several, and the helpers. Everything is in the cylinder's own frame (axis z) unless a test says otherwise."""
import dataclasses
import warnings

import numpy as np
import pytest

from core import wrap
from core.wrap import INSIDE, MANDATORY, NOWRAP, WRAPPED, Cylinder

R, LENGTH = 0.03, 0.1
EYE = {'bone': np.eye(4)}


def _a(*v):
    return np.array(v, float)


def _radius(p):
    return float(np.hypot(p[0], p[1]))


def _line(y, z1=0.0, z2=0.0):
    """A segment along x at height y: it passes the axis at distance |y|."""
    return _a(-0.1, y, z1), _a(0.1, y, z2)


def _polyline(p1, got, p2):
    code, r1, r2, points, wrap_length = got
    return np.array([p1, *points, r2, p2])


def test_a_line_that_misses_does_not_wrap():
    assert wrap.wrap_line(*_line(0.05), R, LENGTH, None, 0, True) == (NOWRAP, None, None, [], 0.0)


def test_a_line_through_the_cylinder_must_wrap():
    p1, p2 = _line(0.01)
    code, r1, r2, points, wrap_length = wrap.wrap_line(p1, p2, R, LENGTH, None, 0, True)
    assert code == MANDATORY
    assert abs(_radius(r1) - R) < 1e-12 and abs(_radius(r2) - R) < 1e-12
    assert all(abs(_radius(p) - R) < 1e-12 for p in points)
    # the shorter way round: over the side the line passes on
    assert all(p[1] > 0 for p in points) and r1[0] < 0 < r2[0]
    # straight + helix + straight is the taut length, in closed form for a segment square to the axis
    d = np.hypot(0.1, 0.01)
    arc = (np.pi - 2 * np.arctan2(0.01, 0.1)) - 2 * np.arccos(R / d)
    taut = 2 * np.sqrt(d * d - R * R) + R * arc
    assert abs(np.linalg.norm(r1 - p1) + wrap_length + np.linalg.norm(p2 - r2) - taut) < 1e-9
    # the line leaves each end along the tangent
    assert abs((r1 - p1) @ _a(r1[0], r1[1], 0)) < 1e-12 and abs((p2 - r2) @ _a(r2[0], r2[1], 0)) < 1e-12


def test_surface_points_are_two_millimetres_apart_and_stop_short_of_the_second_tangent_point():
    p1, p2 = _line(0.01, -0.02, 0.03)
    code, r1, r2, points, wrap_length = wrap.wrap_line(p1, p2, R, LENGTH, None, 0, True)
    assert code == MANDATORY and len(points) == int(wrap_length / wrap.STEP)
    assert np.array_equal(points[0], r1) and not np.array_equal(points[-1], r2)
    steps = np.linalg.norm(np.diff(np.array([*points, r2]), axis=0), axis=1)
    assert np.allclose(steps, steps[0], rtol=1e-9) and wrap.STEP * 0.99 < steps[0] <= wrap_length / len(points)


@pytest.mark.parametrize('sign', [1, -1])
def test_a_constrained_cylinder_wraps_on_the_named_side(sign):
    # the line passes on the -y side; constrained to -y it wraps there, constrained to +y it is taken round the top
    p1, p2 = _line(-0.01)
    code, r1, r2, points, wrap_length = wrap.wrap_line(p1, p2, R, LENGTH, 1, sign, True)
    assert code > 0
    assert code == (MANDATORY if sign == -1 else WRAPPED)
    assert all(np.sign(p[1]) == sign for p in [r1, *points, r2])
    # the taut length either way: the angle between the two points seen from the axis, less the two tangent angles
    between = np.pi + sign * 2 * np.arctan2(0.01, 0.1)
    assert abs(wrap_length - R * (between - 2 * np.arccos(R / np.hypot(0.1, 0.01)))) < 1e-9


def test_a_constrained_cylinder_and_a_line_that_misses_it():
    """Both ends on the constrained side: no wrap. Both on the other side: the source still wraps, round the
    constrained side, though the line never touches the cylinder (path() takes it as the least added length)."""
    assert wrap.wrap_line(*_line(0.05), R, LENGTH, 1, 1, True)[0] == NOWRAP
    code, r1, r2, points, wrap_length = wrap.wrap_line(*_line(0.05), R, LENGTH, 1, -1, True)
    assert code == WRAPPED and all(p[1] < 0 for p in [*points, r2])
    assert abs(wrap_length - R * (np.pi + 2 * np.arctan2(0.05, 0.1) - 2 * np.arccos(R / np.hypot(0.1, 0.05)))) < 1e-9


def test_no_wrap_when_both_tangent_points_are_beyond_the_cylinders_length():
    assert wrap.wrap_line(*_line(0.01, 0.2, 0.2), R, LENGTH, None, 0, True)[0] == NOWRAP
    assert wrap.wrap_line(*_line(0.01, 0.2, 0.2), R, 0.5, None, 0, True)[0] == MANDATORY


def test_a_point_inside_the_radius_is_refused():
    assert wrap.wrap_line(_a(0.02, 0, 0), _a(0.1, 0.01, 0), R, LENGTH, None, 0, True) == (INSIDE, None, None, [], 0.0)
    assert wrap.wrap_line(_a(-0.1, 0.01, 0), _a(0, 0.029, 0), R, LENGTH, 1, 1, True)[0] == INSIDE


def test_a_segment_parallel_to_the_axis_does_not_wrap():
    assert wrap.wrap_line(_a(0.05, 0, -0.1), _a(0.05, 0, 0.1), R, LENGTH, None, 0, True)[0] == NOWRAP


# ---------------------------------------------------------------- fixed_wrap (this project's)

def test_fixed_wrap_equals_the_port_on_a_short_wrap_of_the_same_direction():
    p1, p2 = _line(0.01)
    code, r1, r2, points, wrap_length = wrap.wrap_line(p1, p2, R, LENGTH, None, 0, True)
    fixed, fixed_length = wrap.fixed_wrap(p1, p2, R, -1)      # over +y from -x to +x is clockwise seen from +z
    assert np.abs(fixed[0] - r1).max() < 1e-6 and np.abs(fixed[-1] - r2).max() < 1e-6
    assert abs(fixed_length - wrap_length) < 1e-6
    assert all(abs(_radius(p) - R) < 1e-12 and abs(p[2]) < 1e-12 for p in fixed)
    assert len(fixed) == int(np.ceil(wrap_length / wrap.STEP)) + 1


def test_fixed_wrap_takes_the_long_way_when_the_line_passes_the_far_side():
    p1, p2 = _line(0.01)
    near, near_length = wrap.fixed_wrap(p1, p2, R, -1)
    far, far_length = wrap.fixed_wrap(p1, p2, R, 1)
    tangents = 2 * np.arccos(R / np.hypot(0.1, 0.01))
    assert abs(near_length - R * (np.pi - 2 * np.arctan2(0.01, 0.1) - tangents)) < 1e-12
    assert abs(far_length - R * (np.pi + 2 * np.arctan2(0.01, 0.1) - tangents)) < 1e-12
    assert all(p[1] > 0 for p in near) and all(p[1] < 0 for p in far)


def test_fixed_wrap_length_goes_to_zero_as_the_line_leaves_the_cylinder():
    lengths = [wrap.fixed_wrap(*_line(R - gap), R, -1)[1] for gap in (1e-3, 1e-5, 1e-7, 1e-9)]
    assert all(a > b for a, b in zip(lengths, lengths[1:])) and lengths[-1] < 2e-5
    assert wrap.fixed_wrap(*_line(R), R, -1) is None and wrap.fixed_wrap(*_line(R + 1e-9), R, -1) is None


def test_fixed_wrap_never_changes_direction_over_a_sweep():
    """The line sweeps from one side of the axis to the other. The port flips to the other side as it crosses;
    the fixed direction keeps winding the same way, and its length grows without a step."""
    offsets = np.linspace(0.029, -0.029, 59)
    lengths, sides = [], []
    for y in offsets:
        pts, length = wrap.fixed_wrap(*_line(y), R, -1)
        ang = np.unwrap([np.arctan2(p[1], p[0]) for p in pts])
        assert np.all(np.diff(ang) < 0), y                             # clockwise all the way
        lengths.append(length)
        port = wrap.wrap_line(*_line(y), R, LENGTH, None, 0, True)[3]
        sides.append(np.sign(port[len(port) // 2][1]))
    assert np.all(np.diff(lengths) > 0) and np.diff(lengths).max() < 0.002
    assert sides[0] == 1 and sides[-1] == -1


def test_fixed_wrap_runs_z_linearly_in_the_unrolled_length():
    p1, p2 = _line(0.01, -0.02, 0.03)
    pts, length = wrap.fixed_wrap(p1, p2, R, -1)
    d = np.hypot(0.1, 0.01)
    arc = R * ((np.pi - 2 * np.arctan2(0.01, 0.1)) - 2 * np.arccos(R / d))
    straight = np.sqrt(d * d - R * R)
    slope = 0.05 / (2 * straight + arc)
    assert abs(pts[0][2] - (-0.02 + slope * straight)) < 1e-12 and abs(pts[-1][2] - (0.03 - slope * straight)) < 1e-12
    assert abs(length - np.hypot(arc, slope * arc)) < 1e-12


@pytest.mark.parametrize('p1, p2', [(_a(0.05, 0, -0.1), _a(0.05, 0, 0.1)), (_a(0.05, 0.01, 0.02), _a(0.05, 0.01, 0.02))],
                         ids=['parallel to the axis', 'of no length'])
def test_fixed_wrap_refuses_a_segment_that_is_one_point_seen_along_the_axis(p1, p2):
    """Outside the radius, with no extent across the axis, there is nothing to wind round: no wrap, and no
    division by that zero extent on the way. wrap_line already gives NOWRAP for the same segments."""
    with warnings.catch_warnings():
        warnings.simplefilter('error')
        assert wrap.fixed_wrap(p1, p2, R, 1) is None and wrap.fixed_wrap(p1, p2, R, -1) is None
        assert wrap.wrap_line(p1, p2, R, LENGTH, None, 0, True)[0] == NOWRAP
        # and so a held path leaves such a span straight
        spans, state = wrap.path([p1, p2], [_cyl((0, 0, 0), lo=0, hi=1, fixed=1)], EYE, held=True)
    assert state == {} and np.array_equal(spans[0], [p1, p2])


# ---------------------------------------------------------------- keep (this project's)

def _sweep_in(keep):
    """p1 comes in along -x from 2 mm outside the radius to 5 mm inside, in 0.1 mm steps."""
    p2 = _a(0.1, 0.02, 0.01)
    out = []
    for k in range(71):
        p1 = _a(-(R + 0.002 - 0.0001 * k), 0.0, 0.0)
        got = wrap.wrap_line(p1, p2, R, LENGTH, None, 0, True, keep=keep)
        out.append((R + 0.002 - 0.0001 * k, got, wrap.resample(_polyline(p1, got, p2), 40) if got[0] > 0 else None))
    return out


def test_keep_wraps_on_a_reduced_radius_when_a_point_is_inside():
    p1, p2 = _a(-(R - 0.001), 0.0, 0.0), _a(0.1, 0.02, 0.01)
    code, r1, r2, points, wrap_length = wrap.wrap_line(p1, p2, R, LENGTH, None, 0, True, keep=True)
    reduced = (R - 0.001) * wrap.KEEP_SHRINK
    assert code == MANDATORY and wrap_length > 0
    assert all(abs(_radius(p) - reduced) < 1e-12 for p in [*points, r2])


def test_keep_is_continuous_as_a_point_comes_inside():
    sweep = _sweep_in(keep=True)
    assert all(got[0] == MANDATORY for _, got, _ in sweep)
    moves = [np.linalg.norm(b[2] - a[2], axis=1).max() for a, b in zip(sweep, sweep[1:])]
    assert max(moves) < 1e-3


def test_without_keep_the_wrap_is_dropped_from_the_first_step_inside():
    sweep = _sweep_in(keep=False)
    codes = [got[0] for d, got, _ in sweep]
    inside = [d < R for d, _, _ in sweep]
    assert codes == [INSIDE if i else MANDATORY for i in inside] and 20 < sum(inside) < 60


def test_keep_gives_up_when_the_point_is_on_the_axis():
    assert wrap.wrap_line(_a(5e-5, 0, 0), _a(0.1, 0.02, 0.01), R, LENGTH, None, 0, True, keep=True)[0] == NOWRAP


def test_the_two_keep_constants_are_the_specs():
    """As literals: the tests above read the constants, so they would follow a drift."""
    assert wrap.KEEP_SHRINK == 1 - 1e-6 and wrap.KEEP_MIN_R == 1e-4


# ---------------------------------------------------------------- path

def _cyl(o, **kw):
    return Cylinder(bone='bone', R=np.eye(3), o=_a(*o), r=R, length=LENGTH, **kw)


# not symmetric about the cylinders, so the middle of each wrap is clear of the axes its state is read from
KNOTS = [_a(-0.1, 0.012, 0.0), _a(0.12, 0.004, 0.0), _a(0.3, 0.01, 0.0)]


def _spy(monkeypatch):
    calls = []
    real = wrap.wrap_line

    def spied(p1, p2, r, *a, **kw):
        calls.append(r)
        return real(p1, p2, r, *a, **kw)
    monkeypatch.setattr(wrap, 'wrap_line', spied)
    return calls


def test_path_without_cylinders_is_the_knots():
    spans, state = wrap.path(KNOTS, [], EYE)
    assert state == {} and [len(s) for s in spans] == [2, 2]
    assert np.array_equal(spans[0], KNOTS[:2]) and np.array_equal(spans[1], KNOTS[1:])


def test_path_over_two_cylinders(monkeypatch):
    calls = _spy(monkeypatch)
    cyls = [_cyl((0, 0, 0), lo=0, hi=1), dataclasses.replace(_cyl((0.2, 0, 0), lo=1, hi=2), r=0.02)]
    spans, state = wrap.path(KNOTS, cyls, EYE)
    assert state == {0: (MANDATORY, 1, 1), 1: (MANDATORY, -1, 1)} and all(len(s) > 2 for s in spans)
    for k, span in enumerate(spans):
        assert np.array_equal(span[0], KNOTS[k]) and np.array_equal(span[-1], KNOTS[k + 1])
    assert all(abs(_radius(p) - R) < 1e-12 for p in spans[0][1:-1])
    assert all(abs(_radius(p - _a(0.2, 0, 0)) - 0.02) < 1e-12 for p in spans[1][1:-1])
    # the 0.5 mm stop: the second pass changes nothing, so there is no third (eight are allowed)
    assert calls == [R, 0.02, R, 0.02]


def test_a_third_pass_follows_only_while_the_length_still_changes_by_half_a_millimetre(monkeypatch):
    """Cylinder 0 is clear of the straight line and cylinder 1 bends the path into it. The first pass wraps only
    cylinder 1; the second adds cylinder 0, and with it 0.70 mm of length: more than the 0.5 mm stop, so a third
    pass follows, which changes nothing. With cylinder 0 two centimetres back the second pass adds 0.47 mm, and
    there is no third."""
    knots = [_a(-0.1, 0.0, 0.0), _a(0.3, 0.0, 0.0)]
    bender = dataclasses.replace(_cyl((0.2, -0.03, 0), lo=0, hi=1), r=0.05)
    calls = _spy(monkeypatch)

    def length(cyls, passes):
        with monkeypatch.context() as m:
            m.setattr(wrap, 'MAX_PASSES', passes)
            spans, _ = wrap.path(knots, cyls, EYE)
        return sum(np.linalg.norm(np.diff(np.array(s), axis=0), axis=1).sum() for s in spans)
    for x, passes, added in ((0.10, 3, 0.70e-3), (0.08, 2, 0.47e-3)):
        cyls = [_cyl((x, 0.034, 0), lo=0, hi=1), bender]
        after = [length(cyls, n) for n in (1, 2, 3)]
        assert abs(after[1] - after[0] - added) < 0.005e-3 and abs(after[2] - after[1]) < 1e-6
        assert (after[1] - after[0] > wrap.PASS_TOL) == (passes == 3)
        calls.clear()
        spans, state = wrap.path(knots, cyls, EYE)
        assert set(state) == {0, 1}
        # per pass after the first: cylinder 0 once, cylinder 1 on the segment before cylinder 0's wrap and after it
        assert calls == [R, 0.05] + [R, 0.05, 0.05] * (passes - 1)


def test_one_cylinder_takes_one_pass(monkeypatch):
    calls = _spy(monkeypatch)
    spans, state = wrap.path(KNOTS, [_cyl((0, 0, 0), lo=0, hi=2)], EYE)
    assert calls == [R] and state == {0: (MANDATORY, 1, 1)}        # the first mandatory wrap ends the search


def test_the_first_two_cylinders_swap_after_a_no_wrap_and_an_inside(monkeypatch):
    calls = _spy(monkeypatch)
    # cylinder 0 is clear of the path; knot 1 lies inside cylinder 1
    cyls = [dataclasses.replace(_cyl((0, 0.1, 0), lo=0, hi=1), r=0.02), _cyl((0.13, 0, 0), lo=1, hi=2)]
    spans, state = wrap.path(KNOTS, cyls, EYE)
    assert state == {} and [len(s) for s in spans] == [2, 2]
    assert calls == [0.02, R, R, 0.02]                              # the second pass tries cylinder 1 first
    assert wrap.codes(KNOTS, cyls, EYE) == [NOWRAP, INSIDE]         # each result stays under its own cylinder


def test_a_wrap_is_tried_only_between_its_two_knots():
    spans, state = wrap.path(KNOTS, [_cyl((0, 0, 0), lo=1, hi=2)], EYE)
    assert state == {} and wrap.codes(KNOTS, [_cyl((0, 0, 0), lo=1, hi=2)], EYE) == [NOWRAP]


def test_cylinders_ride_their_bone():
    T = np.eye(4)
    T[:3, :3] = [[0, -1, 0], [1, 0, 0], [0, 0, 1]]                  # a quarter turn about z
    T[:3, 3] = (0.2, 0.0, 0.05)
    knots = [T[:3, :3] @ k + T[:3, 3] for k in KNOTS]
    there, _ = wrap.path(knots, [_cyl((0, 0, 0), lo=0, hi=1)], {'bone': T})
    here, _ = wrap.path(KNOTS, [_cyl((0, 0, 0), lo=0, hi=1)], EYE)
    assert np.allclose(there[0], np.array(here[0]) @ T[:3, :3].T + T[:3, 3], atol=1e-14)


def test_adjust_keeps_the_tangent_readjustment_for_a_single_cylinder():
    knots = [_a(-0.1, 0.01, -0.03), _a(0.1, 0.012, 0.04), _a(0.3, 0.01, 0.0)]
    alone = _cyl((0, 0, 0), lo=0, hi=1, adjust=True)
    idle = _cyl((0.2, 0.2, 0), lo=1, hi=2)                          # never engages
    with_adjust, _ = wrap.path(knots, [alone], EYE)
    beside, state = wrap.path(knots, [dataclasses.replace(alone, adjust=False), idle], EYE)
    plain, _ = wrap.path(knots, [dataclasses.replace(alone, adjust=False)], EYE)
    assert set(state) == {0}
    assert np.array_equal(with_adjust[0], beside[0])
    assert len(plain[0]) == len(with_adjust[0]) and np.abs(np.array(plain[0]) - with_adjust[0]).max() > 1e-6


def test_held_turns_on_the_fixed_direction_and_the_keep_flag():
    fixed = _cyl((0, 0, 0), lo=0, hi=1, fixed=1)
    assert wrap.path(KNOTS, [fixed], EYE)[1] == {0: (MANDATORY, 1, 1)}                  # the squat's rule: short way
    assert wrap.path(KNOTS, [fixed], EYE, held=True)[1] == {0: (MANDATORY, -1, -1)}    # the long way, under the axis
    inside = [_a(-0.029, 0.0, 0.0), _a(0.1, 0.02, 0.01), KNOTS[2]]
    keep = _cyl((0, 0, 0), lo=0, hi=1, keep=True)
    assert wrap.path(inside, [keep], EYE)[1] == {} and wrap.codes(inside, [keep], EYE) == [INSIDE]
    assert set(wrap.path(inside, [keep], EYE, held=True)[1]) == {0}
    assert wrap.codes(inside, [keep], EYE, held=True) == [MANDATORY]


# ---------------------------------------------------------------- shape, resample, Cylinder

def test_shape_classes():
    assert wrap.shape({}) == 'straight'
    assert wrap.shape({0: (MANDATORY, 1, -1)}) == 'wrapped+-'
    assert wrap.shape({2: (WRAPPED, 1, 1), 1: (MANDATORY, -1, -1)}) == 'wrapped--'      # the lowest-indexed cylinder
    over = wrap.path(KNOTS, [_cyl((0, 0, 0), lo=0, hi=1)], EYE)[1]
    under = wrap.path([k * _a(1, -1, 1) for k in KNOTS], [_cyl((0, 0, 0), lo=0, hi=1)], EYE)[1]
    clear = wrap.path([k + _a(0, 0.1, 0) for k in KNOTS], [_cyl((0, 0, 0), lo=0, hi=1)], EYE)[1]
    assert (wrap.shape(over), wrap.shape(under), wrap.shape(clear)) == ('wrapped++', 'wrapped+-', 'straight')


def test_resample_keeps_the_ends_and_spaces_by_arc_length():
    poly = [_a(0, 0, 0), _a(0.03, 0, 0), _a(0.03, 0.01, 0), _a(0.03, 0.01, 0.06)]
    out = wrap.resample(poly, 10)
    assert out.shape == (11, 3) and np.array_equal(out[0], poly[0]) and np.array_equal(out[-1], poly[-1])
    # arc position of each point along the L-shaped polyline: x, then y, then z
    assert np.allclose(out.sum(1), np.linspace(0, 0.1, 11), atol=1e-15)
    assert np.array_equal(wrap.resample([_a(1, 2, 3), _a(1, 2, 3)], 4), np.tile(_a(1, 2, 3), (5, 1)))


def test_cylinder_is_frozen():
    c = _cyl((0, 0, 0))
    with pytest.raises(dataclasses.FrozenInstanceError):
        c.r = 1.0
    assert (c.axis, c.sign, c.fixed, c.adjust, c.keep, c.name) == (None, 0, 0, False, False, '')
