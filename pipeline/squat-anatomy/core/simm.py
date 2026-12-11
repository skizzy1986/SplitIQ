"""A SIMM model's joint file and muscle file, read as text: plain data out, and nothing evaluated but numbers.

Angles. The files give every angle in degrees: a coordinate's range and default, a constant rotation, a wrap
object's rotation, a point's on-off range. What the two readers return is in radians. The one exception is a
function's table of points, kept as the file gives it, because its units are those of whatever uses it: its
abscissa is a coordinate (degrees) and its ordinate a rotation (degrees) or a translation (metres).
joint_transform() takes coordinates in radians and does that conversion where it evaluates a function. Every
coordinate is taken to be an angle: a SIMM file does not say, and no sliding coordinate is read here. Lengths are
metres, as the files give them.

spline() is a port of OpenSim (opensim-core tag 4.6, commit 52094cc61c3e795552c658e34a73d083f4662c6b):

  OpenSim/Common/SimmSpline.cpp   calcCoefficients 321-416, calcValue 511-576
  OpenSim/Common/SimmMacros.h     TINY_NUMBER 28, ROUNDOFF_ERROR 29, EQUAL_WITHIN_ERROR 35

Each of those files opens with the notice below. It is SimmSpline.cpp's, line for line:

/* -------------------------------------------------------------------------- *
 *                          OpenSim:  SimmSpline.cpp                          *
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

SimmMacros.h's differs from it in one line:

 *                           OpenSim:  SimmMacros.h                           *

A copy of the licence is in this repository at pipeline/squat-anatomy/licenses/Apache-2.0.txt, and OpenSim's
NOTICE file, which the notice above points to, at pipeline/squat-anatomy/licenses/OpenSim-NOTICE.txt.

Changed from the source (this project, 2026-12, for #906):

- Rewritten in Python: spline() takes the points and returns the function, so there is no function object, no
  property and no derivative. Fewer than two points, or abscissae that do not rise, are refused (the source
  returns NaN for the first and does not check the second).
- The readers and joint_transform() are this project's own; nothing else here is ported.
"""
import math
import re

import numpy as np

TINY_NUMBER = 0.0000001
ROUNDOFF_ERROR = 0.0000000000002
WRAP_TYPES = {'cylinder': 1, 'sphere': 1, 'torus': 2, 'ellipsoid': 3}       # each with its count of radii
WRAP_METHODS = ('hybrid', 'midpoint', 'axial')
QUADRANTS = ('all', 'x', '+x', '-x', 'y', '+y', '-y', 'z', '+z', '-z')
COMPONENTS = ('tx', 'ty', 'tz', 'r1', 'r2', 'r3')
DEFAULT_MUSCLE = 'defaultmuscle'        # SIMM's own name for the block other muscles take their defaults from
# lines the readers know and do not need: display, dynamics and editing settings
_SKIP = dict(segment=('bone',), gencoord=('keys',), wrapobject=('visible',),
             muscle=('max_force', 'optimal_fiber_length', 'tendon_slack_length', 'pennation_angle', 'min_thickness',
                     'max_thickness', 'visible', 'max_contraction_velocity', 'min_material', 'max_material'))
_MUSCLE_CURVES = ('tendonforcelengthcurve', 'activeforcelengthcurve', 'passiveforcelengthcurve',
                  'forcevelocitycurve')
_NUM = r'[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?'
_PAIR = re.compile(rf'\(\s*({_NUM})\s*,\s*({_NUM})\s*\)')
_CALL = re.compile(r'(\w+)\((\w+)\)')
_POINT = re.compile(rf'({_NUM})\s+({_NUM})\s+({_NUM})\s+segment\s+(\S+)'
                    rf'(?:\s+ranges\s+(\d+)\s+(\S+)\s*\(\s*({_NUM})\s*,\s*({_NUM})\s*\))?')


class SimmError(ValueError):
    """A SIMM file the readers refuse, in one line that names the block and the file's line."""


