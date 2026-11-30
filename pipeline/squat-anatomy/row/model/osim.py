"""The OpenSim model file the muscle-path generator starts its wrap cylinders from (#759), read as XML text.

Only the pinned file is read (row/inputs.py), nothing in it is executed, and a file that declares a DTD is
refused: an entity can only be declared in one, so that rules out entity expansion as well. Read: the wrap objects
on each body, each muscle's path points in order and its wrap references, the coordinate ranges, and the offset
frames of each joint. Lengths in metres and angles in radians, as the file states them.
"""
import hashlib
import xml.etree.ElementTree as ET
from pathlib import Path

from core.paths import display
from row import inputs
from row.fetch import RowDataError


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


def read(path, sha256=inputs.OSIM_SHA256):
    """The model as plain data: ``bodies`` {body: [wrap object]}, ``muscles`` {name: {points, wraps}},
    ``coordinates`` {name: (low, high)} and ``offsets`` {joint: {frame: {parent, translation}}}."""
    path = Path(path)
    raw = path.read_bytes()
    if hashlib.sha256(raw).hexdigest() != sha256:
        raise RowDataError(f'model file {display(path)} does not match its pin — rerun python -m row fetch model',
                           'model')
    try:
        model = ET.fromstring(raw, parser=ET.XMLParser(target=_NoDtd())).find('Model')
    except _Dtd:
        raise RowDataError(f'model file {display(path)} declares a DTD; refusing to parse it', 'model') from None
    except ET.ParseError as e:
        raise RowDataError(f'model file {display(path)} is not XML ({e})', 'model') from None
    if model is None:
        raise RowDataError(f'model file {display(path)} has no Model element', 'model')
    bodies = {}
    for b in model.find('BodySet/objects'):
        wraps = b.find('WrapObjectSet/objects')
        bodies[b.get('name')] = [_wrap(w) for w in (wraps if wraps is not None else ())]
    coordinates, offsets = {}, {}
    for j in model.find('JointSet/objects'):
        offsets[j.get('name')] = {f.get('name'): dict(parent=_text(f, 'socket_parent').split('/')[-1],
                                                      translation=_nums(_text(f, 'translation')))
                                  for f in j.findall('frames/PhysicalOffsetFrame')}
        for c in j.findall('coordinates/Coordinate'):
            coordinates[c.get('name')] = tuple(_nums(_text(c, 'range')))
    muscles = {f.get('name'): _muscle(f.find('GeometryPath')) for f in model.find('ForceSet/objects')
               if f.find('GeometryPath') is not None}
    return dict(name=model.get('name'), bodies=bodies, muscles=muscles, coordinates=coordinates, offsets=offsets)
