"""python -m row: help, the one-line errors with their exit codes, and reports written only where asked."""
import os
import subprocess
import sys

import pytest

from row import inputs
from row.cli import main
from row.stages import PINS


def _row(paths, *args, cwd=None, env=None):
    env = {**os.environ, 'PYTHONPATH': str(paths.project), **(env or {})}
    return subprocess.run([sys.executable, '-m', 'row', *args], cwd=cwd or paths.project, env=env, capture_output=True,
                          text=True)


@pytest.mark.parametrize('args', [['--help'], ['spike', '--help'], ['fetch', '--help'], ['fixture', '--help'],
                                  ['stage', '--help'], ['gate', '--help'], ['list', '--help'], ['renders', '--help'],
                                  ['build', '--help'], ['verify', '--help'], ['rowfixture', '--help'],
                                  ['evidence', '--help'], ['references', '--help']])
def test_help(paths, args):
    r = _row(paths, *args)
    assert r.returncode == 0 and 'usage' in r.stdout


def test_unknown_step_is_usage_error():
    with pytest.raises(SystemExit) as e:
        main(['spike', 'nope'])
    assert e.value.code == 2


@pytest.mark.parametrize('args', [['stage', 'nope'], ['stage', 'paths', '--workers', '0'], ['stage']])
def test_stage_usage_errors(args):
    with pytest.raises(SystemExit) as e:
        main(args)
    assert e.value.code == 2


def test_list_names_each_stage_its_cache_and_the_pinned_inputs(paths, tmp_path):
    r = _row(paths, 'list', cwd=tmp_path)
    assert r.returncode == 0 and r.stderr == ''
    lines = r.stdout.splitlines()
    assert lines[0].split() == ['stage', 'inputs', 'outputs', 'needs', 'runtime_s', 'ci']
    assert lines[1].startswith('paths ') and 'pathmodel.json' in lines[1] and lines[1].endswith('no')
    assert lines[2].startswith('stroke ') and 'stroke.npz' in lines[2] and 'the rowing data' in lines[2]
    assert 'caches (committed under pipeline/row):' in lines
    assert any(ln.split()[:3] == ['pathmodel.json', 'sha256', PINS['pathmodel.json'][:12] + '…'] for ln in lines)
    assert any(ln.split()[:3] == ['stroke.npz', 'sha256', PINS['stroke.npz'][:12] + '…'] and ln.endswith('stage stroke')
               for ln in lines)
    assert lines[3].startswith('armik ') and 'armik.npz' in lines[3] and 'the STLs' in lines[3]
    assert any(ln.split()[:3] == ['armik.npz', 'sha256', PINS['armik.npz'][:12] + '…'] and ln.endswith('stage armik')
               for ln in lines)
    assert any(inputs.OSIM_COMMIT[:12] in ln and inputs.OSIM_SHA256[:12] in ln and 'fetch model' in ln for ln in lines)
    assert any(inputs.ENGSTROM_COMMIT[:12] in ln for ln in lines) and any(inputs.SKIN_ZIP in ln for ln in lines)


def _root_without_the_model(paths, tmp_path):
    root = tmp_path / 'root'
    root.mkdir()
    (root / 'v3').symlink_to(paths.v3, target_is_directory=True)
    return {'SQUAT_ROOT': str(root)}


def test_stage_paths_without_the_model_file_exits_5(paths, tmp_path):
    r = _row(paths, 'stage', 'paths', '--out-dir', str(tmp_path / 'out'), cwd=tmp_path,
             env=_root_without_the_model(paths, tmp_path))
    _one_line(r, 5)
    assert 'missing model file' in r.stderr and 'run python -m row fetch model' in r.stderr
    assert not (tmp_path / 'out').exists() and not (tmp_path / 'root' / 'row').exists()


def test_stage_stroke_without_the_rowing_data_exits_5(paths, tmp_path):
    r = _row(paths, 'stage', 'stroke', '--out-dir', str(tmp_path / 'out'), cwd=tmp_path,
             env=_root_without_the_model(paths, tmp_path))
    _one_line(r, 5)
    assert 'missing rowing data' in r.stderr and 'run python -m row fetch rowing' in r.stderr
    assert not (tmp_path / 'out').exists() and not (tmp_path / 'root' / 'row').exists()


def test_stage_armik_without_the_stls_exits_4(paths, tmp_path):
    """The stroke's cache is there; the squat's arm cannot be built without its STLs."""
    env = _root_without_the_model(paths, tmp_path)
    (tmp_path / 'root' / 'row').symlink_to(paths.data / 'row', target_is_directory=True)
    (tmp_path / 'root' / 'T_global.npy').symlink_to(paths.data / 'T_global.npy')
    r = _row(paths, 'stage', 'armik', '--out-dir', str(tmp_path / 'out'), cwd=tmp_path, env=env)
    _one_line(r, 4)
    assert 'missing STL' in r.stderr and 'run scripts/fetch_stl.sh' in r.stderr
    assert not (tmp_path / 'out').exists()


