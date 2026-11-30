"""The gate on the muscle-path model (#759): regenerate the shipped squat's 54 curves at its own 41 poses and
judge them against what /squat ships. python -m row gate; CI runs it from the committed pathmodel.json.

Nothing here fits, draws a random number or reads a model file: the result is a function of the committed bytes.
Six metrics with the limits of #754's Q2, on all 41 samples and with no exclusions, so a wrap switch has to fall
between the same two samples as in the shipped data. Two more checks say so directly: every shipped switch is
regenerated between its own two samples, and no switch flips when a cylinder's centre is moved 0.10 mm along its
own x or y (the margin check: no point may then move 1 mm; it does not vary the radii).
"""
import collections

import numpy as np

from core import wrap
from row.model import curveskin as cs
from row.model import orient, pathmodel
from row.thresholds import GATE, JUMP_MM, SWITCH_JUMP_MM, SWITCH_MARGIN_MM
from squat.cli import GOLDEN_RAW_SHA256

LABEL = dict(point_rms='point RMS (mm)', point_max='point max (mm)', vertex_p99='vertex p99 (mm)',
             vertex_max='vertex max (mm)', length='length max rel err (%)', sig='sig max err')
SETS = dict(all=np.arange(41), odd=np.arange(1, 41, 2), even=np.arange(0, 41, 2))


def _frames(model, sh):
    sq = pathmodel.squat(sh)
    return [pathmodel.frames_for(model, pathmodel.pose(sq.T, i)) for i in range(sh.ns)]


def generate(model, sh):
    """The model's curves at the squat's 41 poses with the squat's own rule on every curve (no hold), before the
    balance ramp: per curve the points (41, n, 3) and the path's shape class at each sample."""
    frames = _frames(model, sh)
    P, shapes = [], []
    for ci in range(len(model.curves)):
        got = [pathmodel.points(model, ci, G) for G in frames]
        P.append(np.array([p for p, _ in got]))
        shapes.append([wrap.shape(state) for _, state in got])
    return P, shapes


def regenerate(model, sh, generated=None):
    """The squat as the model gives it, the balance ramp re-applied: (P3, Q3, sig), per curve (41, n, 3) and
    (41, n, 4), and (54, 41). Orientations and sig by row/model/orient.py."""
    P, shapes = generate(model, sh) if generated is None else generated
    frames = _frames(model, sh)
    refs = orient.refs(model, sh)
    P3, Q3, sig = [], [], []
    for ci, c in enumerate(model.curves):
        Q = orient.continuous(np.array([orient.orient(model, refs, ci, P[ci][i], frames[i], shapes[ci][i])
                                        for i in range(sh.ns)]))
        P3.append(pathmodel.ramp(sh, ci, P[ci]))
        Q3.append(pathmodel.ramp_quat(sh, ci, Q))
        sig.append(orient.sig(c.Lb, pathmodel.length(P[ci])))
    return P3, Q3, np.array(sig)


def _muscle_lengths(sh, P3):
    """Per muscle, the binding-weighted mean of its curves' lengths at each sample (stage lengths3's rule)."""
    L = np.array([pathmodel.length(P) for P in P3])
    weight = collections.defaultdict(collections.Counter)
    cm = cs.cm_arrays(sh)
    for m, c1, c2, w in zip(cm['mid'], cm['c1'], cm['c2'], cm['w'] / 255.):
        weight[int(m)][int(c1)] += w
        weight[int(m)][int(c2)] += 1 - w
    return {m: sum(v * L[c] for c, v in cnt.items()) / sum(cnt.values()) for m, cnt in weight.items()}


def errors(sh, regen):
    """Everything the six metrics are read from, per sample: the point errors per curve (41, n) in mm; the
    re-skinned vertex errors (41, 21394) in mm, through the runtime port; each muscle's length error (41,) in %,
    against mlen3; and the sig errors (54, 41)."""
    P3, Q3, sig = regen
    point = [np.linalg.norm(P3[ci] - sh.curve(ci)[0], axis=-1) * 1e3 for ci in range(len(P3))]
    cm, lq = cs.cm_arrays(sh), sh.meta['LQ']
    vertex = np.array([np.linalg.norm(
        cs.skin_curve_set([(P3[ci][i], Q3[ci][i], float(sig[ci][i])) for ci in range(len(P3))], sh.cv, cm, lq)
        - cs.skin_curve_set(cs.curves_at(sh, i, i, 0.0), sh.cv, cm, lq), axis=1) * 1e3 for i in range(sh.ns)])
    L = _muscle_lengths(sh, P3)
    length = {m: np.abs((100 * L[m] / L[m][0]) / np.asarray(sh.mlen[m], float) - 1) * 100 for m in sorted(sh.mlen)}
    return dict(point=point, vertex=vertex, length=length, sig=np.abs(sig - sh.sig))


