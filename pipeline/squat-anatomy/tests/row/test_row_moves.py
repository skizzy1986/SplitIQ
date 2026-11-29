"""Six modules moved from row/spike/ to row/model/ because production now reads them (#759): one home each, no shim."""
import importlib
import importlib.util

import pytest

MOVED = ('squatdata', 'curveskin', 'fk', 'engstrom', 'erg', 'collide')
# what the spike and the fixture writer import from each module
NAMES = {
    'squatdata': ('load_shipped', 'cache_path', 'mat', 'Shipped', 'ShippedDataError', 'TRUNK'),
    'curveskin': ('skin_curve_set', 'curves_at', 'cm_arrays', 'eval_bind', 'blend_trunk', 'frame_at', 'pose_shipped'),
    'fk': ('fit', 'fk', 'validate', 'foot_axis', 'angles_check', 'extrapolation', 'to_npz', 'FkModel', 'Coords'),
    'engstrom': ('load', 'pose_targets', 'EngstromDataError'),
    'erg': ('erg', 'v'),
    'collide': ('bone_parts', 'depth', 'depths', 'penetration', 'muscle_volumes', 'watertight_muscles',
                'deep_muscles', 'DEEP'),
}


@pytest.mark.parametrize('name', MOVED)
def test_old_path_is_gone(name):
    assert importlib.util.find_spec(f'row.spike.{name}') is None


@pytest.mark.parametrize('name', MOVED)
def test_names_import_from_the_new_home(name):
    mod = importlib.import_module(f'row.model.{name}')
    assert [n for n in NAMES[name] if not hasattr(mod, n)] == []


def test_the_spike_reads_the_new_homes():
    from row.model import collide, curveskin, fk
    from row.spike import poses, posing, rig, skin
    assert rig.cs is curveskin and posing.cs is curveskin
    assert poses.fk is fk and skin.collide is collide
