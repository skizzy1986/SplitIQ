"""Muscle paths over wrap cylinders: one line segment over one cylinder, and a whole path over several.

This file is a modified port of OpenSim (opensim-core tag 4.6, commit 52094cc61c3e795552c658e34a73d083f4662c6b):

  OpenSim/Simulation/Wrap/WrapCylinder.cpp   wrapLine 177-595, _make_spiral_path 608-700,
                                             _adjust_tangent_point 716-753
  OpenSim/Simulation/Model/GeometryPath.cpp  applyWrapObjects 922-1141
  OpenSim/Simulation/Wrap/WrapMath.cpp       IntersectLines 71-120, IntersectLineSegPlane 130-149,
                                             GetClosestPointOnLineToPoint 160-175 (and WrapMath.h 65-88)

Each of those files opens with the notice below. It is WrapCylinder.cpp's, line for line:

/* -------------------------------------------------------------------------- *
 *                         OpenSim:  WrapCylinder.cpp                         *
 * -------------------------------------------------------------------------- *
 * The OpenSim API is a toolkit for musculoskeletal modeling and simulation.  *
 * See http://opensim.stanford.edu and the NOTICE file for more information.  *
 * OpenSim is developed at Stanford University and supported by the US        *
 * National Institutes of Health (U54 GM072970, R24 HD065690) and by DARPA    *
 * through the Warrior Web program.                                           *
 *                                                                            *
 * Copyright (c) 2005-2017 Stanford University and the Authors                *
 * Author(s): Peter Loan                                                      *
 *                                                                            *
 * Licensed under the Apache License, Version 2.0 (the "License"); you may    *
 * not use this file except in compliance with the License. You may obtain a  *
 * copy of the License at http://www.apache.org/licenses/LICENSE-2.0.         *
 *                                                                            *
 * Unless required by applicable law or agreed to in writing, software        *
 * distributed under the License is distributed on an "AS IS" BASIS,          *
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.   *
 * See the License for the specific language governing permissions and        *
 * limitations under the License.                                             *
 * -------------------------------------------------------------------------- */

GeometryPath.cpp's differs from it in two lines:

 *                         OpenSim:  GeometryPath.cpp                         *
 * Author(s): Peter Loan, Ajay Seth                                           *

and WrapMath.cpp's in these two (WrapMath.h's likewise, under its own name), with a note after the block:

 *                           OpenSim:  WrapMath.cpp                           *
 * Author(s): Frank C. Anderson                                               *

/* Note: This code was originally developed by Realistic Dynamics Inc.
 * Author: Frank C. Anderson
 */

A copy of the licence is in this repository at pipeline/squat-anatomy/licenses/Apache-2.0.txt, and OpenSim's
NOTICE file, which the notice above points to, at pipeline/squat-anatomy/licenses/OpenSim-NOTICE.txt.

Changed from the source (this project, 2026-11, for #759):

- Rewritten in Python on numpy. A cylinder is a plain record in a bone's rest space and a path is a list of world
  points, so there is no model, state, path-point or wrap-result object.
- wrap_line always samples the surface every 2 mm (the source does that only with the visualiser on or with more
  than one wrap object) and re-adjusts the tangent points unless ``single``.
- The second tangent point is re-adjusted against a surface point taken from the first tangent point as it was
  before its own re-adjustment in that pass (the source uses it after). Both settle on tangency within 0.1 degree.
- A segment parallel to the cylinder's axis gives no wrap (the source reads values it never set), and the
  arguments of acos are clipped to [-1, 1].
- The re-adjustment leaves a tangent point where it is when the two lines it intersects are parallel (the source
  ignores IntersectLines' "parallel" result there and moves the point by values that were never set).
- path: a cylinder's result for the swap rule is the wrap it took, else INSIDE if any tested segment had a point
  inside its radius, else NOWRAP (the source keeps the last tested segment's result); and the stop test measures
  the path through the sampled surface points (the source uses the helix length between the two tangent points).

Not OpenSim at all, added by this project: ``keep`` in wrap_line (the wrap goes on when a path point comes inside
the radius), fixed_wrap (a taut path that always winds one way), ``held`` in path (which turns those two on),
``adjust`` on a cylinder (the tangent re-adjustment stays on when it is its path's only cylinder; the source goes
by the number of wrap objects alone), shape, codes and resample.

Everything here is movement-neutral: no squat or row import (tests/test_core.py).
"""
from dataclasses import dataclass

