"""row/model/osim.py: a model file is read as XML text only, and only a pinned file (#759, #906)."""
import hashlib

import numpy as np
import pytest

from row import inputs
from row.fetch import ArmModelError, RowDataError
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


SHOULDER = '''<?xml version="1.0" encoding="UTF-8" ?>
<OpenSimDocument Version="40000">
  <Model name="toy shoulder">
    <BodySet name="bodyset"><objects>
      <Body name="trunk">
        <attached_geometry>
          <Mesh name="trunk_geom_1"><socket_frame>..</socket_frame><scale_factors>1 1 1</scale_factors><mesh_file>trunk.vtp</mesh_file></Mesh>
          <Mesh name="trunk_geom_2"><scale_factors>1 2 1</scale_factors><mesh_file>spine.vtp</mesh_file></Mesh>
        </attached_geometry>
        <WrapObjectSet name="wrapobjectset"><objects /><groups /></WrapObjectSet>
      </Body>
      <Body name="blade"><attached_geometry><Mesh name="blade_geom_1"><scale_factors>1 1 1</scale_factors><mesh_file>blade.vtp</mesh_file></Mesh></attached_geometry></Body>
      <Body name="arm" />
    </objects></BodySet>
    <JointSet name="jointset"><objects>
      <CustomJoint name="collar">
        <socket_parent_frame>trunk_offset</socket_parent_frame>
        <socket_child_frame>blade_offset</socket_child_frame>
        <coordinates><Coordinate name="lift"><range>-1 1</range></Coordinate></coordinates>
        <frames>
          <PhysicalOffsetFrame name="trunk_offset"><socket_parent>/bodyset/trunk</socket_parent><translation>0.01 0.02 0.03</translation><orientation>0 -0.5 0</orientation></PhysicalOffsetFrame>
          <PhysicalOffsetFrame name="blade_offset"><socket_parent>/bodyset/blade</socket_parent><translation>0 0 0</translation><orientation>0 0 0</orientation></PhysicalOffsetFrame>
        </frames>
      </CustomJoint>
      <WeldJoint name="socket">
        <socket_parent_frame>/bodyset/blade</socket_parent_frame>
        <socket_child_frame>arm_offset</socket_child_frame>
        <frames>
          <PhysicalOffsetFrame name="arm_offset"><socket_parent>/bodyset/arm</socket_parent><translation>0 -0.1 0</translation><orientation>0.1 0 0</orientation></PhysicalOffsetFrame>
        </frames>
      </WeldJoint>
    </objects></JointSet>
    <ConstraintSet name="constraintset"><objects>
      <PointConstraint name="tie">
        <isEnforced>true</isEnforced>
        <socket_body_1>/bodyset/trunk</socket_body_1>
        <socket_body_2>/bodyset/blade</socket_body_2>
        <location_body_1>-0.01 0.02 0.12</location_body_1>
        <location_body_2>0.5 0 -0.25</location_body_2>
      </PointConstraint>
    </objects></ConstraintSet>
    <ForceSet name="forceset"><objects /></ForceSet>
  </Model>
</OpenSimDocument>
'''
MESH = '''<?xml version="1.0"?>
<VTKFile type="PolyData" version="0.1" byte_order="LittleEndian">
  <PolyData>
    <Piece NumberOfPoints="4" NumberOfVerts="0" NumberOfLines="0" NumberOfStrips="0" NumberOfPolys="2">
      <PointData Normals="Normals">
        <DataArray type="Float32" Name="Normals" NumberOfComponents="3" format="ascii">0 0 1 0 0 1 0 0 1 0 0 1</DataArray>
      </PointData>
      <Points>
        <DataArray type="Float32" NumberOfComponents="3" format="ascii">
          0 0 0  0.1 0 0
          0.1 0.2 0  0 0.2 -1e-3
        </DataArray>
      </Points>
      <Polys>
        <DataArray type="Int32" Name="connectivity" format="ascii">0 1 2 0 2 3</DataArray>
        <DataArray type="Int32" Name="offsets" format="ascii">3 6</DataArray>
      </Polys>
    </Piece>
  </PolyData>
</VTKFile>
'''.replace('\n', '\r\n')


