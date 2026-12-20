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
from core.geom import inv  # noqa: E402
from row import references  # noqa: E402
from row.model import armrow  # noqa: E402
from row.model import curveskin as cs  # noqa: E402
from row.model import judge  # noqa: E402
from row.model import stroke as model_stroke  # noqa: E402
from row.model import upper as model_upper  # noqa: E402
from row.skinfixture import dense  # noqa: E402
from row.thresholds import IK_PEN_OK  # noqa: E402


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
    assert tuple(rig.bones) == model_upper.BONE_GROUPS == ('thoraxR', *model_upper.ST_FRAMES[1:], *judge.FINGER_GROUPS)
    assert np.array_equal(dense(rig.st_bi, rig.st_bw, len(model_upper.ST_FRAMES)), rig.st_W)
    assert np.array_equal(dense(rig.lb_bi, rig.lb_bw, len(rig.lb_frames)), rig.lb_W)


def test_the_bone_split_is_the_squats_thoraxR_at_rest_and_each_finger_bone_is_a_group_of_its_own(rig, ctx):
    """#956: nothing in the split is posed. Each group's vertices are the squat's thoraxR rest vertices of its
    parts, in the squat's order, and its triangles the squat's own. The thumb's first metacarpal and each of the 14
    phalanges is one part and one group; hand_r is left with the carpals and the second to fifth metacarpals."""
    pr, pid, faces = ctx.base.pr, np.asarray(ctx.base.pidr), np.asarray(ctx.base.ir, np.int64)
    parts = {g: sorted(set(p.tolist())) for g, (_, _, p) in rig.bones.items()}
    assert len(rig.bones) == 22 and len(judge.FINGER_GROUPS) == 15
    assert parts['mc1_r'] == [11] and [parts[f'ph{q}_r'] for q in range(16, 30)] == [[q] for q in range(16, 30)]
    assert parts['hand_r'] == [3, 4, 5, 6, 7, 8, 9, 10, 12, 13, 14, 15]
    assert sorted(q for g in ('hand_r', *judge.FINGER_GROUPS) for q in parts[g]) == list(ctx.arm.HP)
    seen = 0
    for g, (V, F, p) in rig.bones.items():
        m = np.isin(pid, parts[g])
        assert np.array_equal(V, pr[m]) and np.array_equal(p, pid[m]), g
        assert np.array_equal(np.flatnonzero(m)[F], faces[m[faces[:, 0]]]), g
        seen += len(F)
    assert seen == len(faces)
    for q in ctx.arm.HP:                # the hand's parts are the arm solve's own vertices
        g = model_upper.finger_group(q) or 'hand_r'
        assert np.array_equal(rig.bones[g][0][rig.bones[g][2] == q], ctx.arm.HV[q]), q


def test_the_lb_blend_is_the_chained_route_within_1_5_mm_at_the_catch(rig, shipped, ctx, stroke_cache, armik_cache):
    """E4: the squat's lb set posed the spike's way (the arm in the thorax's space, then the trunk's two-frame
    blend) against the one blend over the trunk and arm frames, quantised to four slots."""
    grip = model_upper.grip_of(armik_cache['C'][0], ctx.skin.gk)
    _, _, L, WL, _ = model_upper.weights(ctx, grip)
    F = model_upper.arm_frames({n: stroke_cache['frames'][0, j] for j, n in enumerate(model_stroke.FRAMES)},
                               armik_cache['C'][0], armik_cache['mc1'][0])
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
    # #956: a muscle of NO_SHARE has its quote too, names frames of its set, and takes no weight from them
    for name, drop in model_upper.NO_SHARE.items():
        m = names.index(name)
        key, rows, _ = model_upper.muscle_rows(rig, m)
        frames, W = (model_upper.ST_FRAMES, rig.st_W) if key == 'st' else (rig.lb_frames, rig.lb_W)
        assert set(drop) <= set(frames) and not W[rows][:, [list(frames).index(f) for f in drop]].any(), name
    assert set(quoted) == set(model_upper.ATTACH) | set(model_upper.NO_SHARE)
    assert not set(model_upper.ATTACH) & set(model_upper.NO_SHARE)


def test_the_cached_growth_with_the_squats_weights_is_the_rigs(rig, upper_cache, stroke_cache, armik_cache):
    """Spec-759 errata row 22: the squat's own weights' worst surface growth stored in upper.npz is the rig's; a
    muscle kept on the squat's weights keeps the squat's slots. #956: the cache's sets hold the muscles judged only,
    so a muscle's rows there are found by its id."""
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
        cached = upper_cache[f'{key}_mid'] == m
        assert np.array_equal(upper_cache[f'{key}_bi'][cached], bi[rows]), m
        assert np.array_equal(upper_cache[f'{key}_bw'][cached], bw[rows]), m


