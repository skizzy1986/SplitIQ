"""core/simm.py on made-up SIMM text: what the two readers return, every refusal, the joint transform, and the
spline against cases with a known answer (#906). No model file is read here."""
import math

import numpy as np
import pytest

from core import simm

JOINTS = '''/* a made-up model:
   two lines of comment */
name toy
background_color 0.1 0.2 0.3
beginsegment base
bone base.asc
endsegment
beginsegment arm
endsegment
beginsegment slider   /* carries a point */
endsegment
beginjoint hinge
segments base arm
order t r2 r3 r1
axis1 1.000000 0.000000 0.000000
axis2 0.000000 1.000000 0.000000
axis3 0.000000 0.000000 2.000000
tx constant 0.100000
ty constant 0.200000
tz constant 0.300000
r1 constant 90.0
r2 constant 0.0
r3 function f1(bend)
endjoint
beginjoint slide
segments arm slider
order t r1 r2 r3
axis1 1.0 0.0 0.0
axis2 0.0 1.0 0.0
axis3 0.0 0.0 1.0
tx function f2(bend)
ty constant 0.0
tz constant 0.0
r1 constant 0.0
r2 constant 0.0
r3 constant 0.0
endjoint
begingencoord bend
range -90.000000 180.000000
keys b_key leftmouse_button
default_value 45.000000
endgencoord
begingencoord spare
range 0.0 10.0
endgencoord
beginfunction f1
(-360.000000,-720.000000)
( 360.000000, 720.000000)
endfunction
beginfunction f2
(0.0, 0.0) (90.0, 0.01)
(180.0, 0.04)
endfunction
beginwrapobject can
wraptype cylinder
segment arm
visible no
xyz_body_rotation 90.00 0.00 -45.00
translation 0.0000 -0.1000 0.0100
radius 0.0200
height 0.0500
quadrant -x
endwrapobject
beginwrapobject ball
wraptype sphere
segment base
active no
radius 0.0300
endwrapobject
beginwrapobject egg
wraptype ellipsoid
segment base
radius 0.0100 0.0200 0.0300
quadrant +Y
endwrapobject
beginwrapobject ring
wraptype torus
segment arm
radius 0.0040 0.0080
endwrapobject
'''.replace('\n', '\r\n')

MUSCLES = '''/* made-up muscles */
beginmuscle defaultmuscle
begintendonforcelengthcurve
(-10.0, 0.0)
(0.0, 0.0)
endtendonforcelengthcurve
max_contraction_velocity 10.0
endmuscle
beginmuscle flexor
beginpoints
 0.01000 -0.02000  0.03000 segment base
 0.00000 -0.10000  0.00500 segment arm  ranges 1 bend (    0.00,   90.00)
-0.00100  0.00000  0.00000 segment slider
endpoints
begingroups
elbow
endgroups
max_force   100.000
optimal_fiber_length 0.10000
visible yes
wrapobject can axial range 1 2
wrapobject ball
endmuscle
beginmuscle strap
beginpoints
0 0 0 segment base
0 -0.2 0 segment arm
endpoints
begingroups elbow forearm endgroups
wrapobject egg range 1 2
endmuscle
'''


def test_reads_the_joint_file_with_angles_in_radians_and_function_tables_as_given():
    j = simm.read_joints(JOINTS)
    assert j['segments'] == ('base', 'arm', 'slider') and list(j['joints']) == ['hinge', 'slide']
    h = j['joints']['hinge']
    assert (h['parent'], h['child'], h['order']) == ('base', 'arm', ('t', 'r2', 'r3', 'r1'))
    assert h['axes'] == ((1.0, 0.0, 0.0), (0.0, 1.0, 0.0), (0.0, 0.0, 2.0))
    assert h['components'] == dict(tx=('constant', 0.1), ty=('constant', 0.2), tz=('constant', 0.3),
                                   r1=('constant', math.pi / 2), r2=('constant', 0.0), r3=('function', 'f1', 'bend'))
    assert j['joints']['slide']['components']['tx'] == ('function', 'f2', 'bend')
    assert j['coordinates'] == dict(bend=dict(range=(-math.pi / 2, math.pi), default=math.pi / 4),
                                    spare=dict(range=(0.0, math.radians(10.0)), default=None))
    assert j['functions'] == dict(f1=((-360.0, 360.0), (-720.0, 720.0)), f2=((0.0, 90.0, 180.0), (0.0, 0.01, 0.04)))
    assert j['wraps']['can'] == dict(type='cylinder', segment='arm', active=True, rotation=(math.pi / 2, 0.0, -math.pi / 4),
                                     translation=(0.0, -0.1, 0.01), radii=(0.02,), height=0.05, quadrant='-x')
    assert j['wraps']['ball'] == dict(type='sphere', segment='base', active=False, rotation=(0.0, 0.0, 0.0),
                                      translation=(0.0, 0.0, 0.0), radii=(0.03,), height=None, quadrant='all')
    assert (j['wraps']['egg']['radii'], j['wraps']['egg']['quadrant']) == ((0.01, 0.02, 0.03), '+y')
    assert (j['wraps']['ring']['type'], j['wraps']['ring']['radii']) == ('torus', (0.004, 0.008))