def spline(xs, ys):
    """The function through the points (xs[i], ys[i]) as OpenSim's SimmSpline evaluates it, f(x) for one number:
    a cubic between neighbouring points (two points give a line), and outside the points a straight line at the
    end slope."""
    x, y = [float(v) for v in xs], [float(v) for v in ys]
    n = len(x)
    if n < 2 or len(y) != n or any(b <= a for a, b in zip(x, x[1:])):
        raise SimmError(f'a function needs two or more points with rising abscissae, not {list(zip(x, y))}')
    b, c, d = [0.0] * n, [0.0] * n, [0.0] * n
    if n == 2:
        b[0] = b[1] = (y[1] - y[0]) / max(TINY_NUMBER, x[1] - x[0])
    else:
        nm1, nm2 = n - 1, n - 2
        # the tridiagonal system: b the diagonal, d the off-diagonal, c the right-hand side
        d[0] = max(TINY_NUMBER, x[1] - x[0])
        c[1] = (y[1] - y[0]) / d[0]
        for i in range(1, nm1):
            d[i] = max(TINY_NUMBER, x[i + 1] - x[i])
            b[i] = 2.0 * (d[i - 1] + d[i])
            c[i + 1] = (y[i + 1] - y[i]) / d[i]
            c[i] = c[i + 1] - c[i]
        # end conditions: the third derivatives at the two ends, from divided differences
        b[0] = -d[0]
        b[nm1] = -d[nm2]
        c[0] = 0.0
        c[nm1] = 0.0
        if n > 3:
            d31 = max(TINY_NUMBER, x[3] - x[1])
            d20 = max(TINY_NUMBER, x[2] - x[0])
            d1 = max(TINY_NUMBER, x[nm1] - x[n - 3])
            d2 = max(TINY_NUMBER, x[nm2] - x[n - 4])
            d30 = max(TINY_NUMBER, x[3] - x[0])
            d3 = max(TINY_NUMBER, x[nm1] - x[n - 4])
            c[0] = c[2] / d31 - c[1] / d20
            c[nm1] = c[nm2] / d1 - c[n - 3] / d2
            c[0] = c[0] * d[0] * d[0] / d30
            c[nm1] = -c[nm1] * d[nm2] * d[nm2] / d3
        for i in range(1, n):                           # forward elimination
            t = d[i - 1] / b[i - 1]
            b[i] -= t * d[i - 1]
            c[i] -= t * c[i - 1]
        c[nm1] /= b[nm1]                                # back substitution
        for j in range(nm1):
            i = nm2 - j
            c[i] = (c[i] - d[i] * c[i + 1]) / b[i]
        b[nm1] = (y[nm1] - y[nm2]) / d[nm2] + d[nm2] * (c[nm2] + 2.0 * c[nm1])      # the polynomial coefficients
        for i in range(nm1):
            b[i] = (y[i + 1] - y[i]) / d[i] - d[i] * (c[i + 1] + 2.0 * c[i])
            d[i] = (c[i + 1] - c[i]) / d[i]
            c[i] *= 3.0
        c[nm1] *= 3.0
        d[nm1] = d[nm2]

    def value(ax):
        if ax < x[0]:
            return y[0] + (ax - x[0]) * b[0]
        if ax > x[n - 1]:
            return y[n - 1] + (ax - x[n - 1]) * b[n - 1]
        if abs(ax - x[0]) <= ROUNDOFF_ERROR:
            return y[0]
        if abs(ax - x[n - 1]) <= ROUNDOFF_ERROR:
            return y[n - 1]
        k = 0
        if n >= 3:                                      # the two points the abscissa lies between
            i, j = 0, n
            while True:
                k = (i + j) // 2
                if ax < x[k]:
                    j = k
                elif ax > x[k + 1]:
                    i = k
                else:
                    break
        dx = ax - x[k]
        return y[k] + dx * (b[k] + dx * (c[k] + dx * d[k]))
    return value


def _blocks(text, kinds):
    """The file's blocks, in order: (kind, name, line of its begin, [(line number, the line)]). Comments are
    dropped. A line outside every block is a model-wide setting (the model's name, a display colour) and is not
    read; a block of a kind not in ``kinds`` is refused."""
    if text.count('/*') != text.count('*/'):
        raise SimmError('a comment is opened and not closed')
    text = re.sub(r'/\*.*?\*/', lambda m: '\n' * m.group().count('\n'), text, flags=re.S)
    out, cur = [], None
    for no, raw in enumerate(text.splitlines(), 1):
        line = raw.strip()
        if not line:
            continue
        first = line.split()[0]
        if cur is not None:
            if first == 'end' + cur[0]:
                out.append(cur)
                cur = None
            else:
                cur[3].append((no, line))
        elif first.startswith('begin'):
            kind, rest = first[5:], line.split()[1:]
            if kind not in kinds:
                raise SimmError(f'line {no}: unknown block {first!r}')
            if len(rest) != 1:
                raise SimmError(f'line {no}: {first} needs one name')
            cur = (kind, rest[0], no, [])
        elif first.startswith('end'):
            raise SimmError(f'line {no}: {first} closes no block')
    if cur is not None:
        raise SimmError(f'line {cur[2]}: begin{cur[0]} {cur[1]} is never closed')
    return out


