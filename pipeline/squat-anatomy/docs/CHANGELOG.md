# Changelog

## Rowing: five trunk muscles stop following the shoulder (#998, December 2026)
- Five muscles of the trunk and the neck no longer take weight from a bone they are not on (`row/model/upper.py`, `NO_SHARE`): serratus posterior superior, iliocostalis cervicis, iliocostalis lumborum and longissimus thoracis take none from the shoulder blade, and scalenus anterior none from the collarbone. Gray (1918) gives each its ends on the spine, the ribs or the pelvis; the passages are in `docs/row/REFERENCES.md`. 458 vertices change, the furthest by 15.8 mm. Three of the five now ride the thorax alone and are held rigid, fourteen muscles in all.
- Every other muscle is written as before, byte for byte, and the pinned misses and thigh rows are unchanged. The motion file is unchanged; the body file and the manifest are re-pinned.
- Two shares of the same kind stay and are listed in `docs/SIMPLIFICATIONS.md`: the collarbone's on the trapezius's transverse part and on serratus anterior. Without it each would sit more than 3.0 mm inside the collarbone.
- The squat page is unchanged.

## Rowing: the arm's pose (#956, December 2026)
- The rowing arm is solved again, inside a human range at every joint and every sample: the shoulder, the elbow about its own hinge, the forearm's turn, the wrist's bend and tilt, each finger joint and the thumb with its base joint, which the hand did not have (`row/model/armrow.py`, `row/model/rowarm.py`). Each range is a measured one, with five exceptions, all listed as design numbers. Two have no source: the shoulder's plane of elevation and the thumb base's reach past the index finger. Three are held tighter than their source: the thumb's end joint may not bend backward (the source measures 12°), the wrist's tilt is held to 20° either way (measured: 28° toward the little finger and 23.9° toward the thumb), and the wrist's bend to 0.1° toward the back of the hand and to measured rowers' mean bend toward the palm (measured range: 62.7° and 70.3°). The pose is steered toward measured rowers' arms and its drive is scored against them (Ertel et al. 2023, read off the paper's graphs).
- The handle rides one line from the catch's height to the breastbone's lower end at the finish; the elbow finishes at 136.8° with the handle on the body.
- The hand in the files is the hand the solve posed: each bone of the fingers and the thumb has a frame of its own at every sample (36 frames, 22 bone groups), so the drawn grip loosens as the solved one does.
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
