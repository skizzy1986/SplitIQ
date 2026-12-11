"""The row's arm paths (#906). What the pinned arm model files hold: the counts the design was made on. And
row/model/armpaths.py on a made-up arm: a row through its registrations, what is refused, the trace with on-off
points, nseg and Lb, the anchors, a muscle's own attachments, the seat check, the file, and the checks over a
made-up stroke (the switch, the margin and the step tests)."""
import collections
import dataclasses
import math

import numpy as np
import pytest
from scipy.sparse.csgraph import dijkstra
from scipy.spatial import cKDTree
from scipy.spatial.transform import Rotation as Rot

from core import simm, wrap
from row import inputs
from row import thresholds as th
from row.model import armpaths, armreg, pathmodel, upper


@pytest.mark.arm_models
def test_the_holzbaur_files_hold_what_the_design_counts(need_armmodels):
    """52 wrap surfaces, 3 of them switched off; 22 segments that slide on their parent with a coordinate, used by
    17 rows; 4 rows with points that switch on and off."""
    files = need_armmodels()['holzbaur']
    J = simm.read_joints(files[inputs.HOLZBAUR_JNT].read_bytes().decode('ascii'))
    M = simm.read_muscles(files[inputs.HOLZBAUR_MSL].read_bytes().decode('ascii'), J)
    assert len(J['wraps']) == 52 and len(M) == 50
    assert collections.Counter(w['type'] for w in J['wraps'].values()) == dict(ellipsoid=21, cylinder=16, torus=12, sphere=3)
    assert sorted(n for n, w in J['wraps'].items() if not w['active']) == ['APL', 'Delt3', 'Deltoid2']
    sliding = {j['child'] for j in J['joints'].values()
               if any(j['components'][c][0] == 'function' for c in ('tx', 'ty', 'tz'))}
    assert len(sliding) == 22
    assert sum(any(p['segment'] in sliding for p in row['points']) for row in M.values()) == 17
    # one of the 22 carries the next sliding segment and no point of its own; one slides on two coordinates
    assert len(sliding & {p['segment'] for row in M.values() for p in row['points']}) == 21
    two = [j['child'] for j in J['joints'].values() if j['child'] in sliding
           and len({j['components'][c][2] for c in ('tx', 'ty', 'tz') if j['components'][c][0] == 'function'}) > 1]
    assert two == ['bicpt2']
    assert sorted(n for n, row in M.items() if any(p['range'] for p in row['points'])) == ['BIClong', 'BICshort', 'BRA', 'PT']


@pytest.mark.arm_models
def test_the_five_pilot_rows_are_what_the_pilot_builds(need_armmodels):
    """The pilot's rows read only what PR 2 builds: points on the humerus, the ulna and the radius, cylinders, and
    one coordinate, the elbow's (the brachialis' two middle points are on from 0 to 46.59 degrees)."""
    files = need_armmodels()['holzbaur']
    J = simm.read_joints(files[inputs.HOLZBAUR_JNT].read_bytes().decode('ascii'))
    M = simm.read_muscles(files[inputs.HOLZBAUR_MSL].read_bytes().decode('ascii'), J)
    assert list(armpaths.ROWS.values()) == ['BRA', 'TRIlat', 'TRImed', 'SUP', 'PQ']
    got = {r: ([p['segment'] for p in M[r]['points']], [(w['object'], J['wraps'][w['object']]['type'],
                                                          J['wraps'][w['object']]['segment'], w['range'])
                                                         for w in M[r]['wraps']]) for r in armpaths.ROWS.values()}
    assert got == {
        'BRA': (['humerus', 'humerus', 'ulna', 'ulna'], []),
        'TRIlat': (['humerus'] * 4 + ['ulna'], [('TRI', 'cylinder', 'humerus', None)]),
        'TRImed': (['humerus'] * 4 + ['ulna'], [('TRI', 'cylinder', 'humerus', None)]),
        'SUP': (['radius', 'radius', 'ulna'], [('SUP', 'cylinder', 'radius', None)]),
        'PQ': (['radius', 'ulna'], [('PQ2', 'cylinder', 'ulna', None), ('PQ1', 'cylinder', 'radius', None)])}
    switched = {r: [(i, p['range'][0], round(math.degrees(p['range'][1]), 2), round(math.degrees(p['range'][2]), 2))
                    for i, p in enumerate(M[r]['points']) if p['range']] for r in armpaths.ROWS.values()}
    assert switched == {'BRA': [(1, 'elbow_flexion', 0.0, 46.59), (2, 'elbow_flexion', 0.0, 46.59)], 'TRIlat': [],
                        'TRImed': [], 'SUP': [], 'PQ': []}
    assert all(J['wraps'][w]['active'] for w in ('TRI', 'SUP', 'PQ1', 'PQ2'))


# ---------------------------------------------------------------- a made-up arm
#
# The humerus hangs from the origin down -y to the elbow E; in the bind pose the forearm points forward (+x), which
# the made-up model reads as 90 degrees of elbow flexion. The elbow is a hinge about z through E.

E = np.array([0.0, -0.30, 0.0])
BIND = {'elbow_flexion': math.radians(90.0)}


def _fit(rotvec=(0.0, 0.0, 0.0), t=(0.0, 0.0, 0.0), scale=1.0):
    return armreg.Fit(scale=scale, R=Rot.from_rotvec(rotvec).as_matrix(), t=np.array(t, float), rms_model=0.001,
                      rms_bone=0.001, n_model=10, n_bone=10, reflected=False)