def test_stage_armik_without_the_stroke_cache_exits_3(paths, tmp_path):
    r = _row(paths, 'stage', 'armik', '--out-dir', str(tmp_path / 'out'), cwd=tmp_path,
             env=_root_without_the_model(paths, tmp_path))
    _one_line(r, 3)
    assert 'missing cache' in r.stderr and r.stderr.strip().endswith('regenerate it with python -m row stage stroke')
    assert not (tmp_path / 'out').exists()


def test_a_missing_cache_names_the_stage_that_writes_it(paths, tmp_path):
    from row.stages._io import PRODUCER, cache
    from core.paths import MissingInputError
    assert PRODUCER == {'pathmodel.json': 'paths', 'stroke.npz': 'stroke', 'armik.npz': 'armik',
                        'upper.npz': 'upper', 'motion.npz': 'motion', 'tables.json': 'tables'}
    with pytest.raises(MissingInputError) as e:
        cache(paths, tmp_path, 'stroke.npz')
    assert e.value.kind == 'cache' and str(e.value).endswith('stroke.npz — regenerate it with python -m row stage stroke')


def test_stage_paths_refuses_a_squat_bin_that_is_not_the_golden_data(paths, tmp_path, monkeypatch, capsys):
    import functools
    import gzip

    from row.stages import paths as stage
    src = paths.repo / 'web' / 'src' / 'squat' / 'assets' / 'squat-anatomy.bin'
    raw = bytearray(gzip.decompress(src.read_bytes()))
    raw[700] ^= 1
    bad = tmp_path / 'squat-anatomy.bin'
    bad.write_bytes(gzip.compress(bytes(raw), mtime=0))
    monkeypatch.setattr(stage, 'load_shipped', functools.partial(stage.load_shipped, bin_path=bad))
    assert main(['stage', 'paths', '--out-dir', str(tmp_path / 'out')]) == 3
    err = capsys.readouterr().err
    assert len(err.strip().splitlines()) == 1 and 'not the golden squat data' in err and 'Traceback' not in err
    assert not (tmp_path / 'out').exists()


def _one_line(r, code):
    assert r.returncode == code, (r.returncode, r.stderr)
    assert 'Traceback' not in r.stderr and len(r.stderr.strip().splitlines()) == 1


def test_missing_rowing_data_exits_5(paths, tmp_path):
    r = _row(paths, 'spike', 'poses', '--rowing-dir', str(tmp_path / 'none'), '--out', str(tmp_path / 'out'),
             cwd=tmp_path)
    _one_line(r, 5)
    assert 'rowing' in r.stderr


def test_missing_skin_exits_5(paths, tmp_path):
    r = _row(paths, 'spike', 'skin', '--skin-dir', str(tmp_path / 'none'), '--out', str(tmp_path / 'out'), cwd=tmp_path)
    _one_line(r, 5)


@pytest.mark.parametrize('what', ['rowing', 'model'])
def test_fetch_from_empty_mirror_exits_5(paths, tmp_path, what):
    env_root = tmp_path / 'root'
    env = {**os.environ, 'PYTHONPATH': str(paths.project), 'SQUAT_ROOT': str(env_root)}
    r = subprocess.run([sys.executable, '-m', 'row', 'fetch', what, '--from-dir', str(tmp_path / 'empty')],
                       cwd=tmp_path, env=env, capture_output=True, text=True)
    _one_line(r, 5)
    assert not env_root.exists() or not [p for p in env_root.rglob('*') if p.is_file()]


def test_fetch_model_of_a_wrong_file_exits_5_and_leaves_nothing(paths, tmp_path):
    (tmp_path / 'mirror').mkdir()
    (tmp_path / 'mirror' / 'LaiUhlrich2022.osim').write_text('<OpenSimDocument/>', encoding='utf-8')
    env = {**os.environ, 'PYTHONPATH': str(paths.project), 'SQUAT_ROOT': str(tmp_path / 'root')}
    r = subprocess.run([sys.executable, '-m', 'row', 'fetch', 'model', '--from-dir', str(tmp_path / 'mirror')],
                       cwd=tmp_path, env=env, capture_output=True, text=True)
    _one_line(r, 5)
    assert 'does not match its pin' in r.stderr
    assert [p for p in (tmp_path / 'root').rglob('*') if p.is_file()] == []


def test_fetch_armmodels_needs_a_folder(capsys):
    """#906: there is nothing to download, so the fetch without --from is a usage error."""
    with pytest.raises(SystemExit) as e:
        main(['fetch', 'armmodels'])
    assert e.value.code == 2 and 'needs --from <folder>' in capsys.readouterr().err


