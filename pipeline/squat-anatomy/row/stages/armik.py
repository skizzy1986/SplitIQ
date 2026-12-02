"""Stage armik: the arm and hand on the erg handle at the stroke's 49 samples (row/model/armrow.py), written as
armik.npz.

Reads stroke.npz, the shipped squat, the squat's arm (which reads six BodyParts3D STLs: scripts/fetch_stl.sh) and
the squat's own arm solution, where the cold starts begin. CI has the STLs but does not run this: it took 68
minutes here (the grip stage 18, then the chain carried along the drive and round two laps), and its result may
differ in the last bits between CPUs; CI reads the committed cache.

A solve that does not converge writes nothing but out/row/armik-partial.npz (every sample solved so far, with its
terms) and is refused in one line.
"""
from dataclasses import dataclass, fields

import numpy as np

from row import paths as rowpaths
from row.model import armrow, erg, stroke
from row.model.squatdata import load_shipped
from row.stages._io import cache, out_path
from squat.context import Context
from squat.stages._io import cache as squat_cache

OUTPUTS = ('armik.npz',)
PARTIAL = 'armik-partial.npz'


@dataclass(frozen=True, eq=False)
class Result:
    # field order is the np.savez keyword order, which is the zip member order
    x: np.ndarray           # (49, 21) arm and hand angles (rad): shoulder rotation vector, elbow, pronation, wrist
    #                         flexion and deviation, then the frozen fingers and thumb
    handle_x: np.ndarray    # (49,) the handle axis's x (m); its height is the erg table's
    grip: np.ndarray        # (14,) the fingers and thumb, solved once at the catch
    girdle: np.ndarray      # (49,) shoulder-girdle retraction (deg), the stroke's schedule
    terms: np.ndarray       # (49, 9) the cost's terms: armrow.TERMS
    nfev: np.ndarray        # (49,) evaluations of the last solve of each sample
    status: np.ndarray      # (49,) its optimiser status: 0 is stopped on a tolerance, 2 a line-search failure its
                            # restart reproduced with every level met (errata row 27)
    info: np.ndarray        # (49, 11) the angles the terms are read from: armrow.INFO
    nit: np.ndarray         # (49,) iterations
    front: np.ndarray       # (49,) the trunk's front at handle height (m): the handle's bound is this plus its
    #                         radius plus 5 mm
    C: np.ndarray           # (49, 21, 4, 4) the arm's group transforms in thorax rest space, in core.skin's group
    #                         order (thorax, clavicle, scapula, humerus, ulna, radius, hand, 14 phalanx groups)
    steps: np.ndarray       # (49,) the steps each sample was carried in from the one before (0 at the catch)
    elbow_band: np.ndarray  # (49,) where the elbow term was flat inside one SD (errata row 17: armrow.carry)
    grip_runs: np.ndarray   # (5, 6) the grip stage's cold starts: status, evaluations, iterations, cost,
    #                         penetration, snug
    grip_start: np.ndarray  # () the start taken (1 to 5), by errata row 15's rule (armrow.solve)
    grip_x: np.ndarray      # (22,) its solution: 21 angles and the handle's x at the catch
    lap_change: np.ndarray  # (laps,) how far the finish came back from where each lap started (rad)


def frames_at(z, k):
    """Sample k of the cached stroke as a pose: frame name -> 4x4."""
    return {n: z['frames'][k, j] for j, n in enumerate(stroke.FRAMES)}


def setup(sh, ctx, z):
    """The solve's inputs from the cached stroke ``z`` (a mapping of stroke.npz's arrays)."""
    value = dict(zip(erg.ERG, z['erg']))
    gp0 = np.load(ctx.paths.require('v3/girdle_p.npy', 'fixed'))
    tr = armrow.trunk(sh)
    F = [frames_at(z, k) for k in range(stroke.NS)]
    bend = np.radians(value['handle_bend'])
    end = value['handle_len'] / 2 / np.cos(bend)            # the grip's end, along its half of the handle
    return armrow.Stroke(
        arms=[armrow.arm_at(ctx.arm, ctx.girdle, gp0, r, value['handle_r']) for r in z['girdle']],
        thorax=np.array([f['thorax'] for f in F]), hip_x=np.array([f['femur_r'][0, 3] for f in F]),
        front=np.array([armrow.body_front(armrow.trunk_points(tr, f), value['handle_y'], bend) for f in F]),
        elbow=z['targets'][:, stroke.TARGETS.index('elbow')], elbow_sd=z['elbow_sd'],
        girdle=np.asarray(z['girdle'], float), base=ctx.arm, girdle_model=ctx.girdle, gp0=gp0,
        handle_y=float(value['handle_y']), handle_r=float(value['handle_r']), bend=float(bend),
        edge_target=float(end - value['grip_tissue']), edge_max=float(end))


