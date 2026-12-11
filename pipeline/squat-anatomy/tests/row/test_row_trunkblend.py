"""The trunk blend (#906): made-up muscles, no STL needed."""
import numpy as np
import pytest

from row.model import trunkblend as tb
from row.model.squatdata import TRUNK
from row.model.upper import ATTACH
from row.skinfixture import dense, pack_slots

UP = ('pelvis_rest', 'thorax')
DOWN = ('thorax', 'pelvis_rest')
T = np.r_[np.linspace(0.0, 1.0, 1201), np.random.default_rng(906).uniform(0.0, 1.0, 4000)]


def test_the_three_muscles_run_from_one_end_of_the_chain_to_the_other():
    assert [ATTACH[m] for m in tb.MUSCLES] == [DOWN, UP, UP]
    assert tb.LEVELS == tuple(f for f in TRUNK if f != 'L1')


@pytest.mark.parametrize('degree,most', [(2, 3), (3, 4)])
@pytest.mark.parametrize('pair', [UP, DOWN])
def test_the_weights_sum_to_1_on_at_most_three_frames_four_on_the_fallback(pair, degree, most):
    W = tb.levels(T, pair, degree)
    assert W.shape == (len(T), 6) and (W >= 0).all()
    assert np.abs(W.sum(1) - 1).max() < 1e-12
    used = (W > 0).sum(1)
    assert used.max() == most and used.min() >= 1


def test_level_k_gets_the_quadratic_b_spline_at_x_minus_k_and_the_direction_mirrors():
    W = tb.levels(np.array([0.5, 0.5 + 1 / 12, 0.25, 0.05]), UP)               # x = -0.5 + 6 t
    assert W[0] == pytest.approx([0, 0, 0.5, 0.5, 0, 0], abs=1e-12)            # x = 2.5
    assert W[1] == pytest.approx([0, 0, 0.125, 0.75, 0.125, 0], abs=1e-12)    # x = 3.0
    assert W[2] == pytest.approx([0.125, 0.75, 0.125, 0, 0, 0], abs=1e-12)    # x = 1.0
    assert W[3] == pytest.approx([0.245 + 0.71, 0.045, 0, 0, 0, 0], abs=1e-12)  # x = -0.2: level -1's 0.245 on 0
    for degree in (2, 3):
        assert np.abs(tb.levels(T, DOWN, degree) - tb.levels(1 - T, UP, degree)).max() < 1e-12


@pytest.mark.parametrize('degree', [2, 3])
def test_an_end_group_rides_its_own_frame_alone(degree):
    for pair, ends in ((UP, (0, 5)), (DOWN, (5, 0))):
        W = tb.levels(np.array([0.0, 1.0]), pair, degree)
        for row, k in zip(W, ends):
            assert row[k] == pytest.approx(1, abs=1e-12) and not np.delete(row, k).any(), (pair, k)
        bi, bw = pack_slots(W)
        assert bi[:, 0].tolist() == list(ends) and (bw[:, 0] == 255).all() and not bw[:, 1:].any()
    # upper.handover's t in an insertion group is d_o / (d_o + 1e-9), a hair under 1: packed, it is the frame alone
    near = tb.levels(np.array([1 - 1e-8]), UP, degree)
    assert near[0, 5] >= 0.99
    bi, bw = pack_slots(near)
    assert (bi[0, 0], bw[0, 0]) == (5, 255) and not bw[0, 1:].any()


def test_l1_is_never_written_and_level_5_is_the_thorax():
    frames = TRUNK + ('scapula_r',)
    W = tb.weights(T, UP, frames)
    assert not W[:, frames.index('L1')].any() and not W[:, -1].any()
    assert np.array_equal(W[:, [frames.index(f) for f in tb.LEVELS]], tb.levels(T, UP))
    assert np.abs(W.sum(1) - 1).max() < 1e-12


@pytest.mark.parametrize('pair', [('thorax', 'thorax'), ('pelvis_rest', 'pelvis_rest'), ('pelvis_rest', 'L3'),
                                  ('L1', 'pelvis_rest'), ('scapula_r', 'thorax')])
def test_a_muscle_with_another_end_frame_or_both_ends_on_one_frame_is_refused(pair):
    with pytest.raises(tb.BlendRefused, match='Made-up muscle'):
        tb.levels(T, pair, muscle='Made-up muscle')


def test_only_the_quadratic_and_its_one_fallback_are_built():
    with pytest.raises(ValueError, match='degree 4'):
        tb.levels(T, UP, 4)


@pytest.mark.parametrize('degree,most', [(2, 3), (3, 4)])
def test_pack_round_trip(degree, most):
    frames = TRUNK + ('scapula_r',)
    W = tb.weights(T, DOWN, frames, degree)
    bi, bw = pack_slots(W)
    back = dense(bi, bw, len(frames))
    assert (bw.astype(int).sum(1) == 255).all() and (bw > 0).sum(1).max() <= most
    assert np.abs(back - W).max() < 1 / 255
    assert not back[:, frames.index('L1')].any() and not back[:, -1].any()
    assert np.array_equal(pack_slots(back), (bi, bw))
