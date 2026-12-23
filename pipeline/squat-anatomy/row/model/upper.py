"""The upper body as dual-quaternion sets (#759, D10): rest positions, weights and slots for the shoulder and
arm muscles (st) and the trunk muscles that reach the arm (lb), and the arm's bones split out of the squat's
right-thorax group so that they can move. Everything here is modelled.

Rest space. The thorax's rest space with the arm in the base configuration: every arm transform the identity,
the shoulder girdle's parameters zero. st rests where the base page has it, except the six deltoid and pectoral
parts the squat rebuilds from their BodyParts3D STLs: those rest where squat/stages/upper3.py puts them at that
configuration (called, not copied). lb rests where the base page has it, in the trunk's shared rest space.

Frames. thorax, clavicle_r, scapula_r, humerus_r, ulna_r, radius_r, hand_r; an arm frame is the thorax frame times
that group's arm transform. The bones of the fingers and the thumb have frames of their own (judge.FINGER_GROUPS,
#956): the thumb's first metacarpal and each of the 14 phalanges is a bone group at the squat's rest, on the thorax
frame times the transform the arm solve gives that bone at that sample. So the hand that is drawn is the hand whose
limits the solve held, at every sample, and its grip loosens as the solve's does. The muscles' sets do not name
those frames: a muscle vertex weighted to a finger group has its rest position pre-posed by the catch grip of that
group (its transform relative to the hand at the catch) and its weight moved to the hand. Every such vertex belongs
to a muscle the row's data leaves out (row/withheld.py), so nothing drawn keeps the catch grip.

Starting weights. The squat's own: st_W for the st vertices it keeps; for the six rebuilt parts the two-frame
weight upper3 gives each vertex, read back from upper3 itself by posing it with a pure translation of the humerus
(a dual-quaternion blend of two transforms that differ by a translation t moves a vertex by its weight times t);
for lb, upper3's smoothed proximity weights, the thorax's share spread over the trunk's two-frame blend. The shares
of NO_SHARE, which no attachment backs, are taken out of them (#956, #998).

Each set is stored as four slots per vertex (row/skinfixture.py:pack_slots) and posed from them: what is judged
is what the web runtime will draw, to the quantisation step.
"""
import ast
import dataclasses
import inspect
from dataclasses import dataclass
from types import SimpleNamespace

import numpy as np
import scipy.sparse as sps
from scipy.sparse.csgraph import dijkstra
from scipy.spatial import cKDTree

from core.dqs import dqs
from core.geom import inv
from core.skin import adjacency, group_of_pid, smooth
from row.model import collide, judge, trunkblend
from row.model.rowarm import MC1
from row.thresholds import UPPER_MAX_DEPTH_MM, VOLUME_BAND_PTS
from row.model.squatdata import TRUNK
from row.skinfixture import dense, pack_slots
from squat.stages import upper3
from squat.stages._io import quiet

ST_FRAMES = ('thorax',) + judge.ARM_GROUPS
# the bone groups the squat's thoraxR is split into: what remains of it, the six arm groups, the 15 finger groups
BONE_GROUPS = ('thoraxR',) + judge.ARM_GROUPS + judge.FINGER_GROUPS
# core.skin's group keys for those seven frames; the 14 after them are the finger and thumb groups
FRAME_OF = dict(thx='thorax', cla='clavicle_r', sca='scapula_r', hum='humerus_r', uln='ulna_r', rad='radius_r',
                hand='hand_r')
NFIX = len(FRAME_OF)
TCUR_OF = dict(cla=38, sca=37, hum=0)        # the part ids upper3 registers the three origin bones by
PROBE_M = 1e-3                               # the translation the rebuilt parts' weights are read with

