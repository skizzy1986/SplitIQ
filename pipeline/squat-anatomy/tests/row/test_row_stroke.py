"""The rowing stroke (#759): the grid, the closing, the event rules, the timing and stroke v2's ends, girdle, layback
and pull on constructed inputs; the measured figures with the rowing data; and the committed cache
(pipeline/row/stroke.npz), which is what CI reads."""
import dataclasses
import inspect
import re
from types import SimpleNamespace

import numpy as np
import pytest

from row import references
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
    """On lines in the coaching order (errata row 33): the knee flat from sample 10, the elbow out by sample 25."""
    assert stroke.EVENTS == ('catch', 'trunkOpen', 'legsFlat', 'finish', 'armsOut', 'bodyOver') == tuple(stroke.RULES)
    ev = stroke.events(_T(knee=np.interp(K, [0, 10, 19, 48], [130, 5, 5, 130]),
                          elbow=np.interp(K, [0, 10, 19, 25, 48], [8, 8, 125, 8, 8])))
    assert ev == pytest.approx(np.array([0, 19 * 45 / 75, 10 * 115 / 125, 19, 19 + 6 * 110 / 117, 19 + 29 * 30 / 75]) / 48)
    assert 48 * ev == pytest.approx([0, 11.4, 9.2, 19, 24.641, 30.6], abs=5e-4)
    assert ev[3] == 0.3958333333333333


def test_events_refuses_either_phase_out_of_the_coaching_order():
    """Errata row 29: in the drive the legs are flat before the trunk opens, in the recovery the arms are out before
    the body is over; either phase out of that order is refused."""
    knee = np.interp(K, [0, 10, 19, 48], [130, 5, 5, 130])             # flat at 9.2
    elbow = np.interp(K, [0, 10, 19, 25, 48], [8, 8, 125, 8, 8])       # out at 19 + 6 * 110 / 117
    ev = stroke.events(_T(knee=knee, elbow=elbow))                     # the trunk opens at 11.4, is over at 30.6
    assert ev == pytest.approx(np.array([0, 11.4, 9.2, 19, 19 + 6 * 110 / 117, 30.6]) / 48)
    with pytest.raises(EngstromDataError, match="^the drive's events are out of order: legsFlat at sample 17.48, "
                                                "trunkOpen at 11.40$"):
        stroke.events(_T(elbow=elbow))
    with pytest.raises(EngstromDataError, match="^the recovery's events are out of order: armsOut at sample 46.26, "
                                                "bodyOver at 30.60$"):
        stroke.events(_T(knee=knee))


