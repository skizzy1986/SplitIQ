"""Stage tables (spec-759 §2.11; errata rows 40 to 42): the handle force from its three cited quantities, the
quasi-static moments, the activation and the readout. All of it is modelled. The force's constants are checked
against their quotes in row/references.py, the leg and trunk expressions against the squat's own, the moments against
a hand calculation, and the committed tables.json for its shape, its rounding, the knee clearance at the two
crossings and the two timings errata row 41 ties to the literature (research L, quoted in row/references.py)."""
import json
import re

import numpy as np
import pytest

from row import paths as rowpaths
from row import references, targets
from row.model import activation, erg, kinetics, stroke
from row.model import motion as motion_model
from row.model.squatdata import frame_stack
from row.stages import tables as stage
from squat.inputs import STL_BUILD
from squat.model import activation as squat_activation
from squat.model.kinetics import BW, G

DRIVE = 19
DEG = ('knee', 'hip', 'ankle', 'lumbar', 'heel', 'trunk', 'thorax', 'trunkLine', 'shin', 'elbow', 'shoulder', 'chain')
KEYS = {'u', *DEG, 'handle', 'seat', 'crest', 'kneeClear', 'force'}
KNEE_EXTENSORS = ('Vastus lateralis', 'Vastus medialis', 'Vastus intermedius', 'Rectus femoris')
ELBOW_FLEXORS = ('Brachialis', 'Brachioradialis', 'Biceps brachii (long head)', 'Biceps brachii (short head)')


@pytest.fixture(scope='module')
def tables(paths):
    """The committed tables.json."""
    return json.loads((rowpaths.caches(paths) / 'tables.json').read_text(encoding='utf-8'))


@pytest.fixture(scope='module')
def names(shipped):
    return [m['name'] for m in shipped.meta['muscles']]


def _row(label):
    """One row of Kleshnev 2005's Table 1, its six figures as printed: boat, RowPerfect, Concept2, each at the
    training rate, then the racing rate."""
    text = dict(references.resolve('kleshnev2005')['quotes'])[label]
    return [float(x) for x in re.findall(r'\d+(?:\.\d+)?', text.split(')')[-1])]


def _quote(key, label):
    return dict(references.resolve(key)['quotes'])[label]


# ---------------------------------------------------------------- the handle force (decision (a) on §2.11)

def test_the_handle_forces_constants_are_the_figures_their_sources_print():
    """Kleshnev 2005's Concept2 column at the training rate (the fifth figure of each row) and Černe 2012's elite
    peak at 20 spm."""
    assert kinetics.PEAK_AT == round(_row('Table 1 row 9')[4] / 100, 3)
    assert kinetics.MEAN_OVER_PEAK == round(_row('Table 1 row 8')[4] / 100, 3)
    assert (kinetics.RATE_SPM, kinetics.POWER_W, kinetics.DRIVE_LENGTH_M, kinetics.MAX_FORCE_N) == (
        _row('Table 1 row 1')[4], _row('Table 1 row 2')[4], _row('Table 1 row 5')[4], _row('Table 1 row 6')[4])
    peak = re.search(r'elite: ([\d,]+) \(\d+\) at 20 spm', _quote('cerne2012', 'peak handle force, Table 1'))
    assert kinetics.F_PEAK == float(peak.group(1).replace(',', ''))
    assert kinetics.FORCE_REFS == dict(peakAt='kleshnev2005', meanOverPeak='kleshnev2005', peak='cerne2012',
                                       expectedTravelMean='kleshnev2005')


