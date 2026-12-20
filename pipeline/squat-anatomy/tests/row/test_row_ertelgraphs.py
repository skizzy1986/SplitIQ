"""Measured rowers' arms as graph readings (row/model/ertelgraphs.py, #956): the curves as data, and the two ways a
stroke's samples are placed on the paper's cycle. No data is fetched."""
import numpy as np
import pytest

from row import references
from row.model import ertelgraphs as eg


def test_the_curves_are_closed_readings_over_one_cycle_with_a_spread_at_every_point():
    assert eg.CYCLE[0] == 0.0 and eg.CYCLE[-1] == 100.0 and len(eg.ELBOW) == len(eg.CYCLE) == 9
    assert eg.ELBOW[0] == eg.ELBOW[-1]
    assert set(eg.CURVES) == {'bend', 'tilt', 'out', 'ante'}
    for name, (cycle, mean, sd) in eg.CURVES.items():
        assert len(cycle) == len(mean) == len(sd) and cycle[0] == 0.0 and cycle[-1] == 100.0, name
        assert list(cycle) == sorted(cycle) and mean[0] == mean[-1] and sd[0] == sd[-1], name
        assert min(sd) >= 10.0, name                        # the paper's rowers differ by tens of degrees
    assert (eg.ELBOW[eg.STRAIGHT], eg.ELBOW[eg.BENT]) == (min(eg.ELBOW), max(eg.ELBOW)) == (14.0, 95.0)
    ref = references.resolve('ertel2023')
    assert 'by eye' in ref['locator'] and 'Non-commercial' in dict(ref['quotes'])['the licence']


def test_a_reading_is_linear_between_the_graphs_points_and_wraps():
    """The paper's finish (50 %) and its most bent elbow (62.5 %), as read off Fig. 3."""
    assert eg.at(50.0) == dict(bend=(24.0, 18.0), tilt=(-16.0, 16.0), out=(53.0, 28.0), ante=(2.0, 35.0))
    assert eg.at(62.5) == dict(bend=(26.0, 16.0), tilt=(-10.5, 12.0), out=(71.0, 19.0), ante=(-13.0, 25.0))
    assert eg.at(6.25)['out'] == (22.0, 22.0) and eg.at(112.5) == eg.at(12.5) and eg.at(100.0) == eg.at(0.0)
    assert (eg.elbow_at(12.5), eg.elbow_at(62.5), eg.elbow_at(56.25)) == (14.0, 95.0, 82.5)


def test_the_elbows_progress_is_0_at_its_straightest_and_1_at_its_most_bent():
    assert eg.progress([8.0, 5.0, 65.0, 125.0]).tolist() == [0.025, 0.0, 0.5, 1.0]


def test_by_the_elbows_phase_the_papers_own_elbow_sits_on_the_papers_own_cycle():
    """A stroke whose elbow is the paper's at the paper's eight points is placed at those points: the bending half
    from the straightest elbow of the drive to the finish, the straightening half the rest, the catch among them."""
    elbow = np.array(eg.ELBOW[:-1])                         # the catch (21), ..., the most bent at sample 5, ...
    assert eg.elbow_phase(elbow, 5) == pytest.approx(eg.CYCLE[:-1], abs=1e-12)
    # twice the range and an offset change nothing: only how far the elbow is through its own range counts
    assert eg.elbow_phase(2.0 * elbow + 30.0, 5) == pytest.approx(eg.CYCLE[:-1], abs=1e-12)
    # the same bend is two phases: 70 degrees on the way in is the paper's finish, on the way out 77 % of its cycle
    out = eg.elbow_phase(np.array([21.0, 14.0, 70.0, 95.0, 70.0, 43.0]), 3)
    assert out[2] == pytest.approx(50.0) and out[4] == pytest.approx(75.0 + 12.5 * 4.0 / 31.0)
    # the model's finish, the dataset's most bent elbow, reads the paper's largest flare: after the paper's finish
    assert out[3] == 62.5 and eg.at(out[3])['out'][0] == max(eg.CURVES['out'][1])


def test_by_the_papers_events_a_sample_sits_by_the_share_of_the_handles_travel_it_has_covered():
    cycle, catch, finish = eg.event_phase([1.0, 0.75, 0.5, 0.0, 0.5])
    assert (catch, finish) == (0, 3) and cycle.tolist() == [0.0, 12.5, 25.0, 50.0, 75.0]
    # the catch is where the handle is furthest forward, wherever the samples start
    cycle, catch, finish = eg.event_phase([0.5, 1.0, 0.75, 0.5, 0.0])
    assert (catch, finish) == (1, 4) and cycle.tolist() == [75.0, 0.0, 12.5, 25.0, 50.0]


def test_the_drives_scores_are_distances_from_the_papers_mean_in_its_own_spread():
    """Known answers: the paper's mean scores 0 at every sample of the drive, a stroke 1.5 SD above it 1.5, and one
    that leaves 2 SD at one sample is seen there."""
    hx = np.array([0.6, 0.62, 0.5, 0.3, 0.0, -0.4, -0.75, -0.3, 0.3])
    cycle, catch, finish = eg.event_phase(hx)
    assert (catch, finish) == (1, 6)
    ref = [eg.at(c) for c in cycle]
    for off in (0.0, 1.5):
        drive, z = eg.drive_scores(hx, {q: np.array([r[q][0] + off * r[q][1] for r in ref]) for q in eg.CURVES})
        assert drive == [1, 2, 3, 4, 5, 6] and set(z) == set(eg.CURVES)
        assert all(s == pytest.approx(off, abs=1e-12) for q in z for s in z[q])
    tilt = np.array([r['tilt'][0] for r in ref])
    tilt[4] -= 2.5 * ref[4]['tilt'][1]
    drive, z = eg.drive_scores(hx, dict(tilt=tilt))
    assert np.flatnonzero(np.abs(z['tilt']) > 2.0).tolist() == [drive.index(4)] and z['tilt'][3] == pytest.approx(-2.5)
