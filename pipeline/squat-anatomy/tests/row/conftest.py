"""Fixtures for the row's tests. A missing data set skips unless its own strict variable is set (not CI=true: CI
does not fetch the rowing data, the skin or the model file, so keying on it would fail the job)."""
import os

import pytest

from row.fetch import RowDataError, require_armmodels, require_model, require_rowing, require_skin


def _need(env, fn, paths):
    def check():
        try:
            return fn(paths)
        except RowDataError as e:
            if os.environ.get(env) == '1':
                pytest.fail(str(e))
            pytest.skip(str(e))
    return check


@pytest.fixture(scope='session')
def need_rowing(paths):
    return _need('ROW_STRICT_DATA', require_rowing, paths)


@pytest.fixture(scope='session')
def need_skin(paths):
    return _need('ROW_STRICT_SKIN', require_skin, paths)


@pytest.fixture(scope='session')
def need_model(paths):
    return _need('ROW_STRICT_MODEL', require_model, paths)


@pytest.fixture(scope='session')
def need_armmodels(paths):
    """The two arm models' fetched files, {model: {file name: path}} (#906)."""
    return _need('ROW_STRICT_ARMMODELS', require_armmodels, paths)


@pytest.fixture(scope='session')
def shipped(paths):
    """The shipped squat, loaded once: what is derived from it is cached on this one object."""
    from row.model.squatdata import load_shipped
    return load_shipped(paths)


@pytest.fixture(scope='session')
def committed_model(paths, shipped):
    """The committed path model (pipeline/row/pathmodel.json)."""
    from row import paths as rowpaths
    from row.model import pathmodel
    return pathmodel.load(rowpaths.caches(paths) / 'pathmodel.json', shipped.cv)


def _cache(paths, name):
    import numpy as np

    from row import paths as rowpaths
    with np.load(rowpaths.caches(paths) / name) as z:
        return {k: z[k] for k in z.files}


@pytest.fixture(scope='session')
def stroke_cache(paths):
    """The committed stroke (pipeline/row/stroke.npz) as a dict of arrays, in the file's order."""
    return _cache(paths, 'stroke.npz')


@pytest.fixture(scope='session')
def armik_cache(paths):
    """The committed arm solve (pipeline/row/armik.npz) as a dict of arrays, in the file's order."""
    return _cache(paths, 'armik.npz')


@pytest.fixture(scope='session')
def x_squat(paths):
    """The squat's own arm solution (the committed cache)."""
    import numpy as np
    return np.load(paths.v3 / 'armik4_x.npy')


@pytest.fixture(scope='session')
def arm_stroke(shipped, ctx, stroke_cache, x_squat, need_stl):
    """The arm solve's inputs, rebuilt from the committed stroke (the arm reads six STLs)."""
    from row.stages import armik
    from squat.inputs import STL_BUILD
    need_stl(STL_BUILD)
    return armik.setup(shipped, ctx, stroke_cache, x_squat)


@pytest.fixture(scope='session')
def catch_grip(arm_stroke):
    """The recorded catch grip, read back onto the level handle (armrow.catch_grip)."""
    from row.model import armrow
    return armrow.catch_grip(arm_stroke, log=lambda *a: None)[0]


_STRAIGHTEST = {}       # (arm, the pose but for its elbow) -> the arm (kept, so its id is not reused) and the angle


@pytest.fixture
def straightest_once(monkeypatch):
    """armrow.straightest worked out once a session for each arm and pose. Every test that ends a stroke asks it of the
    committed stroke's 48 poses, and its scan is most of what ending a stroke costs."""
    import numpy as np

    from row.model import armrow
    real = armrow.straightest

    def once(arm, x):
        key = (id(arm), np.asarray(x[:3], float).tobytes(), np.asarray(x[4:23], float).tobytes())
        if key not in _STRAIGHTEST:
            _STRAIGHTEST[key] = (arm, real(arm, x))
        return _STRAIGHTEST[key][1]
    monkeypatch.setattr(armrow, 'straightest', once)


@pytest.fixture(scope='session')
def upper_cache(paths):
    """The committed upper body (pipeline/row/upper.npz) as a dict of arrays, in the file's order."""
    return _cache(paths, 'upper.npz')


@pytest.fixture(scope='session')
def motion_cache(paths):
    """The committed motion (pipeline/row/motion.npz) as a dict of arrays, in the file's order."""
    return _cache(paths, 'motion.npz')


@pytest.fixture(scope='session')
def upper_reference(shipped):
    """The judge's reference for the upper body's two sets, from the shipped squat at its sample 0 (one collision
    judgement of every vertex against every bone), once for the session."""
    from row.model import judge
    return judge.reference(shipped, ('st', 'lb'))


@pytest.fixture(scope='session')
def row_build(paths, tmp_path_factory):
    """python -m row build from the committed caches, once for the session, into a temporary folder: (the folder,
    the manifest and arrays core.datafile.read gives back)."""
    from core import datafile
    from row import build
    from row import paths as rowpaths
    out = tmp_path_factory.mktemp('row-build')
    build.build(paths, rowpaths.caches(paths), out)
    man, arrays = datafile.read(out / build.MANIFEST_NAME, {i: out / n for i, n in build.BIN_NAMES.items()})
    return out, man, arrays


@pytest.fixture(scope='session')
def stroke_setup(shipped, ctx, stroke_cache):
    """The joint model on the erg, rebuilt from the erg values and the girdle schedule the committed stroke was
    solved on: it needs the shipped squat and the fixed inputs, not the rowing data."""
    from row.model import erg, stroke
    value = dict(zip(erg.ERG, stroke_cache['erg']))
    return stroke.setup(shipped, ctx, erg.erg(value['ankle_y'], value['handle_y']), stroke_cache['girdle'])


_GATE_REPORTS = []      # the gate's report on the committed model, once a test of this session has asked for it


@pytest.fixture(scope='session')
def gate_report(committed_model, shipped):
    """The gate on the committed model. It takes about half a minute, so it is run once for the session."""
    from row.model import gate
    report = gate.run(committed_model, shipped)
    _GATE_REPORTS.append(report)
    return report


def pytest_terminal_summary(terminalreporter):
    """The gate's own tables at the end of the session, when a test computed them: pytest shows nothing of a
    passing test, so without this the only record from another machine (CI's runner) is pass or fail. Runs
    nothing itself, and prints nothing when no test asked for the report."""
    if _GATE_REPORTS:
        from row.model import gate
        terminalreporter.section('the gate on the committed path model (pipeline/row/pathmodel.json)')
        for line in gate.lines(_GATE_REPORTS[-1]):
            terminalreporter.write_line(line)


@pytest.fixture(scope='session')
def pushed_model(committed_model, shipped):
    """The committed model with vastus lateralis's knee cylinder pushed 3 mm along its own x: its window there is
    under 1 mm either way, so the curve changes sides between two other samples."""
    from row.model import pathmodel
    model = committed_model
    cyls = [list(c.cylinders) for c in model.curves]
    cyls[16][0] = pathmodel.shifted(cyls[16][0], 0, 3.0)
    return pathmodel.assemble(shipped, model.coef, model.lo, model.hi, [c.knots for c in model.curves],
                              [c.Lb for c in model.curves], cyls, [c.switch for c in model.curves])


@pytest.fixture(scope='session')
def gate_failing(pushed_model, shipped):
    """The gate on the pushed model, run once."""
    from row.model import gate
    return gate.run(pushed_model, shipped)