def test_the_cache_is_the_rig_cut_in_two(rig, upper_cache, ctx):
    """#956: upper.npz's st and lb are the rig's vertices of the muscles judged, in the rig's order, each with its
    rest position; the muscles left out are the rest of the rig under withheld_*, with the weights the rig is built
    with (never repaired or blended), and their triangles numbered among their own vertices. That rest is the row
    rig's, which is the squat's but for the vertices weighted to a finger: 1,013 of st's, in seven muscles of the
    forearm, all left out, stand where the recorded catch grip puts them, up to 50.1 mm from the squat's rest, and
    their fingers' share of weight is on the hand. No vertex of lb is weighted to a finger. The bone split is the
    rig's, group after group."""
    z = upper_cache
    out = np.isin(rig.st_mid, z['withheld']), np.isin(rig.lb_mid, z['withheld'])
    for key, rest, bi, bw, idx, mid, left in (('st', rig.st, rig.st_bi, rig.st_bw, rig.st_idx, rig.st_mid, out[0]),
                                              ('lb', rig.lb, rig.lb_bi, rig.lb_bw, rig.lb_idx, rig.lb_mid, out[1])):
        for prefix, rows in ((key, ~left), (f'withheld_{key}', left)):
            assert np.abs(z[f'{prefix}_rest'] - rest[rows]).max() <= 1e-12, prefix
            assert np.array_equal(z[f'{prefix}_mid'], mid[rows]), prefix
            local = np.cumsum(rows) - 1
            assert np.array_equal(z[f'{prefix}_idx'], local[idx[rows[idx].all(1)]]), prefix
            assert not (rows[idx].any(1) & ~rows[idx].all(1)).any(), prefix
        assert np.array_equal(z[f'withheld_{key}_bi'], bi[left]) and np.array_equal(z[f'withheld_{key}_bw'], bw[left])
    assert np.array_equal(z['st_tw'], rig.st_tw[~out[0]]) and np.array_equal(z['withheld_st_tw'], rig.st_tw[out[0]])
    assert tuple(str(f) for f in z['lb_frames']) == rig.lb_frames
    assert (len(z['withheld']), len(z['withheld_st_rest']), len(z['withheld_lb_rest'])) == (46, 15595, 1282)
    base = ctx.base
    names = [m['name'] for m in base.meta['muscles']]
    stm, lbm = base.man['st_meta'], base.meta['lbs']
    own = ~np.isin(base.arr['st_mid'], [names.index(n) for n in model_upper.rebuilt_parts()])
    squat_st = (base.arr['st_pos'].astype(float) * stm['s'] + np.array(stm['c']))[own]
    squat_lb = base.arr['lb_pos'].astype(float) * lbm['s'] + np.array(lbm['c'])
    off = np.linalg.norm(rig.st[:len(squat_st)] - squat_st, axis=1)
    folded = np.flatnonzero(off > 1e-9)
    assert len(squat_st) == 15305 and len(folded) == 1013 and round(off.max() * 1e3, 1) == 50.1
    assert np.isin(rig.st_mid[folded], z['withheld']).all()
    assert sorted(names[m] for m in set(rig.st_mid[folded].tolist())) == [
        'Extensor digitorum', 'Extensor indicis', 'Extensor pollicis longus', 'Flexor digitorum profundus',
        'Flexor digitorum superficialis (humeroulnar head)', 'Flexor pollicis longus', 'Palmaris longus']
    fingered = np.load(ctx.paths.require('v3/st_W.npy', 'fixed'))[own][:, model_upper.NFIX:].sum(1) > 0
    assert np.array_equal(np.flatnonzero(fingered), folded) and np.array_equal(rig.lb, squat_lb)
    # the bone split, group after group
    groups = [str(g) for g in z['bone_groups']]
    assert groups == list(model_upper.BONE_GROUPS)
    for i, g in enumerate(groups):
        sel = z['bone_gid'] == i
        assert np.abs(z['bone_V'][sel] - rig.bones[g][0]).max() <= 1e-12, g
        assert np.array_equal(z['bone_pid'][sel], rig.bones[g][2]), g
        mine = (z['bone_gid'][z['bone_F']] == i).all(1)
        assert np.array_equal(z['bone_F'][mine] - np.flatnonzero(sel)[0], rig.bones[g][1]), g


