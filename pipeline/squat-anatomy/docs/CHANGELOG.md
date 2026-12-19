# Changelog

## Rowing: the arm's pose (#956, December 2026)
- The rowing arm is solved again, inside a human range at every joint and every sample: the shoulder, the elbow about its own hinge, the forearm's turn, the wrist's bend and tilt, each finger joint and the thumb with its base joint, which the hand did not have (`row/model/armrow.py`, `row/model/rowarm.py`). Each range is a measured one except the two no source gives, the shoulder's plane of elevation and the thumb base's reach past the index finger, which are listed as design numbers. The pose is steered toward measured rowers' arms and its drive is scored against them (Ertel et al. 2023, read off the paper's graphs).
- The handle rides one line from the catch's height to the breastbone's lower end at the finish; the elbow finishes at 136.8° with the handle on the body.
- Every limit's source and every number of the project's own is printed in `docs/row/REFERENCES.md`; `docs/SIMPLIFICATIONS.md` lists what the arm still simplifies. The squat page is unchanged.
- Stage `armik` solves with BLAS on one thread, since SLSQP's path follows SciPy's BLAS thread count. `requirements.txt` gains `threadpoolctl` for it.
- The row's data leaves out the 46 muscles of the arm and the shoulder (`row/withheld.py`). Their skin is bound in the squat's bar grip and cannot follow the stroke's arm, so the files hold bones only there until #906's rig carries them; each keeps its name and its modelled activation in the muscle table. The 28 muscles of the trunk and the neck are written and judged as before, and the two pinned lists keep three rows each, every one at its earlier figure.
- The trapezius's transverse part takes no weight from the humerus, on which Gray (1918) gives it no fibre: 36 vertices move by up to 2.6 mm.
- The build refuses a written vertex whose blend of two frames would change side between two samples, or whose two frames stand more than 170° apart (`row/skinfixture.py:blend_sides`).

## Rowing: the arm's foundations (#956, December 2026)
- Readers for the two published arm models the row's arm paths are to be fitted from (`core/simm.py`, `row/model/osim.py`), their nine pinned files and `python -m row fetch armmodels --from <folder>`, a bone registration per model body (`row/model/armreg.py`) and the pose map that reads the model's elbow and forearm from the row's bone frames (`row/model/posemap.py`). No data moves and no stage calls them yet; the squat page is unchanged.

## v3: perfect form, phases, coaching tool (2026-11-04)
- **Upper back and arms:** shoulder blades retracted 12°. Arm re-solved with ISB limits (ER 90°, elevation 27°, plane −31°, elbow 130°). Wrist within 6° of straight (v2 had about 18° radial deviation and about 100° ER). Full grip at 79 cm with the thumb around the bar. Deltoid and pectoralis major rebuilt from rest anatomy with dual-quaternion skinning, which removes the flat "plank" artefacts.
- **Bar path:** the trunk is re-balanced so the bar stays over midfoot at every depth (δ −1.6° to +4.1°). Trunk lean at depth goes from 35° to 28°, matching the shin at 30°. The centre of pressure now follows the system centre of mass (48% → 31% of foot length).
- **Kinetics:** recomputed with de Leva parameters. The hip-to-knee moment ratio at depth is 1.15 (high-bar reference about 1.2).
- **Phases:** a timed reference rep (lowering 1.63 s, bottom 0.30 s, drive 0.92 s, mean drive speed 0.61 m/s). Ground force from the system centre-of-mass acceleration (0.74–1.38×). Dynamic moments. A sticking region placed where the literature puts it. Contraction mode per muscle per phase from length trend. Separate lowering and drive activation.
- **UI:**
  - Rep timeline graphs (angles, moments, force and speed, activation, muscle length) with drag-to-scrub playhead.
  - A 10-item form check with cited targets, and a coaching guide (phases, metrics and targets, measured rep, method and limits, sources).
  - An importer for OpenCap `.mot` and bar-velocity CSV, a centre-of-pressure ring on the floor, phone layout and dark mode.

## v2: refinement for accuracy
- BodyParts3D anatomy on Rajagopal/Lai OpenSim kinematics. Fixes for forearm artefacts, bar penetration and grip. EMG-calibrated activation and role texts for 118 muscles. The centre of mass was held over midfoot, which put the bar 4 cm in front of midfoot at depth.

## v1: initial three.js model
- Skeleton and musculature of a high-bar back squat with depth playback.
