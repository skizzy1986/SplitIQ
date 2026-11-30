"""The upper body as dual-quaternion sets (#759, D10): rest positions, weights and slots for the shoulder and
arm muscles (st) and the trunk muscles that reach the arm (lb), and the arm's bones split out of the squat's
right-thorax group so that they can move. Everything here is modelled.

Rest space. The thorax's rest space with the arm in the base configuration: every arm transform the identity,
the shoulder girdle's parameters zero. st rests where the base page has it, except the six deltoid and pectoral
parts the squat rebuilds from their BodyParts3D STLs: those rest where squat/stages/upper3.py puts them at that
configuration (called, not copied). lb rests where the base page has it, in the trunk's shared rest space.

Frames. thorax, clavicle_r, scapula_r, humerus_r, ulna_r, radius_r, hand_r; an arm frame is the thorax frame times
that group's arm transform. The fingers do not get frames: the grip does not change through the stroke, so a
vertex's rest position is pre-posed by the grip of each finger group it is weighted to (that group's transform
relative to the hand), and the weight moves to the hand. The finger bones are baked into hand_r the same way.

Starting weights. The squat's own: st_W for the st vertices it keeps; for the six rebuilt parts the two-frame
weight upper3 gives each vertex, read back from upper3 itself by posing it with a pure translation of the humerus
(a dual-quaternion blend of two transforms that differ by a translation t moves a vertex by its weight times t);
for lb, upper3's smoothed proximity weights, the thorax's share spread over the trunk's two-frame blend.

Each set is stored as four slots per vertex (row/skinfixture.py:pack_slots) and posed from them: what is judged
is what the web runtime will draw, to the quantisation step.
"""
import ast
import inspect
from dataclasses import dataclass
from types import SimpleNamespace

import numpy as np

from core.dqs import dqs
from core.geom import inv
from core.skin import adjacency, group_of_pid, smooth
from row.model import judge
from row.model.squatdata import TRUNK
from row.skinfixture import dense, pack_slots
from squat.stages import upper3
from squat.stages._io import quiet

ST_FRAMES = ('thorax',) + judge.ARM_GROUPS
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
}
ANCHOR_W = 0.99                              # §2.9: a muscle's end is its vertices weighted at least this to a group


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
    bones: dict             # group -> (V (n, 3) rest, F (m, 3), part id (n,)): thoraxR and the six arm groups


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


def bone_split(base, gk, grip):
    """The squat's thoraxR bones at rest, split by part id into the six arm groups and what remains: group ->
    (V, F, part id). The finger and thumb bones go into hand_r, posed by the grip."""
    V, pid = base.pr.copy(), base.pidr
    key = np.array([group_of_pid(int(p)) for p in pid])
    for j, g in enumerate(gk[NFIX:]):
        m = key == g
        V[m] = V[m] @ grip[j][:3, :3].T + grip[j][:3, 3]
    group = np.array([FRAME_OF.get(k, 'hand_r') if k != 'thx' else 'thoraxR' for k in key])
    faces = np.asarray(base.ir, np.int64)
    if not (group[faces] == group[faces[:, :1]]).all():
        raise ValueError('a thoraxR triangle spans two bone groups')
    out = {}
    for g in ('thoraxR',) + judge.ARM_GROUPS:
        m = group == g
        remap = -np.ones(len(V), np.int64)
        remap[m] = np.arange(m.sum())
        out[g] = (V[m], remap[faces[m[faces[:, 0]]]], np.asarray(pid[m], int))
    return out


def weights(ctx, grip):
    """Dense starting weights and rest positions before any slot is cut: (st rest, st weights (n, 7), lb rest,
    lb weights (n, 13) over the trunk's seven frames then the six arm frames), with upper3's rest output."""
    base, gk = ctx.base, ctx.skin.gk
    if tuple(gk[:NFIX]) != tuple(FRAME_OF) or len(gk) != NFIX + len(grip):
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


def rig(sh, ctx, grip):
    """The rig from the squat's own weights. ``grip`` (14, 4, 4): each finger group's transform relative to the
    hand, from the arm solve."""
    S, W, L, WL, rest = weights(ctx, grip)
    st_bi, st_bw = pack_slots(W)
    lb_frames, WLf = lb_frames_weights(sh, WL)
    lb_bi, lb_bw = pack_slots(WLf)
    return Rig(st=S, st_bi=st_bi, st_bw=st_bw, st_W=dense(st_bi, st_bw, len(ST_FRAMES)),
               st_idx=np.asarray(rest.SI, np.int64), st_mid=np.asarray(rest.SM, int), st_tw=np.asarray(rest.STW),
               lb=L, lb_bi=lb_bi, lb_bw=lb_bw, lb_W=dense(lb_bi, lb_bw, len(lb_frames)), lb_frames=lb_frames,
               lb_idx=ctx.base.arr['lb_idx'].reshape(-1, 3).astype(np.int64), lb_mid=sh.arr['lb_mid'].astype(int),
               bones=bone_split(ctx.base, ctx.skin.gk, grip))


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


def arm_frames(F, C):
    """The frames of a pose (name -> 4x4) with the six arm frames added: the thorax frame times each group's
    arm transform. C (21, 4, 4) in core.skin's group order."""
    out = dict(F)
    for j, g in enumerate(list(FRAME_OF)[1:], start=1):
        out[FRAME_OF[g]] = F['thorax'] @ C[j]
    return out


def pose(rig, F):
    """st and lb (world) at the frames F, which hold the arm frames (arm_frames)."""
    return (dqs(rig.st, rig.st_W, [F[n] for n in ST_FRAMES]), dqs(rig.lb, rig.lb_W, [F[n] for n in rig.lb_frames]))


def pose_bones(rig, F):
    """The split bones (world) at the frames F: thoraxR on the thorax, each arm group on its own frame."""
    return {g: (judge.apply(F['thorax' if g == 'thoraxR' else g], V), faces, pid) for g, (V, faces, pid) in rig.bones.items()}


def bones_at(sh, rig, F):
    """Every bone group at the frames F: the squat's as shipped, its thoraxR replaced by the split one."""
    bones = {g: b for g, b in judge.shipped_bones(sh, F).items() if g != 'thoraxR'}
    bones.update(pose_bones(rig, F))
    return bones


def body(sh, rig, F):
    """The upper body at the frames F (the stroke's 13 and the six arm frames), with every bone group."""
    st, lb = pose(rig, F)
    return judge.Body(bones=bones_at(sh, rig, F), curve_ends=None,
                      sets={'st': (st, rig.st_idx, rig.st_mid), 'lb': (lb, rig.lb_idx, rig.lb_mid)})