def _drawn_hand(bones, F, arm):
    """Each of the hand's parts (the arm's HP) as the split bones are drawn at the frames F: {part id: (n, 3)}, each
    on its own group's frame."""
    out = {}
    for q in arm.HP:
        g = model_upper.finger_group(q) or 'hand_r'
        V, _, pid = bones[g]
        out[q] = judge.apply(F[g], V[pid == q])
    return out


def _in_the_handle(P, arm, T_thorax, c, u):
    """The hand's parts P (world) against the handle: how far each stands past its flesh allowance (m; 0 where no
    point of it does), and the rule's hand-in-handle term for them (armrow.terms' ``pen``). ``c``, ``u``: the grip's
    line in the thorax's rest space (armrow.grip_line)."""
    Ti = inv(T_thorax)
    past = {q: np.maximum(0, arm.MARG[q] - (armrow.along(judge.apply(Ti, P[q]), c, u)[1] - arm.RB)) for q in P}
    return {q: float(d.max()) for q, d in past.items()}, float(sum(armrow.PEN_W * np.sum(d ** 2) for d in past.values()))


def test_the_hand_that_is_drawn_is_the_hand_the_arm_solve_posed(upper_cache, arm_stroke, catch_grip, stroke_cache,
                                                                armik_cache):
    """#956: at each of the 48 samples every vertex of the hand's 27 bones, drawn from upper.npz's bone split on its
    group's frame, is where the arm's own transforms put it at the solved pose (within a nanometre). So the drawn
    hand reads what the solved hand reads on the rule's hand-in-handle level: the same term at every sample, inside
    its level, no bone more than 0.63 mm past its flesh allowance. The known answer is the hand these frames
    replaced, every finger bone carried by the hand's frame in the catch grip: the same hand at the catch, and past
    the level at samples 16 to 25, by up to 54 times at sample 20, where the index finger's middle bone stands
    3.16 mm past its allowance."""
    from row.stages import upper as upper_stage
    st, z = arm_stroke, armik_cache
    bones = _cache_rig(upper_cache).bones
    v = np.c_[z['x'], z['thumb_base'], z['handle_x']]
    hand0, pen_at = z['C'][0][model_upper.NFIX - 1], armrow.TERMS.index('pen')
    off, worst, kept = 0.0, 0.0, {}
    for k, F in enumerate(upper_stage.poses(stroke_cache, z)):
        p = armrow.problem(st, k, catch_grip)
        arm, C = p.arm, p.arm.transforms(v[k, :23])
        c, u = armrow.grip_line(p.T_thorax, v[k, 23], z['handle_y'][k], p.bend)
        drawn = _drawn_hand(bones, F, arm)
        off = max(off, max(np.abs(drawn[q] - judge.apply(p.T_thorax @ arm.bone_T(C, q), arm.HV[q])).max()
                           for q in arm.HP))
        past, pen = _in_the_handle(drawn, arm, p.T_thorax, c, u)
        assert pen == pytest.approx(z['terms'][k, pen_at], rel=1e-9) and pen <= IK_PEN_OK, k
        worst = max(worst, max(past.values()))
        carried = {g: F['hand_r'] @ inv(hand0) @ (z['mc1'][0] if g == 'mc1_r' else z['C'][0][model_upper.NFIX + j - 1])
                   for j, g in enumerate(judge.FINGER_GROUPS)}
        kept[k] = _in_the_handle(_drawn_hand(bones, {**F, **carried}, arm), arm, p.T_thorax, c, u)
        if k == 0:
            assert kept[k][1] == pytest.approx(pen, rel=1e-9)
    assert off < 1e-9 and round(worst * 1e3, 2) == 0.63
    assert [k for k, (_, pen) in kept.items() if pen > IK_PEN_OK] == list(range(16, 26))
    k = max(kept, key=lambda k: kept[k][1])
    q = max(kept[k][0], key=kept[k][0].get)
    assert (k, q, round(kept[k][0][q] * 1e3, 2), round(kept[k][1] / IK_PEN_OK)) == (20, 17, 3.16, 54)
    assert arm_stroke.arms[0].CH['index'][2] == 17


