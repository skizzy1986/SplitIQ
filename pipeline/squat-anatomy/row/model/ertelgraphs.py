"""Measured rowers' arms, as graph readings (#956): Ertel et al. 2023, Fig. 3 (row/references.py, ertel2023), the
group's mean and SD of four upper-limb angles and the elbow's bend over one stroke cycle on a Concept2 with its
standard handle. Every number here was read off the published graphs by eye, so none is better than a degree or two,
and none is a measurement of this project's. The paper's cycle runs from its catch (0 %) through its finish (50 %)
back to the catch (100 %).

The stroke's samples are placed on that cycle in two ways, for two uses that must not be confused.

By the elbow's phase (``elbow_phase``): a sample sits where the paper's rowers' elbow is as far through its own range
as the dataset's elbow is through its own, on the same half of the stroke (bending or straightening). The arm solve's
steering term (row/model/armrow.py) reads elbow-out and antepulsion there, and the wrist bend's ceiling. This is a
device of ours and no claim about timing: at the model's finish it reads the paper's largest flare, which its rowers
reach after their own finish.

By the paper's own events (``event_phase``): the catch where the handle is furthest forward, the finish where it is
furthest back, a sample placed by the share of the handle's travel it has covered. The solved stroke is scored
against the paper there (``drive_scores``), over the drive.
"""
import numpy as np

CYCLE = (0.0, 12.5, 25.0, 37.5, 50.0, 62.5, 75.0, 87.5, 100.0)
# the elbow's bend (deg) at CYCLE's points: the group's mean
ELBOW = (21.0, 14.0, 19.0, 30.0, 70.0, 95.0, 74.0, 43.0, 21.0)
# name -> (cycle %, mean, SD), deg. bend: the wrist toward the palm; tilt: the wrist sideways, - toward the little
# finger; out: the upper arm out of the fore-aft plane (the paper's shoulder abduction); ante: the upper arm forward of
# the trunk (its antepulsion). Where a curve turns between CYCLE's points one more point is read.
CURVES = dict(
    bend=((0.0, 12.5, 25.0, 37.5, 50.0, 57.5, 62.5, 75.0, 87.5, 100.0),
          (1.0, 1.0, 3.0, 9.0, 24.0, 27.0, 26.0, 16.0, 6.0, 1.0),
          (17.0, 16.0, 16.0, 16.0, 18.0, 17.0, 16.0, 16.5, 16.0, 17.0)),
    tilt=((0.0, 12.5, 25.0, 37.5, 44.0, 50.0, 62.5, 75.0, 87.5, 100.0),
          (-5.0, -7.0, -15.0, -17.5, -19.0, -16.0, -10.5, -9.5, -7.5, -5.0),
          (10.0, 12.0, 15.0, 16.0, 16.0, 16.0, 12.0, 14.0, 11.0, 10.0)),
    out=(CYCLE, (23.0, 21.0, 17.0, 19.0, 53.0, 71.0, 52.0, 31.0, 23.0),
         (21.0, 23.0, 20.0, 19.0, 28.0, 19.0, 28.0, 25.0, 21.0)),
    ante=(CYCLE, (73.0, 85.0, 71.0, 42.0, 2.0, -13.0, 10.0, 45.0, 73.0),
          (31.0, 18.0, 24.0, 34.0, 35.0, 25.0, 27.0, 30.0, 31.0)))
STRAIGHT, BENT = 1, 5       # CYCLE's points where the paper's elbow is straightest (12.5 %) and most bent (62.5 %)


def at(cycle):
    """Each curve's (mean, SD) at ``cycle`` (% of the paper's cycle; it wraps), linear between the readings."""
    c = cycle % 100.0
    return {q: (float(np.interp(c, cs, mean)), float(np.interp(c, cs, sd))) for q, (cs, mean, sd) in CURVES.items()}


def elbow_at(cycle):
    """The paper's mean elbow bend (deg) at ``cycle``."""
    return float(np.interp(cycle % 100.0, CYCLE, ELBOW))


def progress(elbow):
    """How far an elbow angle is through its own range over the stroke: 0 at its straightest, 1 at its most bent."""
    elbow = np.asarray(elbow, float)
    return (elbow - elbow.min()) / (elbow.max() - elbow.min())


def elbow_phase(elbow, finish):
    """(n,) the paper's cycle % for each sample of one closed stroke, by the elbow's phase. ``elbow``: the dataset's
    elbow (deg) per sample; ``finish``: the finish's sample. The samples from the dataset's straightest elbow of the
    drive to the finish are on the bending half, the others on the straightening half."""
    n = progress(elbow)
    lo, hi = ELBOW[STRAIGHT], ELBOW[BENT]
    rise = [(e - lo) / (hi - lo) for e in ELBOW[STRAIGHT:BENT + 1]]
    fall = [(e - lo) / (hi - lo) for e in (ELBOW[BENT:] + ELBOW[1:STRAIGHT + 1])[::-1]]
    late = [c + 100.0 for c in CYCLE[1:STRAIGHT + 1]]       # the straightening half runs past 100 % to the straightest
    first = int(np.argmin(np.asarray(elbow)[:finish + 1]))
    return np.array([np.interp(n[k], rise, CYCLE[STRAIGHT:BENT + 1]) if first <= k <= finish
                     else np.interp(n[k], fall, (CYCLE[BENT:] + tuple(late))[::-1]) for k in range(len(n))]) % 100.0


def event_phase(handle_x):
    """(n,) the paper's cycle % for each sample of one closed stroke, by the paper's own events: the catch (0 %) where
    the handle is furthest forward, the finish (50 %) where it is furthest back. Also the two samples."""
    handle_x = np.asarray(handle_x, float)
    n = len(handle_x)
    catch, finish = int(np.argmax(handle_x)), int(np.argmin(handle_x))
    share = (handle_x.max() - handle_x) / (handle_x.max() - handle_x.min())
    drive = (np.arange(n) - catch) % n <= (finish - catch) % n
    return np.where(drive, 50.0 * share, 100.0 - 50.0 * share), catch, finish


def drive_scores(handle_x, readings):
    """The solved stroke against the paper over the drive, by the paper's own events. ``readings``: name -> (n,) the
    model's angle per sample, for names of CURVES. Returns the drive's samples and name -> (len(drive),) z: the
    model's distance from the paper's mean in the paper's SDs."""
    cycle, catch, finish = event_phase(handle_x)
    n = len(cycle)
    drive = [(catch + i) % n for i in range((finish - catch) % n + 1)]
    z = {}
    for q, v in readings.items():
        ref = [at(cycle[k])[q] for k in drive]
        z[q] = np.array([(v[k] - mean) / sd for k, (mean, sd) in zip(drive, ref)])
    return drive, z
