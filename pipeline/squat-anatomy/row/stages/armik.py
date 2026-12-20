"""Stage armik: the arm and hand on the erg handle at the stroke's 49 samples (row/model/armrow.py), written as
armik.npz.

Reads stroke.npz, the shipped squat, the squat's arm (which reads six BodyParts3D STLs: scripts/fetch_stl.sh) and
the squat's own arm solution, whose closed thumb says which way the row's thumb bends. CI has the STLs but does not
run this: it is about half an hour of solving in one process; CI reads the committed cache.

The solve runs with BLAS on one thread whatever the caller's setting (armrow.one_blas_thread), as the committed cache
was solved, and on the machine that wrote the cache a re-run is the cache byte for byte. On another arithmetic path
(another thread count; another CPU's BLAS kernels may do the same) SLSQP takes other steps. Measured once, on eight
threads with the limit off, the stroke was the same one as far as the rule resolves it: 43 of the 48 samples ended
within 0.05 degrees and 0.1 mm of the cache's, and five on another pose of the same cost (within 2.2e-5, under the
rule against the cache's neighbours). At sample 8 that pose is 0.32 degrees away, in the wrist's bend and the hand's
slip round the handle. At samples 13, 14, 27 and 32, where the elbow is bent 13 to 35 degrees, it is 0.06, 0.14, 0.07
and 0.05 degrees away, in the forearm's turn against the upper arm's turn about its own length
(docs/SIMPLIFICATIONS.md, row 16). Both solves report 8 as a twin and one of them 13. Neither reports 14, 27 or 32: a
twin is recorded only where a start carried from a neighbour ends on the other pose and the tie rule takes it.
tests/row/test_row_stages.py holds a re-run to the bytes, or to the committed stroke: at each sample the same pose
(within 0.05 degrees and 0.1 mm), or one that stands at the same cost no further than 1 degree and 1 mm from it, or
than 2.2 degrees and 1.2 mm where the committed stroke itself reports a twin. A twin that only the re-run reports
earns it nothing.

While it runs, the state so far is kept in out/row/armik-partial.npz after every step of the solve's order. A solve
that is refused leaves that file, writes nothing else and is refused in one line; a solve that ends well removes it.
A solved stroke is refused too if the forearm's turn, the hand's slip round the handle or the upper arm's turn about
its own length moves more than STEP_CEILING between two neighbouring samples.
"""
from dataclasses import dataclass, fields

import numpy as np

from row import paths as rowpaths
from row.model import armrow, elbowaxis, erg, ertelgraphs, rowarm, stroke
from row.model.squatdata import load_shipped
from row.stages._io import cache, out_path
from squat.context import Context
from squat.stages._io import cache as squat_cache

OUTPUTS = ('armik.npz',)
PARTIAL = 'armik-partial.npz'
STEP_CEILING = 15.0                 # deg: the most each of CEILED may move between two neighbouring samples
# armrow.steps' names. The shoulder's axial reading is reported beside them and not held: it is one angle of three in
# a sequence and jumps near the sequence's pole while the bone turns little (armrow.true_turn).
CEILED = dict(forearm='the forearm\'s turn', slip='the hand\'s slip round the handle',
              turn='the upper arm\'s turn about its own length')


