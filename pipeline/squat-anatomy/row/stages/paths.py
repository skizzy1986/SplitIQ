"""Stage paths: fit the muscle-path model to the shipped squat (row/model/pathfit.py), gate it, and write
pathmodel.json.

Needs the pinned OpenSim model file (python -m row fetch model); CI has none and never runs this. About 2,300 s
on one core (38 minutes), most of it the five gastrocnemius curves; --workers runs curves side by side and writes
the same bytes.
"""
import dataclasses
import time
from dataclasses import dataclass

from row import paths as rowpaths
from row.fetch import require_model
from row.model import gate, osim, pathfit, pathmodel, register
from row.model.squatdata import load_shipped
from row.stages._io import out_path, write_json

OUTPUTS = ('pathmodel.json',)
REPORT, GATE_REPORT, FAILED = 'paths.json', 'gate.json', 'pathmodel.failed.json'


@dataclass(frozen=True, eq=False)
class Result:
    model: pathmodel.PathModel
    report: dict


def compute(sh, om, workers=1, log=print, report=None):
    """The fitted model and a report of how it was reached. ``report``, a dict, is filled as the work goes, so a
    refusal part of the way leaves what was done."""
    report = {} if report is None else report
    t0 = time.perf_counter()
    reg = register.fit(sh, om)
    report['registration'] = {b: dict(pairs=n, rms_mm=rms, max_mm=worst)
                              for b, (n, rms, worst) in register.residuals(reg, sh, om).items()}
    for b, row in report['registration'].items():
        log('registered %-10s %2d pairs  RMS %.2f mm  max %.2f mm' % (b, row['pairs'], row['rms_mm'], row['max_mm']))
    kn, (coef, lo, hi), Lb = pathfit.knots(sh), pathfit.pelvis(sh), pathfit.bind_lengths(sh)
    report['curves'] = []
    cyl = pathfit.cylinders(sh, om, reg, kn, workers=workers, log=log, report=report['curves'])
    report['curves'].sort(key=lambda r: r['curve'])
    placed = [row for r in report['curves'] for row in r['placed']]
    margins = [row['margin_mm'] for row in placed if row['margin_mm'] is not None]
    log('placement: %d cylinders examined, %d with a closed edge on an axis, %d moved; smallest margin %.3f mm; '
        'model now %d cylinders on %d curves' % (
            len(placed), len(margins), sum(1 for row in placed if any(row['moved_mm'])),
            min(margins, default=float('nan')), sum(len(c) for c in cyl), sum(1 for c in cyl if c)))
    draft = pathmodel.assemble(sh, coef, lo, hi, kn, Lb, cyl)
    records, keep = pathfit.switches(draft, sh)
    held = [[dataclasses.replace(c, keep=(ci, wi) in keep,
                                 fixed=pathfit.hold_direction(draft, sh, ci) if ci in pathfit.QUADRICEPS else 0)
             for wi, c in enumerate(row)] for ci, row in enumerate(cyl)]
    model = pathmodel.assemble(sh, coef, lo, hi, kn, Lb, held, records)
    report['switches'] = [dict(curve=ci, **r, keep=[c.name for c in held[ci] if c.keep],
                               fixed=[c.fixed for c in held[ci] if c.fixed])
                          for ci, r in enumerate(records) if r is not None]
    for row in report['switches']:
        log('switch curve %2d between samples %d and %d: %s -> %s%s%s' % (
            row['curve'], row['after'], row['after'] + 1, '/'.join(row['before']), '/'.join(row['behind']),
            '; kept wrapping when held: ' + ', '.join(row['keep']) if row['keep'] else '',
            '; held to direction %+d' % row['fixed'][0] if row['fixed'] else ''))
    report['sha256'] = pathmodel.sha256(model)
    report['seconds'] = time.perf_counter() - t0
    return Result(model=model, report=report)


def run(paths, in_dir, out_dir, log=print, workers=1):
    """Reads no row cache (``in_dir`` is not used). Writes pathmodel.json to ``out_dir`` only if the model passes
    its gate. The fit, placement and switch tables go to out/row/paths.json and the gate's report to
    out/row/gate.json either way; a model that fails goes to out/row/pathmodel.failed.json, and the gate's
    refusal is raised."""
    sh = load_shipped(paths)
    om = osim.read(require_model(paths))
    reports = rowpaths.out(paths)
    report = {}
    try:
        res = compute(sh, om, workers=workers, log=log, report=report)
    except pathfit.PlacementError as e:
        report['refused'] = str(e)
        write_json(out_path(reports, REPORT), report)
        raise
    write_json(out_path(reports, REPORT), res.report)
    verdict = gate.run(res.model, sh)
    for line in gate.lines(verdict):
        log(line)
    write_json(out_path(reports, GATE_REPORT), verdict)
    # newline='\n': the file's bytes are pinned, and without it a run on Windows would write CRLF
    if not verdict['ok']:
        out_path(reports, FAILED).write_text(pathmodel.dump(res.model), encoding='utf-8', newline='\n')
        raise gate.GateError(verdict)
    out = out_path(out_dir, OUTPUTS[0])
    out.write_text(pathmodel.dump(res.model), encoding='utf-8', newline='\n')
    log('fitted and placed in %.0f s' % res.report['seconds'])
    return {OUTPUTS[0]: out}
