"""The rowing stroke (#759): the grid, the closing, the event rules and the timing on constructed inputs; the
measured figures with the rowing data; and the committed cache (pipeline/row/stroke.npz), which is what CI reads."""
import dataclasses
from types import SimpleNamespace

import numpy as np
import pytest

from row.model import engstrom, erg, osim, stroke
from row.model.engstrom import EngstromDataError
from row.stages._io import quiet
from row.stages.stroke import Result

K = np.arange(49.0)


# ---------------------------------------------------------------- no data

def test_the_grid_puts_19_intervals_on_the_drive_and_29_on_the_recovery():
    idx = stroke.grid(59)
    assert idx.shape == (49,) and idx[0] == 59 and idx[19] == 100 and idx[48] == 59
    assert np.allclose(np.diff(idx[:20]), 41 / 19) and np.allclose(np.diff(idx[20:]), 59 / 29)
    assert idx[20] == pytest.approx(59 / 29)        # the finish is index 100 on the way in and index 0 on the way out
    assert (stroke.NS, stroke.DRIVE, stroke.RECOVERY) == (49, 19, 29) and stroke.DRIVE + stroke.RECOVERY == stroke.NS - 1


def test_closing_takes_a_straight_ramp_out_of_a_waveform():
    ramp = np.linspace(0, 0.6, 101)
    w = 30 * np.sin(np.linspace(0, 2 * np.pi, 101)) + ramp
    c = stroke.closed(w)
    assert stroke.gap(w) == pytest.approx(0.6) and c[0] == w[0] and c[100] == pytest.approx(c[0], abs=1e-12)
    assert np.allclose(w - c, ramp)
    g = stroke.on_grid(w, stroke.grid(59))
    assert g[19] == pytest.approx(w[0], abs=1e-12)                  # the finish reads the waveform's own start
    assert g[0] == g[48] == pytest.approx(w[59] - 0.59 * 0.6)


def test_the_targets_are_the_closed_waveforms_on_the_grid():
    x = np.arange(101.0)
    mean = dict(knee=x, hip=2 * x, ankle=90 + x, lower_back=x, upper_back=3 * x, elbow=5 * x, shoulder=7 * x)
    tg = SimpleNamespace(mean=mean, theta=-x)
    T = stroke.targets(tg, stroke.grid(59))
    assert T.shape == (49, 6) and stroke.TARGETS == ('knee', 'hip', 'ankle', 'spinal', 'theta', 'elbow')
    assert np.array_equal(T[48], T[0])
    # a ramp closes to nothing: every column is flat at the waveform's start; ankle is the data minus 90
    assert np.allclose(T, [0, 0, 0, 0, 0, 0])
    mean['knee'] = np.interp(x, [0, 59, 100], [5.0, 130.0, 5.0])
    T = stroke.targets(tg, stroke.grid(59))
    assert T[0, 0] == pytest.approx(130) and T[19, 0] == pytest.approx(5) and T[10, 0] == pytest.approx(130 - 125 * 10 / 19)


def _T(knee=None, theta=None, elbow=None):
    """Targets whose events are known by hand: straight lines between the catch (0, 48) and the finish (19)."""
    T = np.zeros((49, 6))
    T[:, 0] = np.interp(K, [0, 19, 48], [130, 5, 130]) if knee is None else knee
    T[:, 4] = np.interp(K, [0, 19, 48], [-45, 30, -45]) if theta is None else theta
    T[:, 5] = np.interp(K, [0, 10, 19, 48], [8, 8, 125, 8]) if elbow is None else elbow
    return T


def test_the_event_rules_find_each_crossing_by_linear_interpolation():
    assert stroke.EVENTS == ('catch', 'trunkOpen', 'legsFlat', 'finish', 'armsOut', 'bodyOver') == tuple(stroke.RULES)
    ev = stroke.events(_T())
    assert ev == pytest.approx(np.array([0, 19 * 45 / 75, 19 * 115 / 125, 19, 19 + 29 * 110 / 117, 19 + 29 * 30 / 75]) / 48)
    assert ev[3] == 0.3958333333333333