import numpy as np

NOWRAP, INSIDE, WRAPPED, MANDATORY = 0, -1, 1, 2
STEP = 0.002                        # m between surface points (WrapCylinder.cpp:668)
MAX_PASSES, PASS_TOL = 8, 0.0005    # GeometryPath.cpp:943, :1113
KEEP_SHRINK, KEEP_MIN_R = 1.0 - 1e-6, 1e-4

_P0 = np.array([0.0, 0.0, -1.0])    # a point on the axis and the axis direction, as the source names them
_DN = np.array([0.0, 0.0, 1.0])
_MAX_ADJUST = 100                   # MAX_ITERATIONS
_TANGENCY = 0.1 * np.pi / 180       # TANGENCY_THRESHOLD: 0.1 degree, though the source's comment says 1
_LINE_EPS = 1e-5                    # LINE_EPSILON (WrapMath.cpp:45)
_PARALLEL = 2e-13                   # ROUNDOFF_ERROR (SimmMacros.h:29)
_EPS = np.finfo(float).eps


@dataclass(frozen=True, eq=False)
class Cylinder:
    bone: str               # the frame it rides
    R: np.ndarray           # (3, 3) the cylinder's axes in the bone's rest space; the axis is z
    o: np.ndarray           # (3,) centre, in the bone's rest space
    r: float
    length: float
    axis: object = None     # 0 or 1: the constrained side lies along this axis of the cylinder; None: unconstrained
    sign: int = 0           # +1 or -1: which side; 0: unconstrained
    lo: int = 0             # the knots bounding the segments it may wrap
    hi: int = 0
    fixed: int = 0          # +1 or -1: the winding direction when held (fixed_wrap); 0: none
    adjust: bool = False    # keep the tangent re-adjustment even as a curve's only cylinder
    keep: bool = False      # when held, go on wrapping when a path point comes inside the radius
    name: str = ''


def _unit(v):
    n = np.linalg.norm(v)
    return (v / n, n) if n >= _EPS else (v * 0, 0.0)


def _closest(pt, line_pt, line):
    """The point of the line through ``line_pt`` along ``line`` that is nearest ``pt``."""
    v1, mag = _unit(pt - line_pt)
    v2, _ = _unit(line)
    return line_pt + ((v1 @ v2) * mag) * v2


def _axis_dist2(p):
    return p[0] * p[0] + p[1] * p[1]


def _meet(p1, p2, p3, p4):
    """Where the lines p1->p2 and p3->p4 pass nearest each other: the point on the first, its parameter (0 at p1,
    1 at p2) and the point on the second. None when they are parallel."""
    v1, m1 = _unit(p2 - p1)
    v2, _ = _unit(p4 - p3)
    cp = np.cross(v1, v2)
    den = cp @ cp
    if abs(den) <= _PARALLEL:
        return None
    M = np.array([p3 - p1, v1, cp])
    t = np.linalg.det(M) / den
    on2 = p3 + t * v2
    M[1] = v2
    s = np.linalg.det(M) / den
    return p1 + s * v1, s / m1, on2


def _cross_plane(a, b, normal, d):
    """Where the segment a->b crosses the plane normal.x + d = 0, or None."""
    v = b - a
    dp = v @ normal
    if abs(dp) < _LINE_EPS:
        return None
    t = (-d - normal @ a) / dp
    if t < -_LINE_EPS or t > 1 + _LINE_EPS:
        return None
    return a + t * v


