# High-Bar Squat Anatomy

A single-file, browser-based 3D coaching model of a textbook high-bar back squat: full skeleton and musculature (BodyParts3D), muscle paths from the Rajagopal/Lai OpenSim models, a timed reference rep split into phases, graphs synced to the 3D view, a form check against published targets, a coaching guide, and an importer that overlays a measured rep (OpenCap `.mot` or bar-velocity CSV).

- **Live page:** published as a claude.ai artifact ("High-Bar Squat Anatomy", version 3). `dist/squat.html` is the exact published file.
- **Status:** modelled reference rep, not measured data. Activation is estimated from joint load, not EMG. The page says so everywhere it matters.

## Repository layout

```
dist/squat.html            the built page (open directly in a browser)
page/                      page sources, concatenated into page/template.html
  1-head.html              <title>, fonts, CSS design tokens and layout
  2-markup.html            panels, guide content, data placeholders, three.js tag
  3-core.js                data decode + three.js scene, bones, muscle skinning, bar, bar path
  4-ui.js                  rep timeline, readouts, charts, form check, guide, importer, framing, test hook
  assemble.py              writes page/template.html (optional: the build assembles in memory)
core/                      movement-neutral code shared by squat/ and row/ (never imports either)
  geom, dqs, skin, stl, base, arm    rigid-body helpers, DQS, skin groups, STLs, the v2 base body, the Arm model
  paths.py, repack.py, datafile.py   MissingInputError/display; the HTML container (manifest + gzip/base64 blob); the manifest + .bin data-file writer/reader
  wrap.py                  muscle paths over wrap cylinders: a modified port of OpenSim 4.6 (Apache-2.0; its header has the notice)
squat/                     the Python package: python -m squat build | stage <name> | list | verify
  paths.py, inputs.py      Paths (SQUAT_ROOT overrides pipeline/), the pinned fixed inputs and STLs
  model/                   girdle, arm (load_arm), readouts, curves, kinetics, activation
  stages/                  balance3, lengths3, phase3, upper3, ik3, ik4, regcur (see docs/ARCHITECTURE.md)
  build.py                 assemble the page (written by core/repack.py)
row/                       the rowing dataset (#759) and the rowing spike (#754); see below
  model/, stages/          the muscle-path model, its fit and its gate (stage paths, docs/ARCHITECTURE.md §5); the stroke's poses, arm, upper body, muscle motion and tables (stages stroke, armik, upper, motion, tables)
  build.py, golden.py, licence.py  the data files, their golden values and their LICENSE.md (python -m row build | verify; docs/ARCHITECTURE.md §6)
  evidence.py              the stroke against its sources (python -m row evidence | references)
  skinfixture.py           the fixtures the web runtime is tested against (python -m row fixture | rowfixture)
  targets.py, references.py  the Gate 1 acceptance table as data, and the one registry of its sources
  spike/                   the #754 feasibility spike
tests/                     pytest: golden rebuild, per-stage byte pins, numbers, inputs, no-exec guard, core isolation, data-file writer, the row's gate, build, golden and evidence
pipeline/                  data only: fixed inputs and cached stage outputs (override with SQUAT_ROOT)
  T_global.npy             BodyParts3D (mm) -> model (m) transform
  ext/stl/                 the 14 BodyParts3D STLs the pipeline reads (scripts/fetch_stl.sh refetches)
  v3/                      stage inputs and cached outputs (see docs/ARCHITECTURE.md)
  row/                     the row's committed caches: pathmodel.json (see docs/ARCHITECTURE.md §5), stroke.npz, armik.npz, upper.npz, motion.npz, tables.json, and their LICENSE.md
harness/                   headless Chromium (SwiftShader) render + evaluation scripts
samples/squat_test.mot     synthetic OpenCap-style file for the importer
docs/                      ARCHITECTURE, ROADMAP, PROMPTS, CHANGELOG, REFERENCES
licenses/                  the Apache License 2.0 text and OpenSim's NOTICE, for core/wrap.py
scripts/fetch_stl.sh       fetch any BodyParts3D STL by FMA id without cloning the whole repo
CLAUDE.md                  working rules for Claude Code sessions in this repo
```

## Build

```bash
pip install -r requirements.txt          # pinned numpy, scipy, trimesh, fast-simplification, rtree, threadpoolctl
scripts/fetch_stl.sh                     # the 14 BodyParts3D STLs, at a pinned commit
python -m squat build                    # page/* + cached stage outputs -> dist/squat.html
python -m squat verify dist/squat.html   # decompressed data sha + manifest vs what /squat ships
```