def metrics(sh, regen, samples, err=None):
    """The six values on ``samples``, each defined as the #754 spike's Q2."""
    err = errors(sh, regen) if err is None else err
    points = np.concatenate([e[samples].reshape(-1) for e in err['point']])
    vertex = err['vertex'][samples]
    return dict(point_rms=float(np.sqrt((points ** 2).mean())), point_max=float(points.max()),
                vertex_p99=float(np.percentile(vertex, 99)), vertex_max=float(vertex.max()),
                length=max(float(e[samples].max()) for e in err['length'].values()),
                sig=float(err['sig'][:, samples].max()))


def margin(model, sh, P=None, curves=None):
    """The margin check: every cylinder's centre moved SWITCH_MARGIN_MM along its own x, then its own y, each
    way. ``change`` is the largest distance any point of that cylinder's curve moves over the 41 samples against
    the model as it is (a flipped switch moves one 23 mm or more); ``error`` the largest point error against
    the shipped curve in any shifted case. Each with the curve, cylinder, direction and sample responsible.
    ``curves`` limits the check to those curves' cylinders (the gate checks them all)."""
    P = generate(model, sh)[0] if P is None else P
    sq, frames = pathmodel.squat(sh), _frames(model, sh)
    change, error = dict(value=0.0), dict(value=0.0)
    for ci, c in enumerate(model.curves):
        for wi, cyl in enumerate(c.cylinders if curves is None or ci in curves else ()):
            for axis in (0, 1):
                for way in (1, -1):
                    cyls = list(c.cylinders)
                    cyls[wi] = pathmodel.shifted(cyl, axis, way * SWITCH_MARGIN_MM)
                    moved = np.array([pathmodel.trace(c.knots, cyls, c.nseg, G)[0] for G in frames])
                    for worst, d in ((change, np.linalg.norm(moved - P[ci], axis=-1).max(1) * 1e3),
                                     (error, np.linalg.norm(moved - sq.P[ci], axis=-1).max(1) * 1e3)):
                        if d.max() > worst['value']:
                            worst.update(value=float(d.max()), curve=ci, cylinder=cyl.name,
                                         direction=('+' if way > 0 else '-') + 'xy'[axis], sample=int(np.argmax(d)))
    change.update(limit=SWITCH_JUMP_MM, **{'pass': change['value'] <= SWITCH_JUMP_MM})
    error.update(limit=GATE['point_max'], **{'pass': error['value'] < GATE['point_max']})
    return dict(shift_mm=SWITCH_MARGIN_MM, change=change, error=error)


def switch_table(model, sh, P=None):
    """Per curve that switches in the shipped squat, in the regenerated one or in the model's own record: the
    last sample before each jump and its size (mm, step departure), shipped and regenerated. ``ok`` when the
    regenerated curve jumps between the same samples as the shipped one, and the model's record says so too."""
    P = generate(model, sh)[0] if P is None else P
    sq = pathmodel.squat(sh)
    rows = []
    for ci, c in enumerate(model.curves):
        Js, Jg = pathmodel.departure(sq.P[ci]), pathmodel.departure(P[ci])
        shipped, regenerated = pathmodel.peaks(Js, JUMP_MM), pathmodel.peaks(Jg, JUMP_MM)
        recorded = None if c.switch is None else c.switch['after']
        if shipped or regenerated or recorded is not None:
            rows.append(dict(curve=ci, cylinder=c.cylinders[0].name if c.cylinders else None, shipped=shipped,
                             shipped_mm=[float(Js[s]) for s in shipped], regenerated=regenerated,
                             regenerated_mm=[float(Jg[s]) for s in regenerated], recorded=recorded,
                             ok=shipped == regenerated and _first(regenerated) == recorded))
    return rows


def _first(at):
    return at[0] if at else None


def run(model, sh):
    """The whole gate: the report python -m row gate prints and writes as gate.json. ``ok`` only if all six
    metrics pass on all 41 samples, the margin check passes, every switch is where the shipped data has it, and
    the model was fitted to this squat."""
    generated = generate(model, sh)
    regen = regenerate(model, sh, generated)
    err = errors(sh, regen)
    rep = dict(model=dict(sha256=pathmodel.sha256(model), squatRawSha256=model.data['squat']['rawSha256']),
               squat=dict(rawSha256=GOLDEN_RAW_SHA256), limits=dict(GATE))
    for name, samples in SETS.items():
        rep[name] = {k: dict(value=v, limit=GATE[k], **{'pass': v <= GATE[k]})
                     for k, v in metrics(sh, regen, samples, err).items()}
    rep['worst_length_muscle'] = sh.meta['muscles'][max(err['length'], key=lambda m: err['length'][m].max())]['name']
    rep['curves'] = [dict(curve=ci, rms_mm=float(np.sqrt((e ** 2).mean())), max_mm=float(e.max()),
                          worst_sample=int(np.argmax(e.max(1)))) for ci, e in enumerate(err['point'])]
    rep['margin'] = margin(model, sh, generated[0])
    rep['switches'] = switch_table(model, sh, generated[0])
    rep['ok'] = bool(all(row['pass'] for row in rep['all'].values()) and rep['margin']['change']['pass']
                     and rep['margin']['error']['pass'] and all(row['ok'] for row in rep['switches'])
                     and rep['model']['squatRawSha256'] == GOLDEN_RAW_SHA256)
    return rep


