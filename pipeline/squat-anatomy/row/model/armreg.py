"""Bone registration for the two arm models (#906): one similarity transform per model body into the row's rest space.

Both models carry their points and surfaces in their own body frames. Each body's bone mesh (Seth 2019's text meshes)
is fitted to the bone the page draws (BodyParts3D, in the rest space of row/model/upper.py), and whatever sits on that
body then goes through the one transform. Holzbaur 2005's bodies reuse the transforms: shared() first shows that the
joint offsets tying the bodies together agree between the two files.

The fit is two-way. With a free scale a one-way fit collapses (a model shrunk to a point is near some bone vertex
everywhere), so each round also pairs every bone vertex with its nearest model vertex. Nothing is sampled at random:
the same meshes give the same transform.

The thorax is the one body that may end outside its bound (thresholds.ARMREG_UNACCEPTED): its fit is recorded and
marked not accepted. Nothing reads these fits yet; whatever places a path's knot or surface on a body (#906) must
refuse one that is not accepted.
"""
import itertools
from dataclasses import dataclass

import numpy as np
from scipy.spatial import cKDTree

from row.thresholds import ARMREG_RMS_MM, ARMREG_SCALE, ARMREG_THORAX_RMS_MM, ARMREG_UNACCEPTED, SHARED_FRAME_M

# model body -> the bone group of the upper stage it is fitted to
BODIES = dict(thorax='thoraxR', clavicle='clavicle_r', scapula='scapula_r', humerus='humerus_r', ulna='ulna_r',
              radius='radius_r')
# thoraxR also holds the skull's parts, which no model has. The thorax is fitted to its ribs and their cartilages
# (BodyParts3D's names, from the shipped manifest); the group holds no sternum part.
THORAX_PARTS = {
    39: 'Fourth costal cartilage', 40: 'Eleventh rib', 41: 'Sixth rib', 42: 'Seventh rib', 43: 'First rib',
    44: 'Third costal cartilage', 45: 'Second rib', 46: 'Costal cartilage', 47: 'Eighth rib', 48: 'Tenth rib',
    49: 'First costal cartilage', 50: 'Sixth costal cartilage', 51: 'Seventh costal cartilage', 52: 'Ninth rib',
    53: 'Fifth rib', 54: 'Third rib', 55: 'Twelfth rib', 56: 'Second costal cartilage', 57: 'Fifth costal cartilage',
    58: 'Fourth rib'}
ROUNDS = 60
TRIM = 95                       # each way keeps the pairs up to this percentile, the trim of squat/stages/regcur.py
SC_VERTICES = 15                # our sternoclavicular joint: this many of the clavicle's most medial vertices
# (parent, child): the joints that tie the registered bodies together; both models give the bodies these names
TIES = (('thorax', 'clavicle'), ('clavicle', 'scapula'), ('scapula', 'humerus'), ('humerus', 'ulna'),
        ('ulna', 'radius'))


class RegistrationRefused(ValueError):
    """A fit is mirrored or outside its bounds, or the two models' frames differ."""


@dataclass(frozen=True, eq=False)
class Fit:
    scale: float
    R: np.ndarray               # (3, 3)
    t: np.ndarray               # (3,) m
    rms_model: float            # m: trimmed RMS from each model vertex to its nearest bone vertex
    rms_bone: float             # m: and from each bone vertex to its nearest model vertex
    n_model: int
    n_bone: int
    reflected: bool

    def apply(self, P):
        """Points of the model body, in rest space."""
        return self.scale * np.asarray(P, float) @ self.R.T + self.t

    def matrix(self):
        M = np.eye(4)
        M[:3, :3] = self.scale * self.R
        M[:3, 3] = self.t
        return M


def similarity(A, B, reflect=False):
    """The scale, rotation and shift that best lay the points A on the points B, pair by pair, in the least-squares
    sense (Umeyama 1991); with ``reflect``, the best that mirrors."""
    ma, mb = A.mean(0), B.mean(0)
    X, Y = A - ma, B - mb
    U, S, Vt = np.linalg.svd(Y.T @ X / len(A))
    d = np.ones(3)
    if np.linalg.det(U) * np.linalg.det(Vt) * (-1.0 if reflect else 1.0) < 0:
        d[2] = -1.0
    R = U @ np.diag(d) @ Vt
    s = float((S * d).sum() / X.var(0).sum())
    return s, R, mb - s * R @ ma


def _kept(d):
    return d <= np.percentile(d, TRIM)


def _rms(d):
    return float(np.sqrt((d[_kept(d)] ** 2).mean()))