Run these from this folder. The build reads cached stage outputs in `pipeline/v3/`. `python -m squat list` shows every stage with its inputs, outputs, STLs and runtime, plus the fixed inputs nothing here can regenerate. To regenerate a stage in place (`--in-dir`/`--out-dir` to redirect):

```bash
python -m squat stage ik3         # arm/hand solve from the armik2 seed (~3 min) -> armik3_x.npy
python -m squat stage ik4         # arm/hand re-solve with ISB limits + thumb wrap from armik3_x (~3 min) -> armik4_x.npy
python -m squat stage upper3      # bones, upper-body muscles, deltoid/pec rebuild -> upper3.npz
python -m squat stage balance3    # vertical bar path + quasi-static kinetics -> frames3/deltas3/hips3.npy, rows3.pkl
python -m squat stage lengths3    # musculotendon path lengths -> mlen3.pkl
python -m squat stage phase3      # timed rep, ground force, per-depth phase factors -> phase3.npz
```

`regcur` (re-registers the rest bones to the posed arm, producing `Tcur.npy`) also needs the hand-bone STLs listed in `core/geom.py:BONE_FID` and `T_arm_all.npy` from the preserve bundle; fetch the STLs with `scripts/fetch_stl.sh <ids>`.

Rebuild check: the build reproduces the data `/squat` ships byte for byte (decompressed data sha256 and parsed manifest; the gzip stream itself depends on the zlib build). `tests/test_golden.py` enforces it.

## Test (pytest)

```bash
pip install -r requirements-dev.txt && python -m pytest    # 5 to 7 min; skips STL tests if STLs are missing
python -m pytest -m slow                                   # the IK solves (~3 min each) and regcur
```

CI (`.github/workflows/ci-pipeline.yml`) sets `SQUAT_STRICT_STL=1`, so missing STLs fail rather than skip.

The four stage caches reproduce byte for byte on the machine that generated them. On other CPUs, float results differ in the last bits (OpenBLAS/LAPACK pick kernels per CPU). So the stage tests pin shas and fall back to a numeric tolerance (`tests/_compare.py`, rtol 1e-7, atol 1e-9; integers, keys and shapes must still match exactly), and report the drift as a warning. The shipped data is built from the committed caches and is pinned exactly everywhere. Regenerate and commit a cache only when the change is intended, and note the machine in the commit.

## Render test (headless)

Cloud Claude Code sessions ship Chromium and a matching Playwright. Use those and don't install another Playwright, because a different version won't find the browser. Locally: `npm i -g playwright && npx playwright install chromium`. The harness loads three.js r128 from `harness/node_modules`. `scripts/rebuild.sh` and `scripts/smoke.sh` wrap the commands below:

```bash
cd harness && npm install                 # three@0.128.0
node shot.js ../dist/squat.html ../out/desk '[{"name":"bottom","set":{"depth":1,"view":"side"},"steps":6}]' 1440 900
DARK=1 node shot2.js ../dist/squat.html ../out/dark '[{"name":"drive","set":{"time":2.6,"tab":"moments"},"steps":6}]' 1280 820
node shot.js ../dist/squat.html ../out/phone '[{"name":"m","set":{"time":1.9}}]' 390 844
node evalpage.js ../dist/squat.html "(() => { __squat.set({time:2.55}); __step(2); return __squat.tip('Gluteus maximus'); })()"
```

`window.__squat.set({...})` drives the page for tests: `depth` (0–1), `time` (s), `view` (`side|front|back|three`), `cam {th,ph,r}`, `tgt [x,y,z]`, `heat`, `skel`, `mus`, `tab` (`angles|moments|force|act|len`), `guide`/`pane`, `form`, `measText`/`measName` (load a measured file from a string). `__squat.tip(name)` returns a muscle's tooltip text for the current moment.

## Rowing dataset (#759)

The rowing stroke takes the leg to poses the squat never visits, so its leg-muscle paths are generated, not blended from the squat's. `pipeline/row/pathmodel.json` is a path model fitted to the shipped squat: each curve's knots (the corners of the shipped polylines, each fixed in one bone) and 24 wrap cylinders. `core/wrap.py`, a modified port of OpenSim 4.6's cylinder wrap, bends a path over them. The model is accepted only if it regenerates the squat's own 54 curves at all 41 depths. `docs/ARCHITECTURE.md` §5 has the method.