@pytest.mark.parametrize('flag', ['--from', '--from-dir'])
def test_fetch_armmodels_from_a_folder_without_them_exits_3(paths, tmp_path, flag):
    r = _row(paths, 'fetch', 'armmodels', flag, str(tmp_path / 'empty'), cwd=tmp_path,
             env={'SQUAT_ROOT': str(tmp_path / 'root')})
    _one_line(r, 3)
    assert inputs.ARM_MODELS['holzbaur']['archive'] + ' not found under' in r.stderr
    assert not (tmp_path / 'root').exists() or not [p for p in (tmp_path / 'root').rglob('*') if p.is_file()]


def test_fetch_armmodels_of_a_wrong_archive_exits_3_and_leaves_nothing(paths, tmp_path):
    (tmp_path / 'folder').mkdir()
    (tmp_path / 'folder' / inputs.ARM_MODELS['holzbaur']['archive']).write_bytes(b'PK not the archive')
    r = _row(paths, 'fetch', 'armmodels', '--from', str(tmp_path / 'folder'), cwd=tmp_path,
             env={'SQUAT_ROOT': str(tmp_path / 'root')})
    _one_line(r, 3)
    assert 'does not match its pin' in r.stderr
    assert [p for p in (tmp_path / 'root').rglob('*') if p.is_file()] == []


def test_a_missing_arm_model_file_exits_3_in_one_line(monkeypatch, capsys):
    """A missing or mismatched arm model file is a missing fixed input (exit 3), not the exit 5 of the other
    fetched data: the error is its own class, caught first."""
    from row import cli
    from row.fetch import ArmModelError, RowDataError
    said = 'missing arm model file x — run python -m row fetch armmodels --from <folder>'

    def missing(args, paths, parser):
        raise ArmModelError(said)
    monkeypatch.setattr(cli, '_run', missing)
    assert issubclass(ArmModelError, RowDataError) and main(['list']) == 3
    out, err = capsys.readouterr()
    assert out == '' and err == f'row: {said}\n'


def test_list_names_the_arm_model_pins(capsys):
    assert main(['list']) == 0
    lines = capsys.readouterr().out.splitlines()
    for model, pin in inputs.ARM_MODELS.items():
        assert any(ln.split()[:3] == ['arm', 'model', model] and pin['archive'] in ln and pin['sha256'][:12] + '…' in ln
                   and f'{len(pin["members"])} files' in ln and ln.endswith('(python -m row fetch armmodels --from <folder>)')
                   for ln in lines)


def test_report_writes_only_under_out(paths, tmp_path):
    out = tmp_path / 'out'
    out.mkdir()
    before = sorted(p for p in (paths.project / 'out').rglob('*') if p.is_file()) if (paths.project / 'out').is_dir() else []
    stamps = {p: p.stat().st_mtime_ns for p in before}
    r = _row(paths, 'spike', 'report', '--out', str(out), cwd=tmp_path)
    assert r.returncode == 0, r.stderr
    assert sorted(p.name for p in out.iterdir()) == ['metrics.json', 'report-summary.md', 'report.md']
    assert '**VERDICT: INCOMPLETE**' in (out / 'report.md').read_text(encoding='utf-8')
    after = sorted(p for p in (paths.project / 'out').rglob('*') if p.is_file()) if (paths.project / 'out').is_dir() else []
    assert after == before and all(p.stat().st_mtime_ns == stamps[p] for p in after)


@pytest.mark.parametrize('cmd', [['spike', 'fk'], ['gate']])
def test_tampered_shipped_bin_exits_3(paths, tmp_path, monkeypatch, capsys, cmd):
    import functools
    import gzip

    from row.model import squatdata
    src = paths.repo / 'web' / 'src' / 'squat' / 'assets' / 'squat-anatomy.bin'
    raw = bytearray(gzip.decompress(src.read_bytes()))
    raw[500] ^= 1
    bad = tmp_path / 'squat-anatomy.bin'
    bad.write_bytes(gzip.compress(bytes(raw), mtime=0))
    monkeypatch.setattr(squatdata, 'load_shipped', functools.partial(squatdata.load_shipped, bin_path=bad))
    assert main([*cmd, '--out', str(tmp_path / 'out')]) == 3
    err = capsys.readouterr().err
    assert len(err.strip().splitlines()) == 1 and 'not the golden squat data' in err and 'Traceback' not in err
    assert not (tmp_path / 'out' / 'gate.json').exists()


def test_a_trunk_muscle_the_blend_cannot_carry_exits_6_in_one_line(monkeypatch, capsys):
    """#906: the trunk blend's refusal is a refusal as the upper stage's own is (exit 6, one line)."""
    from row import cli
    from row.model import trunkblend
    said = 'Made-up muscle: the trunk blend runs from one end of the chain to the other'

    def refuse(args, paths, parser):
        raise trunkblend.BlendRefused(said)
    monkeypatch.setattr(cli, '_run', refuse)
    assert main(['list']) == 6
    out, err = capsys.readouterr()
    assert out == '' and err == f'row: {said}\n'