# §2.9's attachments, modelled: per muscle judged on its length (a watertight muscle whose weights reach more than
# one frame) and per muscle repaired, the bone group its origin is on and the one its insertion is on, as Gray
# (1918) describes them; one quote per muscle in row/references.py (gray1918). The skull, the cervical vertebrae
# and the ribs all ride the thorax frame here, and the fingers ride the hand.
ATTACH = {
    'Trapezius (descending part)': ('thorax', 'clavicle_r'),
    'Rhomboid major': ('thorax', 'scapula_r'),
    'Rhomboid minor': ('thorax', 'scapula_r'),
    'Subclavius': ('thorax', 'clavicle_r'),
    'Scalenus anterior': ('thorax', 'thorax'),
    'Teres major': ('scapula_r', 'humerus_r'),
    'Teres minor': ('scapula_r', 'humerus_r'),
    'Infraspinatus': ('scapula_r', 'humerus_r'),
    'Supraspinatus': ('scapula_r', 'humerus_r'),
    'Coracobrachialis': ('scapula_r', 'humerus_r'),
    'Biceps brachii (long head)': ('scapula_r', 'radius_r'),
    'Biceps brachii (short head)': ('scapula_r', 'radius_r'),
    'Triceps brachii (long head)': ('scapula_r', 'ulna_r'),
    'Triceps brachii (medial head)': ('humerus_r', 'ulna_r'),
    'Anconeus': ('humerus_r', 'ulna_r'),
    'Flexor carpi radialis': ('humerus_r', 'hand_r'),
    'Flexor digitorum superficialis (radial head)': ('radius_r', 'hand_r'),
    'Pronator teres (humeral head)': ('humerus_r', 'radius_r'),
    'Pronator teres (ulnar head)': ('ulna_r', 'radius_r'),
    'Supinator': ('humerus_r', 'radius_r'),
    'Abductor pollicis longus': ('ulna_r', 'hand_r'),
    'Extensor pollicis longus': ('ulna_r', 'hand_r'),
    'External oblique': ('thorax', 'pelvis_rest'),
    'Internal oblique': ('pelvis_rest', 'thorax'),
    'Quadratus lumborum': ('pelvis_rest', 'thorax'),
    'Iliocostalis thoracis': ('thorax', 'thorax'),
    'Latissimus dorsi': ('thorax', 'humerus_r'),
    'Pectoralis minor': ('thorax', 'scapula_r'),
    'Deltoid (acromial part)': ('scapula_r', 'humerus_r'),
    'Deltoid (clavicular part)': ('clavicle_r', 'humerus_r'),
    'Pectoralis major (clavicular part)': ('clavicle_r', 'humerus_r'),
    'Pectoralis major (sternocostal part)': ('thorax', 'humerus_r'),
    'Pectoralis major (abdominal part)': ('thorax', 'humerus_r'),
    'Subscapularis': ('scapula_r', 'humerus_r'),
    'Brachialis': ('humerus_r', 'ulna_r'),
    'Triceps brachii (lateral head)': ('humerus_r', 'ulna_r'),
    'Brachioradialis': ('humerus_r', 'radius_r'),
    'Extensor digitorum': ('humerus_r', 'hand_r'),
    'Extensor carpi ulnaris (humeral head)': ('humerus_r', 'hand_r'),
    'Extensor carpi ulnaris (ulnar head)': ('ulna_r', 'hand_r'),
    'Palmaris longus': ('humerus_r', 'hand_r'),
    'Flexor carpi ulnaris (ulnar head)': ('ulna_r', 'hand_r'),
    'Flexor digitorum superficialis (humeroulnar head)': ('humerus_r', 'hand_r'),
    'Flexor digitorum profundus': ('ulna_r', 'hand_r'),
    'Extensor indicis': ('ulna_r', 'hand_r'),
    # missing a rule with the squat's weights only once the forearm pronates on the overhand grip (errata row 23)
    'Extensor carpi radialis longus': ('humerus_r', 'hand_r'),
    'Extensor carpi radialis brevis': ('humerus_r', 'hand_r'),
    'Flexor carpi ulnaris (humeral head)': ('humerus_r', 'hand_r'),
    'Flexor pollicis longus': ('radius_r', 'hand_r'),
    'Pronator quadratus': ('ulna_r', 'radius_r'),
    # missing a rule with the squat's weights only on stroke v2's poses (spec-759-stroke-v2), worst at the catch
    'Rectus abdominis': ('pelvis_rest', 'thorax'),
}
ANCHOR_W = 0.99                              # §2.9: a muscle's end is its vertices weighted at least this to a group

# The shares no attachment backs: {muscle: the frames it takes no weight from}. The squat's weights are spread by
# nearness to bone. They give some vertices of the trapezius's transverse part a few hundredths of the humerus, on
# which the muscle has no fibre: Gray (1918) inserts its middle fibers into the acromion and the spine of the scapula
# (row/references.py, gray1918). On the stroke's arm that share changed the side the blend takes the humerus on (#956).
# They give four muscles of the back a share of the shoulder blade and scalenus anterior a share of the collarbone,
# and the stroke moves both bones: with the share a vertex was drawn up to 15.79 mm from where the bones its muscle
# is on carry it (#998). Gray gives each of the five its ends on the spine, the ribs or the pelvis, and names
# neither bone among them (the same entry, one quote a muscle; his Longissimus dorsi is the thoracic part). Two
# shares of the same kind stay, both of the collarbone: without it the trapezius's transverse part and serratus
# anterior each sit more than 3.0 mm inside that bone (docs/SIMPLIFICATIONS.md, #998).
NO_SHARE = {'Trapezius (transverse part)': ('humerus_r',),
            'Serratus posterior superior': ('scapula_r',),
            'Iliocostalis cervicis': ('scapula_r',),
            'Iliocostalis lumborum': ('scapula_r',),
            'Longissimus thoracis': ('scapula_r',),
            'Scalenus anterior': ('clavicle_r',)}


@dataclass(frozen=True, eq=False)
class Rig:
    """The upper body at rest, ready to pose."""
    st: np.ndarray          # (n, 3) rest positions, thorax rest space
    st_bi: np.ndarray       # (n, 4) slots: indices into ST_FRAMES
    st_bw: np.ndarray       # (n, 4) and weights out of 255
    st_W: np.ndarray        # (n, 7) the slots as dense weights: what is posed
    st_idx: np.ndarray      # (m, 3) triangles
    st_mid: np.ndarray      # (n,) muscle id
    st_tw: np.ndarray       # (n,) tendon weight
    lb: np.ndarray          # (n, 3) rest positions, trunk rest space
    lb_bi: np.ndarray
    lb_bw: np.ndarray
    lb_W: np.ndarray        # (n, len(lb_frames))
    lb_frames: tuple        # the seven trunk frames, then the arm frames lb touches
    lb_idx: np.ndarray
    lb_mid: np.ndarray
    bones: dict             # group -> (V (n, 3) rest, F (m, 3), part id (n,)), in BONE_GROUPS' order


def rebuilt_parts():
    """upper3's table of the parts it rebuilds (name -> (FMA id, origin group, kind)), read from its source."""
    for node in ast.walk(ast.parse(inspect.getsource(upper3))):
        if isinstance(node, ast.Assign) and any(getattr(t, 'id', None) == 'REB' for t in node.targets):
            return ast.literal_eval(node.value)
    raise LookupError('REB not found in squat/stages/upper3.py')


def _posed_by(ctx, C):
    """upper3 run with the arm's group transforms set to C (a group it does not name is the identity)."""
    arm = SimpleNamespace(Tcur=ctx.girdle.tcur, BAR=np.load(ctx.paths.require('v3/bar_seat.npy', 'fixed')),
                          RB=ctx.base.meta['bar']['r'], transforms=lambda x: dict(C))
    probe = SimpleNamespace(base=ctx.base, arm=arm, skin=ctx.skin, stl=ctx.stl)
    return upper3.compute(probe, None, np.load(ctx.paths.require('v3/st_W.npy', 'fixed')), log=quiet)


