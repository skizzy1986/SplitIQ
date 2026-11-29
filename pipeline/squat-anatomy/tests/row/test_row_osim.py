"""row/model/osim.py: the model file is read as XML text only, and only the pinned file (#759)."""
import hashlib

import numpy as np
import pytest

from row import inputs
from row.fetch import RowDataError
from row.model import osim

TOY = '''<?xml version="1.0" encoding="UTF-8" ?>
<OpenSimDocument Version="40000">
  <Model name="toy">
    <BodySet name="bodyset"><objects>
      <Body name="femur_r">
        <WrapObjectSet name="wrapobjectset"><objects>
          <WrapCylinder name="A_at_fem_r">
            <active>true</active>
            <xyz_body_rotation>0.1 -0.2 0.30000000000000004</xyz_body_rotation>
            <translation>0.01 -0.40000000000000002 0.002</translation>
            <quadrant>-y</quadrant>
            <Appearance><visible>false</visible></Appearance>
            <radius>0.025000000000000001</radius>
            <length>0.10000000000000001</length>
          </WrapCylinder>
          <WrapCylinder name="B_at_fem_r">
            <active>false</active>
            <xyz_body_rotation>0 0 0</xyz_body_rotation>
            <translation>0 0 0</translation>
            <quadrant>all</quadrant>
            <radius>0.02</radius>
            <length>0.07</length>
          </WrapCylinder>
          <WrapEllipsoid name="C_at_fem_r">
            <active>true</active>
            <xyz_body_rotation>0 0 0</xyz_body_rotation>
            <translation>0 0 0</translation>
            <quadrant>x</quadrant>
            <dimensions>0.01 0.02 0.03</dimensions>
          </WrapEllipsoid>
        </objects><groups /></WrapObjectSet>
      </Body>
      <Body name="tibia_r"><WrapObjectSet name="wrapobjectset"><objects /><groups /></WrapObjectSet></Body>
    </objects></BodySet>
    <JointSet name="jointset"><objects>
      <PinJoint name="mtp_r">
        <coordinates><Coordinate name="mtp_angle_r"><range>-0.78539816339744828 0.52359877559829882</range></Coordinate></coordinates>
        <frames>
          <PhysicalOffsetFrame name="calcn_r_offset">
            <socket_parent>/bodyset/calcn_r</socket_parent>
            <translation>0.17879999999999999 -0.002 0.00108</translation>
          </PhysicalOffsetFrame>
        </frames>
      </PinJoint>
    </objects></JointSet>
    <ForceSet name="forceset"><objects>
      <Millard2012EquilibriumMuscle name="toy_r">
        <GeometryPath name="geometrypath">
          <PathPointSet><objects>
            <PathPoint name="toy_r-P1"><socket_parent_frame>/bodyset/femur_r</socket_parent_frame><location>0 -0.1 0</location></PathPoint>
            <ConditionalPathPoint name="toy_r-P2"><socket_parent_frame>/bodyset/femur_r</socket_parent_frame><location>0.02 -0.3 0.01</location></ConditionalPathPoint>
            <PathPoint name="toy_r-P3"><socket_parent_frame>/bodyset/tibia_r</socket_parent_frame><location>0.01 -0.05 0</location></PathPoint>
          </objects><groups /></PathPointSet>
          <PathWrapSet><objects>
            <PathWrap name="pathwrap"><wrap_object>B_at_fem_r</wrap_object><method>hybrid</method><range>-1 -1</range></PathWrap>
            <PathWrap name="pathwrap_0"><wrap_object>A_at_fem_r</wrap_object><method>hybrid</method><range>2 3</range></PathWrap>
          </objects><groups /></PathWrapSet>
        </GeometryPath>
      </Millard2012EquilibriumMuscle>
      <CoordinateActuator name="lumbar_ext"><coordinate>lumbar_extension</coordinate></CoordinateActuator>
    </objects></ForceSet>
  </Model>
</OpenSimDocument>
'''
DTD = '<!DOCTYPE OpenSimDocument [<!ENTITY big "aaaaaaaaaaaaaaaa">]>\n'


def _write(tmp_path, text, encoding='utf-8'):
    p = tmp_path / 'toy.osim'
    p.write_bytes(text.encode(encoding))
    return p, hashlib.sha256(p.read_bytes()).hexdigest()