def test_the_force_peaks_where_its_source_puts_it_and_its_drive_time_mean_is_fitted():
    s = np.linspace(0.0, 1.0, DRIVE + 1) ** 1.3           # a one-way travel, slower at the catch
    a, b = kinetics.fit(s)
    assert b == kinetics.shape_b() and abs(kinetics.curve(kinetics.PEAK_AT, a, b) - 1.0) < 1e-12
    assert abs(kinetics.time_mean(s, a, b) - kinetics.MEAN_OVER_PEAK) < 1e-12
    x = np.linspace(0.0, 1.0, 200001)
    f = kinetics.curve(x, a, b)
    assert abs(kinetics.travel_mean(a, b) - (f[0] / 2 + f[1:-1].sum() + f[-1] / 2) * (x[1] - x[0])) < 1e-8
    assert kinetics.expected_travel_mean() == kinetics.POWER_W * 60 / kinetics.RATE_SPM / kinetics.DRIVE_LENGTH_M / \
        kinetics.MAX_FORCE_N


def test_a_force_that_cannot_be_fitted_is_refused_in_one_line(monkeypatch):
    """Errata row 42 (3): scipy's brentq raises a ValueError when the bracket's two ends do not differ in sign and a
    RuntimeError when it does not converge (scipy/optimize/_zerosmodule.c); fit() refuses either as a one-line
    KineticsError, which the CLI maps to exit 6 (test_row_stages.py). A handle that travels the whole drive in its
    first interval leaves the force's drive-time mean under 0.477 of its peak for every a in the bracket."""
    s = kinetics.travel(np.r_[0.5, np.full(DRIVE, -0.7), np.zeros(29)])
    assert s.tolist() == [0.0] + [1.0] * DRIVE
    with pytest.raises(kinetics.KineticsError, match=r'^the handle force cannot be fitted: no a from 0\.1 to 10 '
                                                     r'.*\(f\(a\) and f\(b\) must have different signs\)$') as e:
        kinetics.fit(s)
    assert '\n' not in str(e.value)

    def stalls(*args, **kwargs):
        raise RuntimeError('Failed to converge after 100 iterations.')
    monkeypatch.setattr(kinetics.optimize, 'brentq', stalls)
    with pytest.raises(kinetics.KineticsError, match=r'\(Failed to converge after 100 iterations\.\)$') as e:
        kinetics.fit(np.linspace(0.0, 1.0, DRIVE + 1))
    assert '\n' not in str(e.value)


def test_the_travel_starts_once_the_handle_comes_back_past_the_catch():
    """Reading 10: the arm solve's handle sits just ahead of its catch place at sample 1; the travel is held at 0
    there. A handle that does not come toward the rower is refused."""
    x = np.r_[0.5, 0.50016, np.linspace(0.45, -0.7, DRIVE - 1), np.zeros(29)]
    s = kinetics.travel(x)
    assert s.shape == (DRIVE + 1,) and s[0] == s[1] == 0.0 and s[-1] == 1.0 and np.all(np.diff(s[1:]) > 0)
    with pytest.raises(kinetics.KineticsError, match='the handle does not travel toward the rower in the drive'):
        kinetics.travel(np.zeros(49))


def test_the_force_over_the_committed_stroke_is_zero_outside_the_drive(armik_cache):
    F, fit = kinetics.handle_force(armik_cache['handle_x'])
    assert F.shape == (49,) and F[0] == F[DRIVE] == 0.0 and not F[DRIVE + 1:].any()
    assert 0 < F.max() <= kinetics.F_PEAK and abs(fit['timeMean'] - kinetics.MEAN_OVER_PEAK) < 1e-12


# ---------------------------------------------------------------- the quasi-static moments