def _translation(t):
    M = np.eye(4)
    M[:3, 3] = t
    return M


def rebuilt_weights(ctx):
    """Per st vertex of upper3's output, the weight upper3 puts on the humerus for a rebuilt part (nan elsewhere).

    upper3 poses a rebuilt vertex by a dual-quaternion blend of its origin bone's registration and the
    humerus's. With the arm transforms chosen so that both registrations become the identity, and then with the
    humerus's a pure translation t, the vertex moves by its weight times t. The abdominal slip of pectoralis
    major is not blended but carried by its neighbour's surface, and tucked under it; the same reading gives it
    the weight of the surface that carries it."""
    tcur, tg = ctx.girdle.tcur, ctx.base.tg
    undo = {g: inv(tcur[p] @ inv(tg)) for g, p in TCUR_OF.items()}
    t = np.array([PROBE_M, 0.0, 0.0])
    still = _posed_by(ctx, undo)
    moved = _posed_by(ctx, {**undo, 'hum': _translation(t) @ undo['hum']})
    names = [m['name'] for m in ctx.base.meta['muscles']]
    w = np.full(len(still.S), np.nan)
    for name in rebuilt_parts():
        sel = still.SM == names.index(name)
        w[sel] = np.clip((moved.S[sel] - still.S[sel]) @ t / (t @ t), 0.0, 1.0)
    return w


def lb_weights(ctx, L, faces):
    """upper3's weights for the lb set (squat/stages/upper3.py: proximity to the bone groups, smoothed four
    times over the mesh), (n, 21) in core.skin's group order."""
    W = ctx.skin.prox_weights(L)
    A, d = adjacency(faces, len(L))
    W = smooth(W, A, d, 4)
    return W / W.sum(1, keepdims=True)


def fold_fingers(V, W, grip):
    """Vertices V (n, 3) with weights W (n, 21) over core.skin's groups: the positions with each finger group's
    grip applied (``grip`` (14, 4, 4): that group's transform relative to the hand), and the weights over the
    seven frames that remain, the fingers' share moved to the hand."""
    out = V.copy()
    fingered = W[:, NFIX:].sum(1) > 0
    if fingered.any():
        out[fingered] = dqs(V[fingered], W[fingered], [np.eye(4)] * NFIX + list(grip))
    W7 = W[:, :NFIX].copy()
    W7[:, NFIX - 1] += W[:, NFIX:].sum(1)
    return out, W7


def finger_group(pid):
    """The bone group of judge.FINGER_GROUPS a part of the hand belongs to, or None: the thumb's first metacarpal
    (which core.skin keeps in the hand's group) and the 14 phalanges."""
    if pid == MC1:
        return 'mc1_r'
    key = group_of_pid(int(pid))
    return f'{key}_r' if key.startswith('ph') else None


def bone_split(base):
    """The squat's thoraxR bones at rest, split by part id: group -> (V, F, part id), for what remains of thoraxR,
    the six arm groups, and the 15 finger groups. Nothing is posed: hand_r holds the carpals and the second to fifth
    metacarpals, and each bone of the fingers and the thumb is a group of its own, on its own frame."""
    V, pid = base.pr.copy(), base.pidr
    key = [group_of_pid(int(p)) for p in pid]
    group = np.array([finger_group(p) or ('thoraxR' if k == 'thx' else FRAME_OF.get(k, 'hand_r'))
                      for p, k in zip(pid, key)])
    faces = np.asarray(base.ir, np.int64)
    if not (group[faces] == group[faces[:, :1]]).all():
        raise ValueError('a thoraxR triangle spans two bone groups')
    out = {}
    for g in BONE_GROUPS:
        m = group == g
        remap = -np.ones(len(V), np.int64)
        remap[m] = np.arange(m.sum())
        out[g] = (V[m], remap[faces[m[faces[:, 0]]]], np.asarray(pid[m], int))
    return out


def weights(ctx, grip):
    """Dense starting weights and rest positions before any slot is cut: (st rest, st weights (n, 7), lb rest,
    lb weights (n, 13) over the trunk's seven frames then the six arm frames), with upper3's rest output."""
    base, gk = ctx.base, ctx.skin.gk
    if tuple(gk[:NFIX]) != tuple(FRAME_OF) or len(gk) != NFIX + len(grip) or tuple(
            f'{k}_r' for k in gk[NFIX:]) != judge.FINGER_GROUPS[1:]:
        raise ValueError('core.skin\'s bone groups are not the seven frames and the finger groups this expects')
    rest = _posed_by(ctx, {})
    w = rebuilt_weights(ctx)
    reb = rebuilt_parts()
    names = [m['name'] for m in base.meta['muscles']]
    keep = ~np.isin(base.arr['st_mid'], [names.index(n) for n in reb])
    nk = int(keep.sum())
    stm = base.man['st_meta']
    S = (base.arr['st_pos'].astype(float) * stm['s'] + np.array(stm['c']))[keep]
    if np.abs(rest.S[:nk] - S).max() > 1e-9:
        raise ValueError('upper3 at the base configuration moved a vertex it does not rebuild')
    S, W = fold_fingers(S, np.load(ctx.paths.require('v3/st_W.npy', 'fixed'))[keep], grip)
    S = np.vstack([S, rest.S[nk:]])
    W = np.vstack([W, np.zeros((len(rest.S) - nk, NFIX))])
    for name, (_, og, _) in reb.items():
        sel = rest.SM == names.index(name)
        W[sel, list(FRAME_OF).index(og)] = 1 - w[sel]
        W[sel, list(FRAME_OF).index('hum')] = w[sel]
    lbm = base.meta['lbs']
    L = base.arr['lb_pos'].astype(float) * lbm['s'] + np.array(lbm['c'])
    faces = base.arr['lb_idx'].reshape(-1, 3).astype(np.int64)
    L, WL = fold_fingers(L, lb_weights(ctx, L, faces), grip)
    return S, W, L, WL, rest