def test_reads_the_muscle_file_with_on_off_ranges_and_wrap_references():
    rows = simm.read_muscles(MUSCLES, simm.read_joints(JOINTS))
    assert list(rows) == ['flexor', 'strap']                    # SIMM's default muscle is not a row
    f = rows['flexor']
    assert f['points'] == [dict(location=(0.01, -0.02, 0.03), segment='base', range=None),
                           dict(location=(0.0, -0.1, 0.005), segment='arm', range=('bend', 0.0, math.pi / 2)),
                           dict(location=(-0.001, 0.0, 0.0), segment='slider', range=None)]
    assert f['wraps'] == [dict(object='can', method='axial', range=(1, 2)), dict(object='ball', method=None, range=None)]
    assert rows['strap']['wraps'] == [dict(object='egg', method=None, range=(1, 2))]
    assert [p['segment'] for p in rows['strap']['points']] == ['base', 'arm']


def _rx(a):
    return np.array([[1, 0, 0], [0, math.cos(a), -math.sin(a)], [0, math.sin(a), math.cos(a)]])


def _rz(a):
    return np.array([[math.cos(a), -math.sin(a), 0], [math.sin(a), math.cos(a), 0], [0, 0, 1]])


def test_the_joint_transform_is_the_translation_then_the_rotations_in_the_files_order():
    j = simm.read_joints(JOINTS)
    M = simm.joint_transform(j['joints']['hinge'], dict(bend=math.radians(30.0)), j['functions'])
    # order t r2 r3 r1: r2 is 0, r3 is f1(30) = 60 degrees about the third axis (2 z, normalised), r1 is 90 about x
    assert np.allclose(M[:3, :3], _rz(math.radians(60.0)) @ _rx(math.pi / 2), atol=1e-12)
    assert np.allclose(M[:3, 3], [0.1, 0.2, 0.3], atol=0) and np.array_equal(M[3], [0, 0, 0, 1])
    assert not np.allclose(M[:3, :3], _rx(math.pi / 2) @ _rz(math.radians(60.0)), atol=1e-3)     # not the other order
    # a translation that is a function of the coordinate: the parabola through f2's three points, at 45 degrees
    S = simm.joint_transform(j['joints']['slide'], dict(bend=math.pi / 4), j['functions'])
    assert np.allclose(S[:3, :3], np.eye(3), atol=0) and S[:3, 3] == pytest.approx([0.0025, 0.0, 0.0], abs=1e-12)
    with pytest.raises(simm.SimmError, match='no value given for coordinate bend'):
        simm.joint_transform(j['joints']['hinge'], {}, j['functions'])


def _swap(text, old, new):
    assert old in text
    return text.replace(old, new, 1)