def _pose():
    """A constructed static pose: masses (kg) at points (m), the joints, the handle force and the seat."""
    p = lambda x, y, z=0.0: np.array([x, y, z])
    seg = dict(head=(5.0, p(-0.30, 1.30)), trunk=(30.0, p(-0.40, 0.80)), ua=(4.0, p(-0.10, 1.00)),
               fa=(2.4, p(0.10, 0.85)), hand=(1.0, p(0.25, 0.76)), thigh=(20.0, p(-0.30, 0.50)),
               shank=(8.0, p(0.00, 0.50)), foot=(2.0, p(0.10, 0.32)))
    J = dict(contact=p(0.20, 0.30, 0.09), hip=p(-0.55, 0.45, 0.10), hipM=p(-0.55, 0.45), kn=p(-0.10, 0.60, 0.10),
             an=p(0.05, 0.33, 0.08), l5=p(-0.50, 0.60), gh=p(-0.20, 1.10), ec=p(0.05, 0.90),
             gh3=p(-0.20, 1.10, 0.20), ec3=p(0.05, 0.90, 0.20), wr3=p(0.25, 0.78, 0.20))
    return seg, J, 500.0, (0.30, 0.75), (-0.60, 0.38)


def test_the_moments_at_a_constructed_static_pose_are_the_hand_calculation():
    """§2.11: the seat force from moments about the foot contact; the elbow, shoulder, L5/S1 and hip from the handle
    down, the knee and ankle from the foot up; per side but L5/S1. Hip, knee, L5/S1 and shoulder + extension, ankle +
    plantarflexion, elbow + flexion."""
    seg, J, F, (xh, yh), (xs, ys) = _pose()
    g = G
    m = kinetics.moments(seg, J, F, (xh, yh), (xs, ys))
    N = ((0.75 - 0.30) * F + g * (5 * -0.50 + 30 * -0.60 + 4 * -0.30 + 2.4 * -0.10 + 1 * 0.05 + 20 * -0.50
                                  + 8 * -0.20 + 2 * -0.10)) / (-0.60 - 0.20)
    Fy = 72.4 * g - N
    assert m['N'] == pytest.approx(N, abs=1e-9) and not m['clamped'] and m['Fy'] == pytest.approx(Fy, abs=1e-9)
    # the elbow: the forearm and hand, and the pull 0.15 m below the elbow; the arm's plane turns the forearm
    # toward the upper arm about +z, so a + moment there flexes and the joint resists it
    assert m['Melb'] == pytest.approx(-(0.05 * -2.4 * g + 0.20 * -1.0 * g + 0.15 * F) / 2, abs=1e-9)
    assert m['Msho'] == pytest.approx((0.10 * -4 * g + 0.30 * -2.4 * g + 0.45 * -1 * g + 0.35 * F) / 2, abs=1e-9)
    m_low = kinetics.LOWER_TRUNK * BW
    low = np.array([-0.525, 0.525])                      # halfway from L5/S1 to the hips
    up = (30.0 * np.array([-0.40, 0.80]) - m_low * low) / (30.0 - m_low)
    lum = 0.20 * -5 * g + (up[0] + 0.50) * -(30.0 - m_low) * g + 0.40 * -4 * g + 0.60 * -2.4 * g + 0.75 * -1 * g \
        - 0.15 * F
    assert m['Mlum'] == pytest.approx(-lum, abs=1e-9) and m['Mlum'] > 0
    hip = 0.25 * -5 * g + 0.15 * -30 * g + 0.45 * -4 * g + 0.65 * -2.4 * g + 0.80 * -1 * g - 0.30 * F - 0.05 * N
    assert m['Mhip'] == pytest.approx(-hip / 2, abs=1e-9) and m['Mhip'] > 0
    knee = 0.10 * -8 * g + 0.20 * -2 * g + 0.30 * Fy - 0.30 * F
    assert m['Mknee'] == pytest.approx(-knee / 2, abs=1e-9)
    assert m['Mank'] == pytest.approx((0.05 * -2 * g + 0.15 * Fy - 0.03 * F) / 2, abs=1e-9) and m['Mank'] > 0
    # the whole body balances: every force about the origin
    forces = [(p[0], p[1], 0.0, -mass * g) for mass, p in seg.values()] + [
        (xh, yh, F, 0.0), (xs, ys, 0.0, m['N']), (0.20, 0.30, -F, m['Fy'])]
    assert abs(sum(f[2] for f in forces)) < 1e-9 and abs(sum(f[3] for f in forces)) < 1e-9
    assert abs(kinetics._mz((0.0, 0.0), forces)) < 1e-9