def lb_frames_weights(sh, WL):
    """The lb set's weights as E4 measured them: the thorax's share of each vertex spread over the trunk's
    two-frame blend the squat ships (lb_i0, lb_w), and the arm's shares kept. Returns the frame list (the seven
    trunk frames, then the arm frames some vertex is weighted to) and the weights over it."""
    lbm = sh.meta['lbs']
    if tuple(lbm['frames']) != TRUNK:
        raise ValueError('the squat\'s lb frames are not the trunk chain')
    i0 = sh.arr['lb_i0'].astype(int)
    i1 = np.minimum(i0 + 1, len(TRUNK) - 1)
    w = sh.arr['lb_w'].astype(float) / 255
    W = np.zeros((len(WL), len(TRUNK) + NFIX - 1))
    rows = np.arange(len(WL))
    np.add.at(W, (rows, i0), w * WL[:, 0])
    np.add.at(W, (rows, i1), (1 - w) * WL[:, 0])
    W[:, len(TRUNK):] = WL[:, 1:]
    used = [j for j in range(len(TRUNK), W.shape[1]) if W[:, j].any()]
    cols = list(range(len(TRUNK))) + used
    return TRUNK + tuple(judge.ARM_GROUPS[j - len(TRUNK)] for j in used), W[:, cols]


def without_shares(bi, bw, frames, rows, drop):
    """Slots with the frames ``drop`` taken out of the vertices ``rows``: a vertex that names one gives that share
    up, and what it has left is renormalised and packed again (pack_slots); a vertex that names none keeps its
    bytes. Returns the slots and the vertices changed."""
    bi, bw = bi.copy(), bw.copy()
    cols = [list(frames).index(f) for f in drop]
    named = rows[(np.isin(bi[rows], cols) & (bw[rows] > 0)).any(1)]
    if len(named):
        W = dense(bi[named], bw[named], len(frames))
        W[:, cols] = 0.0
        bi[named], bw[named] = pack_slots(W)
    return bi, bw, named


def rig(sh, ctx, grip, no_share=None):
    """The rig from the squat's own weights, less the shares of NO_SHARE. ``grip`` (14, 4, 4): each finger group's
    transform relative to the hand at the catch, from the arm solve, which pre-poses the muscle vertices weighted to
    a finger (fold_fingers); the bones are not posed by it (bone_split). ``no_share``: in place of NO_SHARE ({}: the
    squat's weights as they are)."""
    S, W, L, WL, rest = weights(ctx, grip)
    st_bi, st_bw = pack_slots(W)
    lb_frames, WLf = lb_frames_weights(sh, WL)
    lb_bi, lb_bw = pack_slots(WLf)
    st_mid, lb_mid = np.asarray(rest.SM, int), sh.arr['lb_mid'].astype(int)
    names = [m['name'] for m in sh.meta['muscles']]
    for name, drop in (NO_SHARE if no_share is None else no_share).items():
        m = names.index(name)
        if (st_mid == m).any():
            st_bi, st_bw, _ = without_shares(st_bi, st_bw, ST_FRAMES, np.flatnonzero(st_mid == m), drop)
        else:
            lb_bi, lb_bw, _ = without_shares(lb_bi, lb_bw, lb_frames, np.flatnonzero(lb_mid == m), drop)
    return Rig(st=S, st_bi=st_bi, st_bw=st_bw, st_W=dense(st_bi, st_bw, len(ST_FRAMES)),
               st_idx=np.asarray(rest.SI, np.int64), st_mid=st_mid, st_tw=np.asarray(rest.STW),
               lb=L, lb_bi=lb_bi, lb_bw=lb_bw, lb_W=dense(lb_bi, lb_bw, len(lb_frames)), lb_frames=lb_frames,
               lb_idx=ctx.base.arr['lb_idx'].reshape(-1, 3).astype(np.int64), lb_mid=lb_mid,
               bones=bone_split(ctx.base))


def ends(rig, names):
    """Per muscle of ATTACH whose origin and insertion are on different groups, by muscle id: (set, the indices of
    its vertices weighted at least ANCHOR_W to the origin group, those weighted at least ANCHOR_W to the insertion
    group). A muscle with both ends on one group keeps its length."""
    out = {}
    for key, W, frames, mid in (('st', rig.st_W, ST_FRAMES, rig.st_mid), ('lb', rig.lb_W, rig.lb_frames, rig.lb_mid)):
        for m in np.unique(mid):
            pair = ATTACH.get(names[m])
            if pair is None or pair[0] == pair[1]:
                continue
            sel = mid == m
            out[int(m)] = (key, *(np.flatnonzero(sel & (W[:, list(frames).index(g)] >= ANCHOR_W)) for g in pair))
    return out


def lengths(ends_, sets):
    """§2.9's length (m) per muscle of ``ends_``: the distance between the centroids of its two ends, in the posed
    sets {'st': V, 'lb': V}. A muscle with no vertex at one end has no length here (the squat's spread weights
    leave most so); judge.upper then judges its raw volume change."""
    return {m: float(np.linalg.norm(sets[k][o].mean(0) - sets[k][i].mean(0)))
            for m, (k, o, i) in ends_.items() if len(o) and len(i)}