def lines(rep):
    """The report as the operator sees it."""
    out = []
    def verdict(row):
        return 'PASS' if row['pass'] else 'FAIL'
    for name, title in (('all', 'all 41 samples'), ('odd', 'odd samples'), ('even', 'even samples')):
        out.append(f'== {title}')
        out += ['  %-24s %8.4f   limit %-6g %s' % (LABEL[k], row['value'], row['limit'], verdict(row))
                for k, row in rep[name].items()]
    out.append(f'  worst length muscle: {rep["worst_length_muscle"]}')
    over = [c for c in rep['curves'] if c['rms_mm'] > GATE['point_rms'] or c['max_mm'] > GATE['point_max']]
    out.append('curves over %g mm RMS or %g mm max: %s' % (GATE['point_rms'], GATE['point_max'], '' if over else 'none'))
    out += ['  curve %2d  RMS %.3f mm  max %.2f mm at sample %d' % (
                c['curve'], c['rms_mm'], c['max_mm'], c['worst_sample']) for c in over]
    m = rep['margin']
    out.append('== margin: every cylinder moved %.2f mm along its own x and y, each way' % m['shift_mm'])
    for key, label, op in (('change', 'largest point change (mm)', '<='), ('error', 'largest point error (mm)', '<')):
        row = m[key]
        where = ' (curve %d, %s, %s, sample %d)' % (row['curve'], row['cylinder'], row['direction'], row['sample']) \
            if 'curve' in row else ''
        out.append('  %-26s %8.4f   limit %s %-4g %s%s' % (label, row['value'], op, row['limit'], verdict(row), where))
    out.append('== switches: curve, cylinder, shipped between samples (jump mm), regenerated between samples (jump mm)')

    def pairs(at, mm):
        return ', '.join('%d and %d (%.1f)' % (a, a + 1, j) for a, j in zip(at, mm)) or 'none'
    for s in rep['switches']:
        wrong = [what for what, bad in (('the shipped data', s['shipped'] != s['regenerated']),
                                        ("the model's record", _first(s['regenerated']) != s['recorded'])) if bad]
        out.append('  %2d %-20s shipped %s; regenerated %s%s' % (
            s['curve'], s['cylinder'], pairs(s['shipped'], s['shipped_mm']),
            pairs(s['regenerated'], s['regenerated_mm']), '  MISMATCH with ' + ' and '.join(wrong) if wrong else ''))
    if rep['model']['squatRawSha256'] != rep['squat']['rawSha256']:
        out.append('the model was fitted to another squat: raw sha256 %s…' % rep['model']['squatRawSha256'][:12])
    out.append('GATE: %s (model sha256 %s)' % ('PASS' if rep['ok'] else 'FAIL', rep['model']['sha256']))
    return out


def _where(at):
    return 'between samples ' + ', '.join('%d and %d' % (a, a + 1) for a in at) if at else 'nowhere'


def failures(rep):
    """What failed, each in a few words with the curve, cylinder, direction or sample responsible: the one line a
    refusal prints."""
    out = []
    worst = max(rep['curves'], key=lambda c: c['max_mm'])
    where = dict(point_max=' (curve %d at sample %d)' % (worst['curve'], worst['worst_sample']),
                 length=' (%s)' % rep['worst_length_muscle'])
    out += ['%s %.4f over %g%s' % (LABEL[k], row['value'], row['limit'], where.get(k, ''))
            for k, row in rep['all'].items() if not row['pass']]
    for key, what in (('change', 'moves a point %.2f mm'), ('error', 'leaves a point %.2f mm from the shipped curve')):
        row = rep['margin'][key]
        if not row['pass']:
            out.append('margin: cylinder %s (curve %d) moved %.2f mm along %s %s at sample %d (limit %g)' % (
                row['cylinder'], row['curve'], rep['margin']['shift_mm'], row['direction'], what % row['value'],
                row['sample'], row['limit']))
    out += ['curve %d switches %s, the shipped data %s' % (s['curve'], _where(s['regenerated']), _where(s['shipped']))
            for s in rep['switches'] if s['shipped'] != s['regenerated']]
    out += ['curve %d switches %s, the model\'s record says %s' % (
                s['curve'], _where(s['regenerated']), _where([] if s['recorded'] is None else [s['recorded']]))
            for s in rep['switches'] if _first(s['regenerated']) != s['recorded']]
    if rep['model']['squatRawSha256'] != rep['squat']['rawSha256']:
        out.append('the model was fitted to another squat')
    return out


class GateError(Exception):
    """The path model does not pass its gate (CLI exit 6). ``report`` is what run() returned."""

    def __init__(self, report):
        self.report = report
        super().__init__('the gate failed: ' + '; '.join(failures(report)))
