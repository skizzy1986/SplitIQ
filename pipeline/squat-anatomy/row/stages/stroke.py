"""Stage stroke: the measured stroke on the 49-sample grid, the leg and trunk poses that follow it, the events and
the timing of six rates (row/model/stroke.py), written as stroke.npz.

Needs the Engstrom rowing data (python -m row fetch rowing); CI has none and never runs this: it reads the
committed cache. No STL is read. About 10 s.
"""
from dataclasses import dataclass, fields

import numpy as np

from row.fetch import require_rowing
from row.model import engstrom, erg, stroke
from row.model.squatdata import load_shipped
from row.stages._io import out_path
from squat.context import Context

OUTPUTS = ('stroke.npz',)


@dataclass(frozen=True, eq=False)
class Result:
    # field order is the np.savez keyword order, which is the zip member order
    q: np.ndarray               # (49, 12) the nine unknowns, the knee, two spare: stroke.Q
    frames: np.ndarray          # (49, 13, 4, 4) world transforms, in stroke.FRAMES' order
    idx: np.ndarray             # (49,) each sample's index in the 101-point finish-to-finish cycle
    targets: np.ndarray         # (49, 6) the measured stroke on the grid: stroke.TARGETS
    events: np.ndarray          # (6,) cycle positions, in stroke.EVENTS' order
    rates: np.ndarray           # (6, 5) per rate: stroke.RATE_COLUMNS
    measured: np.ndarray        # (3, 4) the measured rows: strokes a minute, drive s, recovery s, subjects
    closure: np.ndarray         # (49,) mm
    erg: np.ndarray             # (11,) the erg table's values, in its own order
    line: np.ndarray            # (2,) a, b of drive = a + b * spm
    order: np.ndarray           # (6,) the events' indices in the order they fall
    girdle: np.ndarray          # (49,) shoulder-girdle retraction (deg), modelled
    elbow_sd: np.ndarray        # (49,) the elbow's SD across the subjects, on the grid
    shoulder_range: np.ndarray  # () the group-mean shoulder angle's range (deg): all that is read of it


def compute(sh, ctx, root, log=print):
    tg = engstrom.load(root)
    table = erg.check(erg.erg(tg.ankle_y, tg.handle_y))
    idx = stroke.grid(tg.events['catch'])
    T = stroke.targets(tg, idx)
    waves = dict(tg.mean, theta=tg.theta)
    log('catch at index %d of the cycle; closing each waveform (it misses its own start by): %s' % (
        tg.events['catch'], ', '.join('%s %.2f°' % (k, abs(stroke.gap(w))) for k, w in waves.items())))
    measured = np.array([engstrom.rate_row(root, trial) for trial in engstrom.RATE_TRIALS], float)
    for spm, drive, rec, n in measured:
        log('measured at %.2f strokes a minute: drive %.3f s, recovery %.3f s (n = %d)' % (spm, drive, rec, n))
    a, b = stroke.line(measured)
    rates = stroke.rates(a, b)
    if not np.all((rates[:, 3] > 0) & (rates[:, 3] < 1)):
        raise engstrom.EngstromDataError('the timing line puts a finish outside its own stroke')
    log('drive = %.5f %+.6f * spm' % (a, b))
    for spm, drive, rec, at, ratio in rates:
        log('  %2d: drive %.3f s, recovery %.3f s, finish at %.4f of the period, 1 : %.2f (%s)' % (
            spm, drive, rec, at, ratio, stroke.basis(spm, measured)))
    ev = stroke.events(T)
    order = np.argsort(ev, kind='stable')
    log('events, in the order they fall: ' + ', '.join('%s %.4f' % (stroke.EVENTS[i], ev[i]) for i in order))
    st = stroke.setup(sh, ctx, table)
    q, frames, closure = stroke.solve(st, T, log)
    log('knee %.1f° at the catch and %.1f° at the finish; hip %.1f to %.1f°; ankle %.1f to %.1f°; heel lift up to '
        '%.1f°' % (q[0, 9], q[stroke.DRIVE, 9], q[:, 4].min(), q[:, 4].max(), q[:, 5].min(), q[:, 5].max(), q[:, 6].max()))
    return Result(q=q, frames=frames, idx=idx, targets=T, events=ev, rates=rates, measured=measured, closure=closure,
                  erg=np.array([e['value'] for e in table.values()], float), line=np.array([a, b]), order=order,
                  girdle=st.girdle, elbow_sd=stroke.on_grid(engstrom.subject_sd(root, 'elbow'), idx),
                  shoulder_range=np.array(np.ptp(stroke.closed(tg.mean['shoulder']))))


def run(paths, in_dir, out_dir, log=print, workers=1):
    """Reads no row cache (``in_dir`` is not used) and runs in one process. Writes stroke.npz to ``out_dir``, or
    nothing: a pose that does not close, converge or repeat is refused before any file is opened."""
    root = require_rowing(paths)
    r = compute(load_shipped(paths), Context(paths), root, log)
    out = out_path(out_dir, OUTPUTS[0])
    np.savez(out, **{f.name: getattr(r, f.name) for f in fields(r)})
    return {OUTPUTS[0]: out}
