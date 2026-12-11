"""row/model/bind.py (#906): the arm's curve binder, on a made-up arm. A muscle that is a tube round a straight curve
down the upper arm, its last knot on the ulna, and the anchor curves of the humerus and the ulna."""
import math

import numpy as np
import pytest
from scipy.spatial.transform import Rotation as Rot

from row import thresholds as th
from row.model import armpaths, bind, judge, orient, pathmodel, upper
from row.model import curveskin as cs

LQ = 0.00002                                    # the squat's own offset step
E = np.array([0.0, -0.21, 0.0])                 # the made-up elbow


def _tube(n=12, rings=41, length=0.2, radius=0.012):
    """The muscle: an open tube along -y from the origin, a ring every 5 mm."""
    V = np.array([[radius * math.cos(2 * math.pi * j / n), -length * i / (rings - 1), radius * math.sin(2 * math.pi * j / n)]
                  for i in range(rings) for j in range(n)])
    F = np.array([f for i in range(rings - 1) for j in range(n)
                  for f in ((i * n + j, i * n + (j + 1) % n, (i + 1) * n + j),
                            (i * n + (j + 1) % n, (i + 1) * n + (j + 1) % n, (i + 1) * n + j))])
    return V, F, np.repeat(np.arange(rings), n)


def _paths():
    """The curve table: the muscle's curve, then the humerus' anchor and the ulna's."""
    knots = (armpaths.Knot('humerus_r', np.zeros(3)), armpaths.Knot('humerus_r', np.array([0.0, -0.1, 0.0])),
             armpaths.Knot('ulna_r', np.array([0.0, -0.2, 0.0])))
    return [armpaths.build('ROW', knots, (), {}),
            armpaths.anchor('humerus_r', np.array([[0.02, 0.0, 0.0], [0.02, -0.1, 0.0]])).paths['anchor'],
            armpaths.anchor('ulna_r', np.array([[0.02, -0.2, 0.0], [0.02, -0.3, 0.0]])).paths['anchor']]


def _at(path, G, bind_frames=None):
    """A path at the pose G: its points, its quaternions and its sig (an anchor curve's, the two with one span, is
    always 1)."""
    P = armpaths.trace(path, G, {})[0]
    M = orient.arm_bind_frames(P) if bind_frames is None else orient.arm_frames(
        bind_frames, [k.frame for k in path.knots], path.nseg, P, G)[0]
    Q = orient.continuous(Rot.from_matrix(M).as_quat()[None])[0]
    return P, Q, float(orient.sig(path.Lb, pathmodel.length(P))) if path.K > 1 else 1.0


def _rest(paths):
    return [_at(p, armpaths.rest_frames()) for p in paths]


def _bound(a_end):
    """The made-up muscle bound: (binding, V, rest curves, paths). ``a_end``: (V, F, ring, P) -> the anchor's share of
    each vertex and its nearer end."""
    V, F, ring = _tube()
    paths = _paths()
    rest = _rest(paths)
    a, end = a_end(V, F, ring, rest[0][0])

    def curve(k):
        return rest[k][0], rest[k][1], paths[k].nseg
    return bind.bind(V, 0, curve(0), a, np.where(end == 0, 1, 2), {1: curve(1), 2: curve(2)}, LQ), V, rest, paths


def _by_curve(V, F, ring, P):
    return bind.by_curve(P, armpaths.nearest(P, V)[0])


def _by_attachment(V, F, ring, P):
    _, _, d_o, d_i = armpaths.end_groups(V, F, -V[:, 1], 0.2 + V[:, 1])
    return bind.by_attachment(d_o, d_i)


def test_by_the_curve_the_anchor_has_all_of_a_vertex_within_1_cm_of_an_end_and_none_from_2_cm():
    assert th.ATTACH_M == 0.01
    P = np.array([0.0, -1.0, 0.0]) * np.linspace(0.0, 0.2, 21)[:, None]                     # a point every 10 mm
    s = np.array([0.0, 0.005, 0.01, 0.015, 0.02, 0.1, 0.18, 0.185, 0.19, 0.2])            # m along the curve
    a, end = bind.by_curve(P, s / 0.01)
    assert np.allclose(a, [1, 1, 1, 0.5, 0, 0, 0, 0.5, 1, 1]) and list(end) == [0, 0, 0, 0, 0, 0, 1, 1, 1, 1]
    assert np.allclose(bind.along(P, np.array([0.0, 0.5, 7.25, 20.0])), [0.0, 0.005, 0.0725, 0.2])
    # on the made-up muscle: all of the rings to 10 mm from either end, half of the ring at 15 mm, none of the rest
    V, F, ring = _tube()
    a, end = _by_curve(V, F, ring, _rest(_paths())[0][0])
    want = np.zeros(41)
    want[[0, 1, 2, 38, 39, 40]], want[[3, 37]] = 1.0, 0.5
    off_middle = ring != 20
    assert np.allclose(a, want[ring], atol=1e-9) and np.array_equal(end[off_middle], (ring > 20)[off_middle])