def test_the_recoverys_two_events_are_taken_in_either_order():
    """On the measured stroke the body is over before the arms are out; the rule that would have refused that
    order was dropped (spec errata, row 9). The drive's order is still held."""
    late = stroke.events(_T())
    assert late[5] < late[4]                                        # bodyOver, then armsOut: as the data have it
    early = stroke.events(_T(elbow=np.interp(K, [0, 10, 19, 25, 48], [8, 8, 125, 8, 8])))
    assert early[4] == pytest.approx((19 + 6 * 110 / 117) / 48) and early[4] < early[5]
    with pytest.raises(EngstromDataError, match="the drive's events are out of order: trunkOpen at sample 18.14, legsFlat at 17.48"):
        stroke.events(_T(theta=np.interp(K, [0, 18, 19, 48], [-45, -5, 30, -45])))


@pytest.mark.parametrize('change, message', [
    (dict(knee=np.full(49, 60.0)), 'legsFlat never happens: no position in the drive where knee flexion is 15° or less'),
    (dict(theta=np.interp(K, [0, 19, 48], [-45, -1, -45])), 'trunkOpen never happens'),
    (dict(theta=np.interp(K, [0, 10, 19, 48], [-45, 30, 30, 30])), 'bodyOver never happens'),
    (dict(elbow=np.interp(K, [0, 19, 48], [20, 125, 20])), 'armsOut never happens: no position in the recovery where elbow flexion'),
    (dict(elbow=np.interp(K, [0, 19, 47, 48], [15, 125, 20, 15])), 'armsOut falls on the closing sample'),
])
def test_a_rule_that_never_fires_is_an_error_in_one_line(change, message):
    with pytest.raises(EngstromDataError, match=message) as e:
        stroke.events(_T(**change))
    assert '\n' not in str(e.value)


def test_the_timing_line_is_least_squares_on_the_rows_and_recovery_is_the_rest_of_the_period():
    measured = np.array([[20.0, 1.10, 1.90, 11], [30.0, 0.90, 1.10, 11], [25.0, 1.00, 1.40, 11]])
    a, b = stroke.line(measured)
    assert (a, b) == pytest.approx((1.5, -0.02))
    R = stroke.rates(a, b)
    assert R.shape == (6, 5) and R[:, 0].tolist() == list(stroke.RATES) == [16, 20, 24, 28, 32, 36]
    assert stroke.RATE_COLUMNS == ('spm', 'drive', 'recovery', 'at_finish', 'ratio')
    assert np.allclose(R[:, 1], 1.5 - 0.02 * R[:, 0]) and np.allclose(R[:, 1] + R[:, 2], 60 / R[:, 0])
    assert np.allclose(R[:, 3], R[:, 1] * R[:, 0] / 60) and np.allclose(R[:, 4], R[:, 2] / R[:, 1])
    assert [stroke.basis(s, measured) for s in stroke.RATES] == [
        'extrapolated', 'interpolated', 'interpolated', 'interpolated', 'extrapolated', 'extrapolated']
    # three rows off a line: the least-squares line, as numpy fits it. These are the measured rows rounded as
    # the #759 spec printed them, and this is the line it printed: the stroke's is fitted to the rows as read.
    rounded = np.array([[21.86, 1.079], [25.46, 1.003], [31.50, 0.889]])
    assert stroke.line(rounded) == pytest.approx(np.polyfit(rounded[:, 0], rounded[:, 1], 1)[::-1])
    assert [round(c, 6) for c in stroke.line(rounded)] == [1.505897, -0.019623]


def test_the_girdle_schedule_is_linear_along_each_phase():
    g = stroke.girdle()
    assert g.shape == (49,) and g[0] == g[48] == -10.0 and g[19] == pytest.approx(12.015)
    assert np.allclose(np.diff(g[:20]), 22.015 / 19) and np.allclose(np.diff(g[19:]), -22.015 / 29)


# ---------------------------------------------------------------- with the rowing data

@pytest.fixture(scope='module')
def data(need_rowing):
    root = need_rowing()
    return root, engstrom.load(root)


