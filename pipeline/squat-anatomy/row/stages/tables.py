"""Stage tables: the stroke's kinetics, activation and readout (row/model/kinetics.py, activation.py, readouts.py)
from the committed caches, and the figures the evidence table reads, into tables.json. Everything in it is modelled:
the pose is the coaching sequence shaped from measured curves (Engstrom et al. 2023, 22 spm group mean, n = 11),
with elite ends (Rios 2024); the force and the activation are estimates, never EMG. The quasi-static moments the
activation reads go to the log only (errata row 41).

Reads stroke.npz, armik.npz and motion.npz, the shipped squat and the squat's fixed inputs; it needs the STLs (the
squat's arm and kinetics read them). Under a minute.
"""
import numpy as np

from row import targets
from row.model import activation, armrow, engstrom, erg, kinetics, readouts, stroke
from row.model import motion as motion_model
from row.model.squatdata import load_shipped
from row.stages._io import cache, out_path, write_json
from squat.context import Context
from squat.model.activation import NOLEN

OUTPUTS = ('tables.json',)
SHAPE = 'sin^a(pi s^b)'


def load(paths, in_dir, name):
    with np.load(cache(paths, in_dir, name)) as f:
        return {k: f[k] for k in f.files}


def timing(zs):
    """The drive line, the rates and the events from the stroke cache, as the manifest's meta.stroke writes them."""
    a, b = (float(x) for x in zs['line'])
    measured = zs['measured']
    rates = [dict(spm=int(spm), drive=float(drive), recovery=float(rec), at=dict(finish=float(at)), ratio=float(ratio),
                  basis=stroke.basis(spm, measured)) for spm, drive, rec, at, ratio in zs['rates']]
    line = dict(model='drive = a + b * spm', a=a, b=b, ref='engstrom2023',
                measured=[dict(spm=float(spm), drive=float(drive), recovery=float(rec), n=int(n))
                          for spm, drive, rec, n in measured])
    events = [[stroke.EVENTS[int(i)], float(zs['events'][int(i)])] for i in zs['order']]
    return line, rates, events


def knee_centre_x(zs, epi):
    """The knee centre's fore-aft place (m) at the 49 samples: the femoral epicondyle centre (``epi``, femur-local,
    stroke.Setup.epi: the point the kinetics take as the knee) on the stroke cache's frames."""
    F = zs['frames'][:, stroke.FRAMES.index('femur_r')]
    return F[:, 0, :3] @ epi + F[:, 0, 3]


def crossings(ro, knee_x):
    """Where the handle passes over the knee, in the drive and then in the recovery, as Gate 1 reads the clearance
    ("above the knees at both crossings"): for each, its place in samples (2 dp) and the knee clearance there (mm, 1
    dp). The handle's centre x (the readout's, as written) less the knee centre's (``knee_x``, 49) changes sign
    between two neighbouring samples where the handle passes over the knee: from ahead of it to behind it in the
    drive (samples 0 to 19), and back in the recovery (19 to 48). The place is where that difference, linear between
    the two samples, is zero; the clearance there is the two samples' kneeClear, linear to the same place. A phase
    with no crossing or more than one, or without a leg bone under the handle at both of its crossing's samples, is
    refused."""
    d = np.array([r['handle'][0] for r in ro], float) - knee_x
    out = []
    for phase, lo, hi in (('drive', 0, stroke.DRIVE), ('recovery', stroke.DRIVE, stroke.NS - 1)):
        ks = [k for k in range(lo, hi) if (d[k] > 0) != (d[k + 1] > 0)]
        if len(ks) != 1:
            raise kinetics.KineticsError(f'the handle passes over the knee {len(ks)} times in the {phase}, not once')
        k = ks[0]
        c0, c1 = ro[k]['kneeClear'], ro[k + 1]['kneeClear']
        if c0 is None or c1 is None:
            raise kinetics.KineticsError(f'no leg bone under the handle where it passes over the knee in the {phase} '
                                         f'(samples {k} and {k + 1})')
        f = float(d[k] / (d[k] - d[k + 1]))
        out.append((round(k + f, 2), round(c0 + f * (c1 - c0), 1)))
    return out