def test_by_the_attachments_the_anchor_has_all_of_an_end_group_and_none_1_cm_from_it():
    d_o = np.array([0.0, 0.0025, 0.005, 0.0075, 0.01, 0.05, 0.2, 0.2])
    d_i = np.array([0.2, 0.2, 0.2, 0.2, 0.2, 0.04, 0.005, 0.0])
    a, end = bind.by_attachment(d_o, d_i)
    assert np.allclose(a, [1, 0.84375, 0.5, 0.15625, 0, 0, 0.5, 1]) and list(end) == [0, 0, 0, 0, 0, 1, 1, 1]
    # on the made-up muscle, whose two end groups are its first ring and its last: all of those, half of the rings
    # 5 mm over the mesh from them, none of the rest. By the curve the same muscle gives up its first 10 mm.
    V, F, ring = _tube()
    a, end = _by_attachment(V, F, ring, None)
    want = np.zeros(41)
    want[[0, 40]], want[[1, 39]] = 1.0, 0.5
    off_middle = ring != 20
    assert np.allclose(a, want[ring], atol=1e-9) and np.array_equal(end[off_middle], (ring > 20)[off_middle])


def test_a_vertex_is_placed_at_its_nearest_point_and_its_offset_is_in_the_curves_own_frame():
    P, Q, _ = _rest(_paths())[0]
    nseg = _paths()[0].nseg
    assert nseg == 9 and np.allclose(Rot.from_quat(Q).as_matrix(), np.column_stack([[0, -1, 0], [0, 0, 1], [-1, 0, 0]]))
    s, off = bind.place(P, Q, nseg, np.array([[0.012, -0.05, 0.0], [0.0, -0.15, 0.004], [0.001, 0.01, 0.0]]), LQ)
    assert (s.dtype, off.dtype) == (np.uint16, np.int16)
    # half way down the first span, 12 mm to the frame's -z; three quarters down the curve, 4 mm to its +y; and past
    # the curve's first point: there, and 10 mm back along its x
    assert s.tolist() == [2000, 6000, 0] and off.tolist() == [[0, 0, -600], [0, 200, 0], [-500, 0, -50]]


def test_an_offset_too_long_to_store_is_refused():
    P, Q, _ = _rest(_paths())[0]
    assert bind.L_MAX == 32767
    with pytest.raises(bind.BindRefused, match='a vertex is 700 mm from its curve on one axis; an offset holds 655'):
        bind.place(P, Q, 9, np.array([[0.7, -0.05, 0.0]]), LQ)
    assert bind.place(P, Q, 9, np.array([[0.65, -0.05, 0.0]]), LQ)[1].tolist() == [[0, 0, -32500]]


@pytest.mark.parametrize('a_end', [_by_curve, _by_attachment])
def test_the_binding_puts_every_vertex_back_within_a_tenth_of_a_millimetre(a_end):
    assert th.BIND_TRIP_MM == 0.1
    b, V, rest, paths = _bound(a_end)
    nsegs = [p.nseg for p in paths]
    trip = bind.check(b, rest, nsegs, V, LQ)
    assert trip == bind.round_trip(b, rest, nsegs, V, LQ) and 0.0 < trip < 0.02           # half a step on each axis
    assert {k: (v.dtype, v.shape) for k, v in b.items()} == dict(
        c1=(np.uint8, (492,)), c2=(np.uint8, (492,)), w=(np.uint8, (492,)), s1=(np.uint16, (492,)),
        s2=(np.uint16, (492,)), l1=(np.int16, (492, 3)), l2=(np.int16, (492, 3)))
    # a vertex with any share for its anchor has the anchor's curve as its second, the humerus' at the first end and
    # the ulna's at the last; any other is on the muscle's curve alone, which is written in both places
    V_, F, ring = _tube()
    a, end = a_end(V_, F, ring, rest[0][0])
    assert np.array_equal(b['w'], np.rint((1 - a) * 255)) and not b['c1'].any()
    assert {0, 255} < set(b['w'].tolist()) <= {0, 127, 128, 255}                         # half a share is 127.5
    assert np.array_equal(b['c2'], np.where(b['w'] == 255, 0, np.where(ring > 20, 2, 1)))
    whole = b['w'] == 255
    assert np.array_equal(b['s2'][whole], b['s1'][whole]) and np.array_equal(b['l2'][whole], b['l1'][whole])
    # the checks refuse a curve that is not in the table, and a binding that does not put a vertex back
    with pytest.raises(bind.BindRefused, match='a vertex is bound to curve 5; the table has 3'):
        bind.check(dict(b, c2=np.where(ring == 0, 5, b['c2']).astype(np.uint8)), rest, nsegs, V, LQ)
    moved = b['l1'].copy()
    moved[whole.argmax(), 1] += 10
    with pytest.raises(bind.BindRefused, match=r'the binding leaves a vertex 0\.[12]\d\d mm from its rest position at '
                                               r'the bind pose \(limit 0\.1\)'):
        bind.check(dict(b, l1=moved), rest, nsegs, V, LQ)