def test_a_pull_that_would_need_the_seat_to_hold_the_body_down_clamps_it_at_zero():
    seg, J, _, handle, seat = _pose()
    m = kinetics.moments(seg, J, 5000.0, handle, seat)
    assert m['N'] == 0.0 and m['clamped'] and m['Fy'] == pytest.approx(72.4 * G, abs=1e-9)


@pytest.mark.stl
def test_the_segments_are_the_squats_on_a_squat_pose(shipped, ctx, need_stl):
    """kinetics.segments and arm_points against squat/model/kinetics.py's Kinetics.segs on the squat's own pose
    (sample 20, its arm on the bar): the same segment points and joints but the bar."""
    need_stl(STL_BUILD)
    x = np.load(ctx.paths.require('v3/armik4_x.npy', 'cache'))
    T = frame_stack(shipped)
    Fr = {n: T[n][20] for n in T}
    C = ctx.arm.transforms(x)
    assert all(np.array_equal(a, b) for a, b in zip(kinetics.arm_points(ctx.arm, C), ctx.kin.arm_points(x)))
    d, J = kinetics.segments(Fr, C, ctx, shipped.static)
    want, wj = ctx.kin.segs(20, shipped.frames3, x)
    assert set(d) == set(want) - {'bar'}
    for k, (mass, p) in d.items():
        assert mass == want[k][0] and np.abs(p - want[k][1]).max() < 1e-12, k
    for k in ('hip', 'kn', 'an', 'l5', 'gh', 'hipM'):
        assert np.abs(J[k] - wj[k]).max() < 1e-12, k


@pytest.mark.stl
def test_the_seat_force_is_never_negative_over_the_committed_stroke(shipped, ctx, need_stl, stroke_cache,
                                                                    armik_cache, motion_cache):
    need_stl(STL_BUILD)
    value = dict(zip(erg.ERG, stroke_cache['erg']))
    seat = motion_cache['frames'][:, motion_model.FRAMES.index('seat'), :2]
    m, _ = kinetics.cycle(stroke_cache['frames'], stroke.FRAMES, armik_cache['C'], ctx.skin.gk,
                          armik_cache['handle_x'], value['handle_y'], seat, ctx, shipped.static)
    assert m['N'].shape == (49,) and (m['N'] >= 0).all() and not m['clamped'].any()
    assert all(np.array_equal(m[k][48], m[k][0]) for k in m)


# ---------------------------------------------------------------- the demands and the activation

def test_the_knee_and_elbow_demands_are_their_speeds_round_the_closed_cycle():
    """Errata row 41: K is the positive part of the knee's extension speed and E of the elbow's flexion speed, each
    by central differences round the closed cycle (sample 48 the copy of 0), over its largest; no new constant."""
    u = np.arange(49) / 48
    knee = 70 + 65 * np.cos(2 * np.pi * u)
    elbow = 60 - 55 * np.cos(2 * np.pi * (u - 0.1))
    m = {k: 10 * np.sin(2 * np.pi * u) + 1 for k in ('Mhip', 'Mank', 'Mlum', 'Msho', 'F')}
    dem = kinetics.demands(m, knee, elbow)
    step = lambda a: np.array([a[(k + 1) % 48] - a[(k - 1) % 48] for k in range(48)])
    K, E = np.clip(-step(knee), 0, None), np.clip(step(elbow), 0, None)
    assert np.array_equal(dem['K'], np.r_[K, K[0]] / K.max()) and np.array_equal(dem['E'], np.r_[E, E[0]] / E.max())
    assert set(dem) == {'K', 'H', 'A', 'L', 'S', 'E', 'G', 'hflex', 'lflex'}
    with pytest.raises(kinetics.KineticsError, match=r'demand K \(knee extension speed\) is never positive'):
        kinetics.demands(m, np.full(49, 30.0), elbow)