@pytest.mark.parametrize('old, new, said', [
    ('beginsegment arm\r\nendsegment', 'beginmaterial shiny\r\nendmaterial', "unknown block 'beginmaterial'"),
    ('beginsegment arm\r\nendsegment', 'beginsegment base\r\nendsegment', 'segment base is defined twice'),
    ('beginjoint slide', 'beginjoint hinge', 'joint hinge is defined twice'),
    ('begingencoord spare', 'begingencoord bend', 'coordinate bend is defined twice'),
    ('beginfunction f2', 'beginfunction f1', 'function f1 is defined twice'),
    ('beginwrapobject ball', 'beginwrapobject can', 'wrap object can is defined twice'),
    ('r3 function f1(bend)', 'r3 function f9(bend)', 'joint hinge uses function f9, which the file does not define'),
    ('r3 function f1(bend)', 'r3 function f1(twist)', 'joint hinge uses coordinate twist, which the file does not'),
    ('segments arm slider', 'segments arm hand', 'joint slide is on segment hand, which the file does not define'),
    ('segment arm\r\nvisible no', 'segment leg\r\nvisible no', 'wrap object can is on segment leg, which the file'),
    ('wraptype torus', 'wraptype box', "wrap type 'box' is not one of cylinder, ellipsoid, sphere, torus"),
    ('height 0.0500\r\n', '', 'wrap object can: cylinder takes 1 radius and a height'),
    ('radius 0.0100 0.0200 0.0300', 'radius 0.0100', 'wrap object egg: ellipsoid takes 3 radii and no height'),
    ('quadrant -x', 'quadrant -w', "cannot read 'quadrant -w'"),
    ('order t r2 r3 r1', 'order t r2 r3', "joint hinge: cannot read 'order t r2 r3'"),
    ('tz constant 0.300000\r\n', '', 'joint hinge has no tz'),
    ('axis2 0.000000 1.000000 0.000000', 'axis2 0.0 one 0.0', 'expected 3 numbers'),
    ('default_value 45.000000', 'clamped yes', "coordinate bend: cannot read 'clamped yes'"),
    ('range -90.000000 180.000000\r\n', '', 'coordinate bend has no range'),
    ('(180.0, 0.04)', '(45.0, 0.04)', 'function f2: a function needs two or more points with rising abscissae'),
    ('(0.0, 0.0) (90.0, 0.01)', '(0.0, 0.0) 90.0 0.01', 'function f2: cannot read'),
    ('endjoint\r\nbegingencoord bend', 'begingencoord bend', 'beginjoint slide is never closed'),
    ('endwrapobject\r\n', '', "wrap object can: cannot read 'beginwrapobject ball'"),
    ('beginsegment base', 'endsegment\r\nbeginsegment base', 'endsegment closes no block'),
    ('/* a made-up model:', '/* a made-up /* model:', 'a comment is opened and not closed'),
    ('beginsegment base', 'beginsegment base one', 'beginsegment needs one name'),
])
def test_the_joint_reader_refuses(old, new, said):
    with pytest.raises(simm.SimmError) as e:
        simm.read_joints(_swap(JOINTS, old, new))
    assert said in str(e.value) and '\n' not in str(e.value)


@pytest.mark.parametrize('old, new, said', [
    ('segment slider', 'segment hand', 'a point is on segment hand, which the joint file does not define'),
    ('ranges 1 bend', 'ranges 1 twist', 'a point switches on coordinate twist, which the joint file does not'),
    ('ranges 1 bend (    0.00,   90.00)', 'ranges 2 bend (0.0, 90.0) spare (0.0, 5.0)', 'cannot read the point'),
    (' 0.01000 -0.02000  0.03000 segment base', ' f1(bend) -0.02000  0.03000 segment base', 'cannot read the point'),
    ('wrapobject ball', 'wrapobject moon', 'wraps over moon, which the joint file does not define'),
    ('wrapobject can axial range 1 2', 'wrapobject can axial range 2 4', 'is not within its 3 points'),
    ('wrapobject can axial range 1 2', 'wrapobject can sideways', "cannot read 'wrapobject can sideways'"),
    ('beginmuscle strap', 'beginmuscle flexor', 'muscle flexor is defined twice'),
    ('begingroups\nelbow\nendgroups', 'beginshape\nround\nendshape', "unknown block 'beginshape'"),
    ('visible yes', 'colour red', "muscle flexor: cannot read 'colour red'"),
    ('endpoints\nbegingroups\nelbow', 'begingroups\nelbow', 'cannot read the point'),
    ('beginmuscle defaultmuscle', 'beginligament acl\nendligament\nbeginmuscle defaultmuscle',
     "unknown block 'beginligament'"),
])
def test_the_muscle_reader_refuses(old, new, said):
    with pytest.raises(simm.SimmError) as e:
        simm.read_muscles(_swap(MUSCLES, old, new), simm.read_joints(JOINTS))
    assert said in str(e.value) and '\n' not in str(e.value)


