"""The rowing arm solve (#759, #956): the row's arm and hand (row/model/rowarm.py) closed on the erg handle at each
of the stroke's 48 samples. Everything here is modelled; the elbow's target is the measured one (Engstrom et al.
2023, group mean), and the pose is steered toward, and scored against, measured rowers' arms (Ertel et al. 2023:
row/model/ertelgraphs.py).

The handle rides one straight line, the same out and back (row/model/erg.py): where along it the handle sits is
solved with the arm, no nearer than the posed trunk's front plus the handle's radius plus 5 mm, and at the finish
on that stop. It is the erg table's handle: each half straight from the centre and turned by the published bend,
its end toward the rower. The hand holds it as Concept2 teaches: overhand, the thumb underneath, as wide as the
grip allows with the whole hand on it.

The unknowns at a sample, 24: the shoulder (a rotation vector), the elbow, the forearm's turn, the wrist's bend and
tilt, the fingers' twelve hinges and the thumb's two, the thumb base joint's two turns, and the handle's place.

The grip. The closed grip's rule (``grip_solve``): the fingers curled on the handle, the thumb underneath with its
end bone drawn to the index and middle fingers' end bones, the wrist straight, the handle level at the erg's own
height (the stroke's line is 0.3 mm above that at the catch). That rule leaves some joints of the thumb and the
fingers free inside a flat cost, so the stroke is built on one solution of it, recorded (row/model/catchgrip.py) and
read back (``catch_grip``). At the catch the grip is that grip. At every other sample it may loosen and never
tighten: each hinge may open by up to OPEN_MAX and not close past the catch grip, opening costs a little, the
fingers' middle and end bones stay on the handle and the thumb's end bone by the two fingers' ends. So the hand may
turn a little round the handle as the arm bends (the slip), as a rower's does.

The rule at a sample (``rule``). Every limit is a constraint, held HOLD_MARGIN inside itself (HOLD): the shoulder's,
the elbow's and the forearm's sourced ranges, the wrist's, the fingers' and the thumb's (the hinges' boxes), the
thumb base's; the wrist's tilt within TILT_RULE, and its bend no further toward the back of the hand than WRIST_PIN
(0.1 degrees, a band the solver is given so that a wrist held straight has room: the stroke rests on it, 0.09
degrees toward the back of the hand, at samples 14 to 27, where the elbow is bent 30 degrees or more) and no more
toward the palm than measured rowers' mean bend there; the elbow within ELBOW_BAND of the data; the hand not inside
the handle nor past its end. Within those the cost: the steering device (below); the hand's penetration, snug fit
and ulnar edge; the elbow's pull to the data; the thumb's place; the grip's opening. Nothing pulls the wrist.

The steering device (ours, not a claim about timing): the upper arm is pulled toward measured rowers' elbow-out and
antepulsion, read from the paper's curves at the sample's elbow phase (ertelgraphs.elbow_phase), the antepulsion
weighed by how far the elbow is through its range. At the finish that aims the flare at the paper's largest
elbow-out, 71 +- 19 degrees, which its rowers reach after their own finish (there they read 53 +- 28). Without the
device the rule gives the elbow's flare up to bring the elbow's angle back to the data. What the pose is tested
against is the paper by its own events over the drive (ertelgraphs.drive_scores), which the device's targets are
not.

Between samples. Neighbouring samples pay CONTINUITY / 2 per square degree of forearm turn between them and NEAR_W /
2 per joint of grip between them (in the joints' own spreads), and where the arm is nearly straight, so that nothing
in the body decides how the forearm is turned, an anchor holds it near ANCHOR_AT. The stroke is the minimum of that
one objective (``objective``).

The order (``solve``), each step named in the log:
1. the catch grip, read back;
2. the finish, from a start built on the handle (``finish_start``), by stages: the handle allowed FINISH_STAGES off
   the trunk's stop, each stage from the one before (a start put straight onto the stop does not solve);
3. a chain outward from the finish, back to the catch and on round the recovery, each sample from the one nearer
   the finish, the rule alone;
4. rounds, each sample re-solved from its own pose against its neighbours: one plain, one with every forearm target
   moved by PROBE, from which each sample's stiffness and preference in forearm turn are read and the linked
   equations of the fixed point solved (``fixed_point``), then one at that solution's targets, until every sample
   was solved against the forearm target its neighbours now give it, within FIXED_POINT;
5. three starts at every sample under the whole objective: the pose held, and one carried from each neighbour (the
   finish by its stages from each side). The lowest standing objective stands; of two poses that cost the same the
   one nearer its neighbours' mean stands, and the sample is reported as a twin.

A solve is SLSQP on the rule, slopes by one set of forward differences. One that ends on an iteration cap, or
outside a level or limit, does not stand; one whose line search gives up is run once more from where it stopped
and stands only if that run ends on a tolerance or reproduces it. Nothing is loosened to get past a solve that does
not stand: the recorded grip not standing, the finish's built start lying outside the arm's limits, a stage of the
finish failing, a sample standing neither after its chain nor after a round, a round raising the objective, a start
still lower after one more round, or an elbow that ends bent backward (``straightest``) is refused
(IkNotConverged).

The forearm (#956). What ``forearm`` names is the radius's own turn on the ulna (``pronation``), zero at neutral.
The elbow (#956) turns about the arm model's own hinge (row/model/elbowaxis.py), on which the row's arm is seated.
"""
import dataclasses
import math
from contextlib import contextmanager
from dataclasses import dataclass

import numpy as np
from scipy.optimize import least_squares, minimize
from scipy.spatial import ConvexHull
from scipy.spatial.distance import cdist
from scipy.special import logsumexp
from scipy.spatial.transform import Rotation as Rot
from threadpoolctl import threadpool_info, threadpool_limits

from core.geom import inv, tpts
from core.skin import group_of_pid
from row.model import curveskin as cs
from row.model import catchgrip, ertelgraphs, rowarm
from row.model.erg import handle_line
from row.thresholds import IK_PEN_OK, IK_SNUG_OK

# The humerus's axial rotation against the thorax (deg, + external), as the Z-X-Y sequence reads it (``axial``),
# measured: McCully et al. 2005, Table I, humerothoracic, active, the mean of 16 healthy adults (row/references.py,
# mccully2005). External: 67 with the arm at the side, where their angle and this one are the same angle. Internal:
# 41 in the sagittal plane at 90 degrees of elevation, from their zero there (the forearm level, across the body),
# which this sequence reads as 90 degrees of internal rotation (AXIAL_SAGITTAL).
AXIAL_SAGITTAL = -90.0
AXIAL = (-41 + AXIAL_SAGITTAL, 67)
# The forearm's turn (deg, + pronation, 0 at neutral: ``pronation``), the shoulder's elevation and the elbow's
# flexion: Soucie et al. 2011, males aged 20 to 44, the means of CDC's reference table (row/references.py,
# soucie2011): supination 85.0, pronation 76.9, shoulder flexion 168.8, elbow flexion 144.6. The plane of elevation
# has no source: it is the #754 spike's estimate for a rowing range (docs/SIMPLIFICATIONS.md).
FOREARM = (-85.0, 76.9)
PLANE = (-100, 110)
LIMITS = dict(axial=AXIAL, elev=(0.0, 168.8), plane=PLANE, elbow=(0.0, 144.6), forearm=FOREARM)
# The wrist (deg), the forearm palm-down, men: its tilt, 28.0 toward the little finger and 23.9 toward the thumb, and
# its bend, 62.7 toward the back of the hand and 70.3 toward the palm (row/references.py, fan2019).
WRIST_TILT = (-28.0, 23.9)
WRIST_BEND = (-62.7, 70.3)
TILT_RULE = 20.0                    # deg: the tilt the rule allows either way, a design number inside WRIST_TILT
WRIST_PIN = 0.1                     # deg: the bend may be this far toward the back of the hand, no further (the
#                                     stroke uses 0.09 of it, samples 14 to 27); and the catch grip is solved with
#                                     both wrist angles within this of 0
ELBOW_BAND = 24.0                   # deg: the elbow no further than this from the data's angle
# x[4] (deg) at which the forearm is neutral. Measured two ways (tests/row/test_row_armrow.py and
# test_row_elbowaxis.py): there the arm model's own forearm coordinate (Holzbaur's pro_sup, read through
# row/model/posemap.py) is 0 within 0.01 degrees; and BodyParts3D's own pose, palm forward, then reads -83.92, which
# is 1.1 from Soucie's 85.0 of full supination.
PRO_ZERO_DEG = 4.12
WALL = 3e3                          # a limit's weight in the cost, per square radian past it
# The cost's other weights. The hand in the handle and its snug fit are the squat's bar-grip expressions
# (core/arm.py:cost3) with the squat's own numbers: per m2 of each bone point inside its flesh allowance; of the
# fingers' bones and of the palm's (PALM_GAP, m, off the handle) from theirs.
PEN_W, SNUG_W, PALM_W, PALM_GAP = 1e4, 3e3, 2e3, 0.009
ELBOW_W = 2e2                       # per square radian of the elbow from the data's angle
EDGE_W, EDGE_OVER_W = 5e2, 1e4      # per m2 of the hand's ulnar edge from its place along the grip; and past it
TIP_W = 1e4                         # per m2 of the thumb's end bone above the handle's axis, at the catch
THUMB_TIP = 29                      # the thumb's distal phalanx (core.skin's part id)
# m: the hand's edge along the grip enters the cost as a smooth maximum of its bones' hull points (tau log-sum-exp),
# never more than tau ln(n) above the true edge (0.7 mm for the hand's hull); the levels read the true edge
EDGE_TAU = 1e-4
CLEARANCE = 0.005                   # m between the handle's surface and the trunk's front
BAND_Y, BAND_Z = 0.04, 0.20         # the trunk's front is read within this of the handle's height and the mid-plane
HANDLE_FWD = 1.2                    # the handle's x is searched no further than this ahead of the hip centre
STOP_PASSES = 4                     # the trunk's stop on the handle's line: passes of "stop at this height"
STOP_ON = 1e-4                      # m: at the finish the handle is within this of the trunk's stop
FINISH_STAGES = (0.060, 0.040, 0.025, 0.015, 0.008, 0.004, 0.002, 0.001, STOP_ON)        # m off the stop
# The grip's design numbers (docs/SIMPLIFICATIONS.md): a real grip holds by force, this one by clearances.
THUMB_GAP = 0.0045                  # m: the thumb's end bone is drawn this near the index's and middle's end bones,
THUMB_REACH = 0.0065                # away from the catch it stays within this of them,
THUMB_CLEAR = 0.00445               # and no thumb bone comes nearer a finger bone than this
THUMB_W = 3e3                       # per m2: the pull to THUMB_GAP, and to the two fingers' mean place along the grip
BONE_OFF = 0.001                    # m: a finger bone's middle half is within this of its flesh allowance on the handle
OPEN_MAX = 20.0                     # deg: how far a grip joint may open from the catch grip
OPEN_W = 1e-3                       # per square degree of opening
ANCHOR_AT, ANCHOR_W, ANCHOR_FADE = 12.0, 1e-3, 0.12     # deg; per deg2; the elbow's progress at which it is gone
CONTINUITY = 2e-3                   # per deg2 of forearm turn from the neighbours' mean: half of it a neighbour
NEAR_W = 0.04                       # per joint of grip from the neighbours' mean, in the joint's own spread (Arm.SIG)
PROBE = 3.0                         # deg: the second round's forearm targets are moved by this
RESPONSE = 0.25                     # deg: a forearm that moved less between two rounds has its stiffness taken as STIFF
SOFT, STIFF = 2e-6, 0.05            # per deg2: the range a sample's stiffness in forearm turn is read in
FIXED_POINT = 0.2                   # deg: each forearm target within this of what the sample's neighbours ask
ROUNDS_MAX = 6
ROUND_RISE = 1e-3                   # a round that raises the objective by more than this is refused
START_LOWER = 1e-4                  # a start whose objective is lower by more than this is taken; within it, a twin
START_REFUSE = 1e-2                 # one lower by more than this after one more round is refused
STARTS_MAX = 3                      # passes of the three starts, a round between them, before the stroke is refused
TWIN_DEG, TWIN_M = 0.05, 1e-4       # two poses further apart than this in any angle or in the handle's place differ
# Each level and limit is held HOLD_MARGIN inside itself, in its own unit: a fraction of the level for the
# penetration and the snug fit, mm for lengths, degrees for the angles. So a solve that ends on a constraint ends
# inside the level, not on it.
HOLD_MARGIN = 0.01
HOLD_STEP = 1e-7                    # rad and m: the forward differences' step
FTOL = 1e-6                         # SLSQP's tolerance on the objective
GRIP_IT, GRIP_AGAIN_IT, CHAIN_IT, FINISH_IT, ROUND_IT = 300, 400, 120, 100, 80      # iteration caps
LINESEARCH = 8                      # SLSQP's status when its line search gives up
SAME_POINT = 1e-6                   # rad and m: a second run ending this close to where it began reproduces the first
# a start's fit: a degree off the elbow's target weighs as 5 mm of the hand off its place
START_DEG_M = 0.005
SCAN_DEG = 2.0                      # deg: the step of the scan for the elbow's straightest angle
SWING_STEP = 15.0                   # deg: the finish's start is fitted from the arm swung about the shoulder by this
START_SAME = 1.0                    # deg: two of those fits within this in every arm angle ended on one pose
START_INSIDE = 1e-6                 # deg: the built start may be this far past a limit its fit holds it on
BOUND_TOL = 1e-9                    # rad and m: a solved pose may be this far outside its own bounds, no further
OFF = 99.0                          # the room of a level that does not apply at a sample
_LIMITS = ('pen', 'snug', 'data+', 'data-', 'edge', 'thumb', 'tilt+', 'tilt-', 'bend+', 'bend-', 'forearm+',
           'forearm-', 'axial+', 'axial-', 'elev+', 'elev-', 'plane+', 'plane-', 'elbow+', 'elbow-', 'base least',
           'base radial', 'base palmar')