@pytest.mark.rowing_data
def test_the_three_measured_rows_and_the_line_through_them(data):
    root, _ = data
    rows = np.array([engstrom.rate_row(root, trial) for trial in engstrom.RATE_TRIALS])
    assert np.abs(rows[:, 1:3] - [[1.079, 1.665], [1.003, 1.353], [0.889, 1.016]]).max() <= 0.002
    assert rows[:, 3].tolist() == [11, 11, 11] and np.allclose(rows[:, 0], 60 / (rows[:, 1] + rows[:, 2]))
    assert np.round(rows[:, 0], 2).tolist() == [21.86, 25.46, 31.5]
    a, b = stroke.line(rows)
    assert (round(a, 5), round(b, 6)) == (1.50647, -0.019648)       # on the rows as read (spec errata, row 11)


@pytest.mark.rowing_data
def test_the_measured_knee_at_the_catch_and_the_finish(data):
    _, tg = data
    assert tg.events['catch'] == 59
    T = stroke.targets(tg, stroke.grid(59))
    assert T[0, 0] == pytest.approx(129.4, abs=0.1) and T[19, 0] == pytest.approx(4.6, abs=0.3)
    gaps = {k: abs(stroke.gap(w)) for k, w in dict(tg.mean, theta=tg.theta).items()}
    assert max(gaps, key=gaps.get) == 'theta' and gaps['theta'] == pytest.approx(0.558, abs=0.005)
    assert gaps['knee'] < 0.01 and gaps['elbow'] == pytest.approx(0.27, abs=0.01)


@pytest.mark.rowing_data
def test_the_events_fall_where_the_data_put_them_and_the_elbows_spread_is_the_records(data):
    root, tg = data
    idx = stroke.grid(59)
    ev = stroke.events(stroke.targets(tg, idx))
    assert ev == pytest.approx([0, 0.2604, 0.2856, 19 / 48, 0.8719, 0.6188], abs=5e-4)
    sd = stroke.on_grid(engstrom.subject_sd(root, 'elbow'), idx)
    assert sd[19] == pytest.approx(24.1, abs=0.05) and sd[0] == pytest.approx(23.1, abs=0.3)     # #753: 124.7 ± 24.1


@pytest.mark.osim_model
def test_the_ankles_plantarflexion_limit_is_the_model_files(need_model):
    low, high = np.degrees(osim.read(need_model())['coordinates']['ankle_angle_r'])
    assert low == pytest.approx(stroke.ANKLE_MIN_DEG, abs=1e-9) and high == pytest.approx(50, abs=1e-9)


# ---------------------------------------------------------------- the committed cache

def test_the_cache_holds_what_the_stage_writes(stroke_cache):
    z = stroke_cache
    assert list(z) == [f.name for f in dataclasses.fields(Result)]
    assert {k: a.shape for k, a in z.items()} == dict(
        q=(49, 12), frames=(49, 13, 4, 4), idx=(49,), targets=(49, 6), events=(6,), rates=(6, 5), measured=(3, 4),
        closure=(49,), erg=(16,), line=(2,), order=(6,), girdle=(49,), elbow_sd=(49,), shoulder_range=())
    assert all(a.dtype == (np.int64 if k == 'order' else np.float64) and np.isfinite(a).all() for k, a in z.items())
    assert len(stroke.Q) == 12 and len(stroke.FRAMES) == 13 and len(stroke.TARGETS) == 6


def test_sample_48_is_sample_0_and_the_knee_is_the_datas(stroke_cache):
    z = stroke_cache
    for k in ('q', 'frames', 'idx', 'targets', 'closure', 'girdle', 'elbow_sd'):
        assert np.array_equal(z[k][48], z[k][0]), k
    assert np.array_equal(z['q'][:, 9], z['targets'][:, 0]) and not z['q'][:, 11:].any()
    assert np.array_equal(z['idx'], stroke.grid(59)) and np.array_equal(z['girdle'], stroke.girdle())
    assert z['q'][0, 9] == pytest.approx(129.4, abs=0.1) and z['q'][19, 9] == pytest.approx(4.6, abs=0.3)