FITS = dict(humerus=_fit(), ulna=_fit(), radius=_fit((0.2, -0.1, 0.3), (0.01, -0.3, 0.0), 1.1), thorax=_fit())
ACCEPTED = dict(humerus=True, ulna=True, radius=True, thorax=False)


def _point(xyz, segment, switched=None):
    return dict(location=tuple(xyz), segment=segment, range=switched)


def _can(segment='humerus', quadrant='all', active=True, kind='cylinder', at=E, radius=0.016):
    return dict(type=kind, segment=segment, active=active, rotation=(0.0, 0.0, 0.0), translation=tuple(at),
                radii=(radius,), height=0.05, quadrant=quadrant)


ON = ('elbow_flexion', 0.0, math.radians(60.0))
AT_BIND = ('elbow_flexion', 0.0, BIND['elbow_flexion'])
A, B = np.array([0.02, -0.15, 0.0]), np.array([0.06, -0.30, 0.0])
MUSCLES = {
    # a flexor with two points the model has only while the elbow is straighter than 60 degrees
    'FLEX': dict(points=[_point(A, 'humerus'), _point((0.035, -0.27, 0.0), 'humerus', ON),
                         _point((0.04, -0.285, 0.0), 'ulna', ON), _point(B, 'ulna')], wraps=[]),
    # the same, its two points switching at the bind pose's own angle, where they lie on the line between their
    # neighbours: on or off, they are in the same place there
    'SMOOTH': dict(points=[_point(A, 'humerus'), _point(A + 0.3 * (B - A), 'humerus', AT_BIND),
                           _point(A + 0.8 * (B - A), 'ulna', AT_BIND), _point(B, 'ulna')], wraps=[]),
    # an extensor over a cylinder at the elbow
    'EXT': dict(points=[_point((-0.02, -0.10, 0.0), 'humerus'), _point((-0.022, -0.24, 0.0), 'humerus'),
                        _point((-0.022, -0.305, 0.0), 'ulna')], wraps=[dict(object='CAN', method=None, range=None)]),
    'RAD': dict(points=[_point((0.0, 0.0, 0.0), 'radius'), _point((0.0, 0.1, 0.0), 'ulna')],
                wraps=[dict(object='SIDE', method='axial', range=(1, 2))]),
}
WRAPS = {'CAN': _can(), 'SIDE': _can('radius', '-x', at=(0.0, 0.05, 0.03), radius=0.01)}


def _pose(deg, base=None):
    """The made-up arm's frames with the elbow at ``deg``; the bind pose is 90."""
    base = np.eye(4) if base is None else base
    M = np.eye(4)
    M[:3, :3] = Rot.from_rotvec([0.0, 0.0, math.radians(deg - 90.0)]).as_matrix()
    M[:3, 3] = E - M[:3, :3] @ E
    return {f: base @ M if f in ('ulna_r', 'radius_r', 'hand_r') else base.copy() for f in armpaths.KNOT_FRAMES}


def _read(F, coordinate, start):
    """The made-up pose map: the elbow's angle, from the turn of the ulna against the humerus."""
    R = F['humerus_r'][:3, :3].T @ F['ulna_r'][:3, :3]
    return math.radians(90.0) + math.atan2(R[1, 0], R[0, 0])


def _moved():
    M = np.eye(4)
    M[:3, :3] = Rot.from_rotvec([0.4, -0.2, 0.7]).as_matrix()
    M[:3, 3] = [0.3, 0.9, -0.2]
    return M


def _stroke(n=48, lo=20.0, hi=130.0):
    """A made-up stroke: the elbow from ``lo`` to ``hi`` and back, the whole arm swinging a little as it goes."""
    angles = [lo + (hi - lo) * (1 - math.cos(2 * math.pi * k / n)) / 2 for k in range(n)]
    frames = []
    for k, a in enumerate(angles):
        base = np.eye(4)
        base[:3, :3] = Rot.from_rotvec([0.0, 0.0, 0.2 * math.sin(2 * math.pi * k / n)]).as_matrix()
        frames.append(_pose(a, base))
    return frames, [{'elbow_flexion': math.radians(a)} for a in angles]


def _path(row, coords=BIND):
    return armpaths.build(row, *armpaths.model_path(row, MUSCLES, WRAPS, FITS, ACCEPTED), coords)


def test_a_row_goes_onto_our_bones_through_the_registration_of_each_body():
    knots, surfaces = armpaths.model_path('RAD', MUSCLES, WRAPS, FITS, ACCEPTED)
    f = FITS['radius']
    assert [k.frame for k in knots] == ['radius_r', 'ulna_r'] and all(k.on is None for k in knots)
    assert np.allclose(knots[0].X, f.t) and np.allclose(knots[1].X, [0.0, 0.1, 0.0])
    (s,) = surfaces
    c = s.shape
    assert (s.kind, s.active, c.bone, c.name, c.axis, c.sign, c.lo, c.hi) == ('cylinder', True, 'radius_r', 'SIDE', 0, -1, 0, 1)
    assert c.r == pytest.approx(0.011) and c.length == pytest.approx(0.055)              # the registration's scale
    assert np.allclose(c.o, f.apply([0.0, 0.05, 0.03])) and np.allclose(c.R, f.R)
    assert (c.fixed, c.adjust, c.keep) == (0, False, False)
    turned = dict(WRAPS, SIDE=dict(WRAPS['SIDE'], rotation=(0.3, -0.2, 0.1), quadrant='+y'))
    c = armpaths.model_path('RAD', MUSCLES, turned, FITS, ACCEPTED)[1][0].shape
    assert np.allclose(c.R, f.R @ Rot.from_euler('XYZ', (0.3, -0.2, 0.1)).as_matrix()) and (c.axis, c.sign) == (1, 1)
    # a surface with no range covers the whole path; the knots a point switches on keep their range
    knots, surfaces = armpaths.model_path('EXT', MUSCLES, WRAPS, FITS, ACCEPTED)
    assert (surfaces[0].shape.lo, surfaces[0].shape.hi, surfaces[0].shape.axis, surfaces[0].shape.sign) == (0, 2, None, 0)
    knots = armpaths.model_path('FLEX', MUSCLES, WRAPS, FITS, ACCEPTED)[0]
    assert [k.on for k in knots] == [None, ON, ON, None] and [k.frame for k in knots] == ['humerus_r'] * 2 + ['ulna_r'] * 2