def test_reads_each_joints_two_ends_the_constraints_and_the_mesh_files(tmp_path):
    """#906: what the registration of the arm bones and the shared-frames proof read from the shoulder model."""
    m = osim.read(*_write(tmp_path, SHOULDER))
    zero = [0.0, 0.0, 0.0]
    assert m['joints'] == {
        'collar': dict(type='CustomJoint', parent=dict(body='trunk', translation=[0.01, 0.02, 0.03], orientation=[0.0, -0.5, 0.0]),
                       child=dict(body='blade', translation=zero, orientation=zero)),
        # a socket that names a body has no offset frame
        'socket': dict(type='WeldJoint', parent=dict(body='blade', translation=zero, orientation=zero),
                       child=dict(body='arm', translation=[0.0, -0.1, 0.0], orientation=[0.1, 0.0, 0.0]))}
    assert m['constraints'] == {'tie': dict(type='PointConstraint', enforced=True, bodies=['trunk', 'blade'],
                                            locations=[[-0.01, 0.02, 0.12], [0.5, 0.0, -0.25]])}
    assert m['meshes'] == {'trunk': [('trunk.vtp', [1.0, 1.0, 1.0]), ('spine.vtp', [1.0, 2.0, 1.0])],
                           'blade': [('blade.vtp', [1.0, 1.0, 1.0])]}
    assert m['bodies'] == dict(trunk=[], blade=[], arm=[]) and m['muscles'] == {} and m['coordinates'] == {'lift': (-1.0, 1.0)}
    assert m['offsets']['socket'] == {'arm_offset': dict(parent='arm', translation=[0.0, -0.1, 0.0])}
    legs = osim.read(*_write(tmp_path, TOY))            # a model with none of them reads as before
    assert legs['joints'] == {'mtp_r': dict(type='PinJoint', parent=None, child=None)}
    assert legs['constraints'] == {} and legs['meshes'] == {}


def test_the_table_of_pinned_files_holds_each_file_to_its_own_pin(tmp_path):
    assert set(osim.PINNED) == {inputs.OSIM_FILE, inputs.SETH_OSIM, *(f'{b}.vtp' for b in inputs.SETH_BONES)}
    assert osim.PINNED[inputs.OSIM_FILE][0] == inputs.OSIM_SHA256
    for name, reader in ((inputs.SETH_OSIM, osim.read), ('humerus.vtp', osim.read_mesh)):
        p = tmp_path / name
        p.write_text(SHOULDER, encoding='utf-8')
        with pytest.raises(ArmModelError, match='does not match its pin — rerun python -m row fetch armmodels --from <folder>') as e:
            reader(p)
        assert e.value.kind == 'model' and '\n' not in str(e.value)
    p = tmp_path / inputs.OSIM_FILE                      # the leg model keeps its own error and fetch command
    p.write_text(SHOULDER, encoding='utf-8')
    with pytest.raises(RowDataError, match='does not match its pin — rerun python -m row fetch model') as e:
        osim.read(p)
    assert not isinstance(e.value, ArmModelError)


def _mesh(tmp_path, text):
    p = tmp_path / 'toy.vtp'
    p.write_bytes(text.encode('utf-8'))
    return p, hashlib.sha256(p.read_bytes()).hexdigest()


def test_reads_a_bone_mesh_as_text(tmp_path):
    V, F = osim.read_mesh(*_mesh(tmp_path, MESH))
    assert V.tolist() == [[0.0, 0.0, 0.0], [0.1, 0.0, 0.0], [0.1, 0.2, 0.0], [0.0, 0.2, -0.001]]
    assert F.tolist() == [[0, 1, 2], [0, 2, 3]] and F.dtype == np.int64 and V.dtype == np.float64
    # one of the pinned meshes holds a four-cornered polygon: it is read as the fan from its first corner
    quad = MESH.replace('0 1 2 0 2 3', '3 0 1 2 0 1 2').replace('>3 6<', '>4 7<')
    assert osim.read_mesh(*_mesh(tmp_path, quad))[1].tolist() == [[3, 0, 1], [3, 1, 2], [0, 1, 2]]


