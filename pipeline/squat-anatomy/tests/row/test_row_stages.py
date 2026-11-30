"""The row's stage registry, and what stage paths writes where: a model only when it passes its gate. The fit
itself (most of an hour) is replaced here by the committed model; tests/row/test_row_pathfit.py runs the real one
on three curves."""
import hashlib
import json
from pathlib import Path

import pytest

from row import paths as rowpaths
from row.cli import main
from row.model import pathfit, pathmodel
from row.stages import PINS, STAGES
from row.stages import paths as stage


def test_registry():
    assert list(STAGES) == ['paths']
    s = STAGES['paths']
    assert s.fn is stage.run and s.outputs == stage.OUTPUTS == ('pathmodel.json',) and s.ci is False
    assert set(PINS) == {name for s in STAGES.values() for name in s.outputs}
    assert all(len(sha) == 64 and set(sha) <= set('0123456789abcdef') for sha in PINS.values())


@pytest.fixture
def fitted(committed_model, tmp_path, monkeypatch):
    """Stage paths with the fit replaced by the committed model, no model file needed, and its reports sent to
    tmp_path instead of out/row/."""
    def compute(sh, om, workers=1, log=print, report=None):
        report.update(curves=[], sha256=pathmodel.sha256(committed_model), seconds=1.0)
        return stage.Result(model=committed_model, report=report)
    monkeypatch.setattr(stage, 'require_model', lambda paths: tmp_path / 'absent.osim')
    monkeypatch.setattr(stage.osim, 'read', lambda path: {})
    monkeypatch.setattr(stage, 'compute', compute)
    monkeypatch.setattr(rowpaths, 'out', lambda paths: tmp_path / 'reports')
    return committed_model


def _files(d):
    return sorted(p.name for p in d.iterdir()) if d.is_dir() else []


def test_a_model_that_passes_is_written_with_its_reports(paths, fitted, gate_report, tmp_path, monkeypatch, capsys):
    seen = []
    monkeypatch.setattr(stage.gate, 'run', lambda model, sh: seen.append(model) or gate_report)
    cache = rowpaths.caches(paths) / 'pathmodel.json'
    before = (cache.stat().st_mtime_ns, hashlib.sha256(cache.read_bytes()).hexdigest())
    assert main(['stage', 'paths', '--out-dir', str(tmp_path / 'out')]) == 0
    out, err = capsys.readouterr()
    assert err == '' and 'GATE: PASS' in out and out.strip().splitlines()[-1].startswith('wrote ')
    assert len(seen) == 1 and seen[0] is fitted
    assert _files(tmp_path / 'out') == ['pathmodel.json'] and _files(tmp_path / 'reports') == ['gate.json', 'paths.json']
    assert (tmp_path / 'out' / 'pathmodel.json').read_bytes() == cache.read_bytes()
    assert json.loads((tmp_path / 'reports' / 'gate.json').read_text(encoding='utf-8'))['ok'] is True
    assert json.loads((tmp_path / 'reports' / 'paths.json').read_text(encoding='utf-8'))['sha256'] == PINS['pathmodel.json']
    # with --out-dir given, the committed cache is not touched
    assert (cache.stat().st_mtime_ns, hashlib.sha256(cache.read_bytes()).hexdigest()) == before


def test_a_model_that_fails_its_gate_is_not_written(fitted, gate_failing, tmp_path, monkeypatch, capsys):
    monkeypatch.setattr(stage.gate, 'run', lambda model, sh: gate_failing)
    out_dir = tmp_path / 'out'
    out_dir.mkdir()
    (out_dir / 'pathmodel.json').write_text('the one before\n', encoding='utf-8')
    assert main(['stage', 'paths', '--out-dir', str(out_dir)]) == 6
    out, err = capsys.readouterr()
    assert 'GATE: FAIL' in out and 'wrote' not in out
    assert len(err.strip().splitlines()) == 1 and err.startswith('row: the gate failed: ') and 'Traceback' not in err
    assert (out_dir / 'pathmodel.json').read_text(encoding='utf-8') == 'the one before\n'       # untouched
    assert _files(tmp_path / 'reports') == ['gate.json', 'pathmodel.failed.json', 'paths.json']
    assert (tmp_path / 'reports' / 'pathmodel.failed.json').read_text(encoding='utf-8') == pathmodel.dump(fitted)
    assert json.loads((tmp_path / 'reports' / 'gate.json').read_text(encoding='utf-8'))['ok'] is False


def test_the_model_is_written_with_its_own_newline_on_any_platform(fitted, gate_report, gate_failing, tmp_path,
                                                                  monkeypatch):
    """The file's bytes are pinned, and Path.write_text turns each newline into the platform's line ending unless
    told otherwise: a run on Windows would write CRLF. Both writes of the model say newline='\\n'."""
    written = {}
    real = Path.write_text

    def spy(self, data, *args, **kw):
        written[self.name] = kw
        return real(self, data, *args, **kw)
    monkeypatch.setattr(Path, 'write_text', spy)
    monkeypatch.setattr(stage.gate, 'run', lambda model, sh: gate_report)
    assert main(['stage', 'paths', '--out-dir', str(tmp_path / 'passed')]) == 0
    monkeypatch.setattr(stage.gate, 'run', lambda model, sh: gate_failing)
    assert main(['stage', 'paths', '--out-dir', str(tmp_path / 'failed')]) == 6
    assert written['pathmodel.json'] == written['pathmodel.failed.json'] == dict(encoding='utf-8', newline='\n')


def test_a_placement_that_is_refused_leaves_its_report_and_nothing_else(fitted, tmp_path, monkeypatch, capsys):
    refusal = ('curve 16 cylinder KnExtVL_at_fem_r: its window along its own x is 0.150 mm wide, under 0.2: sample 29 '
               'fails below it (51.5 mm) and sample 28 above (51.1 mm)')

    def refuse(sh, om, workers=1, log=print, report=None):
        report['curves'] = [dict(curve=0)]
        raise pathfit.PlacementError(refusal)
    monkeypatch.setattr(stage, 'compute', refuse)
    assert main(['stage', 'paths', '--out-dir', str(tmp_path / 'out')]) == 6
    out, err = capsys.readouterr()
    assert out == '' and err == f'row: {refusal}\n'
    assert not (tmp_path / 'out').exists() and _files(tmp_path / 'reports') == ['paths.json']
    report = json.loads((tmp_path / 'reports' / 'paths.json').read_text(encoding='utf-8'))
    assert report['refused'] == refusal and report['curves'] == [dict(curve=0)]