@pytest.mark.parametrize('change, message', [
    (dict(knee=np.full(49, 60.0)), 'legsFlat never happens: no position in the drive where knee flexion is 15° or less'),
    (dict(theta=np.interp(K, [0, 19, 48], [-45, -1, -45])), 'trunkOpen never happens'),
    (dict(theta=np.interp(K, [0, 10, 19, 48], [-45, 30, 30, 30])), 'bodyOver never happens'),
    (dict(elbow=np.interp(K, [0, 19, 48], [20, 125, 20])), 'armsOut never happens: no position in the recovery where elbow flexion'),
    # in the coaching order only bodyOver can fall on the closing sample: armsOut there would need bodyOver after it
    (dict(knee=np.interp(K, [0, 10, 19, 48], [130, 5, 5, 130]), theta=np.interp(K, [0, 19, 48], [-45, 30, 0]),
          elbow=np.interp(K, [0, 10, 19, 25, 48], [8, 8, 125, 8, 8])), 'bodyOver falls on the closing sample'),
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


def _share(c):
    return (c - c[0]) / (c[19] - c[0])


def test_ends_moves_one_end_keeps_every_share_and_elite_forms_the_hip_again():
    """Stroke v2 (V1): a column mapped affinely, its catch or finish to a value, every sample keeping its share of
    the way; elite takes the knee's catch to Rios's and the trunk line's finish where asked, and forms the hip."""
    T = _T()
    T[:, 1:4] = [[7.0, -3.0, 11.0]]
    E = stroke.ends(T, 0, catch=136.5)
    assert E[0, 0] == 136.5 and E[19, 0] == pytest.approx(T[19, 0], abs=1e-12) and np.array_equal(E[48], E[0])
    assert np.allclose(_share(E[:, 0]), _share(T[:, 0]), rtol=0, atol=1e-12)
    assert np.array_equal(E[:, 1:], T[:, 1:]) and np.allclose(stroke.ends(T, 4), T, rtol=0, atol=1e-12)
    E = stroke.ends(T, 4, finish=20.0)
    assert E[19, 4] == pytest.approx(20.0, abs=1e-12) and E[0, 4] == pytest.approx(T[0, 4], abs=1e-12)
    assert np.array_equal(E[48], E[0])
    assert np.allclose(_share(E[:, 4]), _share(T[:, 4]), rtol=0, atol=1e-12)
    a, b, c = 54.795, 0.3145, -0.5985
    L = stroke.elite(T, (a, b, c, 2.5), 20.0)
    assert L[0, 0] == stroke.KNEE_CATCH_DEG == 136.5 and L[19, 4] == pytest.approx(20.0, abs=1e-12)
    assert np.array_equal(L[48], L[0])
    assert np.allclose(L[:, 1], a + b * L[:, 0] + c * L[:, 4], rtol=0, atol=1e-12)
    assert np.array_equal(L[:, [2, 3, 5]], T[:, [2, 3, 5]])


def test_the_girdle_follows_the_trunk_lines_share_of_its_way():
    """Stroke v2 (V4): the girdle's share of its way from its catch angle to its finish angle is the trunk-line
    target's share, clipped to [0, 1]."""
    T = _T()
    g = stroke.girdle(T)                                              # a straight line: the linear schedule
    k = np.arange(49)
    linear = np.where(k <= 19, -10.0 + 22.015 * k / 19, 12.015 - 22.015 * (k - 19) / 29)
    assert g.shape == (49,) and g[0] == g[48] == -10.0 and g[19] == pytest.approx(12.015)
    assert np.allclose(g, linear, rtol=0, atol=1e-12)
    assert (stroke.GIRDLE_CATCH, stroke.GIRDLE_FINISH) == (-10.0, 12.015)
    held = stroke.girdle(_T(theta=np.interp(K, [0, 5, 19, 48], [-45, -45, 30, -45])))
    assert np.all(held[:6] == -10.0) and held[12] == pytest.approx(-10 + 22.015 * 7 / 14)
    over = stroke.girdle(_T(theta=np.interp(K, [0, 3, 19, 22, 48], [-45, -50, 30, 35, -45])))
    assert over[3] == -10.0 and over[22] == pytest.approx(12.015) and np.all((over >= -10.0) & (over <= 12.015 + 1e-12))
    for th in (20.0, 36.0):
        assert np.allclose(stroke.girdle(stroke.elite(T, (54.795, 0.3145, -0.5985, 2.5), th)), g, rtol=0, atol=1e-9)


def test_the_trunk_is_the_hip_to_shoulder_line_from_vertical_plus_back():
    st = SimpleNamespace(shoulder=np.array([0.0, 0.5, 0.1]))
    F = dict(femur_r=np.eye(4), thorax=np.eye(4))
    F['femur_r'][:3, 3] = [0.2, 0.4, 0.08]
    F['thorax'][:3, 3] = [0.2, 0.6, 0.0]                              # the shoulder straight over the hip
    assert stroke.trunk(F, st) == pytest.approx(0.0, abs=1e-12)
    F['thorax'][:3, 3] = [0.0, 0.6, 0.0]                              # behind it (the rower faces +x)
    assert stroke.trunk(F, st) == pytest.approx(np.degrees(np.arctan2(0.2, 0.7)), abs=1e-12) and stroke.trunk(F, st) > 0
    a = np.radians(30.0)                                              # the thorax turned back 30° about its origin
    F['thorax'][:3, :3] = [[np.cos(a), -np.sin(a), 0], [np.sin(a), np.cos(a), 0], [0, 0, 1]]
    F['thorax'][:3, 3] = F['femur_r'][:3, 3]
    assert stroke.trunk(F, st) == pytest.approx(30.0, abs=1e-12)


def test_layback_stops_at_the_first_solve_within_its_tolerance_and_refuses_after_the_last(monkeypatch):
    """Stroke v2 (V2): the trunk line's finish target starts 3.5° under the coaching line's (31° to 27.5°) and moves
    by each solve's miss; the first solve within 0.05° is the one kept."""
    asked, lines = [], []

    def solve(setup, T, log):
        asked.append(T[19, 4])
        return np.zeros((49, 12)), 'frames of solve %d' % len(asked), np.zeros(49)
    monkeypatch.setattr(stroke, 'solve', solve)
    monkeypatch.setattr(stroke, 'frames', lambda setup, q: None)
    trunks = iter([27.9, 27.53])
    monkeypatch.setattr(stroke, 'trunk', lambda F, setup: next(trunks))
    T29 = _T()
    T, q, F, closure = stroke.layback(None, T29, (0.0, 0.0, 0.0, 0.0), lines.append)
    assert asked == pytest.approx([26.5, 26.1]) and F == 'frames of solve 2' and T[19, 4] == asked[-1]
    assert T[0, 0] == stroke.KNEE_CATCH_DEG and np.array_equal(T29, _T()) and len(lines) == 2
    assert (stroke.LAYBACK_DEG, stroke.LAYBACK_TOL_DEG, stroke.LAYBACK_SOLVES, stroke.LAYBACK_START_DEG) == (
        27.5, 0.05, 4, 31.0)
    asked.clear()
    trunks = iter([28.0, 27.56, 27.45, 27.57])
    with pytest.raises(stroke.StrokeRefused, match=r'^the trunk leans back 27\.57° at the finish after 4 solves, '
                                                   r'\+0\.07° from the 27\.5° asked \(within 0\.05°\)$'):
        stroke.layback(None, T29, (0.0, 0.0, 0.0, 0.0), lines.append)
    assert len(asked) == 4


def test_the_v2_constants_name_their_sources():
    quotes = dict(references.resolve('rios2024')['quotes'])
    assert '136.5±5.4° (20)' in quotes['knee flexion at the catch'] and stroke.KNEE_CATCH_DEG == 136.5
    assert '+27.5±6.9° (20)' in quotes['thorax at the finish'] and stroke.LAYBACK_DEG == 27.5
    assert (stroke.ANKLE_YAW_DEG, stroke.TIBIA_ROT_DEG) == (20.0, 3.0)
    source = inspect.getsource(stroke)
    for name, keys in (('KNEE_CATCH_DEG', {'rios2024'}), ('LAYBACK_DEG', {'rios2024'}),
                       ('ANKLE_YAW_DEG', {'sheehan2010', 'fassbind2011', 'menadue2006'}),
                       ('TIBIA_ROT_DEG', {'almquist2011', 'chen2014'})):
        comment = re.search(rf'^{name} = [^#]*#(.*)$', source, re.M).group(1)
        assert set(re.findall(r'\b[a-z][A-Za-z]*\d{4}\b', comment)) == keys, name
        assert all(references.resolve(key) for key in keys)


def _tg(elbow, catch=59):
    """A constructed Targets with one waveform that matters (the elbow) and the others a ramp."""
    x = np.arange(101.0)
    mean = dict(knee=x, hip=x, ankle=x + 90, lower_back=x, upper_back=x, elbow=elbow, shoulder=x)
    return SimpleNamespace(mean=mean, theta=x, events=dict(catch=catch))


def test_the_pull_starts_at_trunkopen_and_ends_at_the_elbows_measured_end():
    """Stroke v2 (V9): the drive's arms window starts where the trunk line rises through vertical and ends at the
    elbow's measured 95 % passage; only the elbow moves, and only in the drive; the inputs are not changed."""
    x = np.arange(101.0)
    tg = _tg(np.interp(x, [0, 30, 59, 75, 97, 100], [120.0, 10, 8, 20, 118, 121]))
    idx = stroke.grid(59)
    win = dict(drive=dict(span=(59, 100), arms=((80.0, 97.0), (90.0, 97.0)), body=((70.0, 90.0), (75.0, 90.0))),
               recovery=dict(span=(0, 59), arms=((5.0, 40.0), (5.0, 20.0))))
    src = dict(arms=np.where(idx >= 59, 59 + (idx - 59) * 0.5, idx * 0.9), legs=idx.copy())
    T = _T()
    T[:, 1:4] = [[7.0, -3.0, 11.0]]
    T0, win0, src0 = T.copy(), {p: dict(w) for p, w in win.items()}, {s: a.copy() for s, a in src.items()}
    out, w, s = stroke.pull(T, tg, idx, win, src)
    a = 59 + 41 * 11.4 / 19                                           # the trunk line rises through 0 at 11.4
    assert w['drive']['arms'] == ((80.0, 97.0), (pytest.approx(a, abs=1e-12), 97.0))
    assert w['recovery'] == win['recovery'] and w['drive']['body'] == win['drive']['body']
    W = stroke.waves(tg)['elbow']
    for k in range(20):
        i = np.interp(idx[k], [59, a, 97, 100], [59, 80, 97, 100])
        assert s['arms'][k] == pytest.approx(i, abs=1e-12) and out[k, 5] == pytest.approx(np.interp(i, x, W), abs=1e-12)
    assert np.array_equal(s['arms'][20:48], src['arms'][20:48]) and np.array_equal(out[20:48], T[20:48])
    assert np.array_equal(out[:, :5], T[:, :5]) and np.array_equal(out[48], out[0])
    assert np.array_equal(s['legs'], src['legs'])
    assert np.array_equal(T, T0) and win == win0 and all(np.array_equal(src[k], src0[k]) for k in src)
    with pytest.raises(EngstromDataError, match=r"^the pull cannot start at trunkOpen: the trunk line never passes "
                                                r"vertical in the drive, and the elbow's measured pull ends at sample "
                                                r"17\.61$"):
        stroke.pull(_T(theta=np.interp(K, [0, 19, 48], [-45, -1, -45])), tg, idx, win, src)
    with pytest.raises(EngstromDataError, match=r'passes vertical at sample 18\.00, and the elbow\'s measured pull '
                                                r'ends at sample 17\.61$'):
        stroke.pull(_T(theta=np.interp(K, [0, 18, 19, 48], [-45, 0, 30, -45])), tg, idx, win, src)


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
def test_the_measured_targets_fail_the_coaching_order_and_the_elbows_spread_is_the_records(data):
    """Errata row 29: on the measured timing the trunk opens before the legs are flat."""
    root, tg = data
    idx = stroke.grid(59)
    with pytest.raises(EngstromDataError, match="^the drive's events are out of order: legsFlat at sample 13.71, "
                                                "trunkOpen at 12.50$"):
        stroke.events(stroke.targets(tg, idx))
    sd = stroke.on_grid(engstrom.subject_sd(root, 'elbow'), idx)
    assert sd[19] == pytest.approx(24.1, abs=0.05) and sd[0] == pytest.approx(23.1, abs=0.3)     # #753: 124.7 ± 24.1


@pytest.mark.rowing_data
def test_the_coaching_windows_run_back_to_back_in_the_sequence_all_scaled_alike(data):
    _, tg = data
    win = stroke.windows(stroke.waves(tg), 59)
    want = dict(drive=dict(legs=(64.97, 76.41), body=(76.41, 88.92), arms=(88.92, 97.23)),
                recovery=dict(arms=(4.83, 23.74), body=(23.74, 38.10), legs=(38.10, 53.70)))
    for phase, span in (('drive', (59, 100)), ('recovery', (0, 59))):
        w, seq = win[phase], stroke.SEQUENCE[phase]
        meas, coach = [w[s][0] for s in seq], [w[s][1] for s in seq]
        assert w['span'] == span and seq == (('legs', 'body', 'arms') if phase == 'drive' else ('arms', 'body', 'legs'))
        assert coach[0][0] == min(m[0] for m in meas) and coach[-1][1] == pytest.approx(max(m[1] for m in meas))
        assert all(coach[i][1] == coach[i + 1][0] for i in range(len(seq) - 1))              # back to back
        scale = [(c[1] - c[0]) / (m[1] - m[0]) for c, m in zip(coach, meas)]
        assert np.allclose(scale, scale[0], rtol=0, atol=1e-12) and scale[0] < 1
        for s in seq:
            assert w[s][1] == pytest.approx(want[phase][s], abs=0.01), (phase, s)


@pytest.mark.rowing_data
def test_coaching_reads_each_curve_at_its_segments_warped_index_and_forms_the_hip(data):
    _, tg = data
    idx = stroke.grid(59)
    T, win, hipfit, src = stroke.coaching(tg, idx)
    W = stroke.waves(tg)
    for s in stroke.LEAD:
        for k, i in enumerate(idx):
            w = win['drive' if i >= 59 else 'recovery']
            (t5, t95), (a, b) = w[s]
            assert src[s][k] == np.interp(i, [w['span'][0], a, b, w['span'][1]], [w['span'][0], t5, t95, w['span'][1]])
    for j, name in enumerate(stroke.TARGETS):
        if name != 'hip':
            assert np.array_equal(T[:, j], np.interp(src[stroke.SEGMENT[name]], np.arange(101), W[name])), name
    a, b, c, rms = hipfit
    assert (round(a, 3), round(b, 4), round(c, 4), round(rms, 2)) == (54.795, 0.3145, -0.5985, 2.50)
    assert np.array_equal(T[:, 1], a + b * T[:, 0] + c * T[:, 4]) and np.array_equal(T[48], T[0])


@pytest.mark.rowing_data
def test_the_pull_on_the_data_starts_at_trunkopen_and_returns_the_cached_targets(data, stroke_cache):
    """Stroke v2 (V9) on the cached targets: the drive's arms window from trunkOpen to the elbow's measured 95 %
    passage; the recovery's stays where the coaching sequence put it; pull of the cache gives the cache back."""
    root, tg = data
    idx = stroke.grid(59)
    _, win, _, src = stroke.coaching(tg, idx)
    T, w, s = stroke.pull(stroke_cache['targets'], tg, idx, win, src)
    (t5, t95), (a, b) = w['drive']['arms']
    assert (a, b) == pytest.approx((85.25, 97.23), abs=0.01) and b == t95 and (t5, t95) == win['drive']['arms'][0]
    assert (a - 59) * 19 / 41 == pytest.approx(48 * stroke.events(T)[1], abs=1e-9)
    assert w['recovery']['arms'][1] == pytest.approx((4.83, 23.74), abs=0.01) and w['recovery'] == win['recovery']
    assert win['drive']['arms'][1] == pytest.approx((88.92, 97.23), abs=0.01)             # its input is not changed
    assert np.allclose(T, stroke_cache['targets'], rtol=0, atol=1e-12)
    sd = stroke.on_grid(engstrom.subject_sd(root, 'elbow'), s['arms'])
    assert np.allclose(stroke_cache['elbow_sd'], sd, rtol=0, atol=1e-12)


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


def test_sample_48_is_sample_0_and_the_knee_is_rioss_at_the_catch(stroke_cache):
    z = stroke_cache
    for k in ('q', 'frames', 'idx', 'targets', 'closure', 'girdle', 'elbow_sd'):
        assert np.array_equal(z[k][48], z[k][0]), k
    assert np.array_equal(z['q'][:, 9], z['targets'][:, 0]) and not z['q'][:, 11:].any()
    assert np.array_equal(z['idx'], stroke.grid(59))
    assert z['q'][0, 9] == pytest.approx(136.5, abs=1e-9) and z['q'][19, 9] == pytest.approx(4.64, abs=0.01)


def test_the_trunk_leans_back_as_asked_and_the_shin_never_passes_vertical(stroke_cache, stroke_setup):
    """Stroke v2 (V2, V3): the trunk readout (D8) within 0.05° of 27.5° at the finish, and its catch; the shin,
    talus to tibia origin from horizontal (90° vertical, over 90° toward the flywheel), at its largest at the catch."""
    z, st = stroke_cache, stroke_setup
    F = [stroke.frames(st, q) for q in z['q'][:48]]
    trunk = np.array([stroke.trunk(f, st) for f in F])
    assert abs(trunk[19] - stroke.LAYBACK_DEG) < stroke.LAYBACK_TOL_DEG and trunk[0] == pytest.approx(-26.43, abs=0.01)
    v = np.array([f['tibia_r'][:3, 3] - f['talus_r'][:3, 3] for f in F])
    shin = np.degrees(np.arctan2(v[:, 1], -v[:, 0]))
    assert shin[0] == pytest.approx(89.02, abs=0.01) and shin.max() <= 90.0 and shin.argmax() == 0


def test_the_girdle_is_the_trunk_lines_schedule(stroke_cache):
    z = stroke_cache
    assert np.allclose(z['girdle'], stroke.girdle(z['targets']), rtol=0, atol=1e-9)
    assert z['girdle'][8] == pytest.approx(-8.9, abs=0.1)


def test_the_knees_stay_over_the_feet(stroke_cache, stroke_setup):
    """Stroke v2 (V5): with the ankle hinge yawed 20° and the shank turned 3°, the eversion the feet need stays
    within Menadue's mean + 1 SD (18.5°), and within 11.1° over the mid-stroke; the catch knee sits within ±10 mm of
    the hip-ankle line (+ lateral)."""
    from row.stages.stroke import _knee_offset
    z, st = stroke_cache, stroke_setup
    assert (st.model.ank_yaw, st.model.tib_rot) == (stroke.ANKLE_YAW_DEG, stroke.TIBIA_ROT_DEG) == (20.0, 3.0)
    eversion = -z['q'][:48, 10]
    assert eversion.max() == pytest.approx(17.88, abs=0.01) and eversion.max() <= 18.5
    assert eversion[9:39].max() <= 11.1
    off = _knee_offset(st, stroke.frames(st, z['q'][0]))
    assert off == pytest.approx(-7.8, abs=0.1) and abs(off) <= 10


def test_the_cached_elbow_follows_the_pull(stroke_cache):
    """Stroke v2 (V9) on the cache: the elbow at samples 12 to 19, the drive's largest step, the recovery's first
    sample inside the hinge's window, and the elbow's spread read on the pull's source indices."""
    z = stroke_cache
    elbow = z['targets'][:, 5]
    assert elbow[12:20] == pytest.approx([13.2, 18.0, 30.3, 49.9, 76.2, 104.0, 121.6, 124.7], abs=0.05)
    step = np.abs(np.diff(elbow[:20]))
    assert step.max() == pytest.approx(27.80, abs=0.01) and step.argmax() == 16
    assert elbow[31] == pytest.approx(13.4, abs=0.05)
    sd = z['elbow_sd']
    assert (sd[19], sd[0], sd[14]) == (pytest.approx(24.1, abs=0.05), pytest.approx(23.3, abs=0.1),
                                       pytest.approx(21.4, abs=0.05))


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
    the pinned model file's range. What the feet need of it is eversion (negative), at most 17.88°."""
    z, st = stroke_cache, stroke_setup
    lo, hi = st.foot['board']
    sub = z['q'][:48, 10]
    assert stroke.SUBTALAR_DEG == 35.0 and np.all(np.abs(sub) <= stroke.SUBTALAR_DEG)
    assert sub.max() < 0 and sub.min() == pytest.approx(-17.88, abs=0.01)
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
    assert 0 < ev['legsFlat'] < ev['trunkOpen'] < ev['finish']                   # the drive's coaching order
    assert ev['finish'] < ev['armsOut'] < ev['bodyOver'] < 1                     # the recovery's
    assert [stroke.EVENTS[i] for i in z['order']] == ['catch', 'legsFlat', 'trunkOpen', 'finish', 'armsOut', 'bodyOver']
    assert np.array_equal(z['events'], stroke.events(z['targets']))
    assert z['events'] == pytest.approx([0, 0.2534, 0.1642, 19 / 48, 0.6333, 0.6913], abs=5e-4)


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
    assert len(lines) == 1 and lines[0].startswith('pose solve: 48 samples twice round; largest closure 0.0740')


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