def _spin(theta):
    """Rotation by ``theta`` about the cylinder's axis."""
    c, s = np.cos(theta), np.sin(theta)
    return np.array([[1 - (1 - c), -s, 0.0], [s, 1 - (1 - c), 0.0], [0.0, 0.0, 1.0]])


def _tangents(p, on_axis, r, r_sq):
    """The two points where a line from ``p`` can touch the cylinder, and p's distance from the axis."""
    vv, dist = _unit(p - on_axis)
    along = r * (r / dist)
    pp = on_axis + along * vv
    across = np.sqrt(r_sq - along * along)
    uu = np.cross(_DN, vv)
    return pp + across * uu, pp - across * uu, dist


def _angle(a, b):
    return np.arccos(np.clip(a @ b / (np.linalg.norm(a) * np.linalg.norm(b)), -1, 1))


def _constrained_pair(axis, sign, r1a, r1b, r2a, r2b, p11, p22):
    """The source's table for a constrained cylinder: which tangent pair, and whether it is the far side."""
    alpha = _angle(r1a - p11, r2b - p22)
    beta = _angle(r1b - p11, r2a - p22)
    a_far, b_far = bool(alpha > beta), not alpha > beta
    on = [(1 if v[axis] >= 0.0 else -1) == sign for v in (r1a, r1b, r2a, r2b)]
    if on[0] and on[1]:
        return (r1b, r2a, b_far) if on[2] else (r1a, r2b, a_far)
    if on[0]:
        return r1a, r2b, a_far
    if on[1]:
        return r1b, r2a, b_far
    if on[2]:
        return r1b, r2a, b_far
    if on[3]:
        return r1a, r2b, a_far
    return (r1a, r2b, True) if alpha > beta else (r1b, r2a, True)


def _shortest_pair(r1a, r1b, r2a, r2b, p11, p22):
    """An unconstrained cylinder takes the pair whose radial directions agree best: the shorter way round."""
    a1, b1, a2, b2 = (_unit(v)[0] for v in (r1a - p11, r1b - p11, r2a - p22, r2b - p22))
    d1, d2, d3, d4 = a1 @ a2, a1 @ b2, b1 @ a2, b1 @ b2
    if d1 > d2 and d1 > d3 and d1 > d4:
        return r1a, r2a
    if d2 > d3 and d2 > d4:
        return r1a, r2b
    if d3 > d4:
        return r1b, r2a
    return r1b, r2b


