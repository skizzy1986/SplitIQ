"""Where the OpenSim model's bodies sit in the squat's bone rest spaces (#759, research C's method).

The shipped squat curves are polylines whose corners (every nseg-th point, a "knot") are fixed in one bone. Most of
those knots are the model's own path points, moved into this skeleton. So each curve's knots are paired, in path
order and body by body, with the path points of the muscle it follows, and one similarity transform per body
(scale, rotation, translation; Umeyama 1991) is fitted through the pairs: a robust start from the two ends of
each curve, then four rounds of re-pairing and refitting. The generator uses the result only to place the
model's wrap cylinders on the bones and to bound each wrap by knots; its via points are the squat's own knots.

The squat's foot does not move, so its toe points are folded into the calcaneus at zero toe angle.
"""
import itertools
from dataclasses import dataclass

import numpy as np

from row.model.squatdata import frame_stack

# shipped curve -> the model muscle it follows (research C, appendix B). Adductor magnus has four parts in the
# model and four curves here; which curve is which part is settled by the fit.
ADDMAG = ('addmagDist_r', 'addmagIsch_r', 'addmagMid_r', 'addmagProx_r')
MUSCLE = {0: 'glmax1_r', 1: 'glmax2_r', 2: 'glmax3_r', 3: 'glmed1_r', 4: 'glmed2_r', 5: 'glmed3_r', 6: 'glmin1_r',
          7: 'glmin2_r', 8: 'glmin3_r', 9: 'piri_r', 10: 'iliacus_r', 11: 'psoas_r', 12: 'tfl_r', 14: 'sart_r',
          15: 'recfem_r', 16: 'vaslat_r', 17: 'vasmed_r', 18: 'vasint_r', 19: 'addlong_r', 20: 'addbrev_r',
          21: ADDMAG, 22: ADDMAG, 23: ADDMAG, 24: ADDMAG, 26: 'grac_r', 27: 'bflh_r', 28: 'bfsh_r', 29: 'semiten_r',
          30: 'semimem_r', 31: 'gaslat_r', 32: 'gasmed_r', 33: 'soleus_r', 38: 'tibant_r', 39: 'tibpost_r',
          40: 'edl_r', 41: 'ehl_r', 43: 'fdl_r', 44: 'fhl_r', 45: 'perlong_r', 46: 'perbrev_r'}
# curves that follow a muscle's path without being one of its registered curves: the iliotibial tract, adductor
# minimus, the three Achilles curves and plantaris
FOLLOWS = {13: 'tfl_r', 25: 'addmagProx_r', 34: 'gaslat_r', 35: 'gasmed_r', 36: 'soleus_r', 37: 'gaslat_r'}
# the frames a knot may be fixed in for pairing, and the model body each stands for
FRAMES = ('pelvis_rest', 'thorax', 'femur_r', 'patella_r', 'tibia_r', 'talus_r', 'calcn_r')
BODY = {'pelvis_rest': 'pelvis', 'femur_r': 'femur_r', 'patella_r': 'patella_r', 'tibia_r': 'tibia_r',
        'calcn_r': 'calcn_r', 'talus_r': 'talus_r'}
UNPAIRED_M = 0.015                                      # what leaving a knot unpaired costs
ROBUST_K, ROBUST_FLOOR_M, ROBUST_ROUNDS = 2.5, 0.004, 5
REPAIRINGS = 4


@dataclass(frozen=True, eq=False)
class Registration:
    bones: dict     # model body -> (scale, R (3, 3), t (3,)): bone rest space = scale * R @ body point + t
    curves: dict    # curve -> (muscle, ((knot, path point), ...)): the pairs the last refit used


def umeyama(A, B):
    """The similarity (scale, R, t) with B ~ scale * R @ A + t, least squares."""
    ma, mb = A.mean(0), B.mean(0)
    Ac, Bc = A - ma, B - mb
    U, S, Vt = np.linalg.svd(Bc.T @ Ac / len(A))
    D = np.eye(3)
    D[2, 2] = np.sign(np.linalg.det(U @ Vt))
    R = U @ D @ Vt
    s = (S * np.diag(D)).sum() / (Ac ** 2).sum(1).mean()
    return s, R, mb - s * R @ ma


def knots(sh, ci, T, Ti):
    """A curve's knots for pairing: [(frame, position there at sample 0)], the frame being the one in which the
    knot moves least over the 41 samples."""
    P, _ = sh.curve(ci)
    out = []
    for k in range(sh.cv[ci]['K'] + 1):
        best = None
        for f in FRAMES:
            X = np.einsum('iab,ib->ia', Ti[f][:, :3, :3], P[:, k * sh.cv[ci]['nseg']]) + Ti[f][:, :3, 3]
            spread = np.linalg.norm(X - X.mean(0), axis=1).max()
            if best is None or spread < best[2]:
                best = (f, X[0], spread)
        out.append(best[:2])
    return out