def _refused(match, muscles=MUSCLES, wraps=WRAPS, row='EXT', accepted=ACCEPTED):
    with pytest.raises(armpaths.ArmPathRefused, match=match):
        armpaths.model_path(row, muscles, wraps, FITS, accepted)


def test_what_is_not_built_yet_is_refused_in_plain_words():
    """Scott's rulings of 2026-12-11 for PR 2: nothing may sit on a body whose registration is not accepted (the
    thorax), and a row that reads pro_sup is not built."""
    ext = MUSCLES['EXT']
    on_thorax = dict(MUSCLES, EXT=dict(ext, points=[_point((0.0, 0.0, 0.0), 'thorax')] + ext['points'][1:]))
    _refused('EXT: a point is on the thorax, whose registration is not accepted', on_thorax)
    _refused('EXT: surface CAN is on the thorax, whose registration is not accepted', wraps=dict(CAN=_can('thorax')))
    assert armpaths.model_path('EXT', on_thorax, WRAPS, FITS, dict(ACCEPTED, thorax=True))[0][0].frame == 'thorax'
    spun = dict(MUSCLES, EXT=dict(ext, points=[ext['points'][0], _point((0.0, -0.2, 0.0), 'humerus', ('pro_sup', -1.0, 0.5)),
                                               ext['points'][2]]))
    _refused(r'EXT: a point is switched by pro_sup, which the pose map does not read yet \(it reads elbow_flexion\)', spun)
    sliding = dict(MUSCLES, EXT=dict(ext, points=ext['points'][:2] + [_point((0.0, 0.0, 0.0), 'bicpt2')]))
    _refused('EXT: a point is on bicpt2, which is not a registered body', sliding)
    _refused('EXT: surface CAN is of type ellipsoid; only a cylinder is built yet', wraps=dict(CAN=_can(kind='ellipsoid')))
    _refused(r'EXT: cylinder CAN is limited to a side along its own axis \(-z\)', wraps=dict(CAN=_can(quadrant='-z')))
    end = dict(MUSCLES, EXT=dict(ext, points=ext['points'][:2] + [_point((-0.022, -0.305, 0.0), 'ulna', ON)]))
    _refused('EXT: an end point is switched on and off', end)


def test_an_on_off_point_keeps_its_knot_and_the_point_count_never_changes():
    """K never changes. A point that is on is where its bone has it; one that is off sits on the path between its
    neighbours, at the share of the way it holds along the line through the knots in the bind pose."""
    path = _path('FLEX')
    n = path.nseg
    assert (path.K, n, len(path.surfaces)) == (3, 10, 0)
    X = np.array([k.X for k in path.knots])
    on, codes = armpaths.trace(path, _pose(40.0), {'elbow_flexion': math.radians(40.0)})
    off, _ = armpaths.trace(path, _pose(100.0), {'elbow_flexion': math.radians(100.0)})
    assert on.shape == off.shape == (3 * n + 1, 3) and codes == []
    G = _pose(40.0)
    assert np.allclose(on[::n], [G[k.frame][:3, :3] @ k.X + G[k.frame][:3, 3] for k in path.knots], atol=1e-12)
    G = _pose(100.0)
    a, b = X[0], G['ulna_r'][:3, :3] @ X[3] + G['ulna_r'][:3, 3]
    d = np.r_[0.0, np.cumsum(np.linalg.norm(np.diff(X, axis=0), axis=1))]
    assert np.allclose(off[::n], [a + (b - a) * s for s in d / d[-1]], atol=1e-12)
    assert np.allclose(np.linalg.norm(np.diff(off, axis=0), axis=1).sum(), np.linalg.norm(b - a))      # a straight line
    # the two ends of the range are on, a hair outside is off
    for value, state in ((0.0, True), (ON[2], True), (np.nextafter(ON[2], 9.0), False), (-1e-9, False)):
        assert armpaths.is_on(path.knots[1], {'elbow_flexion': value}) is state
    assert armpaths.is_on(path.knots[0], {}) is True


def test_nseg_is_the_smallest_that_keeps_every_bind_step_within_12_mm_and_lb_is_the_bind_length():
    assert (th.ARM_STEP_MM, armpaths.NSEG, armpaths.K_MAX, armpaths.CURVES_MAX) == (12.0, (6, 32), 16, 256)

    def straight(length, spans=1):
        knots = tuple(armpaths.Knot('humerus_r', np.array([0.0, -length * k / spans, 0.0])) for k in range(spans + 1))
        return armpaths.build('ROW', knots, (), {})
    assert (straight(0.05).nseg, straight(0.0719).nseg, straight(0.0721).nseg, straight(0.2).nseg) == (6, 6, 7, 17)
    assert straight(0.383).nseg == 32 and straight(0.2).Lb == pytest.approx(0.2, abs=1e-12)
    with pytest.raises(armpaths.ArmPathRefused, match='ROW: a step of the bind-pose curve is longer than 12 mm even at nseg 32'):
        straight(0.385)
    assert straight(0.16 * 16, spans=16).K == 16
    with pytest.raises(armpaths.ArmPathRefused, match='ROW: 17 spans; a curve holds 1 to 16'):
        straight(0.17, spans=17)
    with pytest.raises(armpaths.ArmPathRefused, match='ROW: 0 spans'):
        armpaths.build('ROW', (armpaths.Knot('humerus_r', np.zeros(3)),), (), {})
    # the bind pose is traced at the bind pose's own coordinates: FLEX's two points are off at 90 degrees
    path = _path('FLEX')
    X = np.array([k.X for k in path.knots])
    assert path.Lb == pytest.approx(np.linalg.norm(X[3] - X[0]), abs=1e-12)
    bent = _path('FLEX', {'elbow_flexion': math.radians(30.0)})
    assert bent.Lb == pytest.approx(np.linalg.norm(np.diff(X, axis=0), axis=1).sum(), abs=1e-12)