_ARM = tuple(n for n in _LIMITS if n[:-1] in ('forearm', 'axial', 'elev', 'plane', 'elbow'))
_WRIST = ('bend top', 'bend back', 'tilt rule+', 'tilt rule-')
_BONES = tuple(f'{f} {b}' for f in rowarm.FINGER_NAMES for b in ('first', 'middle', 'end'))
# the rule's constraints at a sample, in order, and the catch grip's own solve's
HOLD = _LIMITS + ('base far',) + _WRIST + ('thumb clear',) + tuple(n for n in _BONES if not n.endswith('first')) + (
    'thumb index', 'thumb middle')
GRIP_HOLD = _LIMITS + _BONES + ('base far',) + _WRIST + ('thumb clear',)
_LENGTHS = ('pen', 'snug', 'edge', 'thumb', 'thumb clear', 'thumb index', 'thumb middle') + _BONES
TERMS = ('steer', 'pen', 'snug', 'limits', 'elbow', 'grip', 'knuckle', 'thumb', 'close', 'over', 'open', 'anchor',
         'near', 'forearm')
INFO = ('elbow', 'shoulder', 'plane', 'elev', 'axial', 'wrist_dev', 'wrist_flex', 'knuckle', 'forearm', 'edge',
        'thumb', 'out', 'ante', 'turn', 'handle_y')
UNKNOWNS = ('shoulder x', 'shoulder y', 'shoulder z', 'elbow', 'forearm', 'wrist bend', 'wrist tilt') + tuple(
    f'{j} hinge' for j in rowarm.JOINTS) + ('thumb base palmar', 'thumb base radial', 'handle')
FRONT_MUSCLES = dict(lb=('rectus abdominis', 'external oblique'), st=('pectoralis major',))
# Every number of the arm's pose that is this project's own and not a measurement (docs/SIMPLIFICATIONS.md), as
# docs/row/REFERENCES.md prints it (row/evidence.py): (what it is, its unit, the constants that hold it; none where it
# is a choice and not a number). tests/row/test_row_armpose.py holds the table to the constants.
DESIGN = (
    ('The wrist\'s tilt, either way: what the rule allows, inside the measured range', 'deg', 'armrow.TILT_RULE'),
    ('The wrist\'s bend toward the back of the hand: what the rule allows (the stroke uses 0.09° of it, at samples 14 '
     'to 27); and both wrist angles\' band in the closed grip\'s own solve', 'deg', 'armrow.WRIST_PIN'),
    ('The wrist\'s bend toward the palm: no more than measured rowers\' mean bend at the sample\'s elbow phase '
     '(row/model/ertelgraphs.py)', '', ''),
    ('The elbow: no further than this from the data\'s angle', 'deg', 'armrow.ELBOW_BAND'),
    ('The plane of elevation\'s range: no published source', 'deg', 'armrow.PLANE'),
    ('The hand in the handle and its snug fit: the levels held', '', 'thresholds.IK_PEN_OK, thresholds.IK_SNUG_OK'),
    ('Every level and limit is held this far inside itself: a fraction of a level, mm, degrees', '',
     'armrow.HOLD_MARGIN'),
    ('The handle at the finish: within this of the trunk\'s stop', 'm', 'armrow.STOP_ON'),
    ('The trunk\'s stop: the handle\'s surface this far off the trunk\'s front; the front read within this of the '
     'handle\'s height and of the mid-plane; passes of "the stop at this height"', 'm, m, m, passes',
     'armrow.CLEARANCE, armrow.BAND_Y, armrow.BAND_Z, armrow.STOP_PASSES'),
    ('The handle is searched no further than this ahead of the hip centre', 'm', 'armrow.HANDLE_FWD'),
    ('The handle\'s line: its rise and its catch end are the erg table\'s `handle_rise` and `handle_catch_x`', '', ''),
    ('The thumb\'s end bone: drawn this near the index\'s and the middle finger\'s end bones; within this of them '
     'away from the catch; no thumb bone nearer a finger bone than this', 'm',
     'armrow.THUMB_GAP, armrow.THUMB_REACH, armrow.THUMB_CLEAR'),
    ('The thumb\'s pull to that gap and to the two fingers\' place along the grip', 'per m²', 'armrow.THUMB_W'),
    ('A finger bone\'s middle half: within this of its flesh allowance on the handle', 'm', 'armrow.BONE_OFF'),
    ('A grip joint may open this far from the catch grip, and never close past it; what opening costs',
     'deg, per deg²', 'armrow.OPEN_MAX, armrow.OPEN_W'),
    ('The thumb\'s end joint: its extension held at this (the source measures 12)', 'deg', 'rowarm.THUMB_END_EXT'),
    ('The thumb\'s base: its bound on the far side of the index; the box each base turn is searched in; each finger '
     'hinge\'s box stops this far inside its limit', 'deg', 'rowarm.THUMB_FAR, rowarm.BASE_BOX, rowarm.BOX_INSIDE'),
    ('The steering device: elbow-out weighs 1 and antepulsion the elbow\'s progress through its range, each in the '
     'paper\'s own SDs, the targets read at the sample\'s elbow phase. At the finish that aims the flare at the '
     'paper\'s largest elbow-out (71 ± 19°), which its rowers reach after their own finish', '', ''),
    ('The cost\'s weights taken from the squat\'s bar grip: the hand in the handle; the fingers\' snug fit; the '
     'palm\'s, and the palm\'s gap', 'per m², per m², per m², m',
     'armrow.PEN_W, armrow.SNUG_W, armrow.PALM_W, armrow.PALM_GAP'),
    ('The cost\'s weights: a limit passed; the elbow from the data', 'per rad²', 'armrow.WALL, armrow.ELBOW_W'),
    ('The hand\'s ulnar edge along the grip: its pull to its place; past it; the smoothing of the edge the cost '
     'sees', 'per m², per m², m', 'armrow.EDGE_W, armrow.EDGE_OVER_W, armrow.EDGE_TAU'),
    ('The thumb\'s end bone above the handle\'s axis, at the catch', 'per m²', 'armrow.TIP_W'),
    ('Continuity: the forearm\'s turn from its neighbours\' mean', 'per deg²', 'armrow.CONTINUITY'),
    ('The straight arm\'s anchor: the forearm turn it holds; its weight; the elbow\'s progress at which it is gone',
     'deg, per deg², share', 'armrow.ANCHOR_AT, armrow.ANCHOR_W, armrow.ANCHOR_FADE'),
    ('The grip\'s pull to its neighbours\' mean, a joint, in the joint\'s own spread', '', 'armrow.NEAR_W'),
    ('The finish\'s stages: the handle allowed this far off the stop, in turn', 'm', 'armrow.FINISH_STAGES'),
    ('The finish\'s built start: the arm swung about the shoulder by this between fits; two fits within this in every '
     'arm angle ended on one pose; the start may be this far past a limit its fit holds it on', 'deg',
     'armrow.SWING_STEP, armrow.START_SAME, armrow.START_INSIDE'),
    ('The finish\'s built start: the two points of the handle\'s axis fixed in the hand are the hand\'s two ends '
     'along the grip, where the catch grip holds them', '', ''),
    ('A start\'s fit: a degree of the elbow off its target weighs as this much of the hand off its place', 'm',
     'armrow.START_DEG_M'),
    ('The rounds: the second round\'s forearm targets are moved by this; a forearm that moved less between two rounds '
     'has its stiffness taken as the stiffest', 'deg', 'armrow.PROBE, armrow.RESPONSE'),
    ('The rounds: the range a sample\'s stiffness in forearm turn is read in', 'per deg²', 'armrow.SOFT, armrow.STIFF'),
    ('The rounds stop when every forearm target is within this of what its neighbours ask; no more rounds than this; '
     'a round raising the objective by more than this is refused', 'deg, rounds, objective',
     'armrow.FIXED_POINT, armrow.ROUNDS_MAX, armrow.ROUND_RISE'),
    ('The three starts: one lower by more than this is taken (within it, a twin); one still lower by more than this '
     'after one more round is refused; passes before the stroke is refused', 'objective, objective, passes',
     'armrow.START_LOWER, armrow.START_REFUSE, armrow.STARTS_MAX'),
    ('Twins: two poses further apart than this in any angle, or in the handle\'s place, differ', 'deg, m',
     'armrow.TWIN_DEG, armrow.TWIN_M'),
    ('The step ceiling between neighbouring samples: the forearm\'s turn, the hand\'s slip, the upper arm\'s turn '
     'about its own length', 'deg', 'armik.STEP_CEILING'),
    ('The solver: SLSQP\'s tolerance on the objective; the forward differences\' step; a second run ending this near '
     'where it began reproduces the first; a solved pose may be this far outside its bounds',
     'objective, rad and m, rad and m, rad and m',
     'armrow.FTOL, armrow.HOLD_STEP, armrow.SAME_POINT, armrow.BOUND_TOL'),
    ('The solver\'s iteration caps: the closed grip, its restart, a chain\'s solve, a stage of the finish, a round\'s',
     'iterations', 'armrow.GRIP_IT, armrow.GRIP_AGAIN_IT, armrow.CHAIN_IT, armrow.FINISH_IT, armrow.ROUND_IT'),
    ('The elbow\'s straightest angle is scanned in steps of this; the elbow\'s seat in steps of this', 'deg',
     'armrow.SCAN_DEG, rowarm.SEAT_STEP'),
)