def test_reads_cylinders_quadrants_ranges_and_path_order(tmp_path):
    m = osim.read(*_write(tmp_path, TOY))
    assert m['name'] == 'toy' and list(m['bodies']) == ['femur_r', 'tibia_r'] and m['bodies']['tibia_r'] == []
    a, b, c = m['bodies']['femur_r']
    assert a == dict(name='A_at_fem_r', type='WrapCylinder', active=True, translation=[0.01, -0.4, 0.002],
                     xyz_body_rotation=[0.1, -0.2, 0.30000000000000004], radius=0.025, length=0.1, quadrant='-y')
    assert (b['quadrant'], b['active'], b['radius'], b['length']) == ('all', False, 0.02, 0.07)
    assert (c['type'], c['quadrant'], c['radius'], c['length']) == ('WrapEllipsoid', 'x', None, None)
    assert list(m['muscles']) == ['toy_r']                              # the actuator has no path
    toy = m['muscles']['toy_r']
    assert [(p['name'], p['type'], p['body']) for p in toy['points']] == [
        ('toy_r-P1', 'PathPoint', 'femur_r'), ('toy_r-P2', 'ConditionalPathPoint', 'femur_r'),
        ('toy_r-P3', 'PathPoint', 'tibia_r')]
    assert toy['points'][2]['location'] == [0.01, -0.05, 0.0]
    assert toy['wraps'] == [dict(object='B_at_fem_r', range=[-1, -1]), dict(object='A_at_fem_r', range=[2, 3])]
    assert m['coordinates'] == {'mtp_angle_r': (-0.7853981633974483, 0.5235987755982988)}
    assert m['offsets'] == {'mtp_r': {'calcn_r_offset': dict(parent='calcn_r', translation=[0.1788, -0.002, 0.00108])}}


@pytest.mark.parametrize('encoding', ['utf-8', 'utf-16'])
@pytest.mark.parametrize('dtd', [DTD, '<!DOCTYPE OpenSimDocument>\n'], ids=['entity', 'bare'])
def test_refuses_a_dtd_or_an_entity(tmp_path, dtd, encoding):
    head, body = TOY.split('\n', 1)
    text = head.replace('UTF-8', encoding.upper()) + '\n' + dtd + body.replace('toy_r-P1', 'toy_r-&big;' if 'ENTITY' in dtd else 'toy_r-P1')
    with pytest.raises(RowDataError, match='declares a DTD') as e:
        osim.read(*_write(tmp_path, text, encoding))
    assert e.value.kind == 'model' and '\n' not in str(e.value)


def test_refuses_a_file_that_is_not_the_pin(tmp_path):
    p, sha = _write(tmp_path, TOY)
    with pytest.raises(RowDataError, match='does not match its pin') as e:
        osim.read(p)                                                     # the default is the pinned model's sha
    assert e.value.kind == 'model'
    with pytest.raises(RowDataError, match='does not match its pin'):
        osim.read(p, sha256=sha[:-1] + ('0' if sha[-1] != '0' else '1'))


def test_refuses_what_is_not_the_model(tmp_path):
    with pytest.raises(RowDataError, match='is not XML'):
        osim.read(*_write(tmp_path, TOY[:-30]))
    with pytest.raises(RowDataError, match='has no Model element'):
        osim.read(*_write(tmp_path, '<OpenSimDocument Version="40000"></OpenSimDocument>'))


@pytest.mark.osim_model
def test_the_pinned_model(need_model):
    path = need_model()
    assert path.stat().st_size == inputs.OSIM_BYTES
    m = osim.read(path)
    assert m['name'] == 'LaiUhlrich2022' and len(m['bodies']) == 22 and len(m['muscles']) == 80
    wraps = [w for ws in m['bodies'].values() for w in ws]
    assert len(wraps) == 44 and all(w['type'] == 'WrapCylinder' and w['active'] for w in wraps)
    assert all(w['radius'] > 0 and w['length'] > 0 and len(w['translation']) == 3 for w in wraps)
    assert {w['quadrant'] for w in wraps} <= {'all', 'x', '-x', 'y', '-y'}
    assert all(p['type'] == 'PathPoint' for mus in m['muscles'].values() for p in mus['points'])
    # every wrap a muscle names exists on some body
    names = {w['name'] for w in wraps}
    assert all(w['object'] in names for mus in m['muscles'].values() for w in mus['wraps'])
    assert np.allclose(np.degrees(m['coordinates']['ankle_angle_r']), (-50, 50), atol=1e-9)
    assert m['offsets']['mtp_r']['calcn_r_offset'] == dict(parent='calcn_r', translation=[0.1788, -0.002, 0.00108])