def figures(ro, zs, line, events, exit_y, knee_x):
    """The model's figure for each Gate 1 target id (targets.TARGETS), and the also-reported figures: from the
    readout as written where it has them, so they are the manifest's own numbers, and from the stroke cache's timing
    line and rates. kneeClearance is the lesser clearance where the handle passes over the knee (crossings(), on
    ``knee_x``, the knee centre's x at the 49 samples); beside it are reported both crossings and the least clearance
    over every sample with a leg bone under the handle (the reading spec-759 §7 V1 predicted), with the handle's x
    less the knee centre's there (m, + ahead)."""
    col = lambda key: np.array([r[key] for r in ro[:-1]], float)
    D = stroke.DRIVE
    trunk, hip, elbow, knee = col('trunk'), col('hip'), col('elbow'), col('knee')
    (drive_at, drive_mm), (recovery_at, recovery_mm) = crossings(ro, knee_x)
    least = min((r['kneeClear'], k) for k, r in enumerate(ro[:-1]) if r['kneeClear'] is not None)
    a, b = line['a'], line['b']
    # the measured rows are engstrom.RATE_TRIALS' in order, each target named by its trial's nominal rate
    catch = {'catchPosition' + trial.split()[1].split('.')[0]: 100 * (1 - (a + b * spm) * spm / 60)
             for trial, spm in zip(engstrom.RATE_TRIALS, zs['measured'][:, 0])}
    rate = {int(r[0]): r for r in zs['rates']}
    out = dict(
        trunkCatch=trunk[0], trunkCatchFit=round(ro[0]['trunkLine'] - float(zs['targets'][0, 4]), 2),
        trunkFinishCoaching=trunk[D], trunkFinishCeiling=trunk[D], trunkFinish=trunk[D],
        shinCatch=ro[0]['shin'], kneeCatch=knee[0], kneeFinish=knee[D], hipRange=round(np.ptp(hip), 2),
        elbowCatch=elbow[0], elbowFinish=elbow[D], elbowRange=round(np.ptp(elbow), 2),
        handleHeight=round(100 * (ro[0]['handle'][1] - exit_y), 2), kneeClearance=min(drive_mm, recovery_mm),
        drive20=float(rate[20][1]), recovery20=float(rate[20][2]), ratio20=float(rate[20][4]),
        drive32=float(rate[32][1]), recovery32=float(rate[32][2]), ratio32=float(rate[32][4]),
        strokeLength=round(np.ptp([r['handle'][0] for r in ro[:-1]]), 4),
        sequence=[name for name, _ in events], **catch)
    reported = dict(kneeClearanceDrive=dict(mm=drive_mm, sample=drive_at),
                    kneeClearanceRecovery=dict(mm=recovery_mm, sample=recovery_at),
                    kneeClearanceLeast=dict(mm=least[0], sample=least[1],
                                            fromKnee=round(float(ro[least[1]]['handle'][0] - knee_x[least[1]]), 4)),
                    shinLargest=max(col('shin')),
                    crestTravel=round(np.ptp(col('crest')), 4), shoulderRange=round(np.ptp(col('shoulder')), 2),
                    shoulderRangeMeasured=round(float(zs['shoulder_range']), 2))
    return {k: (float(v) if isinstance(v, (float, np.floating)) else v) for k, v in out.items()}, reported


def grade(figs):
    """One line per Gate 1 target: its figure against its band."""
    lines = []
    for t in targets.TARGETS:
        low, high = targets.band(t)
        x = figs[t['id']]
        if isinstance(x, list) or (low is None and high is None):
            lines.append(f'{t["id"]}: {x} (reported, not graded)')
            continue
        ok = (low is None or x >= low) and (high is None or x <= high)
        lines.append(f'{t["id"]}: {x:g} {t["unit"]} against {low} to {high}: {"inside" if ok else "OUTSIDE"}')
    return lines