def test_a_path_with_a_point_inside_a_surface_in_the_bind_pose_is_refused():
    knots, surfaces = armpaths.model_path('EXT', MUSCLES, WRAPS, FITS, ACCEPTED)
    inside = knots[:2] + (dataclasses.replace(knots[2], X=E + [-0.01, -0.005, 0.0]),)
    with pytest.raises(armpaths.ArmPathRefused, match='EXT: a point of the path is inside surface CAN in the bind pose'):
        armpaths.build('EXT', inside, surfaces, BIND)
    assert armpaths.build('EXT', knots, surfaces, BIND).K == 2


def test_a_surface_switched_off_in_the_file_is_recorded_and_never_traced():
    path = _path('EXT')
    deep = _pose(150.0), {'elbow_flexion': math.radians(150.0)}
    wrapped, codes = armpaths.trace(path, *deep)
    assert codes == [wrap.MANDATORY]                           # the straight line would pass through the surface
    knots, surfaces = armpaths.model_path('EXT', MUSCLES, dict(CAN=_can(active=False)), FITS, ACCEPTED)
    off = armpaths.build('EXT', knots, surfaces, BIND)
    assert [s.active for s in off.surfaces] == [False] and armpaths.carrier(off) == 'humerus_r'
    straight, codes = armpaths.trace(off, *deep)
    assert codes == [] and np.abs(straight - wrapped).max() > 1e-3
    assert armpaths.margin(off, [deep[0]], [deep[1]], straight[None]) == []


def test_an_anchor_curve_is_20_mm_of_rest_space_y_through_its_bones_centroid():
    bone = np.array([[0.0, 0.0, 0.0], [0.02, -0.3, 0.04], [0.04, -0.6, 0.02]])
    c = armpaths.anchor('ulna_r', bone)
    (p,) = c.paths.values()
    assert (c.muscles, c.source, c.row, list(c.paths)) == ((), 'anchor', 'ulna_r', ['anchor'])
    assert (p.K, p.nseg, p.surfaces) == (1, 6, ()) and p.Lb == pytest.approx(0.02, abs=1e-12)
    assert [k.frame for k in p.knots] == ['ulna_r', 'ulna_r']
    assert np.allclose([k.X for k in p.knots], [[0.02, -0.31, 0.02], [0.02, -0.29, 0.02]])
    assert armpaths.on_rung(c, 'R0') is p and armpaths.on_rung(c, 'R1') is p
    # it moves rigidly with its bone
    P = armpaths.trace(p, _pose(30.0, _moved()), {})[0]
    G = _pose(30.0, _moved())['ulna_r']
    assert np.allclose(P, armpaths.trace(p, armpaths.rest_frames(), {})[0] @ G[:3, :3].T + G[:3, 3], atol=1e-12)


def _tube(n=24, rings=9, length=0.16, radius=0.012):
    """A made-up muscle: an open tube along -y from the origin."""
    V = np.array([[radius * math.cos(2 * math.pi * j / n), -length * i / (rings - 1), radius * math.sin(2 * math.pi * j / n)]
                  for i in range(rings) for j in range(n)])
    F = np.array([f for i in range(rings - 1) for j in range(n)
                  for f in ((i * n + j, i * n + (j + 1) % n, (i + 1) * n + j),
                            (i * n + (j + 1) % n, (i + 1) * n + (j + 1) % n, (i + 1) * n + j))])
    return V, F


def test_end_groups_are_the_ones_upper_handover_finds():
    """The two groups are handover's own: its t is 0 exactly on the origin group and 1 (but for its 1e-9) exactly
    on the insertion group, whichever of its rules found them."""
    V, F = _tube()
    top, bottom = np.zeros((5, 3)), np.array([[0.0, -0.16, 0.0]])
    for o, i in ((top, bottom), (bottom, top), (top + [0.5, 0, 0], bottom), (top, bottom + [0.5, 0, 0]),
                 (top + [0.5, 0, 0], bottom + [0.5, 0, 0])):
        d = [cKDTree(x).query(V)[0] - 0.0115 for x in (o, i)]             # as if each bone's surface were 0.5 mm away
        ori, ins, d_o, d_i = armpaths.end_groups(V, F, *d)
        t = upper.handover(V, F, *d)
        assert np.array_equal(t == 0, ori) and np.array_equal(t > 1 - 1e-6, ins)
        assert ori.sum() >= 5 and ins.sum() >= 5 and np.all(d_o[ori] == 0) and np.all(d_i[ins] == 0)
        assert d_o[~ori].min() > 0 and d_i[~ins].min() > 0
    d = [cKDTree(x).query(V)[0] - 0.0115 for x in (top, bottom)]
    ori, ins, d_o, d_i = armpaths.end_groups(V, F, *d)
    assert sorted(np.flatnonzero(ori)) == list(range(24)) and sorted(np.flatnonzero(ins)) == list(range(192, 216))
    assert upper.NEAR_M == 0.005