@dataclass(frozen=True, eq=False)
class Result:
    # field order is the np.savez keyword order, which is the zip member order
    x: np.ndarray           # (49, 21) arm and hand angles (rad): shoulder rotation vector, elbow, the forearm's turn,
    #                         wrist flexion and deviation, then the fingers' and thumb's 14 hinges
    handle_x: np.ndarray    # (49,) the handle axis's x (m); its height is handle_y
    grip: np.ndarray        # (14,) the fingers' and thumb's hinges in the catch grip
    girdle: np.ndarray      # (49,) shoulder-girdle retraction (deg), the stroke's schedule
    terms: np.ndarray       # (49, 14) the cost's terms: armrow.TERMS
    nfev: np.ndarray        # (49,) evaluations of the last solve of each sample
    status: np.ndarray      # (49,) its optimiser status: 0 is stopped on a tolerance, 8 a line search that gave up
    #                         and that a second run reproduced (armrow.hold)
    info: np.ndarray        # (49, 15) the readings the terms and the constraints are made from: armrow.INFO
    nit: np.ndarray         # (49,) iterations
    front: np.ndarray       # (49,) the trunk's front where the handle's line meets it (m): the handle's bound is
    #                         this plus its radius plus 5 mm
    C: np.ndarray           # (49, 21, 4, 4) the arm's group transforms in thorax rest space, in core.skin's group
    #                         order (thorax, clavicle, scapula, humerus, ulna, radius, hand, 14 phalanx groups)
    grip_x: np.ndarray      # (24,) the catch grip's own pose (row/model/catchgrip.py): 23 angles and the handle's x
    thumb_base: np.ndarray  # (49, 2) the thumb base joint's two turns (rad): palmar, radial
    thumb_mc: np.ndarray    # (49, 3) the thumb's first bone against the index finger's (deg): total, radial, palmar
    handle_y: np.ndarray    # (49,) the handle axis's height (m): the erg's line at handle_x
    slip: np.ndarray        # (49,) how far the hand has turned round the handle from the catch grip (deg)
    mc1: np.ndarray         # (49, 4, 4) the thumb's first metacarpal in thorax rest space: the hand's transform,
    #                         turned at the base joint
    room: np.ndarray        # (49, 39) how far inside each level and limit the sample is: armrow.HOLD
    margin: np.ndarray      # (49, 14) how far inside its limits each finger and thumb joint is (deg): rowarm.JOINTS
    opening: np.ndarray     # (49, 16) each grip joint's opening from the catch grip (deg): the 14 joints' flexion,
    #                         then the two base turns
    forearm_target: np.ndarray  # (49,) the forearm turn each sample was last solved against (deg)
    starts: np.ndarray      # (49, 3) the three starts' objectives: the pose held, carried from the sample before,
    #                         from the sample after (inf: that start did not stand)
    rounds: np.ndarray      # (rounds, 3) the stroke's one objective after each round: all, the samples' own, the
    #                         pairs'
    grip_turn: np.ndarray   # () the hand's turn round the handle at the catch grip's own solve (rad): slip's zero
    line: np.ndarray        # (2, 2) the handle line's ends: (x, y) at the catch, (x, y) at the finish
    elbow_past: np.ndarray  # (49,) how far each elbow is on its flexing side of straight (deg): armrow.straightest
    twin: np.ndarray        # (49,) where two poses cost the same and the tie rule chose (armrow.three_starts), how
    #                         far apart they were (deg); 0 at every other sample


def frames_at(z, k):
    """Sample k of the cached stroke as a pose: frame name -> 4x4."""
    return {n: z['frames'][k, j] for j, n in enumerate(stroke.FRAMES)}


def setup(sh, ctx, z, x_squat):
    """The solve's inputs from the cached stroke ``z`` (a mapping of stroke.npz's arrays) and the squat's own arm
    solution."""
    value = dict(zip(erg.ERG, z['erg']))
    gp0 = np.load(ctx.paths.require('v3/girdle_p.npy', 'fixed'))
    tr = armrow.trunk(sh)
    F = [frames_at(z, k) for k in range(stroke.NS)]
    P = [armrow.trunk_points(tr, f) for f in F]
    bend, r = np.radians(value['handle_bend']), float(value['handle_r'])
    end = value['handle_len'] / 2 / np.cos(bend)            # the grip's end, along its half of the handle
    elbow = z['targets'][:, stroke.TARGETS.index('elbow')]
    steer, progress = armrow.steering(elbow[:-1], stroke.DRIVE)
    top = value['handle_y'] + erg.v(erg.HANDLE_LINE, 'handle_rise')
    line = erg.line_ends(value['handle_y'], progress[0],
                         armrow.lower_bound(armrow.body_front(P[stroke.DRIVE], top, bend), r))
    arms = [armrow.arm_at(ctx.arm, ctx.girdle, gp0, g, r, elb=elbowaxis.ROW_ELB) for g in z['girdle']]
    hand = rowarm.hand(arms[0], elbowaxis.ROW_ELB, x_squat)
    return armrow.Stroke(
        arms=[rowarm.seated(a, hand) for a in arms], thorax=np.array([f['thorax'] for f in F]),
        hip_x=np.array([f['femur_r'][0, 3] for f in F]),
        front=np.array([armrow.front_on_line(p, line, bend, r) for p in P]), elbow=np.asarray(elbow, float),
        steer=np.vstack([steer, steer[:1]]), progress=np.r_[progress, progress[0]], finish=stroke.DRIVE, base=ctx.arm,
        line=line, handle_y=float(value['handle_y']), handle_r=r, bend=float(bend),
        edge_target=float(end - value['grip_tissue']), edge_max=float(end))