def wrap_line(p1, p2, r, length, axis, sign, single, keep=False):
    """One segment p1->p2 over a cylinder of radius ``r`` and length ``length``, all in the cylinder's own frame
    (axis z, centred on the origin). Returns (code, r1, r2, points, wrap_length): the two tangent points, the
    surface points from r1 up to but not including r2, and the helix length between them.

    ``keep`` is not OpenSim: where OpenSim returns INSIDE because a path point lies inside the radius, the radius
    of this call shrinks until that point is just outside it, so the path goes on bending round the cylinder and
    does so continuously as the point comes in."""
    r_sq = r * r
    d1, d2 = _axis_dist2(p1), _axis_dist2(p2)
    if d1 < r_sq or d2 < r_sq:
        if not keep:
            return INSIDE, None, None, [], 0.0
        r = np.sqrt(min(d1, d2)) * KEEP_SHRINK
        if r < KEEP_MIN_R:
            return NOWRAP, None, None, [], 0.0
        r_sq = r * r
    half = 0.5 * length
    met = _meet(p1, p2, np.array([0, 0, -half]), np.array([0, 0, half]))
    if met is None:
        return NOWRAP, None, None, [], 0.0
    near12, t12, near00 = met
    crosses = ((near12 - near00) ** 2).sum() < r_sq and 0.0 < t12 < 1.0
    code = WRAPPED
    if sign == 0:
        if not crosses:
            return NOWRAP, None, None, [], 0.0
        code = MANDATORY
    p11 = _closest(p1, _P0, _DN)
    p22 = _closest(p2, _P0, _DN)
    r1a, r1b, dist1 = _tangents(p1, p11, r, r_sq)
    r2a, r2b, dist2 = _tangents(p2, p22, r, r_sq)
    far_side = long_way = False
    if sign != 0:
        side1, side2 = (1 if p[axis] >= 0.0 else -1 for p in (p1, p2))
        if side1 == sign or side2 == sign:
            if crosses:
                code = MANDATORY
            elif side1 == side2 or (1 if near12[axis] >= 0.0 else -1) == sign:
                return NOWRAP, None, None, [], 0.0
        r1, r2, far_side = _constrained_pair(axis, sign, r1a, r1b, r2a, r2b, p11, p22)
        long_way = bool(((r1 - p11) + (r2 - p22)) @ ((r1 - p1) + (r2 - p2)) < 0.0)
    else:
        r1, r2 = _shortest_pair(r1a, r1b, r2a, r2b, p11, p22)
    # slide r1 and r2 along their lines of tangency onto the plane through p1, p2 and the apex of the wrap
    t = dist1 / (dist1 + dist2)
    mpt = p1 + t * (p2 - p1)
    axispt = _closest(mpt, _P0, _DN)
    normal, _ = _unit(np.cross(_unit(p1 - axispt)[0], _unit(p2 - axispt)[0]))
    apex1 = axispt + r * _unit(np.cross(_DN, normal))[0]
    apex2 = axispt + r * _unit(np.cross(normal, _DN))[0]
    nearer1 = ((mpt - apex1) ** 2).sum() < ((mpt - apex2) ** 2).sum()
    apex = (apex2 if nearer1 else apex1) if far_side else (apex1 if nearer1 else apex2)
    normal, _ = _unit(np.cross(_unit(p1 - apex)[0], _unit(p2 - apex)[0]))
    d = -(p1 @ normal)
    r1p = _cross_plane(r1 - 10 * _DN, r1 + 10 * _DN, normal, d)
    r2p = _cross_plane(r2 - 10 * _DN, r2 + 10 * _DN, normal, d)
    # the source passes p22, a point on the axis, as the direction of the line through p11: kept as it is
    span = ((p11 - p22) ** 2).sum()
    if r1p is not None and ((_closest(r1p, p11, p22) - p22) ** 2).sum() < span:
        r1 = r1p
    if r2p is not None and ((_closest(r2p, p11, p22) - p11) ** 2).sum() < span:
        r2 = r2p
    if (r1[2] < -half or r1[2] > half) and (r2[2] < -half or r2[2] > half):
        return NOWRAP, None, None, [], 0.0
    points, wrap_length, r1, r2 = _spiral(p1, p2, long_way, r1, r2, r, single)
    return code, r1, r2, points, wrap_length


def _adjust(pt, tangent, surface):
    """Slide a tangent point along the axis until the line from ``pt`` meets the helix within 0.1 degree."""
    to_tangent, _ = _unit(tangent - pt)
    along, _ = _unit(surface - tangent)
    alpha = np.arccos(np.clip(to_tangent @ _DN, -1, 1))
    omega = np.arccos(np.clip(along @ _DN, -1, 1))
    if abs(alpha - omega) <= _TANGENCY:
        return tangent, False
    met = _meet(pt, surface, _closest(pt, tangent, _DN), _closest(surface, tangent, _DN))
    if met is None:
        return tangent, False
    return tangent + 1.5 * (met[2] - tangent), True


def _spiral(p1, p2, long_way, r1, r2, r, single):
    """The helix from r1 to r2: its surface points every 2 mm (r2 left out), its length, and the tangent points
    after any re-adjustment."""
    sense = -1.0 if long_way else 1.0
    adjusted = 0
    while True:
        r1a = _closest(r1, _P0, _DN)
        r2a = _closest(r2, _P0, _DN)
        axial = (r2a - r1a) @ _DN
        uu, vv = r1 - r1a, r2 - r2a
        theta = np.arctan2(np.cross(uu, vv) @ _DN, uu @ vv)
        if long_way:
            theta = 2 * np.pi - theta
        wrap_length = np.hypot(r * theta, axial)
        n = max(1, int(wrap_length / STEP))
        points = []
        for i in range(n):
            t = i / n
            w = _spin(sense * t * theta) @ r1 + _DN * (t * axial)
            if i == 1 and adjusted < _MAX_ADJUST and not single:
                back = _spin(sense * (1.0 - t) * theta) @ r1 + _DN * ((1.0 - t) * axial)
                r1n, moved1 = _adjust(p1, r1, w)
                r2n, moved2 = _adjust(p2, r2, back)
                if moved1 or moved2:
                    r1, r2 = r1n, r2n
                    adjusted += 1
                    break
            points.append(w)
        else:
            return points, wrap_length, r1, r2