def _floats(words, n, what):
    try:
        if len(words) != n:
            raise ValueError
        return tuple(float(w) for w in words)
    except ValueError:
        raise SimmError(f'{what}: expected {n} number{"s" if n > 1 else ""}, found {" ".join(words)!r}') from None


def _add(table, name, value, what, no):
    if name in table:
        raise SimmError(f'line {no}: {what} {name} is defined twice')
    table[name] = value


def _joint(name, lines):
    j = dict(components={}, axes=[None] * 3)
    for no, line in lines:
        w = line.split()
        what = f'line {no}: joint {name}'
        if w[0] == 'segments' and len(w) == 3:
            j['parent'], j['child'] = w[1], w[2]
        elif w[0] == 'order' and sorted(w[1:]) == ['r1', 'r2', 'r3', 't']:
            j['order'] = tuple(w[1:])
        elif w[0] in ('axis1', 'axis2', 'axis3'):
            j['axes'][int(w[0][4]) - 1] = _floats(w[1:], 3, what)
        elif w[0] in COMPONENTS and len(w) == 3 and w[1] == 'constant':
            v = _floats(w[2:], 1, what)[0]
            j['components'][w[0]] = ('constant', math.radians(v) if w[0][0] == 'r' else v)
        elif w[0] in COMPONENTS and len(w) >= 3 and w[1] == 'function' and _CALL.fullmatch(''.join(w[2:])):
            j['components'][w[0]] = ('function', *_CALL.fullmatch(''.join(w[2:])).groups())
        else:
            raise SimmError(f'{what}: cannot read {line!r}')
    missing = [k for k in ('parent', 'order') if k not in j] + [f'axis{i + 1}' for i in range(3) if j['axes'][i] is None]
    missing += [c for c in COMPONENTS if c not in j['components']]
    if missing:
        raise SimmError(f'joint {name} has no {", ".join(missing)}')
    j['axes'] = tuple(j['axes'])
    return j


def _coordinate(name, lines):
    c = dict(default=None)
    for no, line in lines:
        w = line.split()
        what = f'line {no}: coordinate {name}'
        if w[0] == 'range':
            c['range'] = tuple(math.radians(v) for v in _floats(w[1:], 2, what))
        elif w[0] == 'default_value':
            c['default'] = math.radians(_floats(w[1:], 1, what)[0])
        elif w[0] not in _SKIP['gencoord']:
            raise SimmError(f'{what}: cannot read {line!r}')
    if 'range' not in c:
        raise SimmError(f'coordinate {name} has no range')
    return c


def _function(name, lines):
    pairs = []
    for no, line in lines:
        found = _PAIR.findall(line)
        if not found or _PAIR.sub('', line).strip():
            raise SimmError(f'line {no}: function {name}: cannot read {line!r}')
        pairs += [(float(a), float(b)) for a, b in found]
    xs, ys = tuple(p[0] for p in pairs), tuple(p[1] for p in pairs)
    try:
        spline(xs, ys)
    except SimmError as e:
        raise SimmError(f'function {name}: {e}') from None
    return xs, ys