def units(names):
    """SLSQP sees the angles in tens of degrees, the lengths in mm and the two levels as fractions."""
    return np.array([1.0 if n in _LENGTHS else 0.1 for n in names])


class IkNotConverged(RuntimeError):
    """An arm solve ended on a cap, or outside a level it must meet (CLI exit 7, one line). ``sample`` is the
    stroke sample, ``found`` what the solve ended on."""

    def __init__(self, sample, found, why=None):
        self.sample, self.found = sample, found
        super().__init__(why or 'the arm solve did not converge at sample %d: status %d, penetration %.4f, snug %.4f, '
                         'elbow %.1f against %.1f, ulnar edge %.4f of %.4f m, thumb %+.1f mm' % (
                             sample, found['status'], found['pen'], found['snug'], found['elbow'], found['target'],
                             found['edge'], found['edge_max'], 1e3 * found['thumb']))


class BlasRefused(RuntimeError):
    """BLAS could not be put on one thread for the solve (CLI exit 6, one line)."""


@contextmanager
def one_blas_thread():
    """Every BLAS thread pool on one thread while the block runs, and as it was after it."""
    with threadpool_limits(limits=1, user_api='blas'):
        pools = [p['num_threads'] for p in threadpool_info() if p['user_api'] == 'blas']
        if not pools or max(pools) > 1:
            raise BlasRefused('the arm solve runs with BLAS on one thread and ' + (
                'one BLAS thread pool stayed on %d threads' % max(pools) if pools
                else 'found no BLAS thread pool to limit'))
        yield


# ---------------------------------------------------------------- the trunk's front

@dataclass(frozen=True, eq=False)
class Trunk:
    """What stands in front of the handle, in the rest spaces the squat ships it in."""
    lb: np.ndarray          # rectus abdominis and external oblique vertices, trunk rest space
    i0: np.ndarray          # their two-frame blend: the first frame's index in ``frames``
    w: np.ndarray           # and its weight out of 255
    frames: tuple           # the seven trunk frames the blend runs over
    thorax: np.ndarray      # pectoralis major and thorax-bone vertices, thorax rest space


def trunk(sh):
    """The trunk's front from the shipped squat: the abdominals of its trunk-blended set, its pectoralis major
    as /squat poses it (the arm in the squat's position: where the handle meets the trunk it is the ribs and the
    abdominals that stand in front), and the bones of the thorax group."""
    names = [m['name'].lower() for m in sh.meta['muscles']]

    def of(key, starts):
        ids = [i for i, n in enumerate(names) if n.startswith(starts)]
        return np.isin(sh.arr[f'{key}_mid'], ids)
    lbm = sh.meta['lbs']
    sel = of('lb', FRONT_MUSCLES['lb'])
    chest = sh.deq('st', sh.man['st_meta'])[of('st', FRONT_MUSCLES['st'])]
    return Trunk(lb=sh.deq('lb', lbm)[sel], i0=sh.arr['lb_i0'][sel], w=sh.arr['lb_w'][sel], frames=tuple(lbm['frames']),
                 thorax=np.vstack([chest, sh.bone('thorax')[0]]))


def trunk_points(tr, F):
    """The trunk's front vertices (n, 3) at the frames F (name -> 4x4)."""
    T = F['thorax']
    return np.vstack([cs.blend_trunk(tr.lb, tr.i0, tr.w, np.stack([F[n] for n in tr.frames])),
                      tr.thorax @ T[:3, :3].T + T[:3, 3]])


def body_front(P, handle_y, bend=0.0):
    """How far forward the handle's centre must stay for the bent handle to clear the points P (n, 3) within BAND_Y
    of its height and BAND_Z of the mid-plane: the most of x + |z| tan(bend) (rad), the handle's halves being nearer
    the rower than its centre by |z| tan(bend)."""
    band = (np.abs(P[:, 1] - handle_y) <= BAND_Y) & (np.abs(P[:, 2]) <= BAND_Z)
    if not band.any():
        raise ValueError(f'no body vertex within {BAND_Y} m of the handle height {handle_y:.3f} m')
    return float((P[band, 0] + np.abs(P[band, 2]) * np.tan(bend)).max())


def clearance(handle_x, handle_r, front):
    """Signed: the handle's surface ahead of the trunk's front (m). Negative when the handle is inside it."""
    return handle_x - handle_r - front


def lower_bound(front, handle_r):
    return front + handle_r + CLEARANCE


def front_on_line(P, line, bend, handle_r):
    """The trunk's front (``body_front`` of the points P) where the handle's line meets it. The stop depends on the
    handle's height and its height on where it stops, so: the stop at the finish's height, the line's height at that
    stop, and again, STOP_PASSES times."""
    h = line[1][1]
    for _ in range(STOP_PASSES):
        front = body_front(P, h, bend)
        h = handle_line(lower_bound(front, handle_r), line)
    return front


# ---------------------------------------------------------------- the arm at a sample, and its readings

def arm_at(arm, girdle_model, gp0, retraction, handle_r, elb=None):
    """The squat's arm with its shoulder girdle at ``retraction`` (deg) and the erg handle where the bar was. The
    girdle's five parameters are scaled together from the squat's own (gp0), as the stroke's acromion was. ``elb``:
    another elbow hinge, (axis, point) in thorax rest space, in place of the squat's; x[3] then turns the ulna about
    it. The squat's arm itself is not changed."""
    Rsc, Rs = girdle_model.girdle(retraction / gp0[0] * np.asarray(gp0, float))
    out = dataclasses.replace(arm, RSC=Rsc, RS=Rs, GH_NEW=tpts(Rs, arm.GH[None])[0], RB=handle_r)
    return out if elb is None else dataclasses.replace(out, ELB=(elb[0], elb[1], arm.ELB[2]))


@dataclass(frozen=True, eq=False)
class Grip:
    """The catch grip."""
    x: np.ndarray           # (16,) rad: the fingers' and thumb's 14 hinges, then the thumb base's two turns
    flexion: np.ndarray     # (14,) deg: the hinges read as flexion (rowarm.finger_angles)
    turn: float             # rad: the hand's turn round the handle in the grip's own pose, the slip's zero
    v: np.ndarray           # (24,) that pose: the unknowns of the grip's own solve


@dataclass(frozen=True, eq=False)
class Near:
    """A sample's two neighbours, as a round sees them."""
    grip: np.ndarray        # (16,) rad: the mean of their grip angles
    forearm: float          # deg: the forearm turn the sample is pulled toward


@dataclass(frozen=True, eq=False)
class Problem:
    """One sample's solve: everything the rule reads that is not an unknown."""
    arm: object             # rowarm.RowArm at this sample's girdle position, RB the handle's radius
    T_thorax: np.ndarray    # the thorax frame, 4x4
    line: tuple             # the handle's line (erg.line_ends)
    bend: float             # rad: each half of the handle turned this far from straight, its end toward the rower
    edge_target: float      # m along the grip from the handle's centre: where the hand's ulnar bone edge is pulled
    edge_max: float         # and the furthest it may sit: the handle's end
    elbow: float            # the elbow's target (deg)
    steer: tuple            # the steering device here: (mean, SD) of elbow-out, of antepulsion, the latter's weight
    bend_top: float         # deg: the most the wrist may bend toward the palm
    anchor: float           # 0 to 1: how much of the anchor acts here
    catch: bool             # the catch sample, where the thumb's rule and the snug level hold
    grip: object = None     # the catch grip (Grip); None while it is being solved
    near: object = None     # the neighbours (Near) in a round; None: the rule alone


def handle_axis(T_thorax, handle_x, handle_y):
    """The handle's axis (x, y) in thorax rest space. Valid because the trunk frames are pure z rotations, so
    the axis, which runs along z, does too."""
    return tpts(inv(T_thorax), np.array([[handle_x, handle_y, 0.0]]))[0, :2]


def grip_line(T_thorax, handle_x, handle_y, bend):
    """The handle's right half as a line in thorax rest space: its centre (where the chain pulls) and the unit
    direction toward its end, turned ``bend`` (rad) from straight toward the rower. ``handle_y``: the handle line's
    height at ``handle_x``."""
    Ti = inv(T_thorax)
    c = Ti[:3, :3] @ np.array([handle_x, handle_y, 0.0]) + Ti[:3, 3]
    return c, Ti[:3, :3] @ np.array([-np.sin(bend), 0.0, np.cos(bend)])


def along(P, c, u):
    """Points P (n, 3): their distance along the grip from the handle's centre, and from its axis."""
    D = P - c
    s = D @ u
    return s, np.linalg.norm(D - s[:, None] * u, axis=1)