```bash
python -m row gate                         # regenerate the squat from pathmodel.json and judge it (~30 s); tests/row/test_row_gate.py does the same in CI
python -m row list                         # stages, caches and their pins, fetched inputs
```

The gate reads committed bytes only: it fits nothing and needs no model file. It prints six metrics against the limits of #754 for all 41 samples (then the odd and the even ones), the margin check (every cylinder moved 0.10 mm; no point may move 1 mm) and the switch table (each of the squat's ten switching curves regenerated between its own two samples), and writes `out/row/gate.json`. Exit 0, or 6 with the table.

Regenerating the model is rare, and needs the OpenSim model file the cylinders start from:

```bash
python -m row fetch model                  # LaiUhlrich2022.osim, pinned commit + sha256 -> pipeline/ext/osim/ (828 KB)
python -m row stage paths --workers 2      # fit, place, gate -> pipeline/row/pathmodel.json (~27 min; ~40 on one core)
```

`stage paths` writes nothing to `pipeline/row/` unless its own gate passes; a failed candidate goes to `out/row/pathmodel.failed.json` beside `gate.json`, and the fit and placement tables to `out/row/paths.json`. The committed file is pinned by sha256 (`row/stages/__init__.py`). On the machine that wrote it a re-run gives the same bytes, with or without `--workers`. On another CPU the cylinders may differ in directions the squat's 41 samples cannot see, so a re-run there is judged by its generated points (within 0.05 mm of the committed model's) and by passing its own gate, and the committed bytes still rule.

The model file is untrusted data like the other downloads: read as XML text only (a file that declares a DTD is refused), never executed, never committed. Tests that need it carry the `osim_model` marker and skip without it (`ROW_STRICT_MODEL=1` makes a missing file fail); `python -m pytest -m slow tests/row/test_row_pathfit.py` refits three curves (~8 min).

### The stroke (stage `stroke`)

`pipeline/row/stroke.npz` holds the stroke's leg and trunk poses: 49 samples around the cycle from the catch (19 intervals of drive, 29 of recovery, the last sample the catch again), with the targets they follow, the events and the timing of six rates. The stroke is labelled for what it is, a modelled pose: the coaching sequence shaped from measured curves (Engstrom et al. 2023, 22 spm group mean, n = 11), with elite ends (Rios 2024). It follows spec-759's errata rows 29 and 30 and its stroke v2 amendment; `row/model/stroke.py` has the method.

- **Shape, from measured curves.** Each joint keeps the shape and range of its measured curve: the group mean of 11 rowers at 22 strokes a minute (Engstrom et al. 2023), each waveform closed by taking out a straight ramp. The trunk line is one subject's.
- **Sequence, coaching.** Only each curve's timing inside the drive and inside the recovery is re-mapped, so that the drive runs legs, body, arms and the recovery arms, body, legs, as Concept2's technique pages teach it. The pull starts as the trunk line passes vertical: "swing the back through the vertical position before finally adding the arm pull".
- **Ends, elite.** The knee at the catch (136.5°) and the lean back at the finish (27.5°, on the hip-to-shoulder line) are Rios et al.'s (2024) means at 20 strokes a minute. The lean back is read on the solved pose, so the stroke is solved again until it holds within 0.05°.
- **Girdle and legs, modelled.** The shoulder girdle follows the trunk line from the catch to the finish. Two row-only parameters of the joint model, zero in the squat, turn the ankle hinge's axis 20° about the tibia and the shank 3° outward on the femur, so that the knee tracks over the foot; the foot turns about its heel-to-toe axis inside the pinned OpenSim model's ±35° subtalar range, at most 17.88° of eversion.
- **Pose, modelled.** A least-squares solve on the joint model fitted to the squat (`row/model/fk.py`): each foot straight along its own footrest with its sole level across it and its heel free to lift, the ischial tuberosities on the seat, each sample started from the one before, and a second lap that must give the first again.

```bash
python -m row fetch rowing                 # the Engstrom data, pinned commit + sha256 -> pipeline/ext/rowing/
python -m row stage stroke                 # -> pipeline/row/stroke.npz (~30 s); exit 5 without the data or if it cannot give the coaching order, 6 if the lean back or the ankle cannot hold, 7 if a pose does not close or repeat
```

CI has no rowing data and never runs the stage: its tests read the committed cache, pinned by sha256, and check it against the joint model (`tests/row/test_row_stroke.py`). With the data, `tests/row/test_row_stages.py` re-runs the stage and compares.