def test_the_way_to_an_end_group_is_measured_over_the_mesh_in_metres():
    """handover reads only the ratio of its two distances, and its graph counts an edge that two triangles share
    twice as long. The binder needs metres: each edge once."""
    V, F = _tube()
    d = [cKDTree(x).query(V)[0] - 0.0115 for x in (np.zeros((5, 3)), np.array([[0.0, -0.16, 0.0]]))]
    _, ins, d_o, d_i = armpaths.end_groups(V, F, *d)
    ring = np.repeat(np.arange(9), 24)
    assert np.allclose(d_o, 0.02 * ring, atol=1e-12) and np.allclose(d_i, 0.02 * (8 - ring), atol=1e-12)
    doubled = dijkstra(armpaths._graph(V, F, as_handover=True), indices=np.arange(24), min_only=True)
    assert np.allclose(doubled, 0.04 * ring, atol=1e-12)
    # on a closed mesh every edge is shared, so handover's ratio is the same on either graph: the tube, capped
    Vc = np.vstack([V, [[0.0, 0.0, 0.0], [0.0, -0.16, 0.0]]])
    caps = [(216, (j + 1) % 24, j) for j in range(24)] + [(217, 192 + j, 192 + (j + 1) % 24) for j in range(24)]
    Fc = np.vstack([F, caps])
    d = [cKDTree(x).query(Vc)[0] - 0.0115 for x in (np.zeros((5, 3)), np.array([[0.0, -0.16, 0.0]]))]
    ori, ins, d_o, d_i = armpaths.end_groups(Vc, Fc, *d)
    assert ori.sum() == ins.sum() == 25
    assert np.allclose(d_o / (d_o + d_i + 1e-9), upper.handover(Vc, Fc, *d), atol=1e-6)


def test_rung_r1_moves_the_two_end_knots_to_the_muscles_own_attachments():
    V = np.array([[0.0, 0.0, 0.0], [0.0, 0.0, 0.02], [0.0, -0.1, 0.0], [0.0, -0.2, 0.0], [0.0, -0.2, 0.04]])
    ori, ins = np.array([1, 1, 0, 0, 0], bool), np.array([0, 0, 0, 1, 1], bool)
    row = (armpaths.Knot('scapula_r', np.array([0.01, -0.02, 0.0])), armpaths.Knot('humerus_r', np.array([0.0, -0.1, 0.01]), ON),
           armpaths.Knot('ulna_r', np.array([0.02, -0.19, 0.0])))
    got = armpaths.attached(row, V, ori, ins, ('humerus_r', 'radius_r'))
    assert [k.frame for k in got] == ['humerus_r', 'humerus_r', 'radius_r'] and got[1] is row[1]
    assert np.allclose(got[0].X, [0.0, 0.0, 0.01]) and np.allclose(got[2].X, [0.0, -0.2, 0.02])
    assert got[0].on is None and got[2].on is None
    # a row that runs the other way: its last knot is the nearer to the origin group, and takes the origin
    back = armpaths.attached(row[::-1], V, ori, ins, ('humerus_r', 'radius_r'))
    assert [k.frame for k in back] == ['radius_r', 'humerus_r', 'humerus_r']
    assert np.allclose(back[0].X, [0.0, -0.2, 0.02]) and np.allclose(back[2].X, [0.0, 0.0, 0.01])


def test_the_seat_check_refuses_a_pairing_another_row_beats_by_more_than_5_mm():
    assert th.ARM_SEAT_MM == 5.0
    V = np.array([[0.0, -0.11, 0.0], [0.0, -0.15, 0.0], [0.0, -0.19, 0.0]])
    rows = {'NEAR': dict(points=[_point((0.004, -0.1, 0.0), 'humerus'), _point((0.004, -0.2, 0.0), 'humerus')]),
            'FAR': dict(points=[_point((0.009, -0.1, 0.0), 'humerus'), _point((0.009, -0.2, 0.0), 'humerus')]),
            'OFF': dict(points=[_point((0.0, -0.1, 0.0), 'humerus'), _point((0.5, -0.15, 0.0), 'humerus', ON),
                                _point((0.0, -0.2, 0.0), 'humerus')]),
            'RIBS': dict(points=[_point((0.0, -0.1, 0.0), 'thorax'), _point((0.0, -0.2, 0.0), 'thorax'),
                                 _point((0.0, -0.3, 0.0), 'humerus')])}
    assert armpaths.seat(np.array([[0.004, -0.1, 0.0], [0.004, -0.2, 0.0]]), V) == pytest.approx(0.004)
    # OFF's middle point is off at the bind pose, so its line is straight; RIBS has one point that can be placed
    assert np.allclose(armpaths.chord(rows['OFF'], FITS, ACCEPTED, BIND), [[0.0, -0.1, 0.0], [0.0, -0.2, 0.0]])
    assert len(armpaths.chord(rows['OFF'], FITS, ACCEPTED, {})) == 3 and armpaths.chord(rows['RIBS'], FITS, ACCEPTED, BIND) is None
    got = armpaths.seat_check('Muscle', 'NEAR', rows, FITS, ACCEPTED, BIND, V)
    assert got == dict(own_mm=pytest.approx(4.0), other='OFF', other_mm=pytest.approx(0.0), compared=3, skipped=1, limit_mm=5.0)
    far = dict(rows, FAR=dict(points=[_point((0.0051, -0.1, 0.0), 'humerus'), _point((0.0051, -0.2, 0.0), 'humerus')]))
    with pytest.raises(armpaths.ArmPathRefused, match=r'Muscle: row OFF seats 5.10 mm better than its own row FAR \(0.00 '
                                                      r'against 5.10 mm; limit 5\)'):
        armpaths.seat_check('Muscle', 'FAR', far, FITS, ACCEPTED, BIND, V)
    near = dict(rows, FAR=dict(points=[_point((0.0049, -0.1, 0.0), 'humerus'), _point((0.0049, -0.2, 0.0), 'humerus')]))
    assert armpaths.seat_check('Muscle', 'FAR', near, FITS, ACCEPTED, BIND, V)['own_mm'] == pytest.approx(4.9)
    with pytest.raises(armpaths.ArmPathRefused, match='Muscle: its row RIBS cannot be placed for the seat check'):
        armpaths.seat_check('Muscle', 'RIBS', rows, FITS, ACCEPTED, BIND, V)
    assert armpaths.seat_check('Muscle', 'NEAR', {'NEAR': rows['NEAR']}, FITS, ACCEPTED, BIND, V)['other'] is None


