"""The gate, from the committed path model: what CI runs. No STLs and no model file: the result is a function of
committed bytes. The gate itself takes about half a minute, so conftest runs it once on the committed model and
once on a model that must fail, and the tests here read the two reports."""
import dataclasses
import json
from pathlib import Path

import numpy as np
import pytest

from row.cli import main
from row.model import gate, pathfit, pathmodel
from row.stages import PINS
from row.thresholds import GATE, JUMP_MM, SWITCH_JUMP_MM, SWITCH_MARGIN_MM

# the six values on all 41 samples when pathmodel.json was committed (2026-11-30): a drift alarm, not a limit
RECORDED = dict(point_rms=0.1601, point_max=2.3733, vertex_p99=1.2162, vertex_max=2.4643, length=0.2171, sig=0.0035)
# curve: the last sample before its switch in the shipped squat (seven muscles, ten curves)
SWITCHES = {0: 37, 15: 29, 16: 28, 17: 31, 18: 30, 31: 35, 32: 22, 34: 35, 35: 22, 37: 35}
GMAX1 = 0


def test_the_gate_passes_on_all_41_samples(gate_report):
    assert gate_report['ok'], gate.failures(gate_report)
    assert gate_report['limits'] == GATE
    for name in ('all', 'odd', 'even'):
        assert list(gate_report[name]) == list(GATE)
        assert all(row['pass'] and row['value'] <= row['limit'] == GATE[k] for k, row in gate_report[name].items()), name
    assert gate_report['model']['sha256'] == PINS['pathmodel.json']
    assert gate_report['model']['squatRawSha256'] == gate_report['squat']['rawSha256']
    curves = gate_report['curves']
    assert len(curves) == 54 and max(c['max_mm'] for c in curves) == gate_report['all']['point_max']['value']


def test_no_metric_has_drifted_from_the_committed_run(gate_report):
    for k, was in RECORDED.items():
        assert abs(gate_report['all'][k]['value'] / was - 1) < 0.2, (k, gate_report['all'][k]['value'], was)


def test_every_shipped_switch_is_regenerated_between_the_same_two_samples(gate_report, committed_model):
    rows = {s['curve']: s for s in gate_report['switches']}
    assert {ci: s['shipped'] for ci, s in rows.items()} == {ci: [after] for ci, after in SWITCHES.items()}
    for ci, s in rows.items():
        assert s['ok'] and s['regenerated'] == s['shipped'] and s['recorded'] == SWITCHES[ci], s
        assert min(s['shipped_mm'] + s['regenerated_mm']) > JUMP_MM + 5         # 23 mm and up: not near the line
        assert committed_model.curves[ci].switch['after'] == SWITCHES[ci]


def test_the_margin_check_passes_at_a_tenth_of_a_millimetre(gate_report):
    m = gate_report['margin']
    assert m['shift_mm'] == SWITCH_MARGIN_MM == 0.10 and m['change']['limit'] == SWITCH_JUMP_MM == 1.0
    assert m['change']['pass'] and m['change']['value'] <= 0.25       # measured 0.13: a flipped switch is 23 or more
    assert m['error']['pass'] and m['error']['value'] < GATE['point_max'] == m['error']['limit']
    assert m['change']['direction'] in ('+x', '-x', '+y', '-y') and 0 <= m['change']['sample'] <= 40


def test_the_report_is_six_rows_three_times_then_the_margin_and_the_switches(gate_report):
    text = gate.lines(gate_report)
    assert (text[0], text[7], text[14]) == ('== all 41 samples', '== odd samples', '== even samples')
    rows = [ln for ln in text if ' limit ' in ln]
    assert len(rows) == 20 and all(' PASS' in ln for ln in rows) and not any('FAIL' in ln or 'MISMATCH' in ln for ln in text)
    assert [ln.split()[0] for ln in rows[:6]] == ['point', 'point', 'vertex', 'vertex', 'length', 'sig']
    assert 'curves over 1.5 mm RMS or 5 mm max: none' in text
    assert sum(1 for ln in text if ' shipped ' in ln and '; regenerated ' in ln) == 10
    assert text[-1] == 'GATE: PASS (model sha256 %s)' % PINS['pathmodel.json']
    assert gate.failures(gate_report) == [] and json.loads(json.dumps(gate_report)) == gate_report