def starts(model, bone, landmark=None):
    """The eight starts ((scale, R, t), mirrored?): the model's principal axes laid on the bone's, at each choice of
    their signs; the scale from the longest axis; centroid on centroid, or with ``landmark`` (a model point, the bone
    point it belongs on) that pair on each other."""
    wm, Um = np.linalg.eigh(np.cov((model - model.mean(0)).T))
    wb, Ub = np.linalg.eigh(np.cov((bone - bone.mean(0)).T))
    s = float(np.sqrt(wb[-1] / wm[-1]))
    a, b = (model.mean(0), bone.mean(0)) if landmark is None else (np.asarray(p, float) for p in landmark)
    for signs in itertools.product((1.0, -1.0), repeat=3):
        R = Ub @ np.diag(signs) @ Um.T
        yield (s, R, b - s * R @ a), bool(np.linalg.det(R) < 0)


def fit(model, bone, start, reflect=False, tree=None):
    """ROUNDS rounds from ``start``: pair every model vertex with its nearest bone vertex and every bone vertex with
    its nearest model vertex, keep the nearest TRIM % each way, solve the similarity on both lots of pairs."""
    tree = cKDTree(bone) if tree is None else tree
    s, R, t = start
    for _ in range(ROUNDS):
        P = s * model @ R.T + t
        d, j = tree.query(P)
        a = _kept(d)
        e, i = cKDTree(P).query(bone)
        b = _kept(e)
        s, R, t = similarity(np.r_[model[a], model[i[b]]], np.r_[bone[j[a]], bone[b]], reflect)
    P = s * model @ R.T + t
    return Fit(scale=s, R=R, t=t, rms_model=_rms(tree.query(P)[0]), rms_bone=_rms(cKDTree(P).query(bone)[0]),
               n_model=len(model), n_bone=len(bone), reflected=reflect)


def register(model, bone, landmark=None):
    """The best of the eight starts' fits: the one whose worse residual of the two ways is the smaller. A mirrored
    start is fitted as a mirror image, so that a bone of the wrong side is seen, not forced."""
    model, bone = np.asarray(model, float), np.asarray(bone, float)
    tree = cKDTree(bone)
    best = None
    for start, reflect in starts(model, bone, landmark):
        f = fit(model, bone, start, reflect, tree)
        if best is None or max(f.rms_model, f.rms_bone) < max(best.rms_model, best.rms_bone):
            best = f
    return best


def refusal(body, f):
    """Why the fit of ``body`` is outside its bounds (one line), or None."""
    limit = ARMREG_THORAX_RMS_MM if body == 'thorax' else ARMREG_RMS_MM
    if f.reflected:
        return f'{body}: the best fit is a mirror image'
    if f.rms_model * 1000 > limit:
        return f'{body}: the model sits {f.rms_model * 1000:.2f} mm (trimmed RMS) from the bone, limit {limit:.1f}'
    if not ARMREG_SCALE[0] <= f.scale <= ARMREG_SCALE[1]:
        return f'{body}: scale {f.scale:.4f} is outside {ARMREG_SCALE[0]:.2f} to {ARMREG_SCALE[1]:.2f}'
    return None


def accept(fits):
    """Which bodies of ``fits`` (body -> Fit) are accepted, body -> bool. A body of ARMREG_UNACCEPTED that is
    mirrored or outside its bounds is not accepted and nothing may sit on it; any other such body refuses."""
    out = {}
    for body, f in fits.items():
        why = refusal(body, f)
        if why and body not in ARMREG_UNACCEPTED:
            raise RegistrationRefused(f'registration refused: {why}')
        out[body] = why is None
    return out


def bones(groups, V, gid, pid):
    """Each model body's bone vertices in rest space, from the upper stage's arrays (bone_groups, bone_V, bone_gid,
    bone_pid): the whole group, and for the thorax its rib parts only."""
    groups = [str(g) for g in groups]
    out = {}
    for body, group in BODIES.items():
        sel = gid == groups.index(group)
        if body == 'thorax':
            sel &= np.isin(pid, list(THORAX_PARTS))
        out[body] = np.asarray(V[sel], float)
    return out


def sternoclavicular(clavicle):
    """Our sternoclavicular joint in rest space, as squat/model/girdle.py finds it: the middle of the clavicle's
    most medial vertices."""
    return clavicle[np.argsort(clavicle[:, 2])[:SC_VERTICES]].mean(0)


def right_half(P):
    """The vertices of a two-sided model mesh on the body's right (+z of the model's frame, whose mid-plane is
    z = 0). The page stores the right side and mirrors it, so the bone arrays hold the right ribs only."""
    return P[P[:, 2] >= 0]


def register_all(meshes, target, seth):
    """body -> Fit for the six bodies of BODIES. ``meshes``: body -> the vertices of its model mesh, in the body's
    frame; ``target``: bones(); ``seth``: the model the meshes belong to (row.model.osim.read). The thorax mesh is
    two-sided and its target one-sided and without a sternum, so its right half is fitted to the ribs and their
    cartilages, every start laying the model's sternoclavicular joint on ours."""
    out = {}
    for body in BODIES:
        if body != 'thorax':
            out[body] = register(meshes[body], target[body])
            continue
        sc = osim_offset(seth, 'thorax', 'clavicle')
        if sc is None:
            raise RegistrationRefused('registration refused: the model has no joint from the thorax to the clavicle')
        out[body] = register(right_half(np.asarray(meshes[body], float)), target[body],
                             landmark=(sc[0], sternoclavicular(target['clavicle'])))
    return out


