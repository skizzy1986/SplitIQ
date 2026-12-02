"""Stage stroke: the stroke on the 49-sample grid, a modelled pose: coaching sequence, shaped from measured curves,
elite ends (Rios 2024), with stroke v2's pull, girdle and legs. Writes stroke.npz: its targets, the leg and trunk
poses that follow them, the events and the timing of six rates (row/model/stroke.py).

Needs the Engstrom rowing data (python -m row fetch rowing); CI has none and never runs this: it reads the
committed cache. No STL is read. About 30 s (the layback takes two solves).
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
    targets: np.ndarray         # (49, 6) stroke.TARGETS on the grid, modelled: coaching sequence, shaped from
                                # measured curves, elite ends (Rios 2024)
    events: np.ndarray          # (6,) cycle positions, in stroke.EVENTS' order
    rates: np.ndarray           # (6, 5) per rate: stroke.RATE_COLUMNS
    measured: np.ndarray        # (3, 4) the measured rows: strokes a minute, drive s, recovery s, subjects
    closure: np.ndarray         # (49,) mm
    erg: np.ndarray             # (16,) the erg table's values, in its own order
    line: np.ndarray            # (2,) a, b of drive = a + b * spm
    order: np.ndarray           # (6,) the events' indices in the order they fall
    girdle: np.ndarray          # (49,) shoulder-girdle retraction (deg), modelled
    elbow_sd: np.ndarray        # (49,) the elbow's SD across the subjects, on the grid
    shoulder_range: np.ndarray  # () the group-mean shoulder angle's range (deg): all that is read of it


def _knee_offset(st, F):
    """How far the knee (the epicondyle centre) is from the line from the hip centre to the talus origin, across, at
    the knee's height (mm, + lateral)."""
    hip, tal = F['femur_r'][:3, 3], F['talus_r'][:3, 3]
    epi = F['femur_r'][:3, :3] @ st.epi + F['femur_r'][:3, 3]
    s = (hip[1] - epi[1]) / (hip[1] - tal[1])
    return 1e3 * (epi[2] - (hip[2] + s * (tal[2] - hip[2])))


def compute(sh, ctx, root, log=print):
    tg = engstrom.load(root)
    table = erg.check(erg.erg(tg.ankle_y, tg.handle_y))
    catch = tg.events['catch']
    idx = stroke.grid(catch)
    T29, win, hipfit, src = stroke.coaching(tg, idx)
    log('hip = %.3f %+.4f knee %+.4f theta (rms %.2f°)' % hipfit)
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
    D = stroke.DRIVE
    sched = stroke.girdle(T29)
    st = stroke.setup(sh, ctx, table, sched)
    T, q, frames, closure = stroke.layback(st, T29, hipfit, log)
    log('ends (rios2024, 20 spm): the knee at the catch %.2f° -> %.2f°; the trunk line at the finish %.2f° -> %.2f°' % (
        T29[0, 0], T[0, 0], T29[D, 4], T[D, 4]))
    T, win, src = stroke.pull(T, tg, idx, win, src)
    (t5, t95), (a0, a1) = win['drive']['arms']
    sample = lambda i: (i - catch) * D / (100 - catch)
    step = np.abs(np.diff(T[:D + 1, 5]))
    k = int(np.argmax(step))
    log('pull, from trunkOpen: the drive\'s arms window %.2f to %.2f (samples %.2f to %.2f), %.4f of the elbow\'s '
        'measured %.2f; the elbow\'s largest step %.2f° (samples %d to %d)' % (
            a0, a1, sample(a0), sample(a1), (a1 - a0) / (t95 - t5), t95 - t5, step[k], k, k + 1))
    for phase in ('drive', 'recovery'):
        log('%s (source %d to %d): ' % ((phase,) + win[phase]['span']) + '; '.join(
            '%s measured %.2f to %.2f, coaching %.2f to %.2f' % ((s,) + win[phase][s][0] + win[phase][s][1])
            for s in stroke.SEQUENCE[phase]))
    ev = stroke.events(T)
    order = np.argsort(ev, kind='stable')
    log('events, in the order they fall: ' + ', '.join('%s %.4f' % (stroke.EVENTS[i], ev[i]) for i in order))
    log('knee %.1f° at the catch and %.1f° at the finish; hip %.1f to %.1f°; ankle %.1f to %.1f°; heel lift up to '
        '%.1f°' % (q[0, 9], q[D, 9], q[:, 4].min(), q[:, 4].max(), q[:, 5].min(), q[:, 5].max(), q[:, 6].max()))
    eversion = -q[:-1, 10]                                # the subtalar freedom is + inversion
    log('legs: the ankle hinge yawed %g°, the shank turned %g° on the femur; eversion at most %.2f° (sample %d), %.2f° '
        'to %.2f° over samples 9 to 38; the knee %+.1f mm from the hip-ankle line at the catch (+ lateral)' % (
            st.model.ank_yaw, st.model.tib_rot, eversion.max(), int(np.argmax(eversion)), eversion[9:39].min(),
            eversion[9:39].max(), _knee_offset(st, stroke.frames(st, q[0]))))
    return Result(q=q, frames=frames, idx=idx, targets=T, events=ev, rates=rates, measured=measured, closure=closure,
                  erg=np.array([e['value'] for e in table.values()], float), line=np.array([a, b]), order=order,
                  girdle=sched, elbow_sd=stroke.on_grid(engstrom.subject_sd(root, 'elbow'), src['arms']),
                  shoulder_range=np.array(np.ptp(stroke.closed(tg.mean['shoulder']))))


def run(paths, in_dir, out_dir, log=print, workers=1):
    """Reads no row cache (``in_dir`` is not used) and runs in one process. Writes stroke.npz to ``out_dir``, or
    nothing: a pose that does not close, converge or repeat is refused before any file is opened."""
    root = require_rowing(paths)
    r = compute(load_shipped(paths), Context(paths), root, log)
    out = out_path(out_dir, OUTPUTS[0])
    np.savez(out, **{f.name: getattr(r, f.name) for f in fields(r)})
    return {OUTPUTS[0]: out}