def pronation(arm, C):
    """The forearm's own turn (deg, + pronation, 0 at neutral): how far the radius is turned against the ulna about
    the arm's pronation axis, less PRO_ZERO_DEG. It is x[4] in degrees less PRO_ZERO_DEG whatever the rest of the
    arm does: no landmark of the humerus is read, so the elbow cannot move it. It is a rotation angle, read back from
    the two bones' transforms, so it wraps: where x[4] passes half a turn either way the reading jumps by 360, which
    is about 99 degrees beyond either end of the forearm's range."""
    turn = Rot.from_matrix((inv(C['uln']) @ C['rad'])[:3, :3]).as_rotvec()
    return float(np.degrees(turn @ arm.PRO[0] / np.linalg.norm(arm.PRO[0]))) - PRO_ZERO_DEG


_HULLS = {}


def hand_hull(arm):
    """The hand's bones (core.skin parts 3 to 29) as (part, the vertices of its convex hull): the furthest point of
    a part along any direction is one of them, so the hand's edge along the grip is read from these."""
    key = id(arm.Pr)
    if key not in _HULLS:
        out = []
        for p in sorted(int(q) for q in np.unique(arm.pidr) if 3 <= q <= 29):
            P = arm.Pr[arm.pidr == p]
            out.append((p, P[ConvexHull(P).vertices]))
        _HULLS[key] = (arm.Pr, out)                     # the array is held, so its id is not reused
    return _HULLS[key][1]


def thumb_height(arm, C, T_thorax, handle_y):
    """The thumb's distal phalanx (its centroid) above the handle's axis (m, world): <= 0 is underneath."""
    return float(tpts(T_thorax @ arm.bone_T(C, THUMB_TIP), arm.HV[THUMB_TIP]).mean(0)[1] - handle_y)


def shoulder(arm, C):
    """The shoulder readout (deg): the humerus's long axis against the thorax frame's long axis in the sagittal
    plane. 0 along the trunk (the arm hanging beside it), + forward."""
    gh, ec, _, _ = arm.hframe(C['hum'] @ arm.Tcur[0])
    d = ec - gh
    return float(np.degrees(np.arctan2(d @ arm.TF[:, 0], -(d @ arm.TF[:, 1]))))


def elbow(arm, C):
    """The elbow readout (deg): core.arm.Arm.elbow_flex."""
    return float(arm.elbow_flex(C))


def zxy_axial(R):
    """The third angle of the intrinsic Z-X-Y sequence (flexion, adduction, axial rotation: the order of the model
    file's acromial_r joint) of R, the humerus's ISB frame in the thorax's, in degrees, + external. Singular only
    at 90 degrees of adduction or abduction."""
    return -float(Rot.from_matrix(R).as_euler('ZXY', degrees=True)[2])


def axial(arm, Th):
    """The humerus's axial rotation against the thorax (deg, + external) at the humerus transform Th, in Z-X-Y
    (spec-759 errata row 14). The stroke's arm moves in the sagittal plane, from 119 degrees of flexion at the catch
    to 35 of extension at the finish: ISB's Y-X-Y turns its zero of axial rotation by 180 degrees between the two
    (its plane of elevation goes from +90 to -90), Z-X-Y keeps one zero along the whole plane. On the sagittal plane
    the two differ by exactly 90 degrees: Z-X-Y = Y-X-Y - 90 in flexion and + 90 in extension."""
    H, _, _ = arm.hum_frame(Th)
    return zxy_axial(arm.TF.T @ H)


def flare(plane, elev):
    """The upper arm against the trunk, from the ISB plane of elevation and elevation (deg): how far it is out of the
    trunk's fore-aft plane (+ the elbow out to the side: the paper's shoulder abduction), and how far forward of the
    trunk's long axis it is in that plane (the paper's antepulsion)."""
    e, q = math.radians(elev), math.radians(plane)
    return (math.degrees(math.asin(max(-1.0, min(1.0, math.sin(e) * math.cos(q))))),
            math.degrees(math.atan2(math.sin(e) * math.sin(q), math.cos(e))))


def hand_turn(arm, C, T_thorax, u):
    """How far the palm's normal is turned about the grip's axis u from the world's up (rad): the hand's place
    round the handle."""
    n = C['hand'][:3, :3] @ arm.hand.normal
    up = inv(T_thorax)[:3, :3] @ np.array([0.0, 1.0, 0.0])
    return math.atan2(float(n @ np.cross(u, up)), float(n @ up))


def slip(turn, grip_turn):
    """How far the hand has turned round the handle from the catch grip (deg)."""
    return math.degrees((turn - grip_turn + math.pi) % (2 * math.pi) - math.pi)


def true_turn(Ha, Hb):
    """How far the upper arm turns about its own length between two poses (deg, + external, as ``axial``), from its
    ISB frames (Arm.hum_frame): the twist of the rotation between them about the first frame's long axis, the swing
    set aside. The shoulder's axial angle is one of three in a sequence: it does not move when the arm swings about
    the sequence's first axis, though the bone then turns about its own length wherever it is held out to the side.
    This reads the bone."""
    rv = Rot.from_matrix(Ha.T @ Hb).as_rotvec()
    th = float(np.linalg.norm(rv))
    return 0.0 if th < 1e-12 else -math.degrees(2.0 * math.atan2(float(rv[1] / th) * math.sin(th / 2.0),
                                                                 math.cos(th / 2.0)))


def steps(st, v):
    """From each sample to the next round the closed stroke of poses v (n, 24), signed (deg): how far the forearm
    turns, the hand slips round the handle, the upper arm turns about its own length (``true_turn``), and how far
    the shoulder's axial reading moves. name -> (n,)."""
    n, fore, turn, read, H = len(v), [], [], [], []
    for k, vk in enumerate(v):
        arm = st.arms[k]
        C = arm.transforms(vk[:23])
        Th = C['hum'] @ arm.Tcur[0]
        _, u = grip_line(st.thorax[k], vk[23], handle_line(vk[23], st.line), st.bend)
        fore.append(pronation(arm, C))
        turn.append(hand_turn(arm, C, st.thorax[k], u))
        read.append(axial(arm, Th))
        H.append(arm.hum_frame(Th)[0])
    fore, read = np.array(fore), np.array(read)
    return dict(forearm=np.roll(fore, -1) - fore, slip=np.array([slip(turn[(k + 1) % n], turn[k]) for k in range(n)]),
                turn=np.array([true_turn(H[k], H[(k + 1) % n]) for k in range(n)]), axial=np.roll(read, -1) - read)


def terms(x, handle_x, p):
    """The cost's terms (TERMS) at the angles x (23,) and the handle's place, and the readings they and the rooms are
    made from (INFO, and the grip's: the thumb's distances, the finger bones' clearances, the joints' flexion). The
    hand-in-handle penetration and the snug fit are the squat's bar-grip expressions (core/arm.py:cost3), measured
    from the grip's own axis, the thumb's part left out of the snug fit: its own terms place it."""
    arm = p.arm
    C = arm.transforms(x)
    handle_y = handle_line(handle_x, p.line)
    c, u = grip_line(p.T_thorax, handle_x, handle_y, p.bend)
    P = {q: tpts(arm.bone_T(C, q), arm.HV[q]) for q in arm.HP}
    g = {q: along(P[q], c, u)[1] - arm.RB for q in arm.HP}
    Th = C['hum'] @ arm.Tcur[0]
    a = arm.isb_angles(Th)
    ef = elbow(arm, C)
    at = dict(axial=axial(arm, Th), elev=a['elev'], plane=a['plane'], elbow=ef)
    out, ante = flare(a['plane'], a['elev'])
    (out_mean, out_sd), (ante_mean, ante_sd), ante_w = p.steer
    t = {}
    t['steer'] = ((out - out_mean) / out_sd) ** 2 + ante_w * ((ante - ante_mean) / ante_sd) ** 2
    t['pen'] = sum(PEN_W * np.sum(np.maximum(0, arm.MARG[q] - g[q]) ** 2) for q in arm.HP)
    snug = 0.0
    for mc, p1, p2, p3 in arm.CH.values():
        snug += SNUG_W * (min(g[p1].min(), g[p2].min()) - arm.MARG[p1]) ** 2 \
            + SNUG_W * (g[p3].min() - arm.MARG[p3]) ** 2 + PALM_W * (g[mc].min() - PALM_GAP) ** 2
    t['snug'] = snug
    t['limits'] = WALL * sum(max(0, np.radians(at[k] - LIMITS[k][1])) ** 2
                             + max(0, np.radians(LIMITS[k][0] - at[k])) ** 2 for k in at)
    t['elbow'] = ELBOW_W * np.radians(ef - p.elbow) ** 2
    s = np.concatenate([along(tpts(arm.bone_T(C, q), V), c, u)[0] for q, V in hand_hull(arm)])
    edge = float(s.max())
    smooth = EDGE_TAU * float(logsumexp(s / EDGE_TAU))          # what the cost sees: smooth, at most 0.7 mm above
    t['grip'] = EDGE_W * (smooth - p.edge_target) ** 2
    t['knuckle'] = EDGE_OVER_W * max(0.0, smooth - p.edge_target) ** 2
    tip = thumb_height(arm, C, p.T_thorax, handle_y)
    t['thumb'] = TIP_W * max(0.0, tip) ** 2 if p.catch else 0.0
    chains = list(arm.CH.values())
    ends = [chains[0][3], chains[1][3]]                         # the index's and the middle finger's end bones
    reach = [float(cdist(P[THUMB_TIP], P[e], metric='euclidean').min()) for e in ends]
    fingers = np.vstack([P[q] for ch in chains for q in ch[1:]])
    clear = float(min(cdist(P[q], fingers, metric='euclidean').min() for q in rowarm.THUMB_PARTS))
    t['close'] = THUMB_W * sum((d - THUMB_GAP) ** 2 for d in reach)

    def place(q):
        return float((P[q].mean(0) - c) @ u)
    t['over'] = THUMB_W * (place(THUMB_TIP) - float(np.mean([place(e) for e in ends]))) ** 2
    flexion = rowarm.finger_angles(arm, x)
    fore = pronation(arm, C)
    opening = np.zeros(16)
    if p.grip is not None:
        opening = np.r_[flexion - p.grip.flexion, np.degrees(x[21:23] - p.grip.x[14:])]
        t['open'] = OPEN_W * float(opening @ opening)
        t['anchor'] = ANCHOR_W * p.anchor * (fore - ANCHOR_AT) ** 2
    if p.near is not None:
        t['near'] = NEAR_W * (float(np.sum(((x[7:21] - p.near.grip[:14]) / arm.SIG[7:]) ** 2))
                              + float(np.sum(((x[21:23] - p.near.grip[14:]) / arm.SIG[19]) ** 2)))
        t['forearm'] = CONTINUITY * (fore - p.near.forearm) ** 2
    dev, fl, _ = arm.wrist_angles(C)
    return t, dict(elbow=ef, shoulder=shoulder(arm, C), plane=a['plane'], elev=a['elev'], axial=at['axial'],
                   wrist_dev=dev, wrist_flex=fl, knuckle=float(arm.mc3z(C)), forearm=fore, edge=edge, thumb=tip,
                   out=out, ante=ante, turn=hand_turn(arm, C, p.T_thorax, u), handle_y=handle_y, reach=reach,
                   clear=clear, flexion=flexion, opening=opening, thumb_mc=rowarm.thumb_mc(arm, x),
                   bones=np.array([g[q][arm.hand.mid[q]].min() - arm.MARG[q] for ch in chains for q in ch[1:]]))