def test_every_unknown_is_inside_its_bounds_and_the_ankle_inside_its_range(shipped, stroke_cache):
    U = np.array([stroke.unknowns(r) for r in stroke_cache['q']])
    assert np.all(U >= stroke.LO) and np.all(U <= stroke.HI)
    assert (stroke.ANKLE_MIN_DEG, stroke.ANKLE_MAX_DEG) == (-50.0, 36.0) == (stroke.LO[5], stroke.HI[5])
    assert stroke.ANKLE_MIN_DEG + stroke.ON_LIMIT_DEG <= U[:, 5].min() and U[:, 5].max() <= stroke.ANKLE_MAX_DEG
    assert stroke.ANKLE_MAX_DEG == max(r['ankle'] for r in shipped.meta['readout'])     # the squat's own maximum
    # the spike's soft terms and bounds, unchanged; the ankle's lower bound is the one added
    assert stroke.SIGMA == dict(hip=8.0, ankle=8.0, spinal=6.0, theta=3.0, heel=20.0, hip_ar=10.0) and stroke.HARD == 1000.0
    assert stroke.LO.tolist() == [-np.inf, -np.inf, -60, -25, -np.inf, -50, 0, -45, -60, -35]
    assert stroke.HI.tolist() == [np.inf, np.inf, 40, 55, np.inf, 36, 40, 45, 60, 35]


def test_the_frames_are_the_joint_models_at_q_and_every_sample_closes_on_the_erg(stroke_cache, stroke_setup):
    z, st = stroke_cache, stroke_setup
    assert z['closure'].max() <= stroke.CLOSURE_MM == 0.1
    for k in range(49):
        F = stroke.frames(st, z['q'][k])
        assert max(np.abs(F[n] - z['frames'][k, j]).max() for j, n in enumerate(stroke.FRAMES)) < 1e-9, k
        h, _ = stroke.hard(st, stroke.unknowns(z['q'][k]), z['q'][k, 9])
        assert stroke.closure_mm(h) == pytest.approx(z['closure'][k], abs=1e-6), k
        # the other hard conditions: on the board, the foot's whole orientation, the seat
        assert abs(h[2]) * 1e3 < 0.1 and np.degrees(np.linalg.norm(h[3:6])) < 1e-2 and abs(h[6]) * 1e3 < 0.1, k
    R = z['frames'][:, :, :3, :3]
    assert np.allclose(np.einsum('skab,skcb->skac', R, R), np.eye(3), atol=1e-12) and np.allclose(np.linalg.det(R), 1)
    assert np.array_equal(z['frames'][:, :, 3], np.tile([0.0, 0, 0, 1], (49, 13, 1)))


def test_the_feet_stand_straight_and_flat_on_their_footrests(stroke_cache, stroke_setup):
    """Spec-759 errata rows 23 to 26: at every sample the foot points straight along its footrest, its sole lies flat
    on the board but for the heel's lift, the whole foot stays on the board, and the subtalar freedom stays within
    the pinned model file's range. What the feet need of it is eversion (negative), at most 28.4°."""
    z, st = stroke_cache, stroke_setup
    lo, hi = st.foot['board']
    sub = z['q'][:48, 10]
    assert stroke.SUBTALAR_DEG == 35.0 and np.all(np.abs(sub) <= stroke.SUBTALAR_DEG)
    assert sub.max() < 0 and sub.min() == pytest.approx(-28.41, abs=0.01)
    a = np.radians(dict(zip(erg.ERG, z['erg']))['footplate_deg'])
    board = np.array([-np.sin(a), np.cos(a), 0.0])
    sole = st.foot['calcn'][:3, :3].T @ board                           # the board's normal, in the calcaneus
    for k in range(48):
        F = stroke.frames(st, z['q'][k])
        ax = F['calcn_r'][:3, :3] @ st.fax_c
        assert abs(np.degrees(np.arctan2(ax[2], np.hypot(ax[0], ax[1])))) < 0.01, k
        tilt = np.degrees(np.arccos(np.clip((F['calcn_r'][:3, :3] @ sole) @ board, -1, 1)))
        assert tilt == pytest.approx(z['q'][k, 6], abs=0.01), k
        assert lo - 1e-4 <= F['talus_r'][2, 3] <= hi + 1e-4, k