def transforms(st, groups, x):
    """(49, 21, 4, 4): each sample's arm transforms, a group the arm does not move being the identity."""
    out = []
    for arm, xk in zip(st.arms, x):
        C = arm.transforms(xk)
        out.append([C.get(g, np.eye(4)) for g in groups])
    return np.array(out)


def compute(sh, ctx, z, log=print):
    st = setup(sh, ctx, z)
    log('trunk front at handle height %.3f m: %.3f m at the catch, %.3f m at the finish; hip centre %.3f and %.3f m' % (
        st.handle_y, st.front[0], st.front[stroke.DRIVE], st.hip_x[0], st.hip_x[stroke.DRIVE]))
    x_squat = np.load(squat_cache(ctx, ctx.paths.v3, 'armik4_x.npy'))
    r = armrow.solve(st, x_squat, stroke.DRIVE, log)
    info = dict(zip(armrow.INFO, r['info'].T))
    clear = armrow.clearance(r['handle_x'], st.handle_r, st.front) * 1e3
    log('elbow %.1f° at the catch (target %.1f) and %.1f° at the finish (target %.1f); handle x %.3f to %.3f m; '
        'clearance to the trunk %.0f to %.0f mm; largest penetration term %.4f' % (
            info['elbow'][0], st.elbow[0], info['elbow'][stroke.DRIVE], st.elbow[stroke.DRIVE], r['handle_x'].min(),
            r['handle_x'].max(), clear.min(), clear.max(), r['terms'][:, 0].max()))
    log('overhand: forearm %.1f° at the catch and %.1f° at the finish (pronation +; range %.1f to %.1f); the thumb at '
        'most %+.1f mm above the axis; the ulnar edge %.4f to %.4f m along the grip (target %.4f, end %.4f)' % (
            info['forearm'][0], info['forearm'][stroke.DRIVE], *armrow.FOREARM, 1e3 * info['thumb'].max(),
            info['edge'].min(), info['edge'].max(), st.edge_target, st.edge_max))
    log('samples whose last solve ended on a line-search failure reproduced by its restart (status 2, errata row 27): '
        '%s' % (np.flatnonzero(r['status'][:-1] == armrow.ABNORMAL).tolist() or 'none'))
    return Result(x=r['x'], handle_x=r['handle_x'], grip=r['fingers'], girdle=np.asarray(z['girdle'], float),
                  terms=r['terms'], nfev=r['nfev'], status=r['status'], info=r['info'], nit=r['nit'], front=st.front,
                  C=transforms(st, ctx.skin.gk, r['x']), steps=r['steps'], elbow_band=r['band'], grip_runs=r['grip_runs'],
                  grip_start=np.array(r['grip_start']), grip_x=r['grip_x'], lap_change=r['lap_change'])


def run(paths, in_dir, out_dir, log=print, workers=1):
    """Reads stroke.npz from ``in_dir`` and runs in one process. Writes armik.npz to ``out_dir``, or nothing but
    the partial solution under out/row/ when a solve is refused."""
    with np.load(cache(paths, in_dir, 'stroke.npz')) as f:
        z = {k: f[k] for k in f.files}
    try:
        r = compute(load_shipped(paths), Context(paths), z, log)
    except armrow.IkNotConverged as e:
        partial = getattr(e, 'partial', None)
        if partial is not None:
            np.savez(out_path(rowpaths.out(paths), PARTIAL), **partial)
        raise
    out = out_path(out_dir, OUTPUTS[0])
    np.savez(out, **{f.name: getattr(r, f.name) for f in fields(r)})
    return {OUTPUTS[0]: out}