def _wrap(name, lines):
    o = dict(active=True, rotation=(0.0, 0.0, 0.0), translation=(0.0, 0.0, 0.0), height=None, quadrant='all')
    for no, line in lines:
        w = line.split()
        what = f'line {no}: wrap object {name}'
        if w[0] == 'wraptype' and len(w) == 2:
            if w[1] not in WRAP_TYPES:
                raise SimmError(f'{what}: wrap type {w[1]!r} is not one of {", ".join(sorted(WRAP_TYPES))}')
            o['type'] = w[1]
        elif w[0] == 'segment' and len(w) == 2:
            o['segment'] = w[1]
        elif w[0] == 'active' and w[1:] in (['yes'], ['no'], ['true'], ['false']):
            o['active'] = w[1] in ('yes', 'true')
        elif w[0] == 'xyz_body_rotation':
            o['rotation'] = tuple(math.radians(v) for v in _floats(w[1:], 3, what))
        elif w[0] == 'translation':
            o['translation'] = _floats(w[1:], 3, what)
        elif w[0] == 'radius' and len(w) > 1:
            o['radii'] = _floats(w[1:], len(w) - 1, what)
        elif w[0] == 'height':
            o['height'] = _floats(w[1:], 1, what)[0]
        elif w[0] == 'quadrant' and len(w) == 2 and w[1].lower() in QUADRANTS:
            o['quadrant'] = w[1].lower()
        elif w[0] not in _SKIP['wrapobject']:
            raise SimmError(f'{what}: cannot read {line!r}')
    missing = [k for k in ('type', 'segment', 'radii') if k not in o]
    if missing:
        raise SimmError(f'wrap object {name} has no {", ".join(missing)}')
    if len(o['radii']) != WRAP_TYPES[o['type']] or (o['type'] == 'cylinder') != (o['height'] is not None):
        raise SimmError(f'wrap object {name}: {o["type"]} takes {WRAP_TYPES[o["type"]]} radi'
                        f'{"us" if WRAP_TYPES[o["type"]] == 1 else "i"}'
                        f'{" and a height" if o["type"] == "cylinder" else " and no height"}')
    return o


def read_joints(text):
    """A SIMM joint file as plain data:

    ``segments``     the segment names, in the file's order;
    ``joints``       {name: parent, child, order (the four of 't', 'r1', 'r2', 'r3' as the file orders them), axes
                     (three, for r1 to r3), components {'tx' .. 'r3': ('constant', value) or ('function', function
                     id, coordinate)}};
    ``coordinates``  {name: range (low, high), default (None if the file gives none)};
    ``functions``    {id: (abscissae, ordinates)}, as the file gives them;
    ``wraps``        {name: type, segment, active, rotation (body-fixed x, y, z), translation, radii (one for a
                     cylinder or a sphere, two for a torus, three for an ellipsoid), height (a cylinder's, else
                     None), quadrant ('all' if the file gives none)}.

    Refused: a block of another kind, a line of a block it cannot read, a name defined twice, a joint or wrap
    object on a segment the file does not define, and a function or coordinate used but not defined."""
    segments, joints, coordinates, functions, wraps = {}, {}, {}, {}, {}
    for kind, name, no, lines in _blocks(text, ('segment', 'joint', 'gencoord', 'function', 'wrapobject')):
        if kind == 'segment':
            for ln, line in lines:
                if line.split()[0] not in _SKIP['segment']:
                    raise SimmError(f'line {ln}: segment {name}: cannot read {line!r}')
            _add(segments, name, None, 'segment', no)
        elif kind == 'joint':
            _add(joints, name, _joint(name, lines), 'joint', no)
        elif kind == 'gencoord':
            _add(coordinates, name, _coordinate(name, lines), 'coordinate', no)
        elif kind == 'function':
            _add(functions, name, _function(name, lines), 'function', no)
        else:
            _add(wraps, name, _wrap(name, lines), 'wrap object', no)
    for name, j in joints.items():
        for s in (j['parent'], j['child']):
            if s not in segments:
                raise SimmError(f'joint {name} is on segment {s}, which the file does not define')
        for comp in j['components'].values():
            if comp[0] == 'function' and comp[1] not in functions:
                raise SimmError(f'joint {name} uses function {comp[1]}, which the file does not define')
            if comp[0] == 'function' and comp[2] not in coordinates:
                raise SimmError(f'joint {name} uses coordinate {comp[2]}, which the file does not define')
    for name, o in wraps.items():
        if o['segment'] not in segments:
            raise SimmError(f'wrap object {name} is on segment {o["segment"]}, which the file does not define')
    return dict(segments=tuple(segments), joints=joints, coordinates=coordinates, functions=functions, wraps=wraps)