What the stroke gives, and where it parts from the data:

- **The events fall in the coaching order, and the stage refuses a phase out of it.** On the cycle: `legsFlat` 0.164, `trunkOpen` 0.253, `finish` 0.396, `armsOut` 0.633, `bodyOver` 0.691. The measured waveforms keep neither phase's order: their trunk opens (0.260) before the legs are flat (0.286), and their body is over (0.619) before the arms are out (0.872). The measured rowers move arms and body together, and the elbow angle carries per-subject offsets (at the catch it reads from −28° to +39° across the 11 rowers, and five of them never read 15° at all).
- **The shin is near vertical at the catch:** 89.02° from horizontal, its largest over the stroke, never past 90°.
- **Drive time shortens a little with rate and recovery a lot:** `drive = 1.50647 − 0.019648 · spm`, a straight line through the three measured rates (21.9, 25.5 and 31.5); 24 and 28 strokes a minute are interpolated, 16, 20, 32 and 36 extrapolated. The stroke's shape is the 22 strokes-a-minute one at every rate.

`row/targets.py` holds the Gate 1 acceptance table of #753 as data and `row/references.py` the one registry of its sources: a figure that its own table row does not print, or a source key that does not resolve, is refused by `tests/row/test_row_targets.py`. The erg's dimensions (`row/model/erg.py`) each say whether they are published, estimated or inferred and name a key of the same registry.

### The arm, the upper body, the muscles and the tables (stages `armik`, `upper`, `motion`, `tables`)

`armik` puts the arm and hand on the erg handle at the stroke's 49 samples (`armik.npz`): every joint held inside a human range at every sample. Each range is a measured one, with five exceptions, all listed as design numbers. Two have no source: the shoulder's plane of elevation and the thumb base's reach past the index finger. Three are held tighter than their source: the thumb's end joint may not bend backward (the source measures 12°), the wrist's tilt is held to 20° either way (measured: 28° toward the little finger and 23.9° toward the thumb), and the wrist's bend to 0.1° toward the back of the hand and to measured rowers' mean bend toward the palm (measured range: 62.7° and 70.3°). The pose is steered toward measured rowers' arms and scored against them (`docs/ARCHITECTURE.md`, "The arm's pose"; the limits and their sources are in `docs/row/REFERENCES.md`, what stays simplified in `docs/SIMPLIFICATIONS.md`). `upper` builds the stroke's upper body, judges its 28 muscles of the trunk and the neck with the squat's own weights and repairs those that miss (`upper.npz`); the 46 muscles of the arm and the shoulder are left out of the row's data until #906's rig can carry them (`row/withheld.py`), so the files hold bones only there. Each bone of the fingers and the thumb is drawn on the frame the arm solve gives it, so the hand in the files is the hand whose limits were held. `motion` bakes the stroke's frames and muscle-path curves from the path model and judges the legs at all 49 samples (`motion.npz`). `tables` writes the handle force, the activation, the readouts and the figures the evidence reads (`tables.json`). `armik`, `upper` and `tables` need the STLs; `motion` needs nothing fetched. `armik` solves with BLAS on one thread whatever the caller's setting (`threadpoolctl`): its solver's path follows the thread count, and the committed cache was solved on one. `python -m row list` gives each stage's inputs, runtime and whether CI runs it; the tests read the committed caches, pinned by sha256.

### The data files (`python -m row build`)

```bash
python -m row build                        # the caches + the shipped squat -> dist/row/: row-manifest.json, anatomy-body.bin, row-motion.bin, LICENSE.md
python -m row verify dist/row              # the manifest's bytes and sha256, each bin's raw bytes and raw sha256, against row/golden.py; exit 0, or 1 on a mismatch
python -m row evidence                     # the Gate 1 table from dist/row: expected, source, type, predicted, observed, verdict; then what is reported beside it
python -m row references                   # write docs/row/REFERENCES.md (repository root) from the sources, the targets, the erg and the force's constants
python -m row rowfixture                   # cut dist/row into web/src/anatomy/utils/__tests__/fixtures/cycle/ for rowCutFixture.test.js
```