def test_the_trapezius_transverse_part_takes_no_weight_from_the_humerus(rig, shipped, ctx, armik_cache, stroke_cache,
                                                                         motion_cache, upper_cache):
    """#956 (NO_SHARE): the squat's weights give 36 of the part's 422 vertices 1 to 9 parts in 255 of the humerus,
    on which Gray (1918) gives the muscle no fibre. Without that share none of them changes the side its blend takes
    the humerus on (all 36 did), none moves more than 2.57 mm at any sample, and the muscle's deepest vertex in bone
    is the 1.91 mm at sample 23 it was."""
    from row import skinfixture as sf
    from row.model import motion
    from row.stages import upper as upper_stage
    names = [m['name'] for m in shipped.meta['muscles']]
    grip = model_upper.grip_of(armik_cache['C'][0], ctx.skin.gk)
    whole = model_upper.rig(shipped, ctx, grip, no_share={})
    m, hum = names.index('Trapezius (transverse part)'), model_upper.ST_FRAMES.index('humerus_r')
    rows = np.flatnonzero(rig.st_mid == m)
    share = whole.st_W[rows, hum]
    changed = np.flatnonzero((whole.st_bi != rig.st_bi).any(1) | (whole.st_bw != rig.st_bw).any(1))
    assert len(rows) == 422 and len(changed) == 36 and np.array_equal(changed, rows[share > 0])
    assert sorted(set(np.round(share[share > 0] * 255).astype(int).tolist())) == [1, 2, 3, 4, 5, 6, 7, 9]
    assert not rig.st_W[rows, hum].any() and (rig.st_bw[rows].astype(int).sum(1) == 255).all()
    assert np.array_equal(whole.lb_bi, rig.lb_bi) and np.array_equal(whole.lb_bw, rig.lb_bw)
    assert np.array_equal(whole.st, rig.st) and np.array_equal(whole.st_idx, rig.st_idx)
    poses = upper_stage.poses(stroke_cache, armik_cache)
    rest = rig.st[changed]
    moved = [np.linalg.norm(dqs(rest, whole.st_W[changed], Ms) - dqs(rest, rig.st_W[changed], Ms), axis=1).max()
             for Ms in ([F[n] for n in model_upper.ST_FRAMES] for F in poses)]
    assert round(max(moved) * 1e3, 2) == 2.57 and int(np.argmax(moved)) == 19

    def sides(r):
        meta = dict(S=[k / 48 for k in range(49)], frames=list(motion.FRAMES),
                    sets=dict(st=dict(frames=list(model_upper.ST_FRAMES))))
        arrays = dict(frames=motion_cache['frames'].astype('<f4'), st_bi=r.st_bi[rows], st_bw=r.st_bw[rows])
        return [b for b in sf.blend_sides(dict(meta=meta), arrays, 'st') if b['steps']]
    before = sides(whole)
    assert sorted({(b['pivot'], b['influence']) for b in before}) == [('clavicle_r', 'humerus_r'),
                                                                      ('scapula_r', 'humerus_r')]
    assert len(np.unique(np.concatenate([b['vertices'] for b in before]))) == 36 and sides(rig) == []
    j = upper_cache['mids'].tolist().index(m)
    depth = upper_cache['after_depth'][:, j]
    assert round(float(depth.max()), 2) == 1.91 and int(depth.argmax()) == 23
    assert np.array_equal(upper_cache['st_bi'][upper_cache['st_mid'] == m], rig.st_bi[rows])


# docs/SIMPLIFICATIONS.md, row 32: the written muscles that take weight from the shoulder blade or the collarbone
# without ending on it, as (muscle, frame): (its vertices with that share, the largest share in 255ths, and how far a
# vertex would sit from where it is drawn with the share dropped and the rest renormalised, mm at 2 dp)
BORROWED = {('Serratus posterior superior', 'scapula_r'): (120, 169, 15.79),
            ('Iliocostalis cervicis', 'scapula_r'): (53, 119, 10.00),
            ('Iliocostalis lumborum', 'scapula_r'): (47, 79, 3.19),
            ('Longissimus thoracis', 'scapula_r'): (218, 68, 5.51),
            ('Trapezius (transverse part)', 'clavicle_r'): (133, 227, 5.26),
            ('Serratus anterior', 'clavicle_r'): (211, 149, 10.47),
            ('Scalenus anterior', 'clavicle_r'): (20, 3, 0.11)}
# and those that end on the bone they take weight from
ENDS_THERE = {('Trapezius (transverse part)', 'scapula_r'), ('Trapezius (ascending part)', 'scapula_r'),
              ('Levator scapulae', 'scapula_r'), ('Serratus anterior', 'scapula_r'),
              ('Sternocleidomastoid', 'clavicle_r')}