def _muscle(name, lines, joints):
    points, wraps, inner = [], [], None
    for no, line in lines:
        w = line.split()
        what = f'line {no}: muscle {name}'
        if inner is not None:
            if w[0] == 'end' + inner:
                inner = None
            elif inner == 'points':
                m = _POINT.fullmatch(line)
                if m is None or m.group(5) not in (None, '1'):
                    raise SimmError(f'{what}: cannot read the point {line!r}')
                if m.group(4) not in joints['segments']:
                    raise SimmError(f'{what}: a point is on segment {m.group(4)}, which the joint file does not '
                                    'define')
                switch = None
                if m.group(5):
                    if m.group(6) not in joints['coordinates']:
                        raise SimmError(f'{what}: a point switches on coordinate {m.group(6)}, which the joint file '
                                        'does not define')
                    switch = (m.group(6), math.radians(float(m.group(7))), math.radians(float(m.group(8))))
                points.append(dict(location=tuple(float(m.group(k)) for k in (1, 2, 3)), segment=m.group(4),
                                   range=switch))
        elif w[0].startswith('begin'):
            if w[0][5:] not in ('points', 'groups') + _MUSCLE_CURVES or (w[0] == 'beginpoints' and len(w) > 1):
                raise SimmError(f'{what}: unknown block {line!r}')
            inner = None if w[-1] == 'end' + w[0][5:] else w[0][5:]      # a list of groups may be on one line
        elif w[0] == 'wrapobject' and len(w) in (2, 3, 5, 6):
            rest = w[2:]
            method = rest.pop(0) if rest and rest[0] in WRAP_METHODS else None
            if w[1] not in joints['wraps']:
                raise SimmError(f'{what}: wraps over {w[1]}, which the joint file does not define')
            if rest and not (rest[0] == 'range' and len(rest) == 3 and rest[1].isdigit() and rest[2].isdigit()):
                raise SimmError(f'{what}: cannot read {line!r}')
            wraps.append(dict(object=w[1], method=method, range=(int(rest[1]), int(rest[2])) if rest else None))
        elif w[0] not in _SKIP['muscle']:
            raise SimmError(f'{what}: cannot read {line!r}')
    if inner is not None:
        raise SimmError(f'muscle {name}: begin{inner} is never closed')
    for wr in wraps:
        if wr['range'] and not 1 <= wr['range'][0] <= wr['range'][1] <= len(points):
            raise SimmError(f'muscle {name}: the range of its wrap over {wr["object"]} is not within its '
                            f'{len(points)} points')
    return dict(points=points, wraps=wraps)


def read_muscles(text, joints):
    """A SIMM muscle file as plain data, {muscle: points, wraps}, checked against ``joints`` (what read_joints
    gave for the model's joint file). A point is its location, its segment and its ``range``: None, or (coordinate,
    low, high) for a point that is part of the path only while the coordinate is within that range. A wrap is the
    wrap object's name, its ``method`` (None if the file gives none) and its ``range``: None, or the first and last
    of the muscle's points (counted from 1) it may wrap between. Force and display settings are not read, and
    SIMM's default muscle is not a row.

    Refused: a block of another kind, a line it cannot read, a muscle defined twice, a point on a segment or
    switching on a coordinate the joint file does not define, and a wrap over an object it does not define."""
    rows = {}
    for _, name, no, lines in _blocks(text, ('muscle',)):
        row = _muscle(name, lines, joints)
        if name in rows:
            raise SimmError(f'line {no}: muscle {name} is defined twice')
        if name != DEFAULT_MUSCLE:
            rows[name] = row
    return rows


def _turn(axis, angle):
    """The rotation by ``angle`` (radians, right-handed) about ``axis``."""
    k = np.asarray(axis, float)
    k = k / np.linalg.norm(k)
    K = np.array([[0.0, -k[2], k[1]], [k[2], 0.0, -k[0]], [-k[1], k[0], 0.0]])
    return np.eye(3) + math.sin(angle) * K + (1.0 - math.cos(angle)) * (K @ K)


def joint_transform(joint, coords, functions):
    """The 4x4 transform that takes the child segment's coordinates to the parent's: the joint's translation and
    its three rotations, each about its own axis, composed in the file's order (each step in the frame the steps
    before it leave). ``coords`` is {coordinate: value in radians} and must hold every coordinate the joint uses;
    ``functions`` is the joint file's table."""
    def value(c):
        comp = joint['components'][c]
        if comp[0] == 'constant':
            return comp[1]
        if comp[2] not in coords:
            raise SimmError(f'no value given for coordinate {comp[2]}')
        v = spline(*functions[comp[1]])(math.degrees(coords[comp[2]]))
        return math.radians(v) if c[0] == 'r' else v
    M = np.eye(4)
    for step in joint['order']:
        S = np.eye(4)
        if step == 't':
            S[:3, 3] = [value('tx'), value('ty'), value('tz')]
        else:
            S[:3, :3] = _turn(joint['axes'][int(step[1]) - 1], value(step))
        M = M @ S
    return M