def test_the_events_are_stored_where_they_fall(stroke_cache):
    z = stroke_cache
    ev = dict(zip(stroke.EVENTS, z['events']))
    assert ev['catch'] == 0 and ev['finish'] == 19 / 48
    assert 0 < ev['trunkOpen'] < ev['legsFlat'] < ev['finish']                   # the drive's order, checked
    assert ev['finish'] < ev['bodyOver'] < ev['armsOut'] < 1                     # the recovery's, as measured
    assert [stroke.EVENTS[i] for i in z['order']] == ['catch', 'trunkOpen', 'legsFlat', 'finish', 'bodyOver', 'armsOut']
    assert np.array_equal(z['events'], stroke.events(z['targets']))
    assert z['events'] == pytest.approx([0, 0.2604, 0.2856, 19 / 48, 0.8719, 0.6188], abs=5e-4)


def test_each_rate_times_the_finish_alone_and_its_knots_rise(stroke_cache):
    z = stroke_cache
    a, b = z['line']
    assert (a, b) == stroke.line(z['measured']) and np.array_equal(z['rates'], stroke.rates(a, b))
    assert (round(a, 5), round(b, 6)) == (1.50647, -0.019648)
    assert np.abs(z['measured'][:, 1:3] - [[1.079, 1.665], [1.003, 1.353], [0.889, 1.016]]).max() <= 0.002
    assert z['measured'][:, 3].tolist() == [11, 11, 11]
    finish = z['events'][stroke.EVENTS.index('finish')]
    for spm, drive, recovery, at, ratio in z['rates']:
        assert drive > 0 and recovery > 0 and drive + recovery == pytest.approx(60 / spm, abs=1e-12)
        assert ratio == pytest.approx(recovery / drive) and at == pytest.approx(drive * spm / 60)
        knots = [(0, 0), (at, finish), (1, 1)]          # how the runtime maps time to the cycle (#757's contract)
        assert all(t0 < t1 and u0 < u1 for (t0, u0), (t1, u1) in zip(knots, knots[1:]))
    assert z['rates'][:, 0].tolist() == list(stroke.RATES)
    assert [stroke.basis(s, z['measured']) for s in stroke.RATES] == [
        'extrapolated', 'extrapolated', 'interpolated', 'interpolated', 'extrapolated', 'extrapolated']


def test_the_cache_was_solved_on_the_erg_table_as_it_stands(stroke_cache):
    value = dict(zip(erg.ERG, stroke_cache['erg']))
    assert {k: v for k, v in value.items() if erg.ERG[k]['value'] is not None} == {
        k: e['value'] for k, e in erg.ERG.items() if e['value'] is not None}
    assert value['ankle_y'] == pytest.approx(0.2658, abs=1e-4) and value['handle_y'] == pytest.approx(0.7483, abs=1e-4)
    assert stroke_cache['elbow_sd'][19] == pytest.approx(24.1, abs=0.05)
    assert stroke_cache['shoulder_range'] == pytest.approx(94.4, abs=0.3)


# ---------------------------------------------------------------- the solve, on the cached targets

def test_the_solve_gives_the_cached_pose_from_the_squat_and_from_a_neighbour(stroke_cache, stroke_setup):
    """The optimiser itself, run here: sample 0 from the squat's two starts, and one sample of each phase from
    its predecessor, within the tolerance a second lap is held to."""
    z, st = stroke_cache, stroke_setup
    for k, starts in ((0, st.starts), (10, [stroke.unknowns(z['q'][9])]), (34, [stroke.unknowns(z['q'][33])])):
        u = stroke._solve(st, k, z['targets'][k], starts)
        assert np.abs(u[:2] - z['q'][k, :2]).max() * 1e3 < stroke.LAP_MM, k
        assert np.abs(u[2:] - stroke.unknowns(z['q'][k])[2:]).max() < stroke.LAP_DEG, k