def rooms(t, info, p):
    """How far inside each of the rule's levels and limits a pose is (HOLD's order, or GRIP_HOLD's while the catch
    grip is being solved; negative: past it), each in its own unit: a fraction of the level for the penetration and
    the snug fit, mm for lengths, degrees for the angles."""
    e = info['elbow'] - p.elbow
    total, radial, palmar = info['thumb_mc']
    out = [1 - t['pen'] / IK_PEN_OK, 1 - t['snug'] / IK_SNUG_OK if p.catch else OFF, ELBOW_BAND - e, ELBOW_BAND + e,
           1e3 * (p.edge_max - info['edge']), -1e3 * info['thumb'] if p.catch else OFF,
           WRIST_TILT[1] - info['wrist_dev'], info['wrist_dev'] - WRIST_TILT[0],
           WRIST_BEND[1] - info['wrist_flex'], info['wrist_flex'] - WRIST_BEND[0],
           FOREARM[1] - info['forearm'], info['forearm'] - FOREARM[0]]
    for k in ('axial', 'elev', 'plane', 'elbow'):
        out += [LIMITS[k][1] - info[k], info[k] - LIMITS[k][0]]
    out += [total - rowarm.THUMB_BASE['least'], rowarm.THUMB_BASE['radial'] - radial,
            rowarm.THUMB_BASE['palmar'] - palmar]
    on = list(1e3 * (BONE_OFF - info['bones']))
    if p.grip is None:
        out += on + [radial + rowarm.THUMB_FAR, WRIST_PIN - info['wrist_flex'], WRIST_PIN + info['wrist_flex'],
                     WRIST_PIN - info['wrist_dev'], WRIST_PIN + info['wrist_dev'], 1e3 * (info['clear'] - THUMB_CLEAR)]
    else:
        out += [radial + rowarm.THUMB_FAR, p.bend_top - info['wrist_flex'], WRIST_PIN + info['wrist_flex'],
                TILT_RULE - info['wrist_dev'], TILT_RULE + info['wrist_dev'], 1e3 * (info['clear'] - THUMB_CLEAR)]
        out += [on[3 * f + j] for f in range(4) for j in (1, 2)] + [1e3 * (THUMB_REACH - d) for d in info['reach']]
    return np.array(out)


def rule(v, p):
    """The rule at the unknowns v (24: the 23 angles, then the handle's place): the objective, the rooms, the terms
    and the readings."""
    t, info = terms(v[:23], v[23], p)
    return sum(t.values()), rooms(t, info, p), t, info


# ---------------------------------------------------------------- one solve

@dataclass(frozen=True, eq=False)
class Held:
    """Where a solve ended."""
    v: np.ndarray           # (24,) the unknowns
    J: float                # the objective there
    status: int             # SLSQP's, of its last run
    nit: int                # iterations and evaluations, both runs counted
    nfev: int
    ok: bool                # it ended on a tolerance, or on a line search a second run reproduced
    room: np.ndarray        # ``rooms`` there
    margin: np.ndarray      # (14,) how far inside its limits each finger and thumb joint is (deg)
    terms: dict
    info: dict

    @property
    def stands(self):
        return bool(self.ok and self.room.min() >= 0.0 and self.margin.min() >= -1e-6)


def hold(v0, p, bounds, maxiter, again=True):
    """One solve of the rule from v0, clipped into ``bounds``: SLSQP on the objective, every room held HOLD_MARGIN
    inside itself; the objective's gradient and the constraints' Jacobian come from one set of forward differences,
    an unknown whose bounds meet left out. If its line search gives up (LINESEARCH, not a cap) it is run once more
    from where it stopped, and stands only if that run ends on a tolerance or within SAME_POINT of where it began
    (``again`` False: it is not; the catch grip has its own one restart)."""
    unit = units(GRIP_HOLD if p.grip is None else HOLD)
    lo, hi = (np.array([b[i] for b in bounds], float) for i in (0, 1))

    def run(start):
        seen, count = {}, [0]

        def at(v):
            count[0] += 1
            J, rm, _, _ = rule(v, p)
            return J, (rm - HOLD_MARGIN) * unit

        def value(v):
            key = v.tobytes()
            if key not in seen:
                seen[key] = at(v)
            return seen[key]

        def slope(v):
            key = b'slope' + v.tobytes()
            if key not in seen:
                f0, c0 = value(v)
                g, Jc = np.zeros(len(v)), np.zeros((len(c0), len(v)))
                for j in range(len(v)):
                    if hi[j] <= lo[j]:
                        continue
                    w = v.copy()
                    w[j] += HOLD_STEP
                    f1, c1 = at(w)
                    g[j], Jc[:, j] = (f1 - f0) / HOLD_STEP, (c1 - c0) / HOLD_STEP
                seen[key] = g, Jc
            return seen[key]
        r = minimize(lambda v: value(v)[0], np.clip(start, lo, hi), jac=lambda v: slope(v)[0], method='SLSQP',
                     bounds=bounds, options=dict(maxiter=maxiter, ftol=FTOL),
                     constraints=[dict(type='ineq', fun=lambda v: value(v)[1], jac=lambda v: slope(v)[1])])
        return r, count[0]
    r, nfev = run(np.asarray(v0, float))
    ok, nit = r.status == 0, r.nit
    if again and r.status == LINESEARCH:
        r2, n2 = run(r.x)
        ok = r2.status == 0 or bool(r2.status == LINESEARCH and np.abs(r2.x - r.x).max() <= SAME_POINT)
        r, nfev, nit = r2, nfev + n2, nit + r2.nit
    J, rm, t, info = rule(r.x, p)
    return Held(v=r.x.copy(), J=float(J), status=int(r.status), nit=int(nit), nfev=int(nfev), ok=bool(ok), room=rm,
                margin=rowarm.finger_margins(p.arm, r.x), terms=t, info=info)


def found(h, p):
    """What a solve ended on, as IkNotConverged reports it."""
    return dict(status=h.status, nfev=h.nfev, nit=h.nit, cost=h.J, pen=float(h.terms['pen']),
                snug=float(h.terms['snug']), elbow=float(h.info['elbow']), target=float(p.elbow),
                edge=float(h.info['edge']), edge_max=float(p.edge_max), thumb=float(h.info['thumb']))


def tightest(h, p):
    """A solve's least room, named, as one phrase of a log line."""
    names = GRIP_HOLD if p.grip is None else HOLD
    i, j = int(np.argmin(h.room)), int(np.argmin(h.margin))
    return 'least room %s %+.3g, least finger margin %s %+.2f' % (names[i], h.room[i], rowarm.JOINTS[j], h.margin[j])


# ---------------------------------------------------------------- the stroke, its problems and its starts

@dataclass(frozen=True, eq=False)
class Stroke:
    """What the arm solve needs of the stroke and the erg, per sample (the last sample is the closing copy of the
    first and is not solved)."""
    arms: list              # rowarm.RowArm per sample, each at its girdle position
    thorax: np.ndarray      # (n, 4, 4)
    hip_x: np.ndarray       # (n,)
    front: np.ndarray       # (n,) the trunk's front where the handle's line meets it (front_on_line)
    elbow: np.ndarray       # (n,) target (deg)
    steer: np.ndarray       # (n, 5) ``steering``'s targets
    progress: np.ndarray    # (n,) how far the data's elbow is through its range
    finish: int             # the finish's sample
    base: object            # the squat's core.arm.Arm, whose closed hand the closed grip's own solve starts from
    line: tuple             # the handle's line (erg.line_ends)
    handle_y: float         # m: the erg's own handle height, where the catch grip is solved
    handle_r: float
    bend: float             # rad (Problem.bend)
    edge_target: float      # m along the grip (Problem.edge_target)
    edge_max: float         # m along the grip: the handle's end


def steering(elbow, finish):
    """Per sample of one closed stroke (``elbow``: the data's elbow, deg, the closing copy left out): the paper's
    mean and SD of elbow-out and of antepulsion and its mean wrist bend, read at the sample's elbow phase (n, 5); and
    how far the elbow is through its own range (n,)."""
    at = [ertelgraphs.at(c) for c in ertelgraphs.elbow_phase(elbow, finish)]
    return (np.array([[*a['out'], *a['ante'], a['bend'][0]] for a in at]), ertelgraphs.progress(elbow))


def problem(st, k, grip=None, near=None):
    out_mean, out_sd, ante_mean, ante_sd, bend_mean = (float(q) for q in st.steer[k])
    n = float(st.progress[k])
    return Problem(arm=st.arms[k], T_thorax=st.thorax[k], line=st.line, bend=st.bend, edge_target=st.edge_target,
                   edge_max=st.edge_max, elbow=float(st.elbow[k]),
                   steer=((out_mean, out_sd), (ante_mean, ante_sd), n), bend_top=max(WRIST_PIN, bend_mean),
                   anchor=max(0.0, 1.0 - n / ANCHOR_FADE) ** 2, catch=k == 0, grip=grip, near=near)


def handle_bounds(st, k, off=STOP_ON):
    """The handle's place at sample k: no nearer than the trunk's stop, and at the finish no further than ``off``
    from it."""
    lo = lower_bound(st.front[k], st.handle_r)
    return (lo, lo + max(STOP_ON, off)) if k == st.finish else (lo, st.hip_x[k] + HANDLE_FWD)