def test_the_leg_and_trunk_expressions_are_the_squats(shipped, names):
    """legs_trunk() against squat/model/activation.py's activation_tables3 on the same made-up moments, lengths and
    load factors, both phases: every muscle but Latissimus dorsi (in the upper-body table, errata row 40), to the
    bit."""
    S = np.linspace(0.0, 1.0, 41)
    rows = [dict(Mhip=150 * np.sin(2 * np.pi * s) + 20, Mknee=100 * np.cos(3 * s) - 30, Mank=40 * np.sin(5 * s),
                 Mlum=200 * s - 50) for s in S]
    fd, fa = 0.8 + 0.2 * S, 1.1 - 0.1 * S
    lengths = {names.index('Vastus lateralis'): 100 + 8 * S, names.index('Gluteus maximus'): 100 - 9 * S,
               names.index('Soleus'): 100 + S}
    want, trend = squat_activation.activation_tables3(dict(S=list(S), muscles=shipped.meta['muscles']), rows, fd, fa,
                                                      lengths)
    Mh, Mk, Ma, Ml = (np.array([r[k] for r in rows]) for k in ('Mhip', 'Mknee', 'Mank', 'Mlum'))
    for ph, f in (('desc', fd), ('asc', fa)):
        mf = lambda n, default=0: squat_activation.mode_factor(trend.get(n, np.full(len(S), default)), ph, S)
        got = activation.legs_trunk(np.clip(Mh * f, 0, None) / Mh.max(), np.clip(Mk * f, 0, None) / Mk.max(),
                                    np.clip(Ma * f, 0, None) / 60.0, np.clip(Ml * f, 0, None) / Ml.max(),
                                    np.clip(-Mh * f, 0, None) / 40.0, np.clip(-Ml * f, 0, None) / 50.0, S, ph, mf,
                                    squat_activation.mode_factor(np.ones(len(S)), ph, S))
        assert set(got) == set(want[ph]) - {'Latissimus dorsi', '_shelf'}
        for n, a in got.items():
            assert np.array_equal(np.clip(a, 0, 1), want[ph][n]), (ph, n)


def test_every_muscle_is_driven_once_and_latissimus_is_a_prime_mover_on_shoulder_extension(shipped, names):
    tendons = {i for i, m in enumerate(shipped.meta['muscles']) if m['act'] is None}
    one = np.ones(3)
    legs = activation.legs_trunk(one, one, one, one, one, one, one, 'asc', lambda n, default=0: one, one)
    assert not set(legs) & set(activation.UPPER)
    assert sorted({*legs, *activation.UPPER}) == sorted(n for i, n in enumerate(names) if i not in tendons)
    assert activation.UPPER['Latissimus dorsi'] == ('S', 'prime')
    assert {d for d, _ in activation.UPPER.values()} == {'S', 'E', 'G', 'L'}
    assert {c for _, c in activation.UPPER.values()} == set(activation.GAIN)
    assert (activation.BASE, activation.GAIN) == (0.05, dict(prime=0.6, synergist=0.3, stabiliser=0.15))
    assert set(activation.SEAT) <= set(names) and set(activation.SEAT.values()) == {0.15, 0.12, 0.10}
    assert {n for n, r in activation.SEAT.items() if r == 0.15} == {'Iliacus', 'Psoas major'}