def fixed_wrap(p1, p2, r, sense, step=STEP):
    """A taut path over the cylinder that always winds one way (``sense`` +1: counter-clockwise seen from +z),
    engaged only when the straight line passes within ``r`` of the axis between the two points. Not OpenSim.
    Returns (points from the first tangent point to the last, wrap length), or None. The geodesic unrolls to a
    straight line, so z is linear in the unrolled length."""
    a, b = p1[:2], p2[:2]
    da, db = np.linalg.norm(a), np.linalg.norm(b)
    if da <= r or db <= r:
        return None
    ab = b - a
    across = ab @ ab
    if across == 0.0:       # parallel to the axis, or of no length: seen along the axis it is one point, outside r
        return None
    t = np.clip(-(a @ ab) / across, 0.0, 1.0)
    if np.linalg.norm(a + t * ab) >= r or t <= 0.0 or t >= 1.0:
        return None
    th1 = np.arctan2(a[1], a[0]) + sense * np.arccos(r / da)
    th2 = np.arctan2(b[1], b[0]) - sense * np.arccos(r / db)
    arc = (sense * (th2 - th1)) % (2 * np.pi)
    la, lb = np.sqrt(da * da - r * r), np.sqrt(db * db - r * r)
    total = la + r * arc + lb
    n = max(1, int(np.ceil(r * arc / step)))
    points = []
    for k in range(n + 1):
        f = k / n
        th = th1 + sense * arc * f
        z = p1[2] + (p2[2] - p1[2]) * (la + r * arc * f) / total
        points.append(np.array([r * np.cos(th), r * np.sin(th), z]))
    dz = (p2[2] - p1[2]) * (r * arc) / total
    return points, float(np.hypot(r * arc, dz))


def _segment(cyl, p1, p2, single, held):
    """One segment over one cylinder, in the cylinder's frame: (code, the surface points with both tangent
    points, wrap length)."""
    if held and cyl.fixed:
        got = fixed_wrap(p1, p2, cyl.r, cyl.fixed)
        return (MANDATORY, got[0], got[1]) if got else (NOWRAP, [], 0.0)
    code, _, r2, points, wrap_length = wrap_line(p1, p2, cyl.r, cyl.length, cyl.axis, cyl.sign, single,
                                                 keep=held and cyl.keep)
    return code, (points + [r2] if code > 0 else []), wrap_length