def grip_of(C, gk):
    """(14, 4, 4): each finger group's transform relative to the hand, from one sample's arm transforms C
    (21, 4, 4) in core.skin's group order."""
    hand = list(gk).index('hand')
    return np.array([inv(C[hand]) @ C[j] for j in range(hand + 1, len(gk))])


def arm_frames(F, C, mc1):
    """The frames of a pose (name -> 4x4) with the six arm frames and the 15 finger frames added: the thorax frame
    times each group's arm transform. C (21, 4, 4) in core.skin's group order (the seven of FRAME_OF, then the 14
    phalanges); ``mc1`` (4, 4): the thumb's first metacarpal's, which carries its base joint's turn (the arm
    solve's ``mc1``)."""
    out = dict(F)
    for j, g in enumerate(list(FRAME_OF)[1:], start=1):
        out[FRAME_OF[g]] = F['thorax'] @ C[j]
    out[judge.FINGER_GROUPS[0]] = F['thorax'] @ mc1
    for j, g in enumerate(judge.FINGER_GROUPS[1:], start=NFIX):
        out[g] = F['thorax'] @ C[j]
    return out


def pose(rig, F):
    """st and lb (world) at the frames F, which hold the arm frames (arm_frames)."""
    return (dqs(rig.st, rig.st_W, [F[n] for n in ST_FRAMES]), dqs(rig.lb, rig.lb_W, [F[n] for n in rig.lb_frames]))


def pose_bones(rig, F):
    """The split bones (world) at the frames F: thoraxR on the thorax, each arm and finger group on its own frame."""
    return {g: (judge.apply(F['thorax' if g == 'thoraxR' else g], V), faces, pid) for g, (V, faces, pid) in rig.bones.items()}


def bones_at(sh, rig, F):
    """Every bone group at the frames F: the squat's as shipped, its thoraxR replaced by the split one."""
    bones = {g: b for g, b in judge.shipped_bones(sh, F).items() if g != 'thoraxR'}
    bones.update(pose_bones(rig, F))
    return bones


def body(sh, rig, F):
    """The upper body at the frames F (the stroke's 13 and arm_frames' 21), with every bone group."""
    st, lb = pose(rig, F)
    return judge.Body(bones=bones_at(sh, rig, F), curve_ends=None,
                      sets={'st': (st, rig.st_idx, rig.st_mid), 'lb': (lb, rig.lb_idx, rig.lb_mid)})


# ---------------------------------------------------------------- the repair (D10, §2.9)

NEAR_M = 0.005                               # an attachment: the muscle's vertices within this of its bone (upper3)
GRID_A, GRID_SPAN = (0.1, 0.25, 0.4, 0.55, 0.7), (0.1, 0.2, 0.3, 0.4, 0.5)
GROWTH_DP = 2                                # surface growths are compared at 2 dp, as the judge compares its figures


class UpperRefused(ValueError):
    """The upper body misses a rule of D11 after the repair (CLI exit 6, one line); the report is written first."""


def grid():
    """§2.9's 5 x 5 grid of (a, b): b = a + span, capped at 1; a pair the cap makes twice is kept once."""
    out = []
    for a in GRID_A:
        for s in GRID_SPAN:
            p = (a, min(1.0, round(a + s, 10)))
            if p not in out:
                out.append(p)
    return out


def bone_rest(sh, rig, group):
    """The rest positions (n, 3) of the bones a frame carries: an arm group's from the split; the thorax's, the rest
    of thoraxR with the shipped groups on the thorax frame; a trunk frame's, the shipped groups on it; 'trunk',
    every trunk frame's."""
    if group in judge.ARM_GROUPS:
        return rig.bones[group][0]
    frames = TRUNK if group == 'trunk' else (group,)
    out = [rig.bones['thoraxR'][0]] if 'thorax' in frames else []
    out += [sh.bone(g)[0] for g, bm in sh.meta['bones'].items() if g != 'thoraxR' and bm['frame'].lstrip('@') in frames]
    return np.vstack(out)


def _graph(V, F):
    e = np.vstack([F[:, [0, 1]], F[:, [1, 2]], F[:, [2, 0]]])
    w = np.linalg.norm(V[e[:, 0]] - V[e[:, 1]], axis=1)
    return sps.coo_matrix((np.r_[w, w], (np.r_[e[:, 0], e[:, 1]], np.r_[e[:, 1], e[:, 0]])),
                          shape=(len(V), len(V))).tocsr()


def handover(V, F, d_origin, d_insertion, delt=False, abdominal=False):
    """t in [0, 1] per vertex of one muscle at rest, as squat/stages/upper3.py finds it: the insertion is the
    vertices within NEAR_M of the insertion's bones (a deltoid part: only those in the lowest 28 % of its height;
    fewer than five: the nearest 3 %), the origin those within NEAR_M of the origin's bones (fewer than five, or the
    abdominal part of pectoralis major: the 6 % farthest along the mesh from the insertion), and t = d_o / (d_o +
    d_i) by Dijkstra on the mesh graph. d_origin, d_insertion: each vertex's distance to those bones."""
    G = _graph(V, F)
    ins = d_insertion < NEAR_M
    if delt:
        ins &= V[:, 1] < V[:, 1].min() + 0.28 * (V[:, 1].max() - V[:, 1].min())
    if ins.sum() < 5:
        ins = d_insertion <= np.percentile(d_insertion, 3)
    ori = d_origin < NEAR_M
    if abdominal or ori.sum() < 5:
        di = dijkstra(G, indices=np.flatnonzero(ins), min_only=True)
        ori = di >= np.percentile(di[np.isfinite(di)], 94)
    d_o = dijkstra(G, indices=np.flatnonzero(ori), min_only=True)
    d_i = dijkstra(G, indices=np.flatnonzero(ins), min_only=True)
    big = np.nanmax(np.r_[d_o[np.isfinite(d_o)], d_i[np.isfinite(d_i)]])
    d_o[~np.isfinite(d_o)] = big
    d_i[~np.isfinite(d_i)] = big
    return d_o / (d_o + d_i + 1e-9)