def transforms(st, groups, x):
    """(n, len(groups), 4, 4): each sample's arm transforms, a group the arm does not move being the identity."""
    out = []
    for arm, xk in zip(st.arms, x):
        C = arm.transforms(xk)
        out.append([C.get(g, np.eye(4)) for g in groups])
    return np.array(out)


def figures(st, v, grip_turn):
    """What the report says of a solved stroke of poses v (n, 24), the closing copy left out: name -> value, with
    ``steps`` (name -> (n,), armrow.steps), ``z`` (name -> the drive's scores, ertelgraphs.drive_scores) and
    ``drive`` (its samples)."""
    n = len(v)
    info = [armrow.terms(v[k][:23], v[k][23], armrow.problem(st, k))[1] for k in range(n)]
    read = {q: np.array([i[q] for i in info]) for q in armrow.INFO}
    hx = v[:, 23]
    steps = armrow.steps(st, v)
    drive, z = ertelgraphs.drive_scores(hx, dict(bend=read['wrist_flex'], tilt=read['wrist_dev'], out=read['out'],
                                                 ante=read['ante']))

    def inside(q, lim):
        m = np.minimum(read[q] - lim[0], lim[1] - read[q])
        return float(m.min()), int(m.argmin())
    return dict(
        strokeLength=float(hx.max() - hx.min()), elbowCatch=float(read['elbow'][0]),
        elbowFinish=float(read['elbow'][st.finish]), elbowRange=float(read['elbow'].max() - read['elbow'].min()),
        margins=dict(forearm=inside('forearm', armrow.FOREARM), tilt=inside('wrist_dev', armrow.WRIST_TILT),
                     bend=inside('wrist_flex', armrow.WRIST_BEND),
                     **{q: inside(q, armrow.LIMITS[q]) for q in ('axial', 'elev', 'plane', 'elbow')}),
        steps=steps, largest={q: (float(np.abs(s).max()), int(np.abs(s).argmax())) for q, s in steps.items()},
        drive=drive, z=z, worst={q: (float(s[np.abs(s).argmax()]), int(drive[int(np.abs(s).argmax())]))
                                 for q, s in z.items()},
        slip=np.array([armrow.slip(t, grip_turn) for t in read['turn']]), read=read)


def report(st, r, log):
    """The solved stroke's report (the order's last step), one line a subject."""
    v, fin = r['v'][:-1], st.finish
    f = figures(st, v, float(r['grip_turn']))
    read, hx = f['read'], v[:, 23]
    clear = armrow.clearance(hx, st.handle_r, st.front[:-1]) * 1e3
    log('elbow %.2f° at the catch (target %.1f) and %.2f° at the finish (target %.1f), range %.2f; handle x %.4f to '
        '%.4f m, stroke length %.4f m; clearance to the trunk %.1f to %.0f mm; largest penetration term %.4f' % (
            f['elbowCatch'], st.elbow[0], f['elbowFinish'], st.elbow[fin], f['elbowRange'], hx.min(), hx.max(),
            f['strokeLength'], clear.min(), clear.max(), r['terms'][:, armrow.TERMS.index('pen')].max()))
    log('least margins (deg, at sample): ' + ', '.join('%s %.2f at %d' % (q, *m) for q, m in f['margins'].items())
        + '; least room %.3g; least finger margin %.2f; largest grip opening %.2f' % (
            r['room'].min(), r['margin'].min(), np.abs(r['opening']).max()))
    log('largest steps between neighbouring samples (deg; ceiling %g on the first three): ' % STEP_CEILING
        + ', '.join('%s %.2f at %d-%d' % (q, s, k, (k + 1) % len(v)) for q, (s, k) in f['largest'].items()))
    log('the drive against Ertel et al. 2023 by its own events (samples %d to %d), the worst distance from its mean in '
        'its SDs: ' % (f['drive'][0], f['drive'][-1])
        + ', '.join('%s %+.2f at %d' % (q, s, k) for q, (s, k) in f['worst'].items()))
    log('the finish: elbow-out %.1f, tilt %.1f, bend %.1f, forearm %.1f, axial %.1f, slip %+.1f; the handle %.1f mm '
        'above its height at the catch, %.3f mm off the trunk\'s stop' % (
            read['out'][fin], read['wrist_dev'][fin], read['wrist_flex'][fin], read['forearm'][fin], read['axial'][fin],
            f['slip'][fin], 1e3 * (read['handle_y'][fin] - read['handle_y'][0]),
            1e3 * (hx[fin] - armrow.lower_bound(st.front[fin], st.handle_r))))
    log('slip %.1f to %.1f deg; the elbow at least %.2f deg on its flexing side of straight; samples whose last solve '
        'ended on a line search a second run reproduced (status %d): %s' % (
            f['slip'].min(), f['slip'].max(), r['elbow_past'].min(), armrow.LINESEARCH,
            np.flatnonzero(r['status'][:-1] == armrow.LINESEARCH).tolist() or 'none'))
    log('twins, where two poses cost the same and the one nearer its neighbours stands (sample: degrees apart): %s' % (
        ', '.join('%d: %.2f' % (k, r['twin'][k]) for k in np.flatnonzero(r['twin'][:-1])) or 'none'))
    return f