def _solve(knots, cylinders, frames, held):
    """applyWrapObjects. The path is a list of (cylinder index or None, knot index or None, world point)."""
    entries = [(None, k, p) for k, p in enumerate(knots)]
    order = list(range(len(cylinders)))
    single = len(cylinders) == 1
    state, codes, last = {}, {}, np.inf
    for sweep in range(1 if len(cylinders) < 2 else MAX_PASSES):
        for wi in order:
            cyl = cylinders[wi]
            entries = [e for e in entries if e[0] != wi]
            state.pop(wi, None)
            T = frames[cyl.bone]
            Rc = T[:3, :3] @ cyl.R
            oc = T[:3, :3] @ cyl.o + T[:3, 3]
            lo = next(j for j, e in enumerate(entries) if e[1] == cyl.lo)
            hi = next(j for j, e in enumerate(entries) if e[1] == cyl.hi)
            best, least, codes[wi] = None, np.inf, NOWRAP
            for j in range(lo, hi):
                a, b = entries[j], entries[j + 1]
                if a[0] is not None and a[0] == b[0]:
                    continue
                code, local, wrap_length = _segment(cyl, Rc.T @ (a[2] - oc), Rc.T @ (b[2] - oc),
                                                    single and not cyl.adjust, held)
                if code > 0:
                    world = [Rc @ p + oc for p in local]
                    if code == MANDATORY:
                        best, codes[wi] = (j, world), code
                        break
                    added = (np.linalg.norm(a[2] - world[0]) + wrap_length + np.linalg.norm(b[2] - world[-1])
                             - np.linalg.norm(b[2] - a[2]))
                    if added < least:
                        best, least, codes[wi] = (j, world), added, code
                elif code == INSIDE and codes[wi] == NOWRAP:
                    codes[wi] = INSIDE
            if best is not None:
                j, world = best
                entries = entries[:j + 1] + [(wi, None, p) for p in world] + entries[j + 1:]
                mid = Rc.T @ (world[len(world) // 2] - oc)
                state[wi] = (codes[wi], 1 if mid[0] >= 0 else -1, 1 if mid[1] >= 0 else -1)
        pts = np.array([e[2] for e in entries])
        total = np.linalg.norm(np.diff(pts, axis=0), axis=1).sum()
        if abs(total - last) < PASS_TOL:
            break
        last = total
        if sweep == 0 and len(cylinders) > 1 and codes[order[0]] == NOWRAP and codes[order[1]] == INSIDE:
            order[0], order[1] = 1, 0
            entries = [e for e in entries if e[0] != 0]
    return entries, state, codes


def path(knots, cylinders, frames, held=False):
    """A path through world points ``knots`` over ``cylinders`` riding ``frames`` (name -> 4x4). Returns (spans,
    state): spans[k] is the polyline from knot k to knot k + 1, and state maps each engaged cylinder's index to
    (code, sx, sy), the signs of its middle surface point's x and y in the cylinder's frame.

    One pass for one cylinder, up to eight for several, stopping when the length changes by less than 0.5 mm. Per
    pass and cylinder: its own points come out, every segment between its ``lo`` and ``hi`` knots is tried, the
    first mandatory wrap wins, else the wrap that adds least length. After the first pass the first two cylinders
    swap when the first gave no wrap and the second had a point inside its radius. ``held`` turns on each
    cylinder's ``fixed`` direction and ``keep`` flag."""
    entries, state, _ = _solve(knots, cylinders, frames, held)
    spans = [[] for _ in range(len(knots) - 1)]
    k = -1
    for _, knot, p in entries:
        if knot is not None:
            if k >= 0:
                spans[k].append(p)
            k = knot
            if k < len(spans):
                spans[k].append(p)
        else:
            spans[k].append(p)
    return spans, state


def codes(knots, cylinders, frames, held=False):
    """Each cylinder's result in the last pass of ``path``, in cylinder order: MANDATORY or WRAPPED for the wrap
    it took, INSIDE when it took none and a path point lay inside its radius, else NOWRAP."""
    got = _solve(knots, cylinders, frames, held)[2]
    return [got[wi] for wi in range(len(cylinders))]


def shape(state):
    """A path's shape class: 'straight' when no cylinder is engaged, else 'wrapped' and the two signs of the
    lowest-indexed engaged cylinder ('wrapped+-')."""
    if not state:
        return 'straight'
    _, sx, sy = state[min(state)]
    return 'wrapped' + ('+' if sx > 0 else '-') + ('+' if sy > 0 else '-')


def resample(polyline, n):
    """``n`` + 1 points at equal arc length along a polyline, both ends kept."""
    poly = np.array(polyline)
    d = np.r_[0, np.cumsum(np.linalg.norm(np.diff(poly, axis=0), axis=1))]
    if d[-1] == 0:
        return np.repeat(poly[:1], n + 1, 0)
    s = np.linspace(0, d[-1], n + 1)
    return np.array([np.interp(s, d, poly[:, j]) for j in range(3)]).T