@pytest.mark.parametrize('old, new, said', [
    ('format="ascii">0 1 2 0 2 3', 'format="binary">0 1 2 0 2 3', 'as one text array each'),
    ('Name="offsets"', 'Name="ends"', 'as one text array each'),
    ('>3 6<', '>4 6<', 'is not 4 points and 2 polygons'),
    ('>3 6<', '>3 7<', 'is not 4 points and 2 polygons'),
    ('NumberOfPolys="2"', 'NumberOfPolys="3"', 'is not 4 points and 3 polygons'),
    ('0 0.2 -1e-3', '0 0.2', 'is not 4 points and 2 polygons'),
    ('0 1 2 0 2 3', '0 1 2 0 2 4', 'a polygon on a point it does not hold'),
    ('0 1 2 0 2 3', '0 1 2 0 2 -1', 'a polygon on a point it does not hold'),
    ('0.1 0.2 0', '0.1 two 0', 'something that is not a number'),
    ('0.1 0.2 0', '0.1 nan 0', 'something that is not a number'),
    ('0 1 2 0 2 3', '0 1 2 0 2 3.5', 'something that is not a number'),
    ('NumberOfPoints="4"', 'NumberOfPoints="four"', 'something that is not a number'),
    ('type="PolyData"', 'type="ImageData"', 'is not one piece of VTK PolyData'),
    ('</Piece>', '</Piece><Piece NumberOfPoints="0" NumberOfPolys="0" />', 'is not one piece of VTK PolyData'),
    ('<VTKFile', '<!DOCTYPE VTKFile [<!ENTITY big "0 0 0">]>\r\n<VTKFile', 'declares a DTD'),
    ('</VTKFile>', '', 'is not XML'),
])
def test_refuses_a_bone_mesh_it_cannot_take(tmp_path, old, new, said):
    assert old in MESH
    with pytest.raises(RowDataError) as e:
        osim.read_mesh(*_mesh(tmp_path, MESH.replace(old, new, 1)))
    assert said in str(e.value) and e.value.kind == 'model' and '\n' not in str(e.value)
    with pytest.raises(RowDataError, match='does not match its pin'):
        osim.read_mesh(_mesh(tmp_path, MESH)[0])             # and never a file that is not pinned


@pytest.mark.arm_models
def test_the_pinned_shoulder_model_and_its_bone_meshes(need_armmodels):
    """Seth's file as far as #906's second PR reads it: bodies, mesh files, joints and the one constraint; and the
    three counts of it the design was made on (33 bundles, 10 wrap surfaces, 5 moving points)."""
    files = need_armmodels()['seth']
    m = osim.read(files[inputs.SETH_OSIM])
    assert list(m['bodies']) == ['thorax', 'clavicle', 'scapula', 'humerus', 'ulna', 'radius', 'hand']
    assert all(m['meshes'][b][0] == (f'{b}.vtp', [1.0, 1.0, 1.0]) for b in inputs.SETH_BONES)
    assert [(n, j['type'], j['parent']['body'], j['child']['body']) for n, j in m['joints'].items()] == [
        ('ground_thorax', 'CustomJoint', 'ground', 'thorax'), ('sternoclavicular', 'CustomJoint', 'thorax', 'clavicle'),
        ('scapulothoracic', 'ScapulothoracicJoint', 'thorax', 'scapula'),
        ('GlenoHumeral', 'CustomJoint', 'scapula', 'humerus'), ('elbow', 'CustomJoint', 'humerus', 'ulna'),
        ('radioulnar', 'CustomJoint', 'ulna', 'radius'), ('rc', 'WeldJoint', 'radius', 'hand')]
    assert list(m['constraints']) == ['AC']              # the clavicle and the scapula are tied by a point, not a joint
    tie = m['constraints']['AC']
    assert (tie['type'], tie['enforced'], tie['bodies']) == ('PointConstraint', True, ['clavicle', 'scapula'])
    assert len(m['muscles']) == 33 and sum(len(ws) for ws in m['bodies'].values()) == 10
    assert sum(p['type'] == 'MovingPathPoint' for mus in m['muscles'].values() for p in mus['points']) == 5
    sizes = {b: tuple(len(a) for a in osim.read_mesh(files[f'{b}.vtp'])) for b in inputs.SETH_BONES}
    assert sizes == dict(thorax=(2771, 5446), clavicle=(203, 398), scapula=(770, 1550), humerus=(309, 588),
                         ulna=(212, 398), radius=(211, 391))          # the radius: 389 triangles and one quad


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