def test_contraction_modes_and_the_seat_term_read_central_differences_round_the_cycle(names):
    rise = np.r_[np.arange(12.0), np.full(12, 11.0), np.arange(11.0, -1, -1), np.zeros(12)]
    ids = [names.index('Vastus lateralis'), names.index('Obturator internus')]     # the second in NOLEN
    f = activation.mode_factors(np.vstack([np.r_[rise, rise[0]]] * 2), ids, names)
    assert list(f) == [ids[0]] and f[ids[0]].tolist() == [0.62] * 12 + [0.82] * 12 + [1.0] * 12 + [0.82] * 12 + [0.62]
    x = np.r_[np.zeros(30), np.arange(1, 11) * 0.05, np.full(8, 0.5)]
    raw = [1.0 if x[(k + 1) % 48] - x[(k - 1) % 48] > 0 else 0.0 for k in range(48)]
    want = [sum(raw[(k + j) % 48] for j in range(-2, 3)) / 5 for k in range(48)]
    rho = activation.toward_flywheel(np.r_[x, x[0]])
    assert np.array_equal(rho, np.r_[want, want[0]])


# ---------------------------------------------------------------- the committed tables.json

def test_every_series_is_49_integers_that_close_and_tendons_have_none(tables, shipped):
    muscles = shipped.meta['muscles']
    assert sorted(tables['act'], key=int) == [str(i) for i in range(len(muscles))]
    for i, m in enumerate(muscles):
        a = tables['act'][str(i)]
        if m['act'] is None:
            assert a is None, m['name']
            continue
        assert len(a) == 49 and all(type(v) is int and 0 <= v <= 255 for v in a) and a[48] == a[0], m['name']


def test_the_readout_has_the_specs_keys_and_rounding_and_closes(tables):
    """§2.11's keys, degrees to 2 dp, metres to 4, millimetres to 1, the force (a fraction of its peak) to 4;
    reading 12: sample 48 is sample 0 in every key but ``u``, which reads 1.0."""
    ro = tables['readout']
    assert len(ro) == 49
    for k, r in enumerate(ro):
        assert set(r) == KEYS and r['u'] == k / 48, k
        assert all(r[key] == round(r[key], 2) for key in DEG), k
        assert all(v == round(v, 4) for v in (*r['handle'], r['seat'], r['crest'], r['force'])), k
        assert r['kneeClear'] is None or r['kneeClear'] == round(r['kneeClear'], 1), k
    assert ro[48]['u'] == 1.0 and {**ro[48], 'u': 0.0} == ro[0]
    assert all(r['force'] == 0.0 for r in ro[DRIVE:]) and max(r['force'] for r in ro) <= 1.0


def test_the_handle_clears_the_knees_wherever_a_leg_bone_is_under_it(tables):
    clear = [r['kneeClear'] for r in tables['readout'] if r['kneeClear'] is not None]
    assert clear and min(clear) > 0


def test_the_figures_are_the_readouts_own_numbers(tables):
    ro, f = tables['readout'], tables['figures']
    assert set(f) == {t['id'] for t in targets.TARGETS}
    assert (f['trunkCatch'], f['kneeCatch'], f['kneeFinish'], f['elbowFinish']) == (
        ro[0]['trunk'], ro[0]['knee'], ro[DRIVE]['knee'], ro[DRIVE]['elbow'])
    assert f['handleHeight'] == round(100 * (ro[0]['handle'][1] - erg.CHAIN['chain_exit_y']['value']), 2)
    assert f['kneeClearance'] == min(tables['reported'][k]['mm'] for k in ('kneeClearanceDrive',
                                                                          'kneeClearanceRecovery'))
    text = json.dumps(tables)                            # errata row 41: the moments stay in the stage's log
    assert not any(f'"{key}"' in text for key in kinetics.MOMENTS)


def _crossing_readout():
    """A readout and knee line for crossings(): the handle 0.3 m ahead of the knee centre at samples 0 to 9 and 38 to
    48, 0.1 m behind it from 10 to 37; a leg bone under it from 9 to 38."""
    x = np.r_[np.full(10, 0.3), np.full(28, -0.1), np.full(11, 0.3)]
    clear = {9: 300.0, 10: 320.0, 37: 290.0, 38: 330.0}
    ro = [dict(handle=[float(v), 0.7483], kneeClear=clear.get(k, 250.0 if 10 < k < 37 else None))
          for k, v in enumerate(x)]
    return ro, np.zeros(49)