def _model():
    """The made-up arm as a file's content: two muscles' curves, one with its second rung not built, and an anchor."""
    flex = armpaths.Curve(muscles=('Flexor',), source='holzbaur', row='FLEX', paths={'R0': _path('FLEX'), 'R1': _path('FLEX')})
    ext = armpaths.Curve(muscles=('Extensor',), source='holzbaur', row='EXT', paths={'R0': _path('EXT')})
    anchor = armpaths.anchor('humerus_r', np.array([[0.0, 0.0, 0.0], [0.0, -0.3, 0.0]]))
    notes = [dict(seat=dict(own_mm=1.0)), dict(refused=dict(R1='a point of the path is inside surface CAN')), {}]
    reading = dict(joint='elbow', range=[0.0, 2.2], fitted=1.6, value=BIND['elbow_flexion'], remainder_deg=1.0, gap_m=0.001)
    return armpaths.to_data([flex, ext, anchor], notes, FITS, ACCEPTED, [dict(parent='humerus', child='ulna')],
                            dict(elbow_flexion=reading), dict(upperSha256='0' * 64))


def test_the_file_is_canonical_and_reads_back():
    data = _model()
    text = pathmodel.dump_data(data)
    model = armpaths.parse(text)
    assert armpaths.dump(model) == text and text.endswith('}\n') and '\n' not in text[:-1] and ': ' not in text
    assert text.index('"bind"') < text.index('"curves"') < text.index('"registration"') < text.index('"version"')
    assert [(c.muscles, c.source, c.row, sorted(c.paths)) for c in model.curves] == [
        (('Flexor',), 'holzbaur', 'FLEX', ['R0', 'R1']), (('Extensor',), 'holzbaur', 'EXT', ['R0']),
        ((), 'anchor', 'humerus_r', ['anchor'])]
    assert model.bind == BIND and model.accepted == ACCEPTED and model.fits['radius'].scale == 1.1
    assert data['curves'][1]['refused'] == dict(R1='a point of the path is inside surface CAN')
    assert armpaths.on_rung(model.curves[1], 'R1') is None and armpaths.on_rung(model.curves[1], 'R0').K == 2
    # a path reads back as it was built: the same points at a pose
    for row, c in (('FLEX', model.curves[0]), ('EXT', model.curves[1])):
        for deg in (30.0, 90.0, 150.0):
            pose = _pose(deg, _moved()), {'elbow_flexion': math.radians(deg)}
            a, b = armpaths.trace(_path(row), *pose), armpaths.trace(c.paths['R0'], *pose)
            assert np.allclose(a[0], b[0], atol=1e-12) and a[1] == b[1]
    rec = data['curves'][1]['paths']['R0']
    assert (rec['K'], rec['nseg'], len(rec['knots'])) == (2, 12, 3) and rec['knots'][0]['on'] is None
    assert data['curves'][0]['paths']['R0']['knots'][1]['on'] == ['elbow_flexion', 0.0, ON[2]]
    assert {k: rec['surfaces'][0][k] for k in ('type', 'active', 'name', 'bone', 'lo', 'hi', 'axis', 'sign')} == dict(
        type='cylinder', active=True, name='CAN', bone='humerus_r', lo=0, hi=2, axis=None, sign=0)


def test_a_file_that_is_not_an_arm_path_model_is_refused():
    import copy
    import json

    def bad(change, match):
        data = copy.deepcopy(_model())
        change(data)
        with pytest.raises(armpaths.ArmPathError, match=match):
            armpaths.parse(json.dumps(data))
    bad(lambda d: d.update(version=2), 'arm path model version 2, expected 1')
    bad(lambda d: d['curves'].extend([d['curves'][2]] * 254), 'arm path model has 257 curves; the curve table holds 256')
    bad(lambda d: d['curves'][0]['paths']['R0']['knots'][0].update(frame='femur_r'), "curve 0, R0: 'femur_r' is not a frame")
    bad(lambda d: d['curves'][0]['paths']['R0'].update(K=4), 'curve 0, R0: 4 knots for K 4')
    bad(lambda d: d['curves'][0]['paths'].update(R2=d['curves'][0]['paths']['R0']), r"curve 0: paths \['R0', 'R1', 'R2'\]")
    bad(lambda d: d['curves'][2]['paths'].update(R0=d['curves'][2]['paths']['anchor']), r"curve 2: paths \['R0', 'anchor'\]")
    bad(lambda d: d['curves'][0]['paths']['R0']['knots'][0].update(on=['elbow_flexion', 0.0, 1.0]), 'an end knot is switched')
    bad(lambda d: d.pop('registration'), "not an arm path model \\(KeyError: 'registration'\\)")
    with pytest.raises(armpaths.ArmPathError, match='not an arm path model'):
        armpaths.parse('[]')
    with pytest.raises(armpaths.ArmPathRefused, match='257 arm curves; the curve table holds 256'):
        armpaths.to_data([armpaths.anchor('humerus_r', np.zeros((2, 3)))] * 257, [{}] * 257, FITS, ACCEPTED, [], {}, {})