def test_the_written_muscles_take_no_weight_from_the_arm_and_seven_borrow_from_the_shoulder(upper_cache, shipped,
                                                                                           stroke_cache, armik_cache):
    """#956: no vertex of upper.npz's st or lb (what the build writes) takes weight from the upper arm, the forearm
    or the hand, so nothing written follows the arm's pose. Twelve (muscle, bone) pairs take weight from the
    shoulder blade or the collarbone; in seven the muscle does not end on that bone, and the register lists them
    with these figures."""
    from row.stages import upper as upper_stage
    z, names = upper_cache, [m['name'] for m in shipped.meta['muscles']]
    poses = upper_stage.poses(stroke_cache, armik_cache)
    found, pairs = {}, set()
    for key in ('st', 'lb'):
        frames = [str(f) for f in z[f'{key}_frames']]
        bi, bw = z[f'{key}_bi'], z[f'{key}_bw']
        W = dense(bi, bw, len(frames))
        assert not W[:, [frames.index(f) for f in frames if f in ('humerus_r', 'ulna_r', 'radius_r', 'hand_r')]].any()
        for m in np.unique(z[f'{key}_mid']):
            rows = np.flatnonzero(z[f'{key}_mid'] == m)
            for frame in ('clavicle_r', 'scapula_r'):
                share = W[rows, frames.index(frame)] if frame in frames else np.zeros(len(rows))
                if not share.any():
                    continue
                pairs.add((names[m], frame))
                if (names[m], frame) not in BORROWED:
                    continue
                bi2, bw2, named = model_upper.without_shares(bi, bw, frames, rows, (frame,))
                was, now = W[named], dense(bi2[named], bw2[named], len(frames))
                rest = z[f'{key}_rest'][named]
                moved = max(np.linalg.norm(dqs(rest, was, Ms) - dqs(rest, now, Ms), axis=1).max()
                            for Ms in ([F[n] for n in frames] for F in poses))
                found[names[m], frame] = (int((share > 0).sum()), int(round(share.max() * 255)),
                                          round(moved * 1e3, 2))
    assert pairs == set(BORROWED) | ENDS_THERE
    assert found == BORROWED and sum(n for n, _, _ in BORROWED.values()) == 802


# ---------------------------------------------------------------- #906: the trunk blend, the thigh list, the rigid rule

# sha256 over the muscles' arrays of upper.npz as #759 committed them (that cache's own sha256 6c1ac4f1...8db0), with
# st and lb cut to the muscles the row judges (#956; judge.cut, as stage upper cuts them): each array of KEPT, its
# name then its bytes, leaving out lb's slots of the trunk blend's three muscles (#906) and st's slots of the
# trapezius's transverse part (#956, NO_SHARE). The same recipe over the cache on main before #956, cut the same way,
# gives this hash. The bone split is not in it: #956 gave each finger bone a group of its own, and
# test_the_bone_split_is_the_squats_thoraxR_at_rest_and_each_finger_bone_is_a_group_of_its_own holds every bone to
# the squat's rest, vertex for vertex. And each of the three's own slots (its lb_bi rows' bytes, then its lb_bw
# rows')
KEPT = ('st_rest', 'st_bi', 'st_bw', 'st_idx', 'st_mid', 'st_tw', 'st_frames', 'lb_rest', 'lb_bi', 'lb_bw', 'lb_idx',
        'lb_mid', 'lb_frames')
KEPT_SHA256 = '05647e83500c9dbc629f27db4203e7da507759031b65f533a8382f6a731458cb'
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
    """#906: rectus abdominis, iliocostalis thoracis and every other muscle the row judges keep the weights #759
    committed, byte for byte (the st and lb sets, lb's slots cut to every muscle but the three). One of the three
    that fell back keeps its own slots from then too. #956 changed one thing in these arrays, and it is left out of
    the hash: the trapezius's transverse part gave up the humerus's share
    (test_the_trapezius_transverse_part_takes_no_weight_from_the_humerus)."""
    import hashlib

    from row.model import trunkblend
    z, names = upper_cache, [m['name'] for m in shipped.meta['muscles']]
    ids = [names.index(n) for n in trunkblend.MUSCLES]
    three = np.isin(z['lb_mid'], ids)
    transverse = z['st_mid'] == names.index('Trapezius (transverse part)')
    rows = {'lb_bi': ~three, 'lb_bw': ~three, 'st_bi': ~transverse, 'st_bw': ~transverse}
    assert (three.sum(), transverse.sum()) == (2419, 422)
    h = hashlib.sha256()
    for k in KEPT:
        h.update(k.encode())
        h.update(np.ascontiguousarray(z[k][rows[k]] if k in rows else z[k]).tobytes())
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