def test_a_crossing_is_where_the_handle_passes_the_knee_centre_linear_between_samples():
    """Errata row 42 (2), crossings(): in the drive the handle passes from 0.3 m ahead of the knee centre to 0.1 m
    behind it between samples 9 and 10, three quarters of the way (9.75); in the recovery back between 37 and 38, a
    quarter of the way (37.25). The clearance there is the two samples', linear to the same place. A phase that passes
    the knee other than once, or without a leg bone under the handle at its crossing's two samples, is refused in one
    line."""
    ro, knee_x = _crossing_readout()
    assert stage.crossings(ro, knee_x) == [(9.75, 315.0), (37.25, 300.0)]
    ro[5]['handle'][0] = -0.1
    with pytest.raises(kinetics.KineticsError, match=r'^the handle passes over the knee 3 times in the drive, not '
                                                     r'once$'):
        stage.crossings(ro, knee_x)
    ro, knee_x = _crossing_readout()
    for r in ro[38:]:
        r['handle'][0] = -0.1
    with pytest.raises(kinetics.KineticsError, match=r'^the handle passes over the knee 0 times in the recovery, '
                                                     r'not once$'):
        stage.crossings(ro, knee_x)
    ro, knee_x = _crossing_readout()
    ro[10]['kneeClear'] = None
    with pytest.raises(kinetics.KineticsError, match=r'^no leg bone under the handle where it passes over the knee '
                                                     r'in the drive \(samples 9 and 10\)$'):
        stage.crossings(ro, knee_x)


def test_the_knee_clearance_is_read_where_the_handle_passes_over_the_knee(tables, stroke_cache, stroke_setup):
    """Errata row 42 (2): Gate 1 reads the clearance "above the knees at both crossings", as targets.py's convention
    does. The handle's x passes the knee centre's (the epicondyle centre on the cached frames) once in the drive and
    once in the recovery, each read linearly between its two samples; kneeClearance is the lesser. Beside them, the
    least over every sample with a leg bone under the handle (spec-759 §7 V1's reading), the handle behind the knee."""
    ro, f, rep = tables['readout'], tables['figures'], tables['reported']
    assert 'at both crossings' in next(t for t in targets.TARGETS if t['id'] == 'kneeClearance')['convention']
    knee_x = stage.knee_centre_x(stroke_cache, stroke_setup.epi)
    for k in (0, DRIVE, 33):
        F = dict(zip(stroke.FRAMES, stroke_cache['frames'][k]))
        assert knee_x[k] == pytest.approx((F['femur_r'][:3, :3] @ stroke_setup.epi + F['femur_r'][:3, 3])[0], abs=1e-12)
    d = np.array([r['handle'][0] for r in ro]) - knee_x
    for key, lo, hi, ahead in (('kneeClearanceDrive', 0, DRIVE, True), ('kneeClearanceRecovery', DRIVE, 48, False)):
        c = rep[key]
        k = int(c['sample'])
        assert [j for j in range(lo, hi) if (d[j] > 0) != (d[j + 1] > 0)] == [k] and (d[k] > 0) == ahead, key
        t = d[k] / (d[k] - d[k + 1])
        c0, c1 = ro[k]['kneeClear'], ro[k + 1]['kneeClear']
        assert c['sample'] == round(k + t, 2) and c['mm'] == round(c0 + t * (c1 - c0), 1), key
        assert min(c0, c1) <= c['mm'] <= max(c0, c1), key
    assert f['kneeClearance'] == min(rep['kneeClearanceDrive']['mm'], rep['kneeClearanceRecovery']['mm']) > 0
    least = rep['kneeClearanceLeast']
    assert (least['mm'], least['sample']) == min((r['kneeClear'], k) for k, r in enumerate(ro[:-1])
                                                 if r['kneeClear'] is not None)
    assert least['mm'] < f['kneeClearance'] and least['fromKnee'] == round(
        ro[least['sample']]['handle'][0] - knee_x[least['sample']], 4) < 0