The build is a packing step only: every float that reaches the files comes from the caches and the shipped squat through copy, cast and arithmetic (no libm, no BLAS, no solver), so the files are the same bytes on any CPU, and `row/golden.py` pins them (`tests/row/test_row_golden.py`). It needs nothing fetched, and its self-checks run before any file is written (exit 6, one line); among them, no written vertex may blend two frames that pass half a turn apart between samples, where the blend would jump. What the files hold is labelled for what it is: the pose is a modelled pose, and the force and the activation are modelled estimates, never EMG. `dist/row/` is not committed; #760 takes the files into the web. `evidence` and `rowfixture` read a built folder (`--data DIR`, default `dist/row/`) and exit 3 with one line when it is missing. `tests/row/test_row_evidence.py` holds the committed `docs/row/REFERENCES.md` to what `references` writes, so a source is changed in `row/references.py` and nowhere else.

## Rowing spike (#754)

`row/spike/` is the feasibility spike for re-rigging this model to a Concept2 rowing stroke: a joint model fitted to the squat's frames (Q1), the muscle-path curves as blends over bone frames (Q2), top-4 upper-body weights and five key rowing poses with penetration and volume checks (Q3), and the BodyParts3D 4.0 skin as a skin source (Q4). It imports `core/` and `squat/` read-only and changes nothing the squat ships.

```bash
pip install -r requirements-spike.txt      # adds matplotlib for the PNG renders (CI does not install it)
python -m row fetch rowing                 # Engstrom et al. 2023 joint curves, pinned commit + sha256 -> pipeline/ext/rowing/
python -m row fetch skin                   # BodyParts3D 4.0 OBJ archive (65 MB), sha256-pinned -> pipeline/ext/skin/
python -m row spike all                    # -> out/spike/: fk/rig/upper/poses/skin json, metrics.json, report.md, renders, GLBs
python -m row spike report                 # regenerate report.md from the step json files only
```

`python -m row fixture [--out DIR]` is separate from the spike and needs nothing fetched: it writes the skinning fixture the web runtime is tested against (`web/src/anatomy/utils/__tests__/fixtures/cycle/`, `docs/ARCHITECTURE.md`).

Steps run singly too (`python -m row spike fk|rig|upper|poses|skin|render|report`); `poses` runs the arm IK and takes several minutes. `--from-dir` copies the data from a local mirror with the same sha checks. The downloads are untrusted data: parsed as text or OBJ only, never executed, never committed. Tests: the default selection needs nothing fetched; `-m rowing_data` and `-m skin` need the data and skip without it (`ROW_STRICT_DATA=1` / `ROW_STRICT_SKIN=1` make a missing set fail); `-m slow` runs the poses and the whole spike.

Data licences: the joint curves are Engstrom, Anderson, Bez, Agresta & Telfer (2023), PLOS ONE 18(5): e0285676, data at github.com/Telfer/Rowing_Biomechanics under the MIT licence (kept beside the data and verbatim in `row/inputs.py`). The skin archive is BodyParts3D 4.0: the database licence page says CC BY 4.0 (updated 2025-02-27), while every OBJ file's header grants CC BY-SA 2.1 JP ("BodyParts3D, (c) The Database Center for Life Science licensed under CC Attribution-Share Alike 2.1 Japan"). By Scott's decision of 2026-11-24 the skin and anything derived from it are treated as CC BY-SA 2.1 JP; both statements are recorded in `row/inputs.py`. The spike redistributes nothing derived from either.

The arm IK's "converged" label is a penalty level, not an optimiser status: the spec's penetration limit of 1e-3 is stricter than the squat's own accepted hand (0.0067), so the limit is 0.01 (`row/spike/thresholds.py`).

## Licences and attribution

Anatomy: BodyParts3D © The Database Center for Life Science, CC BY-SA 2.1 JP. The derived geometry in this repo and the page is shared under the same terms. Musculoskeletal paths: Rajagopal et al. 2016, Lai et al. 2017 and Uhlrich et al. 2022 models via opensim-models; the rowing path generator reads the LaiUhlrich2022 model file from `stanfordnmbl/opencap-core` at a pinned commit and redistributes no model file. `core/wrap.py` is a modified port of OpenSim 4.6 code, Apache License 2.0. The rowing data and its caches are BodyParts3D-derived and shared under CC BY-SA 2.1 JP, with `pipeline/row/LICENSE.md` (the build writes the same file beside the data files); BodyParts3D's licence page now says CC BY 4.0, and the repository's `NOTICE.md` records both statements. The rowing stroke's curves and timing come from Engstrom et al. (2023), MIT. `NOTICE.md` has the notices. Published values used as reference ranges are listed with citations in `docs/REFERENCES.md`, and the rowing stroke's in `docs/row/REFERENCES.md` at the repository root.
