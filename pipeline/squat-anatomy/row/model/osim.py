"""The OpenSim model files the row reads, as XML text: the leg model the path generator starts its wrap cylinders
from (#759), and the shoulder model of Seth et al. with its bone meshes (#906).

Only a pinned file is read (PINNED, from row/inputs.py), nothing in it is executed, and a file that declares a DTD
is refused: an entity can only be declared in one, so that rules out entity expansion as well. Read from a model:
the wrap objects on each body, each muscle's path points in order and its wrap references, the coordinate ranges,
the offset frames of each joint, and (#906) each joint's parent and child frame, the constraints, and the mesh
files each body names. Lengths in metres and angles in radians, as the file states them. A bone mesh
(read_mesh) is VTK PolyData as text.
"""
import hashlib
import math
import xml.etree.ElementTree as ET
from pathlib import Path, PurePosixPath

import numpy as np

from core.paths import display
from row import inputs
from row.fetch import ARM_FETCH, ArmModelError, RowDataError

# file name -> (sha256, the error a bad one raises, the command that fetches it). A file of any other name is held
# to the leg model's pin, as before #906.
PINNED = {inputs.OSIM_FILE: (inputs.OSIM_SHA256, RowDataError, 'python -m row fetch model'),
          **{PurePosixPath(name).name: (sha, ArmModelError, ARM_FETCH)
             for name, (_, sha) in inputs.ARM_MODELS['seth']['members'].items()}}


class _Dtd(Exception):
    pass


class _NoDtd(ET.TreeBuilder):
    def doctype(self, name, pubid, system):
        raise _Dtd()


def _text(e, tag):
    c = e.find(tag)
    return c.text.strip() if c is not None and c.text is not None else None


def _nums(s):
    return [float(x) for x in s.split()] if s else None


def _one(e, tag):
    v = _nums(_text(e, tag))
    return v[0] if v else None


def _last(s):
    return s.split('/')[-1] if s else None


def _wrap(w):
    return dict(name=w.get('name'), type=w.tag, active=_text(w, 'active') == 'true',
                translation=_nums(_text(w, 'translation')), xyz_body_rotation=_nums(_text(w, 'xyz_body_rotation')),
                radius=_one(w, 'radius'), length=_one(w, 'length'), quadrant=_text(w, 'quadrant'))


def _muscle(path):
    points = [dict(name=p.get('name'), type=p.tag, body=_text(p, 'socket_parent_frame').split('/')[-1],
                   location=_nums(_text(p, 'location'))) for p in path.find('PathPointSet/objects')]
    wraps = path.find('PathWrapSet/objects')
    return dict(points=points,
                wraps=[dict(object=_text(w, 'wrap_object'), range=[int(v) for v in _nums(_text(w, 'range'))])
                       for w in (wraps if wraps is not None else ())])


def _end(j, which):
    """One end of a joint: the body its frame is fixed to, and that frame's shift and turn in the body. A socket
    that names a body, not an offset frame, has neither."""
    name = _text(j, f'socket_{which}_frame')
    if name is None:
        return None
    for f in j.findall('frames/PhysicalOffsetFrame'):
        if f.get('name') == name:
            return dict(body=_last(_text(f, 'socket_parent')), translation=_nums(_text(f, 'translation')),
                        orientation=_nums(_text(f, 'orientation')))
    return dict(body=_last(name), translation=[0.0, 0.0, 0.0], orientation=[0.0, 0.0, 0.0])


def _constraint(c):
    return dict(type=c.tag, enforced=_text(c, 'isEnforced') == 'true',
                bodies=[_last(_text(c, f'socket_body_{k}')) for k in (1, 2)],
                locations=[_nums(_text(c, f'location_body_{k}')) for k in (1, 2)])


def _pinned(path, sha256, what):
    """The root element of a pinned XML file, parsed with no DTD allowed, and the error its kind of file raises."""
    pin, error, fetch = PINNED.get(path.name, PINNED[inputs.OSIM_FILE])
    raw = path.read_bytes()
    if hashlib.sha256(raw).hexdigest() != (sha256 or pin):
        raise error(f'{what} {display(path)} does not match its pin — rerun {fetch}', 'model')
    try:
        return ET.fromstring(raw, parser=ET.XMLParser(target=_NoDtd())), error
    except _Dtd:
        raise error(f'{what} {display(path)} declares a DTD; refusing to parse it', 'model') from None
    except ET.ParseError as e:
        raise error(f'{what} {display(path)} is not XML ({e})', 'model') from None