def test_the_solve_is_the_spikes_and_a_solve_on_its_cap_is_refused(stroke_cache, stroke_setup, monkeypatch):
    z, seen = stroke_cache, {}

    def capped(fun, x0, **kw):
        seen.update(kw, fun=fun)
        return SimpleNamespace(x=x0, cost=1.0, status=0)
    monkeypatch.setattr(stroke, 'least_squares', capped)
    with pytest.raises(stroke.PoseSolveError, match=r'did not converge at sample 3 \(optimiser status 0\)'):
        stroke._solve(stroke_setup, 3, z['targets'][3], [stroke.unknowns(z['q'][2])])
    assert seen['fun'] is stroke.residuals and (seen['method'], seen['x_scale'], seen['max_nfev']) == ('trf', 'jac', 4000)
    assert np.array_equal(seen['bounds'][0], stroke.LO) and np.array_equal(seen['bounds'][1], stroke.HI)


def _replay(z, monkeypatch, first=None, second=None):
    """solve() with the optimiser replaced by the cached unknowns. ``first`` and ``second``: {sample: a change to
    its unknowns} on that lap."""
    calls = []

    def cached(setup, k, tg, starts):
        change = ((first, second)[len(calls) // 48] or {}).get(k, 0.0)
        calls.append(k)
        return stroke.unknowns(z['q'][k]) + change
    monkeypatch.setattr(stroke, '_solve', cached)
    return calls


def test_solve_keeps_the_second_lap_and_closes_the_cycle(stroke_cache, stroke_setup, monkeypatch):
    z = stroke_cache
    calls = _replay(z, monkeypatch)
    lines = []
    q, F, closure = stroke.solve(stroke_setup, z['targets'], log=lines.append)
    assert calls == list(range(48)) * 2
    assert np.array_equal(q, z['q']) and np.abs(F - z['frames']).max() < 1e-9 and np.allclose(closure, z['closure'], atol=1e-6)
    assert len(lines) == 1 and lines[0].startswith('pose solve: 48 samples twice round; largest closure 0.0593')


def test_a_sample_that_does_not_close_or_repeat_is_named(stroke_cache, stroke_setup, monkeypatch):
    z, e = stroke_cache, np.eye(10)
    _replay(z, monkeypatch, second={7: 1e-3 * e[0]})                 # the pelvis a millimetre along the rail
    with pytest.raises(stroke.PoseSolveError, match=r'^the pose solve did not close at sample 7 \(closure [01]\.\d{3} mm\)$'):
        stroke.solve(stroke_setup, z['targets'], log=quiet)
    _replay(z, monkeypatch, first={30: 0.05 * e[3]})                 # the first lap's lumbar 0.05° off the second's
    with pytest.raises(stroke.PoseSolveError, match=r'^the pose solve did not repeat at sample 30 on its second lap \('):
        stroke.solve(stroke_setup, z['targets'], log=quiet)
    assert (stroke.LAP_MM, stroke.LAP_DEG) == (0.01, 0.01)


def test_more_plantarflexion_than_is_modelled_is_refused_not_clipped(stroke_cache, stroke_setup, monkeypatch):
    z = stroke_cache
    q = z['q'][19].copy()
    q[5] = -50.0
    assert set(stroke.frames(stroke_setup, q)) == set(stroke.FRAMES)             # the limit itself is a pose
    q[5] = -50.5
    with pytest.raises(stroke.StrokeRefused, match='asks for 50.5° of ankle plantarflexion; the ankle is modelled to 50°'):
        stroke.frames(stroke_setup, q)
    _replay(z, monkeypatch, second={19: (-49.995 - z['q'][19, 5]) * np.eye(10)[5]})
    with pytest.raises(stroke.StrokeRefused, match="the pose at sample 19 sits on the ankle's limit of 50°"):
        stroke.solve(stroke_setup, z['targets'], log=quiet)
    T = z['targets'].copy()
    T[19, 2] = -51.0
    monkeypatch.setattr(stroke, '_solve', lambda *a: pytest.fail('a solve was started'))
    with pytest.raises(stroke.StrokeRefused, match='the data ask for 51.0° of ankle plantarflexion at sample 19'):
        stroke.solve(stroke_setup, T, log=quiet)