@pytest.mark.parametrize('a_end', [_by_curve, _by_attachment])
def test_a_vertex_at_an_attachment_moves_rigidly_with_its_bone(a_end):
    """The elbow bends 50 degrees and the forearm turns 30 about its own line. A vertex that is all its anchor's goes
    with its anchor's frame exactly: the ulna's at the muscle's last end, the humerus' (which does not move) at its
    first. The belly follows the muscle's curve."""
    b, V, rest, paths = _bound(a_end)
    G = armpaths.rest_frames()
    turn = np.eye(4)
    turn[:3, :3] = (Rot.from_rotvec([0.0, 0.0, np.radians(50.0)]) * Rot.from_rotvec([0.0, np.radians(-30.0), 0.0])).as_matrix()
    turn[:3, 3] = E - turn[:3, :3] @ E
    G['ulna_r'] = turn
    frames = [orient.arm_bind_frames(c[0]) for c in rest]
    posed = [_at(p, G, f) for p, f in zip(paths, frames)]
    assert posed[1][2] == posed[2][2] == 1.0 and posed[0][2] != 1.0
    cv = [dict(nseg=p.nseg) for p in paths]
    X0, X = cs.skin_curve_set(rest, cv, b, LQ), cs.skin_curve_set(posed, cv, b, LQ)
    ring = _tube()[2]
    ulna, humerus = (b['w'] == 0) & (ring > 20), (b['w'] == 0) & (ring <= 20)
    assert ulna.sum() >= 12 and humerus.sum() >= 12
    assert np.abs(X[ulna] - judge.apply(turn, X0[ulna])).max() < 1e-12 and np.abs(X[humerus] - X0[humerus]).max() < 1e-12
    belly = b['w'] == 255
    assert np.linalg.norm(X[belly] - X0[belly], axis=1).max() > 0.005
    assert np.linalg.norm(X[belly] - judge.apply(turn, X0[belly]), axis=1).max() > 0.05


def test_a_bound_muscles_surface_may_grow_no_more_than_with_the_squats_own_weights_at_2_decimals():
    """The guard the trunk blend has (upper.admissible), on a curve muscle: its worst area over the stroke against
    its rest area, held to the same muscle's growth with the squat's own weights, both rounded to 2 decimals."""
    V, F, _ = _tube()
    posed = np.array([V * [1.0, g, 1.0] for g in (1.0, 1.3, 1.1)])                   # stretched along its length
    growth, sample = bind.surface_growth(V, posed, F)
    assert sample == 1 and growth == pytest.approx(1.3) and bind.surface_growth(V, posed[:1], F) == (1.0, 0)
    assert upper.admissible([growth], growth + 0.004) == [0] and upper.admissible([growth], growth - 0.02) == []
    assert upper.admissible([1.204], 1.20) == [0] and upper.admissible([1.206], 1.20) == [] and upper.GROWTH_DP == 2


def test_a_set_takes_whole_triangles():
    F = np.array([[0, 1, 2], [2, 3, 4], [4, 5, 6]])
    assert bind.split_triangles(F, np.array([1, 1, 1, 0, 0, 0, 0], bool)) == 1
    assert bind.split_triangles(F, np.array([1, 1, 1, 1, 1, 0, 0], bool)) == 1
    assert bind.split_triangles(F, np.array([1, 1, 1, 1, 1, 1, 1], bool)) == 0
    assert bind.split_triangles(F, np.array([0, 0, 0, 0, 0, 1, 0], bool)) == 1
    assert bind.split_triangles(F, np.zeros(7, bool)) == 0


def test_a_muscle_ends_on_the_first_rung_it_passes():
    """R0, then R1, then the weights it has. A rung that could not be built is not there, and counts as failed."""
    assert bind.RUNGS == ('R0', 'R1')
    assert bind.ladder({'R0': [], 'R1': []}) == 'R0'
    assert bind.ladder({'R0': ['3.41 mm inside humerus_r:0 at sample 7'], 'R1': []}) == 'R1'
    assert bind.ladder({'R0': [], 'R1': ['volume']}) == 'R0'
    assert bind.ladder({'R0': ['depth'], 'R1': ['volume']}) is None
    assert bind.ladder({'R1': []}) == 'R1' and bind.ladder({'R0': ['depth']}) is None and bind.ladder({}) is None