def _peak(tables, names, n):
    a = np.array(tables['act'][str(names.index(n))][:48])
    return a, int(np.argmax(a))


def test_the_knee_extensors_peak_in_the_first_half_of_the_drive(tables, names):
    """Errata row 41 (i): the vasti and every other muscle the squat drives from K alone peak inside the first half
    of the drive (samples 0 to 9 of its 19 equal intervals). elliottIsbs, citing Lamb: "The majority of the
    quadriceps' involvement including onset and burst duration occurred in the first half of the drive phase." The
    short head of biceps femoris, a flexor the squat also drives from K, is left out: §2.11's seat term for the
    hamstrings (0.12) sets its peak."""
    quote = _quote('elliottIsbs', 'the quadriceps (Discussion, citing Lamb, and Daireaux and Pottier)')
    assert 'occurred in the first half of the drive phase' in quote
    one, zero = np.ones(1), np.zeros(1)
    k = lambda kn: activation.legs_trunk(one, kn, one, one, one, one, one, 'asc', lambda n, default=0: one, one)
    off, on = k(zero), k(one)
    driven = {n for n in off if not np.array_equal(off[n], on[n])}
    assert driven - set(activation.SEAT) == {*KNEE_EXTENSORS, 'Popliteus'}
    assert driven & set(activation.SEAT) == {'Biceps femoris (short head)'}
    for n in sorted(driven - set(activation.SEAT)):
        assert _peak(tables, names, n)[1] <= DRIVE / 2, n


def test_the_elbow_flexors_pull_late_in_the_drive_and_rest_in_the_recovery(tables, names):
    """Errata row 41 (ii), as row 42 (4) reads it: the elbow flexors peak in the drive, after the knee extensors'
    peak, and their largest value in the recovery is under their drive mean. elliottIsbs: the biceps' onset follows
    the force's, within the drive; shaharudin2014, fixed ergometer: brachioradialis in the second half of the
    drive."""
    assert 'activation onset occurred following force initiation' in _quote(
        'elliottIsbs', 'the biceps brachii and the arms (Results, Discussion and Conclusion)')
    fixed = _quote('shaharudin2014', 'the fixed ergometer (Results)')
    assert 'second half of the drive phase' in fixed and 'BR brachioradialis' in fixed
    assert {n for n, (d, c) in activation.UPPER.items() if d == 'E' and c != 'stabiliser'} == set(ELBOW_FLEXORS)
    knee = max(_peak(tables, names, n)[1] for n in KNEE_EXTENSORS)
    for n in ELBOW_FLEXORS:
        a, k = _peak(tables, names, n)
        assert knee < k <= DRIVE and a[DRIVE + 1:].max() < a[:DRIVE + 1].mean(), n


def test_the_timing_and_the_force_are_the_stroke_caches_and_the_fit(tables, stroke_cache):
    t = tables
    assert [name for name, _ in t['events']] == [stroke.EVENTS[int(i)] for i in stroke_cache['order']]
    assert (t['timing']['a'], t['timing']['b'], t['timing']['ref']) == (*stroke_cache['line'].tolist(), 'engstrom2023')
    assert [r['spm'] for r in t['rates']] == [int(x) for x in stroke_cache['rates'][:, 0]]
    force = t['force']
    assert (force['peakAt'], force['meanOverPeak'], force['peakN']) == (kinetics.PEAK_AT, kinetics.MEAN_OVER_PEAK,
                                                                       kinetics.F_PEAK)
    assert abs(force['timeMean'] - kinetics.MEAN_OVER_PEAK) < 1e-12 and force['refs'] == kinetics.FORCE_REFS