def bounds(st, k, grip=None, off=STOP_ON):
    """The 24 unknowns' bounds at sample k. The grip's: while the catch grip is being solved, each hinge's box
    (rowarm.finger_boxes) and the base joint's; at the catch, the catch grip itself; elsewhere each hinge between
    the catch grip's angle and OPEN_MAX more open, inside its box, and each base turn within OPEN_MAX of the catch
    grip's."""
    hand = st.arms[k].hand
    arm = [(-2 * math.pi, 2 * math.pi)] * 7
    box, far = hand.box, math.radians(rowarm.BASE_BOX)
    if grip is None:
        return arm + [tuple(b) for b in box] + [(-far, far)] * 2 + [handle_bounds(st, k, off)]
    if k == 0:
        return arm + [(float(g), float(g)) for g in grip.x] + [handle_bounds(st, k, off)]
    out, most = [], math.radians(OPEN_MAX)
    for j, hinge in enumerate(hand.hinges):
        g = float(grip.x[j])
        closing = 1.0 if rowarm.flexion(hinge, g + 0.01) > rowarm.flexion(hinge, g) else -1.0
        a, b = sorted((g, g - closing * most))
        lo = max(a, float(box[j].min()))
        out.append((lo, max(lo, min(b, float(box[j].max())))))
    for g in grip.x[14:]:
        out.append((max(-far, float(g) - most), min(far, float(g) + most)))
    return arm + out + [handle_bounds(st, k, off)]


def outside_bounds(v, bounds):
    """How far each of the 24 unknowns v is outside its bounds (rad, and m for the handle's place; 0 inside)."""
    lo, hi = (np.array([b[i] for b in bounds], float) for i in (0, 1))
    return np.maximum(0.0, np.maximum(lo - v, v - hi))


def _hand_points(arm):
    return np.vstack([arm.HV[q] for q in arm.HV if group_of_pid(q) == 'hand'])[::7]


def carry(st, a, b, va, off=STOP_ON):
    """A start at sample b from sample a's pose va: the hand keeps its orientation in the world and its place on the
    handle, the handle moving along its line; the seven arm angles and the handle's place at b are fitted to that
    hand, the grip kept, the elbow pulled to b's target."""
    arm_a, arm_b, Ta, Tb = st.arms[a], st.arms[b], st.thorax[a], st.thorax[b]
    P = _hand_points(arm_b)
    xa, hxa = va[:23], va[23]
    Pa = tpts(Ta @ arm_a.transforms(xa)['hand'], P)
    lo, hi = handle_bounds(st, b, off)

    def resid(y):
        C = arm_b.transforms(np.r_[y[:7], xa[7:]])
        moved = np.array([y[7] - hxa, handle_line(y[7], st.line) - handle_line(hxa, st.line), 0.0])
        return np.r_[(tpts(Tb @ C['hand'], P) - Pa - moved).ravel(),
                     START_DEG_M * (arm_b.elbow_flex(C) - float(st.elbow[b])), 1e-3 * (y[:7] - xa[:7])]
    hx0 = float(np.clip(hxa + (Tb[0, 3] - Ta[0, 3]), lo + 1e-7, max(lo + 1e-7, hi - 1e-7)))
    fit = least_squares(resid, np.r_[xa[:7], hx0],
                        bounds=(np.r_[[-np.inf] * 7, lo], np.r_[[np.inf] * 7, max(hi, lo + 2e-7)]))
    return np.r_[fit.x[:7], xa[7:], fit.x[7]]


def straightest(arm, x):
    """The elbow angle x[3] (rad) at which the elbow reads straightest, the rest of x kept: where its flexing side
    ends. core.arm.Arm.elbow_flex is the angle between the upper arm's and the forearm's lines, so it reads an elbow
    bent backward as flexed too, and never reads 0; on the flexing side x[3] is above this angle. Found on a scan a
    quarter turn either side of the seat's turn, then by least squares within a scan step of its least."""
    def bent(q):
        return arm.elbow_flex(arm.transforms(np.r_[x[:3], q, x[4:]]))
    scan = math.radians(arm.hand.seat_turn) + np.radians(np.arange(-90.0, 90.1, SCAN_DEG))
    q0, w = scan[int(np.argmin([bent(q) for q in scan]))], math.radians(SCAN_DEG)
    return float(least_squares(lambda q: [bent(q[0])], [q0], bounds=([q0 - w], [q0 + w])).x[0])


def tidy(x7):
    """The same arm pose, its shoulder's rotation vector no longer than half a turn and its four hinge angles within
    half a turn of 0: a fit may leave them a whole turn out, beside the bounds a solve gives them."""
    return np.r_[Rot.from_rotvec(x7[:3]).as_rotvec(), (np.asarray(x7[3:7]) + math.pi) % (2 * math.pi) - math.pi]


def overhand_start(p, x_squat, base, handle_bounds):
    """The closed grip's start (``grip_solve``). The squat's own closed hand is turned about its bar's axis until its
    palm faces the floor at this sample, its bar's axis laid along the grip's, and moved onto the grip with the
    hand's ulnar edge at its target. The row's arm and the handle's place are fitted to that hand by least squares,
    the fingers and thumb kept as the squat closed them and the thumb's base as the squat's hand has it. A nearly
    straight arm leaves that fit two choices nothing in it makes, so they are made: the forearm is turned as the
    rule's own anchor holds a straight arm's (ANCHOR_AT), and the elbow, pulled to its target, is kept on its flexing
    side."""
    arm = p.arm
    Cs = base.transforms(x_squat)
    P = np.vstack([arm.HV[q] for q in arm.HV if group_of_pid(q) == 'hand'])
    Q = tpts(Cs['hand'], np.vstack([base.HV[q] for q in base.HV if group_of_pid(q) == 'hand']))
    rs = tpts(Cs['rad'] @ base.Tcur[2], base.RS_[None])[0]
    us = tpts(Cs['uln'] @ base.Tcur[1], base.US_[None])[0]
    em, el = (tpts(Cs['hum'] @ base.Tcur[0], q[None])[0] for q in (base.EPI_M, base.EPI_L))
    fa = (rs + us) / 2 - (em + el) / 2
    fa = fa / np.linalg.norm(fa)
    rd = (rs - us) - ((rs - us) @ fa) * fa
    palm = np.cross(rd / np.linalg.norm(rd), fa)
    pitch = np.degrees(np.arctan2(p.T_thorax[1, 0], p.T_thorax[0, 0]))
    turn = Rot.from_rotvec([0, 0, np.radians(-90.0 - pitch - np.degrees(np.arctan2(palm[1], palm[0])))])
    bar = np.r_[base.BAR, 0.0]
    hull = [tpts(base.bone_T(Cs, q), V) for q, V in hand_hull(base)]
    fore = math.radians(ANCHOR_AT + PRO_ZERO_DEG)

    def target(hx):
        c, u = grip_line(p.T_thorax, hx, handle_line(hx, p.line), p.bend)
        lay = Rot.align_vectors([u], [[0.0, 0.0, 1.0]])[0] * turn
        ulnar = max(float(along(lay.apply(V - bar) + c, c, u)[0].max()) for V in hull)
        return lay.apply(Q - bar) + c + (p.edge_target - ulnar) * u

    def whole(y):
        return np.r_[y[:4], fore, y[4:6], x_squat[7:]]

    def resid(y):
        C = arm.transforms(whole(y))
        return np.r_[(tpts(C['hand'], P) - target(y[6])).ravel(), START_DEG_M * (arm.elbow_flex(C) - p.elbow)]
    lo, hi = handle_bounds
    least = straightest(arm, whole(np.r_[x_squat[:4], x_squat[5:7]]))
    y0 = np.r_[x_squat[:3], least + math.radians(p.elbow), x_squat[5:7], 0.5 * (lo + hi)]
    free = [np.inf] * 3
    y = least_squares(resid, y0, bounds=(np.r_[[-q for q in free], least, -np.inf, -np.inf, lo],
                                         np.r_[free, least + math.pi / 2, np.inf, np.inf, hi])).x
    return np.r_[tidy(whole(y)[:7]), x_squat[7:], 0.0, 0.0, y[6]]


# ---------------------------------------------------------------- the order

def grip_problem(st):
    """The closed grip's own problem: the catch sample's, the handle level at the erg's own height."""
    return dataclasses.replace(problem(st, 0), line=tuple((x, st.handle_y) for x, _ in st.line))


def grip_solve(st, x_squat, log=print):
    """The closed grip's rule solved from nothing: from the overhand start, on the handle level at the erg's own
    height. If the solve does not end on a tolerance with every level met it is restarted once from its own end; a
    restart that does not is refused. Returns the Grip and the runs (status, iterations, evaluations, objective).
    The build does not run this (row/model/catchgrip.py says why); the recorded grip's test solves it once, to show
    that grip is one of its solutions."""
    p, b = grip_problem(st), bounds(st, 0)
    h = hold(overhand_start(p, x_squat, st.base, b[-1]), p, b, GRIP_IT, again=False)
    runs = [(h.status, h.nit, h.nfev, h.J)]
    log('closed grip: status %d after %d iterations, objective %.4f; %s' % (h.status, h.nit, h.J, tightest(h, p)))
    if not (h.status == 0 and h.stands):
        h = hold(h.v, p, b, GRIP_AGAIN_IT, again=False)
        runs.append((h.status, h.nit, h.nfev, h.J))
        log('closed grip, restarted from its end: status %d after %d iterations, objective %.4f; %s' % (
            h.status, h.nit, h.J, tightest(h, p)))
    if not (h.status == 0 and h.stands):
        raise IkNotConverged(0, found(h, p), 'the closed grip did not converge after one restart: SLSQP status %d '
                             'after %d iterations; %s' % (h.status, h.nit, tightest(h, p)))
    return Grip(x=h.v[7:23].copy(), flexion=h.info['flexion'], turn=float(h.info['turn']), v=h.v.copy()), runs


def catch_grip(st, log=print):
    """Step 1: the catch grip, read back (row/model/catchgrip.py) onto the handle level at the erg's own height.
    Refused if it does not stand there: every level and limit met, inside the bounds of the grip's own solve.
    Returns the Grip and the rule's objective at it."""
    p, v = grip_problem(st), np.array(catchgrip.POSE, float)
    J, rm, t, info = rule(v, p)
    h = Held(v=v, J=float(J), status=0, nit=0, nfev=1, ok=True, room=rm, margin=rowarm.finger_margins(p.arm, v),
             terms=t, info=info)
    inside = all(lo <= q <= hi for q, (lo, hi) in zip(v, bounds(st, 0)))
    log('catch grip, recorded: objective %.4f; %s' % (h.J, tightest(h, p)))
    if not (h.stands and inside):
        raise IkNotConverged(0, found(h, p), 'the recorded catch grip does not stand on the level handle: %s%s' % (
            tightest(h, p), '' if inside else '; it is outside the bounds of the grip\'s own solve'))
    return Grip(x=v[7:23].copy(), flexion=info['flexion'], turn=float(info['turn']), v=v.copy()), h.J