def path_points(osim, muscle):
    """A muscle's path points as [(body, location)], toe points moved to the calcaneus."""
    mtp = np.array(osim['offsets']['mtp_r']['calcn_r_offset']['translation'])
    out = []
    for p in osim['muscles'][muscle]['points']:
        if p['type'] != 'PathPoint':
            raise ValueError(f'{muscle}: {p["type"]} {p["name"]} is not a fixed path point')
        x = np.array(p['location'])
        out.append(('calcn_r', x + mtp) if p['body'] == 'toes_r' else (p['body'], x))
    return out


def _pair(kn, op, reg):
    """The order-preserving pairing of knots with path points on the same body that costs least: the distance
    of each pair through the current registration, and UNPAIRED_M for every knot left out."""
    bodies = [BODY.get(f) for f, _ in kn]
    mapped = [reg[b][0] * reg[b][1] @ x + reg[b][2] if b in reg else None for b, x in op]
    best = (np.inf, [])
    most = min(len(kn), len(op))
    for r in range(most, 0, -1):
        for ks in itertools.combinations(range(len(kn)), r):
            for ps in itertools.combinations(range(len(op)), r):
                if not all(bodies[a] == op[b][0] for a, b in zip(ks, ps)):
                    continue
                cost = 0.0
                for a, b in zip(ks, ps):
                    cost += np.linalg.norm(mapped[b] - kn[a][1]) if mapped[b] is not None else 0.0
                cost += UNPAIRED_M * (len(kn) - r)
                if cost < best[0]:
                    best = (cost, list(zip(ks, ps)))
        if best[1] and r < most - 1:
            break
    return best


def _round(osim, KN, reg, ends_only=False):
    """Pair every curve under ``reg`` (or by its two ends alone), then refit each body with three pairs or more."""
    pairs = {}
    for ci, names in MUSCLE.items():
        options = []
        for muscle in (names if isinstance(names, tuple) else (names,)):
            kn, op = KN[ci], path_points(osim, muscle)
            if ends_only:
                pr = [(a, b) for a, b in ((0, 0), (len(kn) - 1, len(op) - 1)) if BODY.get(kn[a][0]) == op[b][0]]
                options.append((0.0, pr, muscle))
            else:
                options.append((*_pair(kn, op, reg), muscle))
        _, pr, muscle = min(options, key=lambda o: o[0])
        pairs[ci] = (muscle, pr)
    by_body = {}
    for ci, (muscle, pr) in pairs.items():
        op = path_points(osim, muscle)
        for a, b in pr:
            by_body.setdefault(op[b][0], []).append((op[b][1], KN[ci][a][1]))
    fitted = {body: umeyama(np.array([p[0] for p in L]), np.array([p[1] for p in L]))
              for body, L in by_body.items() if len(L) >= 3}
    return fitted, pairs, by_body


def _robust(by_body):
    """A start that a few moved attachments cannot pull off: refit on the pairs within ROBUST_K medians."""
    reg = {}
    for body, L in by_body.items():
        A, B = np.array([p[0] for p in L]), np.array([p[1] for p in L])
        keep = np.ones(len(A), bool)
        fit = None
        for _ in range(ROBUST_ROUNDS):
            if keep.sum() < 3:
                break
            fit = umeyama(A[keep], B[keep])
            res = np.linalg.norm((fit[0] * (fit[1] @ A.T)).T + fit[2] - B, axis=1)
            keep = res < max(ROBUST_K * np.median(res[keep]), ROBUST_FLOOR_M)
        if fit is not None:
            reg[body] = fit
    return reg


def fit(sh, osim):
    """Register the model's bodies to the shipped squat ``sh``. Returns a Registration."""
    T = frame_stack(sh)
    Ti = {f: np.linalg.inv(T[f]) for f in FRAMES}
    KN = {ci: knots(sh, ci, T, Ti) for ci in MUSCLE}
    _, pairs, by_body = _round(osim, KN, {}, ends_only=True)
    reg = _robust(by_body)
    for _ in range(REPAIRINGS):
        reg, pairs, by_body = _round(osim, KN, reg)
    return Registration(bones=reg, curves={ci: (muscle, tuple(pr)) for ci, (muscle, pr) in pairs.items()})


def residuals(reg, sh, osim):
    """Per body: the number of pairs and the RMS and largest distance (mm) between a paired knot and its path
    point through the registration."""
    T = frame_stack(sh)
    Ti = {f: np.linalg.inv(T[f]) for f in FRAMES}
    d = {}
    for ci, (muscle, pr) in reg.curves.items():
        kn, op = knots(sh, ci, T, Ti), path_points(osim, muscle)
        for a, b in pr:
            if op[b][0] in reg.bones:
                s, R, t = reg.bones[op[b][0]]
                d.setdefault(op[b][0], []).append(np.linalg.norm(s * R @ op[b][1] + t - kn[a][1]) * 1e3)
    return {body: (len(v), float(np.sqrt(np.mean(np.square(v)))), float(max(v))) for body, v in sorted(d.items())}
