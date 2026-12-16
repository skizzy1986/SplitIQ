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
    return model_upper.rig(shipped, ctx, model_upper.grip_of(armik_cache['C'][0], ctx.skin.gk),
                           model_upper.thumb_of(armik_cache['C'][0], armik_cache['mc1'][0], ctx.skin.gk))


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


# ---------------------------------------------------------------- #906: the trunk blend, the thigh list, the rigid rule

# sha256 over upper.npz as #759 committed it (its own sha256 6c1ac4f1...8db0): each array of KEPT, its name then its
# bytes, lb's slots cut to the rows of every muscle but the trunk blend's three; and each of the three's own slots
# (its lb_bi rows' bytes, then its lb_bw rows')
KEPT = ('st_rest', 'st_bi', 'st_bw', 'st_idx', 'st_mid', 'st_tw', 'st_frames', 'lb_rest', 'lb_bi', 'lb_bw', 'lb_idx',
        'lb_mid', 'lb_frames', 'bone_groups', 'bone_V', 'bone_F', 'bone_pid', 'bone_gid')
KEPT_SHA256 = 'df1c1354e4c8eb93f4ab34ac98f3d066d8c2a1cc55e5725defc07bfa0d42713c'
OWN_SLOTS_SHA256 = {'External oblique': 'f1f97a547b5e67b7b5c4d7eaf822063c0974fe9d0c2490bda4c1a2a634237566',
                    'Internal oblique': '2d3db54bb8be4ca0828e2468d80dbac22cb364df52d029a004cc934e3b4c2147',
                    'Quadratus lumborum': '92d0060eca56d54481563b16fc957305d83a61e51269167f7b9bfaf7c4e49d75'}
CATCH = (45, 46, 47, 0, 1, 2, 3)        # the samples about the catch, where the thigh is in the front of the trunk


def _cache_rig(z):
    from types import SimpleNamespace
    lbf = tuple(str(n) for n in z['lb_frames'])
    bones = {}
    for i, g in enumerate(str(n) for n in z['bone_groups']):
        sel = z['bone_gid'] == i
        local = np.full(len(sel), -1, np.int64)
        local[sel] = np.arange(sel.sum())
        bones[g] = (z['bone_V'][sel], local[z['bone_F'][(z['bone_gid'][z['bone_F']] == i).all(1)]], z['bone_pid'][sel])
    return SimpleNamespace(st=z['st_rest'], st_W=dense(z['st_bi'], z['st_bw'], len(model_upper.ST_FRAMES)),
                           st_idx=z['st_idx'], st_mid=z['st_mid'], lb=z['lb_rest'], lb_bi=z['lb_bi'], lb_bw=z['lb_bw'],
                           lb_W=dense(z['lb_bi'], z['lb_bw'], len(lbf)), lb_idx=z['lb_idx'], lb_mid=z['lb_mid'],
                           lb_frames=lbf, bones=bones)


def test_only_the_trunk_blends_three_muscles_have_weights_other_than_before_906(upper_cache, shipped):
    """#906: rectus abdominis, iliocostalis thoracis and every other muscle keep the weights #759 committed, byte for
    byte (the st and lb sets and the bone split, lb's slots cut to every muscle but the three). One of the three that
    fell back keeps its own slots from then too."""
    import hashlib

    from row.model import trunkblend
    z, names = upper_cache, [m['name'] for m in shipped.meta['muscles']]
    ids = [names.index(n) for n in trunkblend.MUSCLES]
    three = np.isin(z['lb_mid'], ids)
    h = hashlib.sha256()
    for k in KEPT:
        h.update(k.encode())
        h.update(np.ascontiguousarray(z[k][~three] if k in ('lb_bi', 'lb_bw') else z[k]).tobytes())
    assert h.hexdigest() == KEPT_SHA256
    assert [int(m) for m in z['blend']] == ids
    for n, m, r in zip(trunkblend.MUSCLES, ids, z['blend_rung']):
        rows = z['lb_mid'] == m
        own = hashlib.sha256(np.ascontiguousarray(z['lb_bi'][rows]).tobytes()
                             + np.ascontiguousarray(z['lb_bw'][rows]).tobytes()).hexdigest()
        assert (own == OWN_SLOTS_SHA256[n]) == (r == 0), n


def test_the_blended_slots_are_the_trunk_blend_of_its_rung(upper_cache, shipped):
    """#906: each of the three that ends on a rung of the blend holds exactly upper.blend_candidates' slots for that
    rung, recomputed from the cache's own rest mesh and bone split and the shipped squat's bones."""
    from scipy.spatial import cKDTree

    from row.model import trunkblend
    z, names = upper_cache, [m['name'] for m in shipped.meta['muscles']]
    rig = _cache_rig(z)
    trees = {g: cKDTree(model_upper.bone_rest(shipped, rig, g)) for g in trunkblend.ENDS}
    for m, r in zip(z['blend'], z['blend_rung']):
        c = model_upper.blend_candidates(shipped, rig, names, int(m), trees)
        bi, bw = c.slots[model_upper.RUNGS.index(int(r))]
        assert np.array_equal(z['lb_bi'][c.rows], bi) and np.array_equal(z['lb_bw'][c.rows], bw), names[m]
        assert len(c.rows) == {'External oblique': 1305, 'Internal oblique': 891, 'Quadratus lumborum': 223}[names[m]]


def test_the_thigh_rows_are_the_femur_at_the_catch_as_the_cache_measures_it(upper_cache, shipped):
    """#906: a row names a part of the femur and exactly the samples at which it is more than 3.0 mm inside the
    muscle (2 dp) with the weights the cache holds, all about the catch; its worst is the deepest there."""
    from row import thigh_contact
    from row.model import judge
    names = [m['name'] for m in shipped.meta['muscles']]
    D = upper_cache['thigh_depth']
    assert D.shape == (48, len(thigh_contact.THIGH))
    for j, (muscle, part, samples, worst) in enumerate(thigh_contact.THIGH):
        assert muscle in names and part.split(':')[0] == 'femur_r', (muscle, part)
        over = tuple(s for s in range(48) if judge.over(D[s, j], 3.0))
        assert sorted(samples) == list(over) and set(samples) <= set(CATCH), (muscle, part)
        assert worst == round(float(D[list(over), j].max()), 2), (muscle, part)
    assert len({(m, p) for m, p, _, _ in thigh_contact.THIGH}) == len(thigh_contact.THIGH)


def test_upper_misses_holds_no_trunk_row_but_a_fallback_and_no_rigid_muscle(upper_cache, shipped):
    """#906: the trunk muscles' rows have left the pinned list (the thigh's to row/thigh_contact.py; iliocostalis
    thoracis, held rigid, reads 0.00) but for one of the trunk blend's three that kept the weights it had; a muscle
    held rigid reads 0.00 against its own rest volume."""
    from row import upper_misses
    from row.model import trunkblend
    names = [m['name'] for m in shipped.meta['muscles']]
    pinned = {m for m, _, _, _ in upper_misses.MISSES}
    fell_back = {names[m] for m, r in zip(upper_cache['blend'], upper_cache['blend_rung']) if r == 0}
    assert pinned & {'Rectus abdominis', 'Iliocostalis thoracis', *trunkblend.MUSCLES} <= fell_back
    held = {names[m] for m in upper_cache['rigid']}
    assert 'Iliocostalis thoracis' in held and not pinned & held
    j = {int(m): i for i, m in enumerate(upper_cache['mids'])}
    for m in upper_cache['rigid']:
        assert np.abs(np.round(upper_cache['after_dv'][:, j[int(m)]], 2)).max() == 0, names[m]