def finish_fits(st, grip, off):
    """The fits ``finish_start`` chooses among: (the rule's objective, the pose) of each, the lowest first."""
    k = st.finish
    arm0, arm, x, p = st.arms[0], st.arms[k], grip.v[:23], problem(st, k, grip)
    C0 = arm0.transforms(x)
    c0, u0 = grip_line(st.thorax[0], grip.v[23], st.handle_y, st.bend)
    s = np.concatenate([along(tpts(arm0.bone_T(C0, q), V), c0, u0)[0] for q, V in hand_hull(arm0)])
    ends = np.array([s.min(), s.max()])
    Q = tpts(inv(C0['hand']), c0 + ends[:, None] * u0)
    lo, hi = handle_bounds(st, k, off)
    least = straightest(arm, x)
    fore = np.radians(np.array(FOREARM) + PRO_ZERO_DEG)

    def whole(y):
        return np.r_[y[:5], x[5:]]

    def resid(y):
        C = arm.transforms(whole(y))
        c, u = grip_line(p.T_thorax, y[5], handle_line(y[5], p.line), p.bend)
        return np.r_[(tpts(C['hand'], Q) - (c + ends[:, None] * u)).ravel(),
                     START_DEG_M * (arm.elbow_flex(C) - p.elbow)]
    low = np.r_[[-np.inf] * 3, least, fore[0], lo]
    high = np.r_[[np.inf] * 3, least + math.radians(LIMITS['elbow'][1]), fore[1], hi]
    fits = []
    for swing in np.arange(-180.0, 180.0, SWING_STEP):
        y0 = np.r_[0.0, 0.0, math.radians(swing), least + math.radians(p.elbow), x[4], 0.5 * (lo + hi)]
        y = least_squares(resid, y0, bounds=(low, high)).x
        v = np.r_[tidy(whole(y)[:7]), x[7:], y[5]]
        fits.append((float(rule(v, p)[0]), v))
    return sorted(fits, key=lambda fit: fit[0])


def finish_start(st, grip, off, log=None):
    """Step 2's start, built on the handle and not carried in. A carried start keeps the hand's orientation in the
    world, and across the arm's whole bend that is not a pose: its wrist is bent and tilted by tens of degrees, and
    which such start a solve recovers from is chance. So the catch grip's hand is laid on the handle at the finish.
    The hand's two ends along the grip, as points of the handle's axis fixed in the hand where the catch grip holds
    them, go on the grip's line, which leaves the hand free to turn round the handle. The wrist's two angles and the
    grip stay as the catch grip has them; the shoulder, the elbow (on its flexing side, pulled to its target), the
    forearm (inside its range) and the handle's place (within ``off`` of the trunk's stop) are fitted by least
    squares. That fit has more than one pose (the upper arm forward of the trunk, or back beside it), so it is run
    from the arm hanging along the trunk and swung about the shoulder every SWING_STEP, and the start is, of the
    poses the fits end on, the one the rule scores lowest. Refused if that pose has its elbow bent backward or lies
    outside a limit of the shoulder, the elbow or the forearm."""
    fits = finish_fits(st, grip, off)
    (J, v), k = fits[0], st.finish
    _, rm, _, info = rule(v, problem(st, k, grip))
    room = {n: float(rm[HOLD.index(n)]) for n in _ARM}
    tight = min(room, key=room.get)
    past = math.degrees(v[3] - straightest(st.arms[k], v[:23]))
    rest = [j for j, w in fits if np.degrees(np.abs(w[:7] - v[:7])).max() >= START_SAME]
    if log:
        log('the finish\'s start, built: %d of %d fits end on the pose the rule scores lowest (objective %.4f; %s): '
            'elbow %.1f, elbow-out %.1f, forearm %.1f, slip %+.1f; in the arm\'s limits, least room %s %+.3g' % (
                len(fits) - len(rest), len(fits), J, 'the others %.4f and over' % rest[0] if rest else 'no other',
                info['elbow'], info['out'], info['forearm'], slip(info['turn'], grip.turn), tight, room[tight]))
    if not (past > 0.0 and room[tight] >= -START_INSIDE):
        raise IkNotConverged(k, dict(objective=J, room=room, past=past), 'the finish\'s built start is not a pose '
                             'inside the arm\'s limits: of %d fits the one the rule scores lowest (%.4f) has %s '
                             '%+.2f deg and its elbow %+.2f deg on its flexing side of straight' % (
                                 len(fits), J, tight, room[tight], past))
    return v


def finish_route(st, v0, grip, near=None, log=None):
    """The finish by stages from the start v0, a pose for the handle within the first stage of the trunk's stop: the
    handle allowed each of FINISH_STAGES off the stop in turn, each stage from the one before. Returns the last
    stage's solve, or the solve and the stage (m) that did not stand."""
    k, v = st.finish, v0
    for off in FINISH_STAGES:
        h = hold(v, problem(st, k, grip, near), bounds(st, k, grip, off), FINISH_IT)
        if log:
            log('  the finish, the handle within %.1f mm of the stop: status %d after %d iterations, objective %.4f, '
                '%s' % (1e3 * off, h.status, h.nit, h.J, 'stands' if h.stands else 'does not stand'))
        if not h.stands:
            return h, off
        v = h.v
    return h, None


def near_of(v, forearm, k, target=None):
    """Sample k's neighbours in the closed stroke of poses v (n, 24) with forearm turns ``forearm`` (n,): their mean
    grip, and their mean forearm turn or ``target`` in its place."""
    a, b = (k - 1) % len(v), (k + 1) % len(v)
    return Near(grip=0.5 * (v[a, 7:23] + v[b, 7:23]),
                forearm=float(0.5 * (forearm[a] + forearm[b]) if target is None else target))


def objective(st, v, grip):
    """The one objective a stroke of poses v (n, 24) minimises: each sample's own (the rule's, the anchor in it) and
    the pairs' (CONTINUITY / 2 per square degree of forearm turn between neighbours, NEAR_W / 2 per joint of grip).
    Returns the total, the samples' own part and the pairs'."""
    n = len(v)
    own, fore = 0.0, np.zeros(n)
    for k in range(n):
        J, _, _, info = rule(v[k], problem(st, k, grip))
        own, fore[k] = own + J, info['forearm']
    sig = np.r_[st.arms[0].SIG[7:21], st.arms[0].SIG[19], st.arms[0].SIG[19]]
    step = np.roll(v[:, 7:23], -1, axis=0) - v[:, 7:23]
    pairs = float(0.5 * CONTINUITY * np.sum((np.roll(fore, -1) - fore) ** 2) + 0.5 * NEAR_W * np.sum((step / sig) ** 2))
    return own + pairs, own, pairs


def fixed_point(m_a, f_a, m_b, f_b, stiff=None):
    """The forearm turns (n,) at which every sample sits where its neighbours ask, from two rounds: in each a sample
    was pulled toward m with weight CONTINUITY and ended at f. A sample's own cost in forearm turn (the anchor in it)
    is taken as c (f - pref)^2: c from how far f moved for the move in m, inside SOFT to STIFF, or STIFF (or
    ``stiff``'s, from an earlier pair of rounds) where it moved less than RESPONSE; pref from the second round. A
    sample no round has solved (m not a number) is taken as staying where it is. The linked equations
    (w + c) f_k - w (f_k-1 + f_k+1) / 2 = c pref_k, the stroke closed, are then solved. Returns the turns and c."""
    w, d = CONTINUITY, f_b - f_a
    read = (np.abs(d) > RESPONSE) & np.isfinite(m_a) & np.isfinite(m_b)
    c = np.where(read, w * ((m_b - f_b) - (m_a - f_a)) / np.where(read, d, 1.0), STIFF if stiff is None else stiff)
    c = np.clip(c, SOFT, STIFF)
    pref = np.where(np.isfinite(m_b), f_b - w * (m_b - f_b) / c, f_b)
    n = len(c)
    M = np.diag(w + c)
    for k in range(n):
        M[k, (k - 1) % n] -= w / 2
        M[k, (k + 1) % n] -= w / 2
    return np.linalg.solve(M, c * pref), c