def record(fits, accepted):
    """The registrations as plain data, for a cache to hold (#906): per body its scale, rotation, shift, the two
    residuals (m), the two vertex counts, and whether it is accepted."""
    return {body: dict(scale=float(f.scale), rotation=[[float(v) for v in row] for row in f.R],
                       shift=[float(v) for v in f.t], rms_model_m=float(f.rms_model), rms_bone_m=float(f.rms_bone),
                       n_model=int(f.n_model), n_bone=int(f.n_bone), reflected=bool(f.reflected),
                       accepted=bool(accepted[body]))
            for body, f in fits.items()}


def from_record(rows):
    """(body -> Fit, body -> accepted) from record()'s rows."""
    fits = {body: Fit(scale=r['scale'], R=np.array(r['rotation'], float), t=np.array(r['shift'], float),
                      rms_model=r['rms_model_m'], rms_bone=r['rms_bone_m'], n_model=r['n_model'], n_bone=r['n_bone'],
                      reflected=r['reflected'])
            for body, r in rows.items()}
    return fits, {body: bool(r['accepted']) for body, r in rows.items()}


# ---------------------------------------------------------------- the two models share their frames

def _chain(joints, parent, child):
    by_child = {j['child']: (name, j) for name, j in joints.items()}
    out, at = [], child
    while at != parent:
        if at not in by_child:
            raise RegistrationRefused(f'shared frames: no chain of joints from {parent} to {child} in the SIMM model')
        name, j = by_child[at]
        out.append((name, j))
        at = j['parent']
    return out[::-1]


def simm_offset(joints, parent, child):
    """(the child's origin in the parent's frame, the joints crossed) in a SIMM model, where that is one fixed
    point: the first joint of the chain moves by constants, and no later joint of it moves at all."""
    chain = _chain(joints, parent, child)
    offsets = []
    for k, (name, j) in enumerate(chain):
        t = [j['components'][c] for c in ('tx', 'ty', 'tz')]
        if any(c[0] != 'constant' for c in t) or (k and any(c[1] != 0 for c in t)):
            raise RegistrationRefused(f'shared frames: joint {name} between {parent} and {child} moves its origin')
        offsets.append([c[1] for c in t])
    return np.array(offsets[0], float), [name for name, _ in chain]


def osim_offset(model, parent, child):
    """(the child's origin in the parent's frame, the joint) in an OpenSim model, or None when no joint ties the
    two bodies. The joint's frame on the child must be the child's own."""
    for name, j in model['joints'].items():
        a, b = j['parent'], j['child']
        if a and b and a['body'] == parent and b['body'] == child:
            if any(b['translation']) or any(b['orientation']):
                raise RegistrationRefused(f'shared frames: joint {name} is offset on {child}')
            return np.array(a['translation'], float), name
    return None


def shared(simm, seth):
    """The proof that Holzbaur's bodies sit in Seth's frames, one row per tie of TIES: the child's origin in the
    parent's frame from each file (m) and how far apart the two are. A pair further apart than SHARED_FRAME_M
    refuses. Seth ties the clavicle and the scapula with a point constraint, not a joint, so that row has no like
    for like figure: it carries Holzbaur's offset, and how far apart Seth's two constrained points sit under it
    with no turn between the two bones (``points_apart``, m), as a reading and not as a limit."""
    rows = []
    for parent, child in TIES:
        h, crossed = simm_offset(simm['joints'], parent, child)
        row = dict(parent=parent, child=child, holzbaur=h.tolist(), holzbaur_joints=crossed, seth=None, seth_joint=None,
                   difference=None, points_apart=None)
        found = osim_offset(seth, parent, child)
        if found is not None:
            s, name = found
            row.update(seth=s.tolist(), seth_joint=name, difference=float(np.linalg.norm(h - s)))
            if row['difference'] > SHARED_FRAME_M:
                raise RegistrationRefused(f'shared frames: {child} in {parent} differs by {row["difference"]:.2e} m '
                                          f'between the two models (limit {SHARED_FRAME_M:.0e})')
        else:
            for name, c in seth['constraints'].items():
                if c['type'] == 'PointConstraint' and c['bodies'] == [parent, child]:
                    p, q = (np.array(x, float) for x in c['locations'])
                    row.update(seth_joint=name, points_apart=float(np.linalg.norm(h + q - p)))
            if row['seth_joint'] is None:
                raise RegistrationRefused(f'shared frames: nothing ties {child} to {parent} in the OpenSim model')
        rows.append(row)
    return rows