def ceiling(f):
    """The step of a solved stroke's figures that passes STEP_CEILING by most: (what moved, deg, the sample it
    moved from), or None."""
    over = {q: f['largest'][q] for q in CEILED if f['largest'][q][0] > STEP_CEILING}
    if not over:
        return None
    q = max(over, key=lambda name: over[name][0])
    return CEILED[q], over[q][0], over[q][1]


def compute(sh, ctx, z, log=print, keep=None):
    x_squat = np.load(squat_cache(ctx, ctx.paths.v3, 'armik4_x.npy'))
    st = setup(sh, ctx, z, x_squat)
    (xc, yc), (xf, yf) = st.line
    log('the handle\'s line: %.5f m high at x %.6f m (the catch) to %.5f m at %.6f m (the trunk\'s stop at the '
        'finish): rise %.2f mm over %.4f m, incline %.3f°; the catch grip\'s level handle %.5f m; trunk front %.3f m '
        'at the catch; hip centre %.3f and %.3f m' % (
            yc, xc, yf, xf, 1e3 * (yf - yc), xc - xf, np.degrees(np.arctan((yf - yc) / (xc - xf))), st.handle_y,
            st.front[0], st.hip_x[0], st.hip_x[stroke.DRIVE]))
    r = armrow.solve(st, log, keep)
    f = report(st, r, log)
    v = r['v']
    past = ceiling(f)
    if past:
        e = armrow.IkNotConverged(past[2], dict(steps=f['largest']), '%s moves %.2f deg from sample %d to the next, '
                                  'past the ceiling of %g deg' % (*past, STEP_CEILING))
        e.partial = r
        raise e
    C = [arm.transforms(vk[:23]) for arm, vk in zip(st.arms, v)]
    return Result(x=v[:, :21], handle_x=v[:, 23], grip=r['grip_x'][7:21], girdle=np.asarray(z['girdle'], float),
                  terms=r['terms'], nfev=r['nfev'], status=r['status'], info=r['info'], nit=r['nit'], front=st.front,
                  C=np.array([[c.get(g, np.eye(4)) for g in ctx.skin.gk] for c in C]), grip_x=r['grip_x'],
                  thumb_base=v[:, 21:23], thumb_mc=r['thumb_mc'],
                  handle_y=r['info'][:, armrow.INFO.index('handle_y')],
                  slip=np.r_[f['slip'], f['slip'][0]], mc1=np.array([c['mc1'] for c in C]), room=r['room'],
                  margin=r['margin'], opening=r['opening'], forearm_target=r['forearm_target'], starts=r['starts'],
                  rounds=r['rounds'], grip_turn=np.array(r['grip_turn']), line=np.array(st.line),
                  elbow_past=r['elbow_past'], twin=r['twin'])


def run(paths, in_dir, out_dir, log=print, workers=1):
    """Reads stroke.npz from ``in_dir`` and runs in one process. Writes armik.npz to ``out_dir``, or nothing but
    the state so far under out/row/ when a solve is refused."""
    with np.load(cache(paths, in_dir, 'stroke.npz')) as f:
        z = {k: f[k] for k in f.files}
    partial = out_path(rowpaths.out(paths), PARTIAL)
    try:
        # SLSQP's path follows SciPy's BLAS thread count, so the cache is solved on one
        with armrow.one_blas_thread():
            r = compute(load_shipped(paths), Context(paths), z, log, lambda state: np.savez(partial, **state))
    except armrow.IkNotConverged as e:
        if getattr(e, 'partial', None) is not None:
            np.savez(partial, **e.partial)
        raise
    out = out_path(out_dir, OUTPUTS[0])
    np.savez(out, **{f.name: getattr(r, f.name) for f in fields(r)})
    partial.unlink(missing_ok=True)
    return {OUTPUTS[0]: out}