def test_a_switch_cylinder_pushed_three_millimetres_fails_the_gate(gate_failing):
    assert gate_failing['ok'] is False
    point = gate_failing['all']['point_max']
    assert not point['pass'] and point['value'] > 20                    # a whole switch, not a near miss
    (row,) = [s for s in gate_failing['switches'] if s['curve'] == 16]
    assert not row['ok'] and row['shipped'] == [28] and row['regenerated'] != [28]
    assert all(s['ok'] for s in gate_failing['switches'] if s['curve'] != 16)
    text = gate.lines(gate_failing)
    assert text[-1].startswith('GATE: FAIL') and any('MISMATCH with the shipped data' in ln for ln in text)
    assert any(ln.startswith('  curve 16 ') for ln in text)             # listed among the curves over the limits
    said = gate.failures(gate_failing)
    assert any(s.startswith('point max (mm)') and '(curve 16 at sample' in s for s in said)
    assert any(s.startswith('curve 16 switches between samples') and s.endswith('the shipped data between samples 28 and 29')
               for s in said)
    assert any(s.startswith('margin: cylinder KnExtVL_at_fem_r (curve 16) moved 0.10 mm along ') for s in said)
    refusal = str(gate.GateError(gate_failing))
    assert refusal.startswith('the gate failed: point max (mm) ') and '\n' not in refusal


def test_gate_command_exits_6_on_that_model_and_writes_the_report_first(paths, pushed_model, gate_failing, tmp_path,
                                                                        monkeypatch, capsys):
    root = tmp_path / 'root'
    (root / 'row').mkdir(parents=True)
    (root / 'v3').symlink_to(paths.v3, target_is_directory=True)
    (root / 'row' / 'pathmodel.json').write_text(pathmodel.dump(pushed_model), encoding='utf-8')
    monkeypatch.setenv('SQUAT_ROOT', str(root))
    seen = []
    # the gate itself ran in conftest on this very model: here, that the command reads it and refuses
    monkeypatch.setattr(gate, 'run', lambda model, sh: seen.append(pathmodel.sha256(model)) or gate_failing)
    assert main(['gate', '--out', str(tmp_path / 'out')]) == 6
    out, err = capsys.readouterr()
    assert seen == [pathmodel.sha256(pushed_model)] != [PINS['pathmodel.json']]
    assert 'GATE: FAIL' in out and 'point max (mm)' in out
    assert len(err.strip().splitlines()) == 1 and err.startswith('row: the gate failed: ') and 'Traceback' not in err
    assert json.loads((tmp_path / 'out' / 'gate.json').read_text(encoding='utf-8'))['ok'] is False


def test_gate_command_passes_and_writes_its_report(gate_report, tmp_path, monkeypatch, capsys):
    seen = []
    monkeypatch.setattr(gate, 'run', lambda model, sh: seen.append(pathmodel.sha256(model)) or gate_report)
    assert main(['gate', '--out', str(tmp_path / 'out')]) == 0
    out, err = capsys.readouterr()
    assert seen == [PINS['pathmodel.json']] and err == '' and out.splitlines() == gate.lines(gate_report)
    assert sorted(p.name for p in (tmp_path / 'out').iterdir()) == ['gate.json']
    assert json.loads((tmp_path / 'out' / 'gate.json').read_text(encoding='utf-8')) == json.loads(json.dumps(gate_report))


def test_gate_without_the_cache_exits_3(paths, tmp_path, monkeypatch, capsys):
    root = tmp_path / 'root'
    root.mkdir()
    (root / 'v3').symlink_to(paths.v3, target_is_directory=True)
    monkeypatch.setenv('SQUAT_ROOT', str(root))
    assert main(['gate', '--out', str(tmp_path / 'out')]) == 3
    err = capsys.readouterr().err
    assert len(err.strip().splitlines()) == 1 and err.startswith('row: missing cache ') and 'pathmodel.json' in err
    assert err.rstrip().endswith('regenerate it with python -m row stage paths') and not (tmp_path / 'out').exists()