def smoothstep(a, b, t):
    u = np.clip((t - a) / (b - a), 0, 1)
    return u * u * (3 - 2 * u)


def area(P, faces):
    """The total area of the triangles ``faces`` on the points P."""
    T = P[faces]
    return 0.5 * float(np.linalg.norm(np.cross(T[:, 1] - T[:, 0], T[:, 2] - T[:, 0]), axis=1).sum())


def surface_growth(rest, W, faces, poses):
    """A mesh's worst surface growth over the poses (spec-759 errata row 22): the largest of its posed area over its
    rest area, and the pose it is at. rest (n, 3); W (n, k) dense weights; faces (m, 3) into rest; poses: per pose,
    the k frames (4x4)."""
    a0 = area(rest, faces)
    g = [area(dqs(rest, W, Ms), faces) / a0 for Ms in poses]
    s = int(np.argmax(g))
    return float(g[s]), s


def admissible(growths, squat):
    """Errata row 22: the options whose surface growth is no more than the muscle's with the squat's own weights,
    both rounded to GROWTH_DP. The rounding is a tolerance: an option admitted may grow the surface by up to 0.01 of
    its rest area more than the squat's weights do. Empty: the muscle keeps the squat's weights."""
    return [j for j, g in enumerate(growths) if round(float(g), GROWTH_DP) <= round(float(squat), GROWTH_DP)]


def muscle_rows(rig, m):
    """Muscle m's set ('st' or 'lb'), its rows in that set, and its own triangles (all three corners in it) in
    local indices."""
    key = 'st' if m in rig.st_mid else 'lb'
    faces, mid = (rig.st_idx, rig.st_mid) if key == 'st' else (rig.lb_idx, rig.lb_mid)
    rows = np.flatnonzero(mid == m)
    local = -np.ones(len(mid), np.int64)
    local[rows] = np.arange(len(rows))
    return key, rows, local[faces[(mid[faces] == m).all(1)]]


def growth_table(rig, frames, mids):
    """Per muscle of ``mids``: its worst surface growth over the poses ``frames`` (per sample, name -> 4x4 with the
    arm frames) with the rig's weights, and the sample of it; (k,) each."""
    G, S = np.zeros(len(mids)), np.zeros(len(mids), int)
    for j, m in enumerate(mids):
        key, rows, F = muscle_rows(rig, int(m))
        rest, W, names = (rig.st, rig.st_W, ST_FRAMES) if key == 'st' else (rig.lb, rig.lb_W, rig.lb_frames)
        G[j], S[j] = surface_growth(rest[rows], W[rows], F, [[f[n] for n in names] for f in frames])
    return G, S


def growth_at(rig, frames, m, s):
    """Muscle m's surface growth with the rig's weights at the one pose frames[s]. Where two samples tie in the last
    bits, which of them argmax names depends on the machine's arithmetic; the growth at the named sample does not."""
    key, rows, F = muscle_rows(rig, int(m))
    rest, W, names = (rig.st, rig.st_W, ST_FRAMES) if key == 'st' else (rig.lb, rig.lb_W, rig.lb_frames)
    return surface_growth(rest[rows], W[rows], F, [[frames[int(s)][n] for n in names]])[0]


def end_weights(sh, frames, group, rows):
    """(n, len(frames)) one end's weights for the vertices ``rows`` of a set. In lb an end on a trunk frame takes
    the squat's own two-frame trunk blend of each vertex (lb_i0, lb_w): a muscle along the spine, whose attachments
    run over several vertebrae, keeps bending with it rather than riding one frame. Any other end: its own frame."""
    out = np.zeros((len(rows), len(frames)))
    if 'L1' in frames and group in TRUNK:
        r = np.arange(len(rows))
        i0 = sh.arr['lb_i0'][rows].astype(int)
        w = sh.arr['lb_w'][rows].astype(float) / 255
        np.add.at(out, (r, i0), w)
        np.add.at(out, (r, np.minimum(i0 + 1, len(TRUNK) - 1)), 1 - w)
    else:
        out[:, list(frames).index(group)] = 1.0
    return out


@dataclass(frozen=True, eq=False)
class Muscle:
    """One muscle to repair: its set, rows, faces (local), attachments, and per (a, b) of ``options`` its
    quantised weights, slots and two ends."""
    m: int
    key: str
    rows: np.ndarray
    faces: np.ndarray
    pair: tuple
    options: list
    W: list
    slots: list
    ends: list


def candidates(sh, rig, names, m, trees):
    """The muscle m's repaired weights for each (a, b) of the grid; one option when both ends ride the trunk blend
    (then the hand-over changes nothing)."""
    key, rows, F = muscle_rows(rig, m)
    V, frames = (rig.st, ST_FRAMES) if key == 'st' else (rig.lb, rig.lb_frames)
    name = names[m]
    pair = ATTACH[name]
    trunk = key == 'lb' and pair[0] in TRUNK and pair[1] in TRUNK
    options = [(None, None)] if trunk else grid()
    if not trunk:
        near = [trees['trunk' if key == 'lb' and g in TRUNK else g].query(V[rows])[0] for g in pair]
        t = handover(V[rows], F, *near, delt=name.startswith('Deltoid'),
                     abdominal=name == 'Pectoralis major (abdominal part)')
    Ws, slots, ends = [], [], []
    for a, b in options:
        w = np.zeros(len(rows)) if trunk else smoothstep(a, b, t)
        Wd = (1 - w)[:, None] * end_weights(sh, frames, pair[0], rows) + w[:, None] * end_weights(sh, frames, pair[1],
                                                                                                 rows)
        bi, bw = pack_slots(Wd)
        Wq = dense(bi, bw, len(frames))
        Ws.append(Wq)
        slots.append((bi, bw))
        ends.append(tuple(np.flatnonzero(Wq[:, list(frames).index(g)] >= ANCHOR_W) for g in pair))
    return Muscle(m=m, key=key, rows=rows, faces=F, pair=pair, options=options, W=Ws, slots=slots, ends=ends)