# ---------------------------------------------------------------- over a made-up stroke

def test_the_bake_closes_the_stroke():
    frames, values = _stroke()
    path = _path('EXT')
    P, codes = armpaths.bake(path, frames, values)
    assert P.shape == (49, 2 * path.nseg + 1, 3) and np.array_equal(P[48], P[0]) and codes.shape == (48, 1)
    assert set(codes.ravel()) == {wrap.NOWRAP, wrap.MANDATORY} and codes[0, 0] == wrap.NOWRAP and codes[24, 0] == wrap.MANDATORY
    for k in (0, 11, 24):
        assert np.array_equal(P[k], armpaths.trace(path, frames[k], values[k])[0])
    flat, none = armpaths.bake(_path('FLEX'), frames, values)
    assert flat.shape == (49, 3 * 10 + 1, 3) and none.shape == (48, 0)


def test_the_loop_check_compares_sample_0_traced_again_after_the_last_sample():
    """Sample 48 is sample 0, copied, and the first trace is the one kept. A path whose two traces of sample 0 lie
    more than 1.0 mm apart is refused. Over cylinders alone the two are the same trace."""
    frames, values = _stroke()
    path = _path('EXT')
    P = armpaths.bake(path, frames, values)[0]
    assert armpaths.loop(path, frames, values, P) == 0.0 and armpaths.path_failures('Extensor', [], [], 0.0) == []
    warm = P.copy()
    warm[0, 7] += [0.0, 0.0012, 0.0]                     # as if the first trace had ended 1.2 mm from the second
    apart = armpaths.loop(path, frames, values, warm)
    assert apart == pytest.approx(1.2, abs=1e-9)
    assert armpaths.path_failures('Extensor', [], [], apart) == [
        'Extensor: sample 0 traced again after the last sample differs by 1.20 mm from its first trace (limit 1)']
    assert armpaths.path_failures('Extensor', [], [], 1.0) == []


def test_between_keeps_a_hinge_a_hinge():
    a, b = _pose(35.0, np.eye(4)), _pose(80.0, _moved())
    for share in (0.0, 0.25, 0.5, 1.0):
        F = armpaths.between(a, b, share, 'humerus_r')
        assert math.degrees(_read(F, 'elbow_flexion', 0.0)) == pytest.approx(35.0 + 45.0 * share, abs=1e-9)
        rel = np.linalg.inv(F['humerus_r']) @ F['ulna_r']
        assert np.allclose(rel, _pose(35.0 + 45.0 * share)['ulna_r'], atol=1e-12)            # still turning about E
        assert np.allclose(F['humerus_r'][:3, :3] @ F['humerus_r'][:3, :3].T, np.eye(3), atol=1e-12)
    assert all(np.allclose(armpaths.between(a, b, 0.0, 'humerus_r')[n], a[n], atol=1e-12) for n in a)
    assert all(np.allclose(armpaths.between(a, b, 1.0, 'humerus_r')[n], b[n], atol=1e-12) for n in b)


def test_a_switch_is_measured_at_its_angle_between_the_two_samples_it_falls_between():
    """The brachialis' case: the stroke crosses the angle at which two points switch, once each way. The two states
    are compared there, at the pose found between the two samples."""
    assert th.SWITCH_JUMP_MM == 1.0
    frames, values = _stroke()
    path = _path('FLEX')
    rows = armpaths.switches(path, frames, values, _read)
    assert [r['samples'] for r in rows] == [(9, 10), (38, 39)] and {r['coordinate'] for r in rows} == {'elbow_flexion'}
    at = _pose(60.0)
    jump = np.linalg.norm(armpaths.trace(path, at, {'elbow_flexion': ON[2]})[0]
                          - armpaths.trace(path, at, {'elbow_flexion': np.nextafter(ON[2], 9.0)})[0], axis=-1).max() * 1e3
    for r in rows:
        k, k1 = r['samples']
        assert r['angle'] == ON[2] and 0.0 < r['share'] < 1.0 and r['jump_mm'] == pytest.approx(jump, abs=1e-9)
        found = _read(armpaths.between(frames[k], frames[k1], r['share'], 'humerus_r'), 'elbow_flexion', 0.0)
        assert found == pytest.approx(ON[2], abs=1e-12)
    assert jump > 5.0
    bad = armpaths.path_failures('Flexor', rows, [])
    assert len(bad) == 2 and bad[0] == (f'Flexor: the path jumps {jump:.2f} mm where elbow_flexion crosses 60.00 deg, '
                                        'between samples 9 and 10 (limit 1)')
    # two points that lie on the line between their neighbours at the angle they switch at, at their own shares of
    # it: no jump. (That angle is the bind pose's, where a share of the line is what the bind pose holds.)
    rows = armpaths.switches(_path('SMOOTH'), frames, values, _read)
    assert [r['samples'] for r in rows] == [(14, 15), (33, 34)] and max(r['jump_mm'] for r in rows) < 1e-9
    assert armpaths.path_failures('Smooth', rows, []) == []
    # a stroke that never reaches the angle has no switch to measure
    assert armpaths.switches(_path('FLEX'), *_stroke(lo=70.0), _read) == []