def test_gate_refuses_a_file_that_does_not_name_its_squat_in_one_line(paths, committed_model, tmp_path, monkeypatch,
                                                                     capsys):
    data = json.loads(pathmodel.dump(committed_model))
    del data['squat']
    root = tmp_path / 'root'
    (root / 'row').mkdir(parents=True)
    (root / 'v3').symlink_to(paths.v3, target_is_directory=True)
    (root / 'row' / 'pathmodel.json').write_text(json.dumps(data), encoding='utf-8')
    monkeypatch.setenv('SQUAT_ROOT', str(root))
    monkeypatch.setattr(gate, 'run', lambda model, sh: pytest.fail('a file that is not a path model reached the gate'))
    assert main(['gate', '--out', str(tmp_path / 'out')]) == 3
    assert capsys.readouterr().err == "row: not a path model (KeyError: 'squat')\n" and not (tmp_path / 'out').exists()


class _Reporter:
    """What the session summary hook is handed, recording what it writes."""

    def __init__(self):
        self.sections, self.lines = [], []

    def section(self, title, **kw):
        self.sections.append(title)

    def write_line(self, line, **kw):
        self.lines.append(line)


def test_the_session_summary_carries_the_gates_tables(request, gate_report, monkeypatch):
    """pytest prints nothing of a passing test, so the row's conftest adds the gate's own tables to the end of a
    session that computed them: the figures from the machine that ran the tests (CI's runner) are then in its
    log, not only pass or fail."""
    here = Path(__file__).resolve().with_name('conftest.py')
    (plugin,) = [p for p in request.config.pluginmanager.get_plugins()
                 if getattr(p, '__file__', None) and Path(p.__file__).resolve() == here]
    # pytest has this conftest's hook registered, so it calls it at the end of the session
    assert any(impl.plugin is plugin for impl in request.config.hook.pytest_terminal_summary.get_hookimpls())
    monkeypatch.setattr(gate, 'run', lambda model, sh: pytest.fail('the summary ran the gate itself'))
    seen = _Reporter()
    plugin.pytest_terminal_summary(terminalreporter=seen)
    assert len(seen.sections) == 1 and 'pathmodel.json' in seen.sections[0]
    assert seen.lines == gate.lines(gate_report) and seen.lines[0] == '== all 41 samples'
    six = seen.lines[1:7]
    assert [ln.split('  ')[1] for ln in six] == [gate.LABEL[k] for k in GATE] and all(ln.endswith(' PASS') for ln in six)
    assert ['%.4f' % gate_report['all'][k]['value'] in ln for k, ln in zip(GATE, six)] == [True] * 6
    assert any(ln.startswith('  largest point change (mm)') for ln in seen.lines) and seen.lines[-1].startswith('GATE: PASS')
    # and nothing at all in a session where no test asked for the report
    monkeypatch.setattr(plugin, '_GATE_REPORTS', [])
    quiet = _Reporter()
    plugin.pytest_terminal_summary(terminalreporter=quiet)
    assert quiet.sections == [] and quiet.lines == []


def test_a_cylinder_against_the_edge_of_its_window_passes_the_six_and_fails_the_margin(committed_model, shipped):
    """What a plain least-squares fit produced for the upper gluteus maximus: a cylinder a few hundredths of a
    millimetre inside the edge of its window. Every sample still passes, so the six metrics cannot see it. The
    margin check does."""
    model, sh = committed_model, shipped
    curve = dataclasses.replace(pathfit.problem(sh, [c.knots for c in model.curves], GMAX1),
                                cylinders=model.curves[GMAX1].cylinders)
    w = pathfit.window(curve, 0, 1)
    assert not w.open_lo and not w.open_hi and w.hi - w.lo > 1.0 and abs(w.lo + w.hi) < 0.05     # placed in the middle
    cyls = [list(c.cylinders) for c in model.curves]
    cyls[GMAX1][0] = pathmodel.shifted(cyls[GMAX1][0], 1, w.hi - 0.05)
    edgy = pathmodel.assemble(sh, model.coef, model.lo, model.hi, [c.knots for c in model.curves],
                              [c.Lb for c in model.curves], cyls, [c.switch for c in model.curves])
    generated = gate.generate(edgy, sh)
    six = gate.metrics(sh, gate.regenerate(edgy, sh, generated), np.arange(41))
    assert all(six[k] <= GATE[k] for k in GATE), six
    m = gate.margin(edgy, sh, generated[0], curves=(GMAX1,))
    assert not m['change']['pass'] and m['change']['value'] > 20 and not m['error']['pass']
    assert (m['change']['curve'], m['change']['cylinder'], m['change']['sample']) == (GMAX1, 'Gmax1_at_pelvis_r', 38)
    assert m['change']['direction'] in ('+y', '-x')            # the edge runs obliquely: a tenth either way crosses it