def miss(depth_mm, dv, dl, watertight):
    """How far one sample is outside D11's upper-body rules, in each rule's own unit (mm, points); <= 0 inside."""
    return max(depth_mm - UPPER_MAX_DEPTH_MM, abs(dv - dl) - VOLUME_BAND_PTS if watertight else -np.inf)


def repair(sh, rig, frames, ref, squat0, names, muscles, log=print):
    """D10: each muscle of ``muscles`` (ids) rebuilt from its two attachments, (a, b) from §2.9's grid minimising its
    worst miss over the samples (``frames``: per sample, name -> 4x4 with the arm frames; ``squat0``: the shipped
    squat at sample 0, the reference of the length; ``ref``: judge.reference). Errata row 22's guard comes first: an
    (a, b) is admissible only if the muscle's worst surface growth over the samples with it is no more than with the
    squat's own weights, and only admissible ones are judged; a muscle with none keeps the squat's weights. Returns
    {muscle: (a, b, worst)} for the muscles repaired, {muscle: (the least growth of its options, its growth with the
    squat's weights)} for those kept, and the rig with the repaired muscles' slots replaced; every other vertex keeps
    its slots."""
    groups = {g for m in muscles for g in ATTACH[names[m]]} | {'trunk'}
    trees = {g: cKDTree(bone_rest(sh, rig, g)) for g in groups}
    cands, kept = [], {}
    for m in muscles:
        c = candidates(sh, rig, names, m, trees)
        rest, W0, fr = (rig.st, rig.st_W, ST_FRAMES) if c.key == 'st' else (rig.lb, rig.lb_W, rig.lb_frames)
        poses = [[F[n] for n in fr] for F in frames]
        g0 = surface_growth(rest[c.rows], W0[c.rows], c.faces, poses)[0]
        g = [surface_growth(rest[c.rows], W, c.faces, poses)[0] for W in c.W]
        ok = admissible(g, g0)
        if ok:
            cands.append((c, ok))
        else:
            kept[m] = (min(g), g0)
            log("  repair: %s keeps the squat's weights: each (a, b) grows its surface more (least %.2f, the "
                "squat's weights %.2f)" % (names[m], min(g), g0))
    worst = [np.where(np.isin(np.arange(len(c.options)), ok), -np.inf, np.inf) for c, ok in cands]
    for s, F in enumerate(frames):
        parts = collide.bone_parts(bones_at(sh, rig, F))
        for (c, ok), wc in zip(cands, worst):
            rest = rig.st if c.key == 'st' else rig.lb
            Ms = [F[n] for n in (ST_FRAMES if c.key == 'st' else rig.lb_frames)]
            base = ref.baseline[c.key][c.rows]
            v0, wt = ref.volume[c.key][c.m], ref.watertight[c.key][c.m]
            for j in ok:
                W, (o, i) = c.W[j], c.ends[j]
                P = dqs(rest[c.rows], W, Ms)
                d = np.where(base, 0.0, collide.depth(P, parts)[0])
                dv = 100 * (collide.muscle_volumes(P, c.faces, np.zeros(len(P), int))[0] / v0 - 1)
                dl = 0.0
                if c.pair[0] != c.pair[1] and len(o) and len(i):
                    Q = squat0.sets[c.key][0][c.rows]
                    dl = 100 * (np.linalg.norm(P[o].mean(0) - P[i].mean(0))
                                / np.linalg.norm(Q[o].mean(0) - Q[i].mean(0)) - 1)
                wc[j] = max(wc[j], miss(float(d.max() * 1e3), dv, dl, wt))
        log('  repair: sample %2d judged for %d muscles' % (s, len(cands)))
    chosen = {}
    st_bi, st_bw, lb_bi, lb_bw = rig.st_bi.copy(), rig.st_bw.copy(), rig.lb_bi.copy(), rig.lb_bw.copy()
    for (c, _), wc in zip(cands, worst):
        j = int(np.argmin(wc))
        chosen[c.m] = (*c.options[j], float(wc[j]))
        bi, bw = c.slots[j]
        if c.key == 'st':
            st_bi[c.rows], st_bw[c.rows] = bi, bw
        else:
            lb_bi[c.rows], lb_bw[c.rows] = bi, bw
    fixed = dataclasses.replace(rig, st_bi=st_bi, st_bw=st_bw, st_W=dense(st_bi, st_bw, len(ST_FRAMES)),
                                lb_bi=lb_bi, lb_bw=lb_bw, lb_W=dense(lb_bi, lb_bw, len(rig.lb_frames)))
    return chosen, kept, fixed


# ---------------------------------------------------------------- the trunk blend and the rigid rule (#906)

# the rungs of the trunk blend's ladder: 0 the weights a muscle had (the repair's), then row/model/trunkblend.py's
# quadratic and its one fallback, the cubic
RUNGS = (0, 2, 3)


