"""Q3a: top-4 DQS weights reproduce the squat's posed upper body (spec §5a). Needs the STLs."""
import numpy as np
import pytest

from row.spike import upper
from row.model.squatdata import load_shipped
from squat.inputs import STL_BUILD, STL_UPPER

pytestmark = pytest.mark.stl


@pytest.fixture(scope='module')
def q3a(ctx, paths, need_stl):
    need_stl(STL_BUILD + STL_UPPER)
    u3 = dict(np.load(paths.v3 / 'upper3.npz'))
    return upper.compute(ctx, np.load(paths.v3 / 'armik4_x.npy'), np.load(paths.v3 / 'st_W.npy'), u3,
                         load_shipped(paths)), u3


def test_top4_keeps_four_and_sums_to_one():
    W = np.array([[0.4, 0.3, 0.1, 0.1, 0.06, 0.04], [1, 0, 0, 0, 0, 0]], float)
    W4, dropped, nnz = upper.top4(W)
    assert ((W4 > 0).sum(1) <= 4).all() and np.allclose(W4.sum(1), 1)
    assert dropped[0] == pytest.approx(0.1) and dropped[1] == 0 and list(nnz) == [6, 1]


def test_reb_table_read_from_upper3():
    reb = upper.reb_parts()
    assert len(reb) == 6 and all(k.startswith(('Deltoid', 'Pectoralis major')) for k in reb)


def test_st_and_lb_within_threshold(q3a):
    (rows, _), _ = q3a
    for k in ('st kept', 'lb'):
        assert rows[k]['rms'] <= 1.0 and rows[k]['max'] <= 4.0, (k, rows[k])
    assert rows['st kept']['rows_gt4'] > 0


def test_rebuilt_parts_reproduce(q3a):
    (rows, ur), u3 = q3a
    assert len(ur.parts) == 6
    for name, mi, og, V, F, w in ur.parts:
        assert len(V) == int((u3['SM'] == mi).sum()), name
        assert rows[name]['max'] < 0.01, (name, rows[name])


def test_pose_upper_at_the_squat_arm_is_upper3(q3a, ctx, paths):
    (rows, ur), u3 = q3a
    C = ctx.arm.transforms(np.load(paths.v3 / 'armik4_x.npy'))
    for k in ur.gk:
        C.setdefault(k, np.eye(4))
    st, lb = upper.pose_upper(ur, C, upper.mt(C, ctx.arm.Tcur, ctx.base.tg))
    assert st.shape == u3['S'].shape
    assert np.linalg.norm(st - u3['S'], axis=1).max() < 0.0025 and np.abs(lb - u3['L']).max() < 1e-9


# ---------------------------------------------------------------- row/model/upper.py: the stroke's upper body (#759, §2.9)

from core.dqs import dqs  # noqa: E402
from row import references  # noqa: E402
from row.model import curveskin as cs  # noqa: E402
from row.model import stroke as model_stroke  # noqa: E402
from row.model import upper as model_upper  # noqa: E402
from row.skinfixture import dense  # noqa: E402


@pytest.fixture(scope='module')
def rig(shipped, ctx, armik_cache, need_stl):
    need_stl(STL_BUILD)
    return model_upper.rig(shipped, ctx, model_upper.grip_of(armik_cache['C'][0], ctx.skin.gk))


def test_at_the_base_configuration_st_and_lb_rest_where_they_are(rig):
    I = {n: np.eye(4) for n in set(model_upper.ST_FRAMES) | set(rig.lb_frames)}
    st, lb = model_upper.pose(rig, I)
    assert np.abs(st - rig.st).max() < 1e-9 and np.abs(lb - rig.lb).max() < 1e-9


def test_the_bone_split_keeps_every_thoraxR_vertex_and_the_slots_are_dense(rig, ctx):
    assert sum(len(V) for V, _, _ in rig.bones.values()) == len(ctx.base.pr)
    assert set(rig.bones) == {'thoraxR'} | set(model_upper.ST_FRAMES[1:])
    assert np.array_equal(dense(rig.st_bi, rig.st_bw, len(model_upper.ST_FRAMES)), rig.st_W)
    assert np.array_equal(dense(rig.lb_bi, rig.lb_bw, len(rig.lb_frames)), rig.lb_W)


def test_the_lb_blend_is_the_chained_route_within_1_5_mm_at_the_catch(rig, shipped, ctx, stroke_cache, armik_cache):
    """E4: the squat's lb set posed the spike's way (the arm in the thorax's space, then the trunk's two-frame
    blend) against the one blend over the trunk and arm frames, quantised to four slots."""
    grip = model_upper.grip_of(armik_cache['C'][0], ctx.skin.gk)
    _, _, L, WL, _ = model_upper.weights(ctx, grip)
    F = model_upper.arm_frames({n: stroke_cache['frames'][0, j] for j, n in enumerate(model_stroke.FRAMES)},
                               armik_cache['C'][0])
    C = armik_cache['C'][0][:model_upper.NFIX]
    lbm = shipped.meta['lbs']
    chained = cs.blend_trunk(dqs(L, WL, list(C)), shipped.arr['lb_i0'], shipped.arr['lb_w'],
                             np.stack([F[n] for n in lbm['frames']]))
    assert np.linalg.norm(model_upper.pose(rig, F)[1] - chained, axis=1).max() < 1.5e-3


def test_every_attachment_names_a_muscle_of_its_set_frames_of_that_set_and_its_quote(rig, shipped):
    names = [m['name'] for m in shipped.meta['muscles']]
    quoted = dict(references.resolve('gray1918')['quotes'])
    for name, (og, ig) in model_upper.ATTACH.items():
        m = names.index(name)
        frames = model_upper.ST_FRAMES if m in rig.st_mid else rig.lb_frames
        assert m in rig.st_mid or m in rig.lb_mid, name
        assert og in frames and ig in frames, name
    assert set(quoted) == set(model_upper.ATTACH)


def test_the_cached_growth_with_the_squats_weights_is_the_rigs(rig, upper_cache, stroke_cache, armik_cache):
    """Spec-759 errata row 22: the squat's own weights' worst surface growth stored in upper.npz is the rig's; a
    muscle kept on the squat's weights keeps the squat's slots."""
    from row.stages import upper as upper_stage
    poses = upper_stage.poses(stroke_cache, armik_cache)
    G, S = model_upper.growth_table(rig, poses, upper_cache['mids'])
    assert np.allclose(G, upper_cache['before_growth'], rtol=0, atol=1e-12)
    # The cached sample is checked by value: where samples tie in the last bits, argmax may name another (CI, #940).
    for j, m in enumerate(upper_cache['mids']):
        s = int(upper_cache['before_growth_at'][j])
        assert abs(model_upper.growth_at(rig, poses, m, s) - G[j]) <= 1e-12, (int(m), int(S[j]), s)
    for m in upper_cache['kept']:
        key, rows, _ = model_upper.muscle_rows(rig, int(m))
        bi, bw = (rig.st_bi, rig.st_bw) if key == 'st' else (rig.lb_bi, rig.lb_bw)
        assert np.array_equal(upper_cache[f'{key}_bi'][rows], bi[rows]), m
        assert np.array_equal(upper_cache[f'{key}_bw'][rows], bw[rows]), m