def solve(st, log=print, keep=None):
    """The whole stroke, in the module docstring's order. ``keep``: called with the state so far after every step
    (name -> array), for a run that is stopped or refused. Returns a dict of arrays, one row per sample with the
    closing copy of the first last: v (n, 24), terms (n, len(TERMS)), info (n, len(INFO)), room (n, len(HOLD)),
    margin (n, 14), opening (n, 16), status, nit, nfev (n), forearm_target (n: the forearm turn each sample was last
    solved against), starts (n, 3: the objective of the pose held and of the starts carried from the sample before
    and after, inf where one did not stand), twin (n: where the tie rule decided the sample, how far apart its two
    poses were, deg; else 0), elbow_past (n: how far each elbow is on its flexing side of straight, deg); and grip_x
    (24), grip_turn (), rounds (rounds, 3: the objective after each round, its own part and the pairs'). Raises
    IkNotConverged, with ``partial`` set to the state so far once the finish is reached."""
    ns, fin = len(st.arms) - 1, st.finish
    grip, _ = catch_grip(st, log)
    S = dict(v=np.zeros((ns, 24)), stood=np.zeros(ns, bool), status=np.zeros(ns, int), nit=np.zeros(ns, int),
             nfev=np.zeros(ns, int), forearm=np.zeros(ns), forearm_target=np.full(ns, np.nan),
             starts=np.full((ns, 3), np.inf), twin=np.zeros(ns), grip_x=grip.v, grip_turn=np.array(grip.turn),
             rounds=np.zeros((0, 3)))

    def put(k, h):
        S['v'][k], S['stood'][k], S['forearm'][k] = h.v, h.stands, h.info['forearm']
        S['status'][k], S['nit'][k], S['nfev'][k] = h.status, h.nit, h.nfev

    def refuse(k, h, p, why):
        e = IkNotConverged(k, found(h, p), why)
        e.partial = S
        return e

    def done(step):
        log(step)
        if keep:
            keep(S)

    def one(k, start, near=None, it=CHAIN_IT):
        p, b = problem(st, k, grip, near), bounds(st, k, grip)
        return hold(start, p, b, it), p

    def line(k, h):
        i = h.info
        return ('sample %2d: status %d after %d iterations, %s; objective %.4f; elbow-out %.1f, tilt %.1f, bend %.1f, '
                'forearm %.1f, slip %+.1f, elbow %.1f (%+.1f), handle %.4f m' % (
                    k, h.status, h.nit, 'stands' if h.stands else 'does not stand', h.J, i['out'], i['wrist_dev'],
                    i['wrist_flex'], i['forearm'], slip(i['turn'], grip.turn), i['elbow'], i['elbow'] - st.elbow[k],
                    h.v[23]))

    # 2: the finish by stages, from its built start
    h, off = finish_route(st, finish_start(st, grip, FINISH_STAGES[0], log), grip, log=log)
    if off is not None:
        raise refuse(fin, h, problem(st, fin, grip), 'the finish did not stand with the handle within %.1f mm of the '
                     'trunk\'s stop: SLSQP status %d after %d iterations; %s' % (
                         1e3 * off, h.status, h.nit, tightest(h, problem(st, fin, grip))))
    put(fin, h)
    done('the finish: ' + line(fin, h))
    # 3: outward from the finish
    for k in list(range(fin - 1, -1, -1)) + list(range(fin + 1, ns)):
        h, _ = one(k, carry(st, k + 1 if k < fin else k - 1, k, S['v'][k + 1 if k < fin else k - 1]))
        put(k, h)
        log('  outward, ' + line(k, h))
    done('the chain outward from the finish: %d of %d samples stand' % (S['stood'].sum(), ns))
    # 4: rounds to the fixed point
    order = list(range(0, ns, 2)) + list(range(1, ns, 2))

    def round_(targets=None):
        """Every sample from its own pose against its neighbours as they then stand, the even samples then the odd,
        its forearm pulled toward their mean or toward ``targets``'. Returns what each sample was last solved against
        and where its forearm is."""
        for k in order:
            near = near_of(S['v'], S['forearm'], k, None if targets is None else targets[k])
            h, _ = one(k, S['v'][k], near, ROUND_IT)
            if h.stands:
                put(k, h)
                S['forearm_target'][k] = near.forearm
            log('  round, %s%s' % (line(k, h), '' if h.stands else '; the pose before is kept'))
        return S['forearm_target'].copy(), S['forearm'].copy()

    def asked():
        """How far the forearm turn each sample was solved against is from what its neighbours now ask (deg); inf for
        a sample no round has solved."""
        d = np.abs(S['forearm_target'] - 0.5 * (np.roll(S['forearm'], 1) + np.roll(S['forearm'], -1)))
        return np.where(np.isnan(d), np.inf, d)

    def stop(k, found, why):
        e = IkNotConverged(k, found, why)
        e.partial = S
        return e

    def judged(name, probe=False):
        """The objective after a round, logged and kept; a round that raises it is refused."""
        F = objective(st, S['v'], grip)
        S['rounds'] = np.vstack([S['rounds'], F])
        if not probe and 'floor' in S and F[0] > S['floor'] + ROUND_RISE:
            raise stop(0, dict(objective=F[0]), '%s raised the objective from %.5f to %.5f' % (name, S['floor'], F[0]))
        if not probe:
            S['floor'] = F[0]
        done('%s: objective %.5f (the samples\' own %.5f, the pairs\' %.5f); forearm targets within %.2f deg of what '
             'the neighbours ask' % (name, *F, asked().max()))

    first = round_()
    if not S['stood'].all():
        k = int(np.flatnonzero(~S['stood'])[0])
        h, p = one(k, S['v'][k], near_of(S['v'], S['forearm'], k), ROUND_IT)
        raise refuse(k, h, p, 'sample %d stands neither after its chain nor after a round (%d samples do not): SLSQP '
                     'status %d after %d iterations; %s' % (k, (~S['stood']).sum(), h.status, h.nit, tightest(h, p)))
    judged('round 1 (toward the neighbours\' means)')
    last = round_(0.5 * (np.roll(first[1], 1) + np.roll(first[1], -1)) + PROBE)
    judged('round 2 (every forearm target %g deg from what round 1 left the neighbours asking)' % PROBE, probe=True)
    stiff, n = None, 2
    while True:
        want, stiff = fixed_point(*first, *last, stiff)
        first, last = last, round_(0.5 * (np.roll(want, 1) + np.roll(want, -1)))
        n += 1
        judged('round %d (at the fixed point\'s targets)' % n)
        if asked().max() <= FIXED_POINT:
            break
        if n >= ROUNDS_MAX:
            k = int(np.argmax(asked()))
            raise stop(k, dict(asked=asked()), 'the rounds did not reach a fixed point: after %d rounds sample %d\'s '
                       'forearm target is %.2f deg from what its neighbours ask (limit %g)' % (
                           n, k, asked()[k], FIXED_POINT))
    # 5: three starts at every sample, until none is lower
    for check in range(STARTS_MAX):
        gain, twins = three_starts(st, S, grip, put, log)
        k = max(gain, key=gain.get) if gain else int(np.argmax(asked()))
        done('three starts: %d lower (the most by %.5f), %d twins nearer their neighbours taken; forearm targets '
             'within %.2f deg of what the neighbours ask' % (len(gain), gain.get(k, 0.0), len(twins), asked().max()))
        if check and gain.get(k, 0.0) > START_REFUSE:
            raise stop(k, dict(gain=gain), 'after one more round a start at sample %d is still lower by %.5f (more '
                       'than %g)' % (k, gain[k], START_REFUSE))
        if not gain and asked().max() <= FIXED_POINT:
            break
        if check == STARTS_MAX - 1:
            raise stop(k, dict(gain=gain), 'the three starts did not settle in %d passes: a start at sample %d is '
                       'lower by %.5f, a forearm target %.2f deg from what its neighbours ask' % (
                           STARTS_MAX, k, gain.get(k, 0.0), asked().max()))
        round_()
        n += 1
        judged('round %d (one more, toward the neighbours\' means)' % n)
    out = final(st, S, grip)
    if keep:
        keep(out)
    return out


def three_starts(st, S, grip, put, log=print):
    """Step 5, in place on the state S: at every sample, against its neighbours as they stand, the objective of the
    pose held and of a start carried from each neighbour (at the finish, by its stages). A carried start that stands
    with an objective lower by more than START_LOWER is taken. One that costs the same within START_LOWER but is
    another pose (TWIN_DEG, TWIN_M) is taken if it is nearer the mean of its neighbours' poses, over the 23 angles:
    the tie rule, which leaves how far apart the two poses were in S['twin']. Returns {sample: how much lower} and
    the samples where a twin was taken."""
    ns, gain, twins = len(S['v']), {}, []
    for k in range(ns):
        near = near_of(S['v'], S['forearm'], k)
        p, b = problem(st, k, grip, near), bounds(st, k, grip)
        S['starts'][k] = np.inf
        S['starts'][k, 0] = held = rule(S['v'][k], p)[0]
        for i, a in ((1, (k - 1) % ns), (2, (k + 1) % ns)):
            if k == st.finish:
                h, off = finish_route(st, carry(st, a, k, S['v'][a], FINISH_STAGES[0]), grip, near)
                if off is not None:
                    log('  start at the finish from sample %d: does not stand with the handle within %.1f mm of the '
                        'stop' % (a, 1e3 * off))
                    continue
            else:
                h = hold(carry(st, a, k, S['v'][a]), p, b, ROUND_IT)
            if not h.stands:
                log('  start at sample %d from sample %d: does not stand (status %d after %d iterations)' % (
                    k, a, h.status, h.nit))
                continue
            S['starts'][k, i] = h.J
            mean = 0.5 * (S['v'][(k - 1) % ns, :23] + S['v'][(k + 1) % ns, :23])
            apart, moved = float(np.degrees(np.abs(h.v[:23] - S['v'][k, :23])).max()), abs(h.v[23] - S['v'][k, 23])
            other = bool(apart > TWIN_DEG or moved > TWIN_M)
            lower = h.J < held - START_LOWER
            twin = bool(not lower and abs(h.J - held) <= START_LOWER and other
                        and np.abs(h.v[:23] - mean).max() < np.abs(S['v'][k, :23] - mean).max())
            log('  start at sample %d from sample %d: objective %.5f against %.5f held, %.3f deg and %.3f mm from '
                'the pose held%s' % (k, a, h.J, held, apart, 1e3 * moved, '; lower, taken' if lower else
                                     '; a twin nearer its neighbours, taken' if twin else ''))
            if lower or twin:
                if lower:
                    gain[k] = gain.get(k, 0.0) + held - h.J
                else:
                    twins.append(k)
                S['twin'][k] = 0.0 if lower else apart
                put(k, h)
                S['forearm_target'][k], held = near.forearm, h.J
    return gain, twins


def final(st, S, grip):
    """The solved stroke as arrays, each sample read once more against its neighbours as they ended, the closing copy
    of the first sample last."""
    ns = len(S['v'])
    out = dict(v=S['v'], terms=np.zeros((ns, len(TERMS))), info=np.zeros((ns, len(INFO))),
               room=np.zeros((ns, len(HOLD))), margin=np.zeros((ns, 14)), opening=np.zeros((ns, 16)),
               thumb_mc=np.zeros((ns, 3)), status=S['status'], nit=S['nit'], nfev=S['nfev'],
               forearm_target=S['forearm_target'], starts=S['starts'], twin=S['twin'])
    for k in range(ns):
        p = problem(st, k, grip, near_of(S['v'], S['forearm'], k))
        _, rm, t, info = rule(S['v'][k], p)
        out['terms'][k], out['info'][k] = [t.get(q, 0.0) for q in TERMS], [info[q] for q in INFO]
        out['room'][k], out['margin'][k] = rm, rowarm.finger_margins(p.arm, S['v'][k])
        out['opening'][k], out['thumb_mc'][k] = info['opening'], info['thumb_mc']
    past = np.degrees([S['v'][k, 3] - straightest(st.arms[k], S['v'][k, :23]) for k in range(ns)])
    outside = np.array([outside_bounds(S['v'][k], bounds(st, k, grip)) for k in range(ns)])
    if not (out['room'].min() >= 0.0 and out['margin'].min() >= -1e-6 and past.min() > 0.0
            and outside.max() <= BOUND_TOL):
        k = int(np.argmin(out['room'].min(1)))
        why = 'sample %d ends past a level or a limit: %s %+.3g' % (k, HOLD[int(np.argmin(out['room'][k]))],
                                                                   out['room'][k].min())
        if past.min() <= 0.0:
            k = int(np.argmin(past))
            why = 'sample %d ends with its elbow bent backward, %.2f deg past straight' % (k, -past[k])
        elif out['room'].min() >= 0.0 and out['margin'].min() >= -1e-6:
            k = int(np.argmax(outside.max(1)))
            j = int(np.argmax(outside[k]))
            why = 'sample %d ends outside its own bounds: %s by %.3g' % (k, UNKNOWNS[j], outside[k, j])
        e = IkNotConverged(k, dict(room=out['room'][k], past=past), why)
        e.partial = S
        raise e
    out = {q: np.concatenate([a, a[:1]]) for q, a in out.items()}
    out.update(grip_x=S['grip_x'], grip_turn=S['grip_turn'], rounds=S['rounds'], elbow_past=np.r_[past, past[:1]])
    return out