def compute(sh, ctx, zs, za, zm, log=print):
    value = dict(zip(erg.ERG, zs['erg']))
    table = erg.check(erg.erg(value['ankle_y'], value['handle_y']))
    chain = erg.check(dict(erg.CHAIN))
    exit_xy = (chain['chain_exit_x']['value'], chain['chain_exit_y']['value'])
    setup = stroke.setup(sh, ctx, table, zs['girdle'])
    names = [m['name'] for m in sh.meta['muscles']]
    tendons = {i for i, m in enumerate(sh.meta['muscles']) if m['act'] is None}
    handle_y = value['handle_y']
    seat = zm['frames'][:, motion_model.FRAMES.index('seat'), :2]

    m, fit = kinetics.cycle(zs['frames'], stroke.FRAMES, za['C'], ctx.skin.gk, za['handle_x'], handle_y, seat, ctx,
                            sh.static)
    log('handle force: b %.6f puts the peak at s = %.3f; a %.6f makes the mean over the drive time %.4f of the peak '
        '(%.1f N); its mean over travel %.4f, against %.4f the same column\'s power, rate and drive length give' % (
            fit['b'], kinetics.PEAK_AT, fit['a'], fit['timeMean'], kinetics.F_PEAK, fit['travelMean'],
            fit['expectedTravelMean']))
    ahead = za['handle_x'][:stroke.DRIVE + 1] - za['handle_x'][0]
    log('handle force: largest %.1f N at sample %d (s = %.4f); the handle sits ahead of its catch place (s held at '
        '0) at samples %s; the seat force (quasi-static) clamps at 0 at samples %s' % (
            m['F'].max(), int(np.argmax(m['F'])), fit['s'][int(np.argmax(m['F']))],
            ', '.join('%d (%.2f mm)' % (k, 1e3 * ahead[k]) for k in np.flatnonzero(ahead > 0)) or 'none',
            np.flatnonzero(m['clamped'][:-1]).tolist() or 'none'))
    for key in kinetics.MOMENTS:
        x = m[key][:-1]
        log('%s, quasi-static, inertia left out: %+.1f to %+.1f N·m (samples %d and %d)' % (
            key, x.min(), x.max(), int(np.argmin(x)), int(np.argmax(x))))
    info = dict(zip(armrow.INFO, za['info'].T))
    dem = kinetics.demands(m, zs['q'][:, 9], info['elbow'])
    log('demands K (the knee\'s extension speed) and E (the elbow\'s flexion speed) peak at samples %d and %d' % (
        int(np.argmax(dem['K'][:-1])), int(np.argmax(dem['E'][:-1]))))
    factors = activation.mode_factors(zm['mlen'], zm['mlen_ids'], names)
    rho = activation.toward_flywheel(seat[:, 0])
    act = activation.activation(dem, zs['q'][:, 9], factors, rho, names, tendons)
    still = sum(int((np.roll(f[:-1], -1) == f[:-1]).all()) for f in factors.values())
    log('contraction modes from %d tracked lengths (%d of them never change mode); the seat moves toward the flywheel '
        'at %d of 48 samples' % (len(factors), still, int((rho[:-1] == 1).sum())))
    legs ={g: sh.bone(g)[0] for g in readouts.LEG_BONES}
    ro = readouts.cycle(zs['frames'], stroke.FRAMES, zs['q'], setup, info, za['handle_x'], handle_y, seat[:, 0],
                        exit_xy, legs, value['handle_r'], m['F'] / kinetics.F_PEAK)
    line, rates, events = timing(zs)
    figs, reported = figures(ro, zs, line, events, exit_xy[1], knee_centre_x(zs, setup.epi))
    for ln in grade(figs):
        log(ln)
    drive, recovery, least = (reported[k] for k in ('kneeClearanceDrive', 'kneeClearanceRecovery',
                                                    'kneeClearanceLeast'))
    log('knee clearance where the handle passes over the knee: %.1f mm in the drive (sample %.2f), %.1f mm in the '
        'recovery (sample %.2f); least over the stroke %.1f mm at sample %d, the handle %+.4f m from the knee centre; '
        'also reported: %s' % (drive['mm'], drive['sample'], recovery['mm'], recovery['sample'], least['mm'],
                               least['sample'], least['fromKnee'],
                               ', '.join(f'{k} {v}' for k, v in reported.items() if not k.startswith('kneeClearance'))))
    lengths = {str(int(i)): [round(float(x), 1) for x in row] for row, i in zip(zm['mlen'], zm['mlen_ids'])
               if names[int(i)] not in NOLEN}
    force = dict(form=SHAPE, a=fit['a'], b=fit['b'], peakAt=kinetics.PEAK_AT, meanOverPeak=kinetics.MEAN_OVER_PEAK,
                 over='drive time', peakN=kinetics.F_PEAK, timeMean=fit['timeMean'], travelMean=fit['travelMean'],
                 expectedTravelMean=fit['expectedTravelMean'], refs=dict(kinetics.FORCE_REFS))
    return dict(readout=ro, act={str(i): None if a is None else activation.quantise(a) for i, a in act.items()},
                len=lengths, events=events, rates=rates, timing=line, force=force, figures=figs, reported=reported)


def run(paths, in_dir, out_dir, log=print, workers=1):
    """Reads stroke.npz, armik.npz and motion.npz from ``in_dir`` and runs in one process. Writes tables.json to
    ``out_dir``."""
    kinetics.check_sources()
    zs, za, zm = (load(paths, in_dir, name) for name in ('stroke.npz', 'armik.npz', 'motion.npz'))
    tables = compute(load_shipped(paths), Context(paths), zs, za, zm, log)
    return {OUTPUTS[0]: write_json(out_path(out_dir, OUTPUTS[0]), tables)}