def test_the_margin_test_finds_a_surface_on_the_edge_between_two_answers():
    """The legs' margin test on an arm path: a surface is moved 0.10 mm along each of its own two axes, each way.
    A path that runs past the surface's axis within that takes the other way round it, and moves by centimetres."""
    assert th.SWITCH_MARGIN_MM == 0.10
    frames, values = [armpaths.rest_frames()] * 3, [{}] * 3

    def over(y):
        knots = (armpaths.Knot('humerus_r', np.array([-0.05, y, 0.0])), armpaths.Knot('humerus_r', np.array([0.05, y, 0.0])))
        can = armpaths.Surface('cylinder', True, wrap.Cylinder(bone='humerus_r', R=np.eye(3), o=np.zeros(3), r=0.02,
                                                              length=0.05, lo=0, hi=1, name='CAN'))
        path = armpaths.build('ROW', knots, (can,), {})
        return path, armpaths.margin(path, frames, values, armpaths.bake(path, frames, values)[0])
    path, (row,) = over(0.00003)
    assert row['surface'] == 'CAN' and row['value'] > 30.0 and row['direction'] == '+y' and row['sample'] == 0
    assert armpaths.path_failures('Row', [], [row]) == [
        f'Row: surface CAN moved 0.1 mm along its +y moves the path {row["value"]:.2f} mm at sample 0 (limit 1)']
    path, (row,) = over(0.012)
    assert 0.0 < row['value'] < 0.5 and armpaths.path_failures('Row', [], [row]) == []
    # a path with no surface has nothing to move
    flat = _path('FLEX')
    assert armpaths.margin(flat, *_stroke(), armpaths.bake(flat, *_stroke())[0]) == []


def test_the_legs_step_test_reads_the_arms_curves():
    """The legs' three step functions, used as they are: on a smooth stroke nothing steps beyond its knots or its
    chord; a curve that jumps between two samples is named, and so is one whose skinned vertices do."""
    assert th.JUMP_MM == 15.0
    frames, values = _stroke()
    anchor = armpaths.anchor('ulna_r', np.array([[0.1, -0.3, 0.0], [0.2, -0.3, 0.0]])).paths['anchor']
    paths = [_path('EXT'), _path('SMOOTH'), anchor]
    legs = armpaths.as_legs(paths)
    assert [(len(c.knots), len(c.cylinders), c.nseg) for c in legs.curves] == [(3, 1, 12), (4, 0, 7), (2, 0, 6)]
    assert legs.curves[0].knots[2][0] == 'ulna_r' and [armpaths.carrier(p) for p in paths] == ['humerus_r', 'humerus_r', 'ulna_r']
    P = [armpaths.bake(p, frames, values)[0] for p in paths]
    # made-up vertices: three riding the ulna, bound first to the anchor; two riding the humerus, bound to EXT
    rest = np.array([[0.1, -0.3, 0.01], [0.15, -0.31, 0.0], [0.2, -0.29, 0.0], [-0.03, -0.1, 0.0], [-0.03, -0.2, 0.0]])
    V = np.array([np.vstack([rest[:3] @ G['ulna_r'][:3, :3].T + G['ulna_r'][:3, 3],
                             rest[3:] @ G['humerus_r'][:3, :3].T + G['humerus_r'][:3, 3]]) for G in frames])
    c1 = np.array([2, 2, 2, 0, 0], np.uint8)
    points, vertices, excess = armpaths.steps(paths, P, V, c1, frames)
    assert points.shape == vertices.shape == excess.shape == (3, 48)
    # the anchor's points and every vertex ride their curve's carrier frame: they do not step at all
    assert np.abs(points[2]).max() < 1e-9 and vertices.max() < 1e-9 and excess[2].max() < 1e-9
    assert max(points.max(), excess.max()) < 5.0
    names = ['Extensor', 'Smooth', 'anchor ulna_r']
    assert armpaths.step_failures(names, points, vertices, excess) == []
    # the flexor's two points switch at 60 degrees with a jump of 17 mm: the step test names it too
    flexor = [paths[0], _path('FLEX'), anchor]
    jumping = [P[0], armpaths.bake(flexor[1], frames, values)[0], P[2]]
    pts, vts, exc = armpaths.steps(flexor, jumping, V, c1, frames)
    k, e = int(pts[1].argmax()), int(exc[1].argmax())
    assert k in (9, 38) and e in (9, 38) and 15.0 < pts[1, k] < 20.0 and 15.0 < exc[1, e] < 20.0
    assert armpaths.step_failures(['Extensor', 'Flexor', 'anchor ulna_r'], pts, vts, exc) == [
        f'Flexor: its points step {pts[1, k]:.1f} mm beyond its knots between samples {k} and {k + 1} (limit 15)',
        f'Flexor: a point of its path steps {exc[1, e]:.1f} mm beyond its own chord point between samples {e} and '
        f'{e + 1} (limit 15)']
    moved = V.copy()
    moved[10:, 0] += [0.0, 0.05, 0.0]                          # one of the anchor's vertices 50 mm aside from sample 10 on
    _, vertices, _ = armpaths.steps(paths, P, moved, c1, frames)
    assert armpaths.step_failures(names, points, vertices, excess) == [
        f'anchor ulna_r: its skinned vertices step {vertices[2].max():.1f} mm beyond its knots between samples '
        f'{int(vertices[2].argmax())} and {int(vertices[2].argmax()) + 1} (limit 15)']
    assert int(vertices[2].argmax()) in (9, 47) and vertices[2].max() > 40.0