def read(path, sha256=None):
    """The model as plain data: ``bodies`` {body: [wrap object]}, ``muscles`` {name: {points, wraps}},
    ``coordinates`` {name: (low, high)}, ``offsets`` {joint: {frame: {parent, translation}}}, ``joints`` {joint:
    {type, parent, child}} with each end's body and its frame's translation and orientation there, ``constraints``
    {name: {type, enforced, bodies, locations}} and ``meshes`` {body: [(file, scale factors)]}. ``sha256``: the
    pin to hold the file to, in place of the one PINNED has for its name."""
    path = Path(path)
    root, error = _pinned(path, sha256, 'model file')
    model = root.find('Model')
    if model is None:
        raise error(f'model file {display(path)} has no Model element', 'model')
    bodies, meshes = {}, {}
    for b in model.find('BodySet/objects'):
        wraps = b.find('WrapObjectSet/objects')
        bodies[b.get('name')] = [_wrap(w) for w in (wraps if wraps is not None else ())]
        found = [(_text(g, 'mesh_file'), _nums(_text(g, 'scale_factors'))) for g in b.findall('attached_geometry/Mesh')]
        if found:
            meshes[b.get('name')] = found
    coordinates, offsets, joints = {}, {}, {}
    for j in model.find('JointSet/objects'):
        offsets[j.get('name')] = {f.get('name'): dict(parent=_text(f, 'socket_parent').split('/')[-1],
                                                      translation=_nums(_text(f, 'translation')))
                                  for f in j.findall('frames/PhysicalOffsetFrame')}
        joints[j.get('name')] = dict(type=j.tag, parent=_end(j, 'parent'), child=_end(j, 'child'))
        for c in j.findall('coordinates/Coordinate'):
            coordinates[c.get('name')] = tuple(_nums(_text(c, 'range')))
    muscles = {f.get('name'): _muscle(f.find('GeometryPath')) for f in model.find('ForceSet/objects')
               if f.find('GeometryPath') is not None}
    held = model.find('ConstraintSet/objects')
    constraints = {c.get('name'): _constraint(c) for c in (held if held is not None else ())}
    return dict(name=model.get('name'), bodies=bodies, muscles=muscles, coordinates=coordinates, offsets=offsets,
                joints=joints, constraints=constraints, meshes=meshes)


def read_mesh(path, sha256=None):
    """A pinned bone mesh, VTK PolyData as XML text: (V (n, 3) in the model body's frame, metres; F (m, 3)). A
    polygon of more than three corners is given as the fan of triangles from its first corner. Anything but one
    piece of polygons in text arrays, with the counts the piece states, is refused."""
    path = Path(path)
    root, error = _pinned(path, sha256, 'bone mesh')
    pieces = root.findall('PolyData/Piece')
    if root.tag != 'VTKFile' or root.get('type') != 'PolyData' or len(pieces) != 1:
        raise error(f'bone mesh {display(path)} is not one piece of VTK PolyData', 'model')
    arrays = [pieces[0].findall('Points/DataArray'),
              [a for a in pieces[0].findall('Polys/DataArray') if a.get('Name') == 'connectivity'],
              [a for a in pieces[0].findall('Polys/DataArray') if a.get('Name') == 'offsets']]
    if any(len(a) != 1 or a[0].get('format') != 'ascii' for a in arrays):
        raise error(f'bone mesh {display(path)} does not hold its points and triangles as one text array each',
                    'model')
    try:
        n, m = (int(pieces[0].get(k, '')) for k in ('NumberOfPoints', 'NumberOfPolys'))
        V = [float(x) for x in (arrays[0][0].text or '').split()]
        conn, ends = ([int(x) for x in (a[0].text or '').split()] for a in arrays[1:])
    except ValueError:
        raise error(f'bone mesh {display(path)} holds something that is not a number', 'model') from None
    if not all(map(math.isfinite, V)):
        raise error(f'bone mesh {display(path)} holds something that is not a number', 'model')
    spans = list(zip([0] + ends[:-1], ends))
    if len(V) != 3 * n or len(ends) != m or (ends[-1] if ends else 0) != len(conn) or any(b - a < 3 for a, b in spans):
        raise error(f'bone mesh {display(path)} is not {n} points and {m} polygons', 'model')
    if conn and not 0 <= min(conn) <= max(conn) < n:
        raise error(f'bone mesh {display(path)} has a polygon on a point it does not hold', 'model')
    fans = [(conn[a], conn[a + k], conn[a + k + 1]) for a, b in spans for k in range(1, b - a - 1)]
    return np.array(V).reshape(n, 3), np.array(fans, np.int64).reshape(-1, 3)