def test_two_points_give_a_line_that_runs_straight_on_outside_them():
    f = simm.spline([1.0, 3.0], [10.0, 16.0])
    assert [f(x) for x in (1.0, 2.0, 3.0, -1.0, 7.5)] == [10.0, 13.0, 16.0, 4.0, 29.5]


def test_three_points_give_their_parabola_inside_and_the_end_slopes_outside():
    """With three points both end conditions reduce to equal second derivatives, so the curve is the parabola
    through them; outside the points it leaves along the parabola's slope there, not along the parabola."""
    p = lambda x: 2.0 * x * x - 3.0 * x + 1.0
    slope = lambda x: 4.0 * x - 3.0
    xs = [-1.0, 0.5, 4.0]
    f = simm.spline(xs, [p(x) for x in xs])
    for x in np.linspace(-1.0, 4.0, 41):
        assert f(float(x)) == pytest.approx(p(x), abs=1e-12)
    assert f(-3.0) == pytest.approx(p(-1.0) + slope(-1.0) * -2.0, abs=1e-12)
    assert f(6.0) == pytest.approx(p(4.0) + slope(4.0) * 2.0, abs=1e-12)
    assert abs(f(6.0) - p(6.0)) > 1.0


@pytest.mark.parametrize('xs', [[-2.0, -0.5, 0.3, 4.0], [-2.0, -0.5, 0.3, 1.0, 2.5, 4.0],
                                [-2.0, -1.9, 0.0, 0.1, 0.2, 1.7, 3.0, 3.1, 4.0]])
def test_points_on_a_cubic_give_the_cubic_back(xs):
    """The end conditions take the third derivative at each end from the first and last four points, which is
    exact for a cubic: so four or more points on one give it back between them, and its end slopes outside."""
    p = lambda x: 0.5 * x ** 3 - 2.0 * x * x + x - 3.0
    slope = lambda x: 1.5 * x * x - 4.0 * x + 1.0
    f = simm.spline(xs, [p(x) for x in xs])
    for x in np.linspace(xs[0], xs[-1], 97):
        assert f(float(x)) == pytest.approx(p(x), abs=1e-9)
    assert [f(x) for x in xs] == pytest.approx([p(x) for x in xs], abs=1e-12)
    assert f(xs[0] - 2.0) == pytest.approx(p(xs[0]) - 2.0 * slope(xs[0]), abs=1e-9)
    assert f(xs[-1] + 2.0) == pytest.approx(p(xs[-1]) + 2.0 * slope(xs[-1]), abs=1e-9)


def test_the_curve_passes_through_its_points_and_is_smooth_across_them():
    """On points that lie on no cubic: each point is met, and value, slope and curvature agree from both sides of
    every inner point (central differences across the point against one-sided ones)."""
    xs = [0.0, 1.0, 2.5, 3.0, 5.0, 6.5]
    ys = [0.0, 2.0, -1.0, 0.5, 0.25, 3.0]
    f = simm.spline(xs, ys)
    assert [f(x) for x in xs] == pytest.approx(ys, abs=1e-12)
    h = 1e-4
    for x in xs[1:-1]:
        left = (f(x) - f(x - h)) / h
        right = (f(x + h) - f(x)) / h
        assert left == pytest.approx(right, abs=1e-2)
        bend_left = (f(x) - 2 * f(x - h) + f(x - 2 * h)) / h ** 2
        bend_right = (f(x + 2 * h) - 2 * f(x + h) + f(x)) / h ** 2
        assert bend_left == pytest.approx(bend_right, abs=1e-1)
    # an abscissa within the source's round-off of an end takes the end's value
    assert f(6.5 - 1e-13) == 3.0 and f(1e-13) == 0.0


@pytest.mark.parametrize('xs, ys', [([1.0], [2.0]), ([1.0, 1.0], [2.0, 3.0]), ([2.0, 1.0, 3.0], [0.0, 0.0, 0.0]),
                                    ([1.0, 2.0], [1.0])])
def test_the_spline_refuses_points_it_cannot_take(xs, ys):
    with pytest.raises(simm.SimmError, match='two or more points with rising abscissae'):
        simm.spline(xs, ys)