def blend_candidates(sh, rig, names, m, trees):
    """Muscle m's weights on each rung of RUNGS, as a Muscle whose options are the rungs: its slots in ``rig``, then
    the trunk blend's quadratic and cubic. ``trees``: a cKDTree of the bones of each of its two end frames
    (bone_rest), so that an end group is the part of the muscle within NEAR_M of its own frame's bones."""
    key, rows, F = muscle_rows(rig, m)
    name = names[m]
    if key != 'lb':
        raise trunkblend.BlendRefused(f'{name}: the trunk blend writes lb weights, and the muscle is in {key}')
    pair, frames, V = ATTACH[name], rig.lb_frames, rig.lb[rows]
    t = handover(V, F, *(trees[g].query(V)[0] for g in pair))
    W, slots = [rig.lb_W[rows]], [(rig.lb_bi[rows], rig.lb_bw[rows])]
    for degree in RUNGS[1:]:
        bi, bw = pack_slots(trunkblend.weights(t, pair, frames, degree, name))
        W.append(dense(bi, bw, len(frames)))
        slots.append((bi, bw))
    ends = [tuple(np.flatnonzero(Wq[:, list(frames).index(g)] >= ANCHOR_W) for g in pair) for Wq in W]
    return Muscle(m=m, key=key, rows=rows, faces=F, pair=pair, options=list(RUNGS), W=W, slots=slots, ends=ends)


def blend_table(sh, rig, frames, ref, squat0, cands, thigh, log=print):
    """Each candidate (blend_candidates) on each rung at every pose of ``frames``, judged as judge.upper judges a
    muscle. ``thigh``: {muscle: the femur parts the thigh rows name for it}; such a part is left out of the muscle's
    depth at a sample at which it is more than UPPER_MAX_DEPTH_MM inside (2 dp), the samples a row may name. Returns
    (len(RUNGS), samples, candidates) arrays: the depth (mm) and the index of its bone part in ``part_names`` (-1:
    none), the volume change and the length change (%, the length between the rung's own end groups), and the thigh
    parts' depth before they are left out (mm); and the worst surface growth over the poses, (len(RUNGS),
    candidates)."""
    shape = (len(RUNGS), len(frames), len(cands))
    D, DV, DL, T = np.zeros(shape), np.zeros(shape), np.zeros(shape), np.zeros(shape)
    B = np.full(shape, -1)
    part_names = None
    for s, F in enumerate(frames):
        parts = collide.bone_parts(bones_at(sh, rig, F))
        pn = [p[0] for p in parts]
        if part_names is None:
            part_names = pn
        elif pn != part_names:
            raise UpperRefused(f'the bone parts at sample {s} are not those at sample 0')
        Ms = [F[n] for n in rig.lb_frames]
        for i, c in enumerate(cands):
            judged = ~ref.baseline['lb'][c.rows]
            femur = np.isin(pn, sorted(thigh.get(c.m, ())))
            Q = squat0.sets['lb'][0][c.rows]
            for j in range(len(RUNGS)):
                P = dqs(rig.lb[c.rows], c.W[j], Ms)
                col = judge.part_depths(collide.inside(P, parts), judged, np.zeros(len(P), int), 1)[:, 0]
                T[j, s, i] = col[femur].max() * 1e3 if femur.any() else 0.0
                col[femur & np.array([judge.over(x * 1e3, UPPER_MAX_DEPTH_MM) for x in col])] = 0.0
                q = int(np.argmax(col)) if len(col) else -1
                if q >= 0 and col[q] > 0:
                    D[j, s, i], B[j, s, i] = col[q] * 1e3, q
                DV[j, s, i] = 100 * (collide.muscle_volumes(P, c.faces, np.zeros(len(P), int))[0]
                                     / ref.volume['lb'][c.m] - 1)
                o, e = c.ends[j]
                if len(o) and len(e):
                    DL[j, s, i] = 100 * (np.linalg.norm(P[o].mean(0) - P[e].mean(0))
                                         / np.linalg.norm(Q[o].mean(0) - Q[e].mean(0)) - 1)
        log('  trunk blend: sample %2d judged for %d muscles on %d rungs' % (s, len(cands), len(RUNGS)))
    poses = [[F[n] for n in rig.lb_frames] for F in frames]
    G = np.array([[surface_growth(rig.lb[c.rows], c.W[j], c.faces, poses)[0] for c in cands]
                  for j in range(len(RUNGS))])
    return dict(depth=D, part=B, dv=DV, dl=DL, thigh=T, growth=G, part_names=part_names)


def blend_rung(depth, dv, dl, watertight, growth, squat_growth):
    """The rung a muscle ends on: the first of the trunk blend's (the quadratic, then the cubic) on which it passes
    at every sample (depth within UPPER_MAX_DEPTH_MM; a watertight muscle's |volume change - length change| within
    VOLUME_BAND_PTS; both at 2 dp, as judge.upper compares) and grows its surface no more than with the squat's own
    weights (admissible); else 0, the weights it had. depth, dv, dl: (len(RUNGS), samples); growth: (len(RUNGS),)."""
    for j in range(1, len(RUNGS)):
        deep = any(judge.over(d, UPPER_MAX_DEPTH_MM) for d in depth[j])
        vol = watertight and any(judge.over(abs(a - b), VOLUME_BAND_PTS) for a, b in zip(dv[j], dl[j]))
        if not deep and not vol and admissible([growth[j]], squat_growth):
            return RUNGS[j]
    return 0


def rigid(rig, frames):
    """The muscles of st and lb the row holds rigid: every vertex rides one frame, or frames whose transforms are
    equal at every pose of ``frames`` (per sample, name -> 4x4), as the thorax's is a copy of L1's (row/model/fk.py).
    {muscle: (set, the frames it rides)}."""
    out = {}
    for key, W, names, mid in (('st', rig.st_W, ST_FRAMES, rig.st_mid), ('lb', rig.lb_W, rig.lb_frames, rig.lb_mid)):
        for m in np.unique(mid):
            used = [names[j] for j in np.flatnonzero(W[mid == m].any(0))]
            if all(np.array_equal(F[used[0]], F[n]) for F in frames for n in used[1:]):
                out[int(m)] = (key, tuple(used))
    return out
