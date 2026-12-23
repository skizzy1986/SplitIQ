# Architecture

## 1. The page

One HTML file, no build tooling at runtime. `page/*` (assembled in memory by `squat/page.py`, or to `page/template.html` by `page/assemble.py`) holds the head, CSS, markup and script. `core/repack.py:save()` injects two script tags:

| Tag | Content |
|---|---|
| `<script id="squat-manifest" type="application/json">` | Every binary array's offset, count, dtype and shape, plus `meta` (all model metadata), `st_meta` and `sa_meta` (dequantisation constants). |
| `<script id="squat-data" type="application/octet-stream">` | base64(gzip(level 9, mtime 0)) of all arrays concatenated with 8-byte alignment. The page decodes it with `DecompressionStream('gzip')`. |

Dtypes: `<i2` Int16, `|u1` Uint8, `<u2` Uint16, `<u4` Uint32, `<f4` Float32, `|i1` Int8. Positions are int16 quantised: `value * s + c` (per group `c`, `s`).

### Coordinates and sampling

- Metres. +x anterior (the lifter faces +x), +y up, +z to the lifter's right. The floor is y = 0.
- Right-side geometry is stored. The left side is the same mesh under a group with `scale.z = -1`. Midline (axial) meshes are not mirrored.
- **Depth parameter S**: 41 samples, `META.S = [0, 0.025, …, 1]`, from standing (0) to the bottom (1). Every per-depth table (frames, curves, readouts, activation, muscle length) uses this index. JS interpolates linearly between samples.
- **Frames**: `frames` is `[41, 11, 7]` Float32: position xyz plus quaternion xyzw for `META.frames = [pelvis_rest, L5, L4, L3, L2, L1, thorax, femur_r, patella_r, tibia_r, talus_r]`. Each maps rest-world coordinates to world at that depth. The femur origin is the hip joint centre. **The L5 origin is not the L5/S1 joint**; the pipeline uses `L5S1_REST` from the sacrum top. `META.static` holds fixed 4×4 transforms for `calcn_r` and `toes_r`, since the feet stay flat.

### Geometry sets

| Set | Arrays | Deformation |
|---|---|---|
| Bones | `bone_<g>_pos` (int16), `bone_<g>_idx` (uint16 triangles), `bone_<g>_id` (part id → `META.bones[g].names`) | Rigid, attached to `META.bones[g].frame`. `thoraxR` holds right arm, hand, scapula, clavicle, ribs and skull pieces in the thorax frame; `thorax` holds axial vertebrae, sternum and skull. |
| Curve-skinned muscles (leg and hip) | `cm_c1, cm_c2` (curve ids), `cm_w` (blend), `cm_s1, cm_s2` (arclength 0–4000), `cm_l1, cm_l2` (local offsets ×`META.LQ`), `cm_mid`, `cm_tw`, `cm_idx`; curves `cv_pos` (int16 ×5e-5 m, y offset +0.8), `cv_quat` (int16/32767), laid out `[curve][S][point]`; `META.curves[i] = {n, K, nseg, sig}` | Each vertex rides one or two muscle-path curves. Position is the curve point plus the rotated local offset, with cross-section scaled by `sig` per depth. Rebuilt every frame (`updateCurveSet`). |
| LBS trunk (abdominals, erectors, QL, latissimus) | `lb_pos`, `lb_i0` (frame index k), `lb_w` (weight between frames k and k+1 of `META.lbs.frames`), `lb_mid`, `lb_idx` | Linear blend between two adjacent trunk frames. |
| Static upper body (`st_*`, mirrored) and intercostals (`sa_*`, axial) | `*_pos`, `*_idx`, `*_mid`, `*_tw` | Posed once in the thorax frame; moves rigidly with the thorax. |

Per-vertex `*_mid` indexes `META.muscles`. `*_tw` (0–255) blends towards tendon colour.

### META (selected fields)

- `muscles[k]`: `name`, `role` (guide text), `tendon`, `act` = `[lowering[41], drive[41]]` uint8 (÷255 → 0–1, estimated), `len[41]` (musculotendon path length, % of standing, curve muscles only), `mode` (+1 lengthens on the way down, 0 near-isometric, −1 shortens; or `'brace'`, `'hold'`, `'stab'` for muscles without a tracked length).
- `readout[41]`: `knee`, `hip` (pelvis to femur), `ankle` (dorsiflexion), `lumbar` (flexion from standing), `lean` (hip centre to shoulder line from vertical), `shin` (ankle to knee from vertical), `thigh` (hip to knee from horizontal, + means the knee is above the hip), `depth` (hip joint centre minus knee joint centre, cm), `bar` (bar centre minus midfoot, mm), `bx` (bar centre, world), `cop` (centre of pressure, % of bony foot length from the heel), `lord` (lordosis between T12 and L5 disc normals), `klat` (patella centre lateral of the heel to second-toe line, cm), `Mhip`, `Mknee`, `Mank` (static, per leg, N·m), `Mlum` (static L5/S1, whole trunk).
- `rep`: timeline at `dt = 0.02 s`, with `s[]`, `ph[]` (0 brace, 1 lowering, 2 bottom, 3 drive, 4 lockout), `v[]` (bar vertical velocity, m/s), `f[]` (vertical ground force / system weight). Summary fields: `t_start`, `t_bottom`, `t_end`, `ecc`, `con`, `trans`, `mcv`, `vpk`, `vecc`, `fpk`, `fmin`, `D` (bar travel), `st` (the model's own velocity dip).
- `pd`: per-depth `fd` and `fa` (ground-force factor while lowering or driving) and `vd` and `va` (bar velocity).
- `arm`: ISB humerothoracic `er`, `elev`, `plane`, plus `elbow`, `wrist` (max deviation from straight), `grip` (hand-centre spacing, cm), `retraction`.
- `bw` 85, `mbar` 100, `bar {c, r}` (bar centre in the thorax rest frame), `cop` (midfoot target), `heel`, `tip`.

### Page script

- `page/3-core.js`: decode, renderer, lights, floor; frames (`frameAt`); bones; muscle sets (`makeSet`, `updateCurveSet`, `updateLBS`); barbell (follows the thorax frame); bar path trace, midfoot plumb line, centre-of-pressure ring; activation colour ramp (`actAt`, `recolor`).
- `page/4-ui.js`:
  - `repAt(t)` gives `{s, v, f, ph, asc}` and `dAt(s, key)` interpolates readouts.
  - Dynamic moments are `M_static(S) × f(t)`.
  - The muscle tooltip (`tipHtml`) gives contraction mode for the current phase, activation now against the other phase at the same depth, and length.
  - Also: the form check (`checksFor`), metrics table, guide, charts (`TABS`, `drawChart`, `updateChart`), measured-rep import (`parseTable`, `analyse`, `showMeasured`), `fitTimeline`, camera framing (`resize`), and the test hook `window.__squat`.

## 2. The pipeline (`squat/`, data in `pipeline/v3`)

Movement-neutral code (`geom`, `dqs`, `skin`, `stl`, `base`, the `Arm` model, `paths`, `repack`, `datafile`, `wrap`, `simm`) lives in `core/`, which never imports `squat/` or `row/`. The package `squat/` runs as `python -m squat build|stage <name>|list|verify`. `Paths.from_env()` resolves every path from the package location, never cwd: the data dir is `pipeline/`, overridden by `SQUAT_ROOT`. One `Context` builds each piece of model state once, lazily (`base`, `girdle`, `skin`, `arm`, `readouts`, `curves`, `kin`); STLs come in through `ctx.stl`, which `ctx.arm` (and so `ctx.kin`) uses for 6 files, and which `upper3` (8 more) and `regcur` (the 32 `BONE_FID` bones) read directly. `base`, `girdle`, `skin`, `readouts` and `curves` read none, which is why `lengths3` runs without STLs. Each stage is `squat/stages/<name>.py` with `compute()` (arrays in, a result dataclass out) and `run(ctx, in_dir, out_dir)`. The fixed inputs nothing here regenerates are pinned in `squat/inputs.py`. The data source of truth for meshes, curves and the v2 kinematics is `pipeline/v3/base.html`, the v2 page. Every v3 stage reads it and the build writes a new page from it.

**Data files.** `core/datafile.py` writes a manifest and its arrays as a compact JSON manifest plus one gzip `.bin` per bin (level 9, `mtime=0`), on the packing core `core/repack.py:save()` uses. Array entries are `{o, n, t, shape?, b?}`: `o` is the byte offset within the entry's bin, and an entry without `b` belongs to the single bin, which is the squat's form. With two or more bins every entry carries `b`, and the manifest ends with `bins`, a lock of each bin's raw (decompressed) bytes and sha256; gzip bytes depend on the zlib build, so they are never locked. File names are chosen by the caller and are not in the manifest; `read()` checks the locks, then the same entry, dtype, alignment and bounds checks as the web's manifest check (`web/src/anatomy/utils/manifest.js`, and `manifestBins.js` for a locked manifest).

**The skinning fixture.** `row/skinfixture.py` (`python -m row fixture`) writes the small seeded cycle dataset the web runtime is tested against, into `web/src/anatomy/utils/__tests__/fixtures/cycle/`: a two-bin manifest through `core/datafile.py`, and the positions the runtime must pose from it, from the runtime port (`row/model/curveskin.py`) and `core/dqs.py`. `pack_slots` there is how dense skin weights become the four stored influence slots per vertex. It is in `row/` because the runtime port is, and `core/` never imports `row/`. `tests/row/test_row_skinfixture.py` regenerates it and compares with the committed files (manifest and raw bins byte for byte, expected values to 1e-9); `tests/test_dqs.py` tests `core/dqs.py` directly. Neither needs the STLs. The conventions are in `docs/squat/SKINNING.md` §12.

The four stage caches reproduce byte for byte on the machine that generated them. On other CPUs, float results differ in the last bits (OpenBLAS/LAPACK pick kernels per CPU). So the stage tests pin shas and fall back to a numeric tolerance (`tests/_compare.py`, rtol 1e-7, atol 1e-9; integers, keys and shapes must still match exactly), and report the drift as a warning. The shipped data is built from the committed caches and is pinned exactly everywhere. Regenerate and commit a cache only when the change is intended, and note the machine in the commit.

| Stage | Module(s) (under `squat/` unless `core/`) | Output | What it does |
|---|---|---|---|
| Shoulder girdle | `model/girdle.py` (`girdle_p.npy`) | — | Scapular retraction about SC 12.0°, depression −2.6°, scapular rotations at AC. |
| ISB angles | `core/arm.py` | — | Thorax frame from IJ/PX/C7/T8, forced into the sagittal plane because the model is symmetric. Humerus frame from the head centre and epicondyles. YXY decomposition gives plane, elevation and external rotation. |
| Arm and hand solve | `core/arm.py`, `model/arm.py:load_arm`, `stages/ik3.py`, `stages/ik4.py` | `armik4_x.npy` | L-BFGS-B over 21 DOF (GH rotation vector, elbow, pronation, wrist flex and deviation, 12 finger joints, 2 thumb joints), relative to the v2 posed arm after retraction. Costs: bar penetration and snug grip (margins 6.5 mm metacarpals, 4.5 mm phalanges); wrist limits; ISB limits (ER ≤ 90°, elevation 25–65°, plane −45 to 10°, elbow ≤ 135°); grip target (MC3 z = 0.40 m); thumb wrapped round the bar. Result: ER 90°, elevation 27°, plane −31°, elbow 130°, wrist within 6°, grip 79 cm. |
| Upper body skin | `stages/upper3.py`, `build.py:apply_upper3`, `core/dqs.py`, `core/skin.py` | `upper3.npz` | Bones moved. `st` muscles get a corrective dual-quaternion skin from the v2 pose (`st_W.npy` proximity weights over 21 bone groups); same for the `lb` set. The deltoid (3 parts) and pectoralis major (3 parts) are rebuilt from the BodyParts3D STLs: decimated to 1.5× the old vertex count; origin and insertion sets found by 5 mm proximity; geodesic `t = d_o/(d_o+d_i)` (Dijkstra on the mesh graph); smoothstep blend between the origin bone and the humerus (rest → new, 115° humeral rotation); then DQS. The pec abdominal slip follows the sternocostal surface and is tucked 4 mm beneath it. `apply_upper3` quantises and pushes hand soft tissue out of the bar (≥ 0.6 mm). |
| Vertical bar path | `model/curves.py`, `stages/balance3.py` | `frames3.npy`, `deltas3.npy`, `hips3.npy`, `rows3.pkl` | Rotates the trunk chain (pelvis, L5–L1, thorax) about the hip axis so the bar is over midfoot at every depth: δ from −1.6° at the top to +4.1° at the bottom (+ is backward). Hip flexion readout = v2 − δ. Pelvis-attached leg-muscle curves rotate with per-point ramps (`fixed_alpha`). Readouts and kinetics are recomputed. |
| Kinetics | `model/kinetics.py` | — | de Leva (1996) male segment parameters for 85 kg, with a 100 kg bar. Top-down quasi-static moments; both arms projected to the sagittal plane. L5/S1 uses trunk mass minus the lower trunk (11.17% BW) plus head, arms and bar. The centre of pressure is the system centre of mass. |
| Muscle length | `stages/lengths3.py` | `mlen3.pkl` | Curve path length per curve-skinned muscle, weighted by binding, as % of standing. |
| Timed rep | `stages/phase3.py` | `phase3.npz` | Bar speed is defined in the height domain and integrated to time. Lowering: soft-min of an unweighting ramp (1.6 m/s²), a 0.47 m/s cruise and braking (0.9 m/s²). Drive: 4.2 m/s² out of the hole, 1.12 m/s cap and 2.9 m/s² deceleration, times a velocity dip (32%) centred 17.5 cm above the bottom. Smoothed with σ = 30 ms. Ground-force factor `f = 1 + a_COM/g`, using the system COM height at each depth. Result: lowering 1.63 s, drive 0.92 s, mean drive speed 0.61 m/s, ground force 0.74–1.38× system weight. |
| Activation | `model/activation.py` (called by `build.py`) | in `META.muscles[].act` | Moment-driven formulas (EMG-calibrated in v2) applied to dynamic moments, times a contraction-mode factor. The mode comes from the net length change from standing to S = 0.9 (±4%). While lowering: lengthening 0.62, shortening 1.0, near-isometric 0.82. While driving these reverse, with isometric 0.95. Both blend to 0.85 at the reversal. The drive uses a running maximum of `f` from the bottom up to the end of the sticking region (22 cm), so estimated effort does not fall when ground force dips there. The trunk is isometric (0.85 lowering, 1.0 driving). Upper-body holding muscles scale by `0.85 + 0.15 f`. |
| Assemble | `build.py` | `dist/squat.html` | Writes frames, curves, upper body, `readout`, `rep`, `pd`, `arm`, activation, `len` and `mode` into the manifest, then fills the template. |

## 3. Headless harness

`harness/shot.js` launches Chromium with SwiftShader (`--use-angle=swiftshader`). It replaces `requestAnimationFrame` with a queue stepped by `window.__step(n)`, routes `three.min.js` to `node_modules/three` r128, and stubs Google Fonts. `shot2.js` is the same with `DARK=1` for `colorScheme: 'dark'`. `probe.js` hovers screen points and prints the tooltip. `evalpage.js` evaluates an expression after load and prints page errors.

## 4. Known modelling limits (good PR targets)

- Kinetics are quasi-static scaled by vertical acceleration: no segment inertia, angular acceleration or horizontal ground force.
- With the bar held over midfoot, the centre of pressure ends about 3 cm behind the bar at depth. Glassbrook's force-plate data put the bar about 2 cm *behind* the centre of pressure in experienced high-bar lifters, which suggests the model's body mass sits further back than real lifters'. Worth testing against measured data.
- Muscle lengths are skinning-curve lengths, not OpenSim musculotendon lengths, and there is no fascicle/tendon split.
- Activation is a calibrated heuristic, not static optimisation or EMG.
- Left = mirrored right. The head is fixed to the trunk. There is no skin or fat layer and no soft-tissue collision.
- Grip width is fixed at 79 cm, and shoulder external rotation sits at its 90° limit.
- The importer uses the deepest rep and a 10%-of-range knee threshold. OpenCap trunk lean assumes `lean = -(pelvis_tilt + lumbar_extension)`; verify the sign on real files.

## 5. The rowing muscle-path generator (`row/`, data in `pipeline/row`)

The rowing stroke takes the leg to poses the squat never visits, so the row's leg-muscle curves cannot be blended from the squat's 41 depths. They are generated by a path model, and the model is accepted only if it regenerates the squat's own 54 curves at the squat's own 41 depths (#759).

### What a shipped curve is

A shipped curve is a polyline of `K` spans with `nseg` intervals each (8, or 6 for curves 47–53). Its corners, every `nseg`-th point, are **knots**: 238 of them, each fixed in one bone to 0.07 mm over the squat, except the psoas's four lumbar knots, which move 1.0 to 2.4 mm in their vertebrae. A span is straight unless the path bends over a **wrap cylinder**, and each span is sampled at equal arc length. On top of that the v3 balance step turned the pelvis end of every pelvis-attached curve by a per-point ramp (`squat/model/curves.py:corrected_curves`), which `row/model/pathmodel.py:ramp` applies and undoes exactly from committed caches. The fit and the gate both work on the curves with the ramp undone and the trunk frames un-balanced (`pathmodel.squat`).

Two more facts were recovered from the data and are used as rules (`row/model/orient.py`): a point's x axis is the unit tangent `np.gradient` gives along the curve, and `sig = max(0.82, sqrt(Lb / L))` with one bind length `Lb` per curve. The twist about the tangent has no closed rule where a span crosses a joint, so it is read from the squat (below).

### The model file

`pipeline/row/pathmodel.json` (compact JSON, sorted keys, about 30 KB) holds, per curve: its knots as `[bone, x, y, z]` in the bone's rest space; `Lb`; its wrap cylinders (`bone`, centre `o`, axes as a rotation vector, `r`, `length`, the constrained side `axis` and `sign`, the knot range `lo`–`hi` it may wrap, and three flags of this project's own, `fixed`, `adjust` and `keep`); and `switch`, where the regenerated squat curve jumps. It also holds the cubic for the curves' pelvis frame and the pins of the squat data and of the model file it was fitted from. It does not hold `nseg`: that is the shipped squat's, whose vertex binding every movement reuses.

Knots on the pelvis ride the curves' own pelvis frame, `pelvis_rest · D(hip flexion)`: the shipped curves' pelvis turns up to 0.86° about z against `pelvis_rest` over the squat, and three cubics in hip flexion reproduce that to 0.013° and 0.21 mm. `frames_for` reads the hip flexion from the frames it is given; the cubics were fitted against the un-balanced squat (1.47° to 123.07°) and are clamped outside that range.

### A curve at a pose (`pathmodel.points`, `orient.orient`)

1. `frames_for` replaces `pelvis_rest` by the curves' pelvis frame.
2. Each knot goes to the scene by its bone's frame.
3. `core/wrap.py:path` bends the knot polyline over the curve's cylinders. It is a modified port of OpenSim 4.6's cylinder wrap (`WrapCylinder.cpp`) and path assembly (`GeometryPath.cpp:applyWrapObjects`); the file's header lists every change from the source. One pass for one cylinder, up to eight for several.
4. Each span is resampled to `nseg` equal intervals.
5. Orientation: per span, the squat's shipped frames at the squat sample whose joint position is nearest the pose's (`orient.reference`) are carried to the pose by the span's two knot bones and turned the least way onto the new tangent. A span across two joints reads the squat at the same knee angle; a curve that switches in the squat reads the side of the switch that has its path's shape now. At a squat sample this gives that sample's own frames, turned onto the regenerated tangent.
6. `sig` from the curve's length.

### Wrap switches, and the two holds

Seven muscles (ten curves) of the shipped squat change shape abruptly between two adjacent depths (#885). Four muscles (four curves) are side flips: the quadriceps path goes to the other side of the knee cylinder when the line between its neighbouring path points crosses the cylinder's axis. Three muscles (six curves) are OpenSim's inside-radius abort: a path point comes inside the cylinder's radius and the routine drops the wrap, so the path snaps straight (the two gastrocnemius heads, the upper gluteus maximus).

The model regenerates all ten between the same two samples as the shipped data. It also carries what a movement needs to *not* switch: `fixed` (±1) on the four quadriceps cylinders is a winding direction that `core.wrap.fixed_wrap` keeps, and `keep` on the six dropped ones lets the radius follow the point in, so the path goes on bending round. Both act only on a curve that is held (`pathmodel.points(..., hold=...)`); the squat regeneration holds none. Neither is OpenSim.

### Fitting the model (`python -m row stage paths`, `row/model/pathfit.py`)

Run once on a machine that has the model file; CI never runs it. Every step sees all 41 samples and draws no random number, and each curve is done on its own, so `--workers` changes the time and not the file.

1. **Registration** (`register.py`): knots are paired with the OpenSim muscle's path points in path order on the same body, and one similarity per body is fitted (robust start, four re-pairings). It only places the cylinders: the via points are the squat's own knots.
2. **Cylinders from the model**, 30 on 25 curves. Those that bend the path at no sample are dropped (3; no point moves).
3. **Fit** per curve: least squares on centre, axes and log radius against the shipped points.
4. **Place** per cylinder. A switch is a step in the error, not a slope, so a fit stops against one as readily as away from one. `window` measures, along the cylinder's own x and y, the run of positions in which every sample is within 5 mm, and `target` puts the cylinder in the middle of it (or 0.5 mm inside a single closed edge). A cylinder with no passing position, or a window under 0.2 mm, is a refusal.
5. Cylinders that no longer engage are dropped (3 more): 24 remain on 24 curves.
6. **Switches**: where the regenerated curves jump; `keep` and `fixed` are set from them.
7. **The gate**, in-process. If it fails, the candidate goes to `out/row/pathmodel.failed.json` and nothing is written to `pipeline/row/`.

### The gate (`python -m row gate`, `row/model/gate.py`)

Reads the committed `pathmodel.json` and the shipped squat, and fits nothing. Six metrics with the limits of #754, on all 41 samples and with no exclusions:

| Metric | Limit | Committed model |
|---|---|---|
| Point RMS | 1.5 mm | 0.160 mm |
| Point max | 5 mm | 2.37 mm |
| Re-skinned vertex p99 (through the runtime port) | 3 mm | 1.22 mm |
| Re-skinned vertex max | 8 mm | 2.46 mm |
| Muscle length against `mlen3` | 0.5 % | 0.217 % |
| `sig` | 0.005 | 0.0035 |

Two checks say directly what the six imply. **The switch table:** every shipped switch is regenerated between the same two samples. **The margin check:** every cylinder's centre is moved 0.10 mm each way along its own x and y, and no point may then move more than 1 mm (a flipped switch moves one 23 mm or more). On the committed model the largest point move is 0.13 mm, against that limit of 1. This is what it measures and no more: no switch flips when a cylinder's centre is 0.10 mm from where it is. It does not vary the radii.

### What is pinned, and what a re-run may differ by

The committed file's bytes are pinned by sha256 (`row/stages/__init__.py:PINS`), and everything downstream reads those bytes. The machine that wrote them reproduces them exactly, serially or with `--workers`. Another machine may not: a fitted cylinder is only as determined as the squat's arcs make it, so a re-run there is judged by its generated points (within 0.05 mm of the committed model's on all 41 samples) and by passing its own gate and margin check, not by its cylinder parameters. `tests/row/test_row_pathfit.py` (slow, needs the model file) refits three curves, one of each kind.

## 6. The rowing dataset (`row/`, caches in `pipeline/row`, files in `dist/row`)

The stroke is labelled for what it is everywhere: a modelled pose: the coaching sequence shaped from measured curves (Engstrom et al. 2023, 22 spm group mean, n = 11), with elite ends (Rios 2024). Its force and its activation are modelled estimates, never EMG.

**The stages.** Each writes one cache into `pipeline/row/`, committed and pinned by sha256 (`row/stages/__init__.py:PINS`): `paths` → `pathmodel.json` (§5), `stroke` → `stroke.npz` (the poses, targets, events and timing), `armik` → `armik.npz` (the arm and hand on the handle), `upper` → `upper.npz` (the upper body), `motion` → `motion.npz` (the frames and muscle-path curves baked over the stroke), `tables` → `tables.json` (the handle force, the activation, the readouts and the figures the evidence reads). `python -m row list` prints each one's inputs, what it needs fetched and its runtime. A missing cache is one line naming the stage that writes it (exit 3).

**The arm's pose** (#956; stage `armik`). The row's arm is the squat's (`core/arm.py`) with what rowing needs added in `row/model/rowarm.py`: the forearm seated on the row's own elbow hinge (`row/model/elbowaxis.py`: a published arm model's elbow axis laid on our upper-arm bone), the hand seated on the radius as BodyParts3D has it, the thumb's base joint, and each finger joint's flexion read from the bones themselves. `row/model/armrow.py` holds the rule and the order of the solve.

- *The rule* (`rule`): 24 unknowns (the shoulder's three, the elbow, the forearm's turn, the wrist's two, 14 finger and thumb hinges, the thumb base's two, the handle's place along its line). Held as hard limits at every sample: the ranges of the shoulder, elbow, forearm, wrist, fingers and thumb (each with its source; the five that are tighter than their source or have none are named as design numbers), the hand's clearances on the handle, and the grip opening no further than `OPEN_MAX` from the catch grip. The cost pulls the hand onto the handle, the elbow to the dataset's angle, and the elbow's flare and the upper arm's forward angle toward measured rowers' means (`row/model/ertelgraphs.py`: graph readings of Ertel et al. 2023, placed by the elbow's phase); it keeps the forearm's turn near its neighbours' and, while the elbow is straight, near an anchor.
- *The order* (`solve`): the catch grip, a recorded pose (`row/model/catchgrip.py`); the finish, by stages, from a start built on the handle; a chain outward from the finish; rounds until every sample was solved against the forearm turn its neighbours ask; three starts at every sample. Anything that does not stand is refused, never loosened.
- *The stage* (`row/stages/armik.py`) scores the drive against the measured rowers by the paper's own events and refuses a solved stroke whose forearm turn, slip round the handle or upper-arm turn moves more than `STEP_CEILING` between neighbouring samples. `armik.npz` holds the pose, every reading, every limit's room, the handle's line and the solve's own record. The stage solves with BLAS on one thread whatever the caller's setting (`armrow.one_blas_thread`, through `threadpoolctl`), because SLSQP's path follows SciPy's BLAS thread count and the committed cache was solved on one; it refuses if it cannot. A re-run is the cache byte for byte on the machine that wrote it. What another arithmetic path gives was measured once and is in the stage's docstring; `tests/row/test_row_stages.py` holds a re-run that is not the bytes to the committed stroke: each sample within 0.05° and 0.1 mm of the committed pose, or on a pose that stands at the same cost within 1° and 1 mm of it, or within 2.2° and 1.2 mm at a sample the committed stroke itself reports as a twin. A twin that only the re-run reports earns it nothing.

Each limit with its source, and every number that is this project's own, is printed in `docs/row/REFERENCES.md` (repository root), "The arm and the hand", from the code's own constants. What the pose still simplifies is in `docs/SIMPLIFICATIONS.md`. `tests/row/test_row_armpose.py` holds the committed pose to its limits and figures; `tests/row/test_row_armrow.py`, `test_row_rowarm.py`, `test_row_catchgrip.py`, `test_row_ertelgraphs.py` and `test_row_elbowaxis.py` hold the parts.

**The upper body** (stage `upper`; #759, #906, #956, #998). `row/model/upper.py` builds the upper body's two dual-quaternion sets from the squat's own weights, with the arm's bones split out of the thorax so that they can move: six arm groups, and each bone of the fingers and the thumb a group of its own (`judge.FINGER_GROUPS`), on the frame the arm solve gives that bone at that sample. So the hand that is drawn is the hand whose limits the solve held, and its grip loosens as the solve's does. The stage judges each muscle at the stroke's 48 poses (`row/model/judge.py`: no vertex more than 3.0 mm inside bone, the volume's change within 10 points of the length's), repairs the muscles that miss, carries three trunk muscles on the trunk blend and holds fourteen rigid. It writes `upper.npz` only when every miss left is a row of `row/upper_misses.py` at no more than its figure, every thigh contact is a row of `row/thigh_contact.py`, and no muscle's surface grows more than with the squat's weights, compared at two decimals.

The 46 muscles of the arm and the shoulder are none of this (`row/withheld.py`, #956). Their skin is bound in the squat's bar grip, from which the stroke carries the upper arm nearly half a turn, so it cannot follow the stroke's arm; they are not judged, repaired or pinned, and the build writes none of their vertices until #906's rig carries them. `upper.npz` holds the 28 muscles judged in `st_*` and `lb_*`, their triangles re-indexed, which is what the build writes whole; each muscle left out is kept apart under `withheld_*` as the row's rig first builds it, never repaired, for #906 to read: its triangles, the squat's own weights as the rig packs them (a finger's share counted to the hand), and the rig's rest. That rest is the squat's but for the vertices weighted to a finger: the muscles' sets have no finger frames, so 1,013 vertices of seven forearm muscles stand where the recorded catch grip puts them, up to 50.1 mm from the squat's rest. Nothing draws them; a rig that gives the fingers' muscles frames starts from the squat's rest and its finger weights. Six shares of the squat's weights are taken out before anything is judged (`NO_SHARE`), each of a bone on which Gray (1918) gives the muscle no fibre: the trapezius's transverse part takes no weight from the humerus (#956); serratus posterior superior, iliocostalis cervicis, iliocostalis lumborum and longissimus thoracis take none from the shoulder blade, and scalenus anterior none from the collarbone (#998). So where the stage says "the squat's weights", it means those weights less the six shares. What the muscles that are written still simplify is in `docs/SIMPLIFICATIONS.md`: two shares of the collarbone are among it.

**The build** (`row/build.py`, `python -m row build [--out DIR]`). A packing step only: it reads the caches and the shipped squat, and every float that reaches the files comes from them through copy, cast, add, subtract, multiply, divide, round, min and max, with no libm, no BLAS and no solver, so the files are the same bytes on any CPU. Every self-check runs before any file is written (exit 6, one line). Two of them are #956's. The muscles with no vertex in any set are exactly `row/withheld.py`'s. And no pair of frames that a written dual-quaternion vertex blends changes the side the runtime takes it on, at any step of the cycle, or stands more than 170° from rest (`row/skinfixture.py:blend_sides`). The runtime takes each influence on its pivot's side by the sign of the two quaternions' dot, and between two samples each frame's quaternion is the slerp of the two; so the dot is read at each step's start, half-way and end, a sign that differs among the three is a change of side (the two frames pass half a turn apart there, and the vertices that blend them jump), and a step that turns too far for three readings to show that the side holds is refused too. The 170° is a design number: the runtime's nearest tested case to the 180° at which its sign rule has nothing to go on (`docs/squat/SKINNING.md`, repository root). `core/datafile.py` writes `row-manifest.json` with two locked bins, `anatomy-body.bin` (bin `body`) and `row-motion.bin` (bin `motion`), the manifest last, and `row/licence.py` writes `LICENSE.md` beside them; the same `LICENSE.md` is committed in `pipeline/row/` for the caches. The manifest is a `cycle` timeline as `docs/onboarding/NEW_MOVEMENT.md` defines it, with the stroke's targets, sources, erg table and labels in `meta.stroke` and `meta.erg`.

**The golden** (`row/golden.py`). The manifest's bytes and sha256, and each bin's raw bytes and raw sha256; gzip bytes depend on the zlib build and are reported, never pinned. `python -m row verify DIR` reads a built folder through `core.datafile.read` (which checks the locks) and compares: exit 0, or 1 on any mismatch. A build that moves any value is re-pinned all together, from one build.

**The evidence** (`row/evidence.py`). `python -m row evidence [--data DIR]` reads a built folder through `core.datafile.read` and prints, as Markdown, one row per `meta.stroke.targets` entry (the band, its source keys, its type, spec-759 §7's predicted figure, the observed figure and the verdict), what the tables stage reports beside them, and stroke v2's own targets read from the caches, reported and not graded; then the upper body's rows (#906) from the committed `upper.npz` and its two pinned lists, and what the data leaves out with the blend's side (#956) from `upper.npz` and the built folder. The observed figures are `row/stages/tables.py:figures` on the built manifest, so they are the shipped numbers, never typed. `python -m row references` writes `docs/row/REFERENCES.md` (repository root) from `row/references.py`, `row/targets.py`, `row/model/erg.py` and `row/model/kinetics.py`, and `tests/row/test_row_evidence.py` holds the committed file to that output.

**The cut fixture** (`row/skinfixture.py:write_row_fixture`, `python -m row rowfixture`). About 300 vertices cut from a built folder, with the positions the web runtime must pose from them, into `web/src/anatomy/utils/__tests__/fixtures/cycle/` for `rowCutFixture.test.js`. `tests/row/test_row_rowfixture.py` regenerates it from a build of the committed caches and compares it with the committed files.

**The arm models** (#906, #956). Foundations only: no stage reads them yet and no cache holds anything from them. The arm's muscle paths are to be fitted from two published arm models, pinned by size and sha256 in `row/inputs.py:ARM_MODELS` (nine files) and copied into the git-ignored `pipeline/ext/armmodels/` by `python -m row fetch armmodels --from <folder>`; tests that need them carry the `arm_models` marker and skip without them.

- `core/simm.py` reads a SIMM joint file and muscle file as text (the Stanford VA upper limb model, Holzbaur et al. 2005) and builds a joint's transform from its coordinates, with a port of OpenSim's SIMM spline.
- `row/model/osim.py` reads the thoracoscapular shoulder model's OpenSim file and its six bone meshes (Seth et al. 2019).
- `row/model/armreg.py` fits one similarity transform per model body onto the bone the page draws, and shows that the two models' body frames agree.
- `row/model/posemap.py` reads the model's elbow and forearm coordinates from the row's own bone frames, the bind pose's first, and refuses a map that breaks a rule of #956: a coordinate outside its range in the bind pose, the elbow outside its range at a sample, the forearm outside its range where the arm is straight, an elbow seat that moves, or a forearm joint that misses our bones by 20° or more. On the committed arm solve the forearm is inside the model's range at every sample and the elbow's seat does not move through the stroke. One thing is left whatever pose the arm is bound in: at the finish the model's elbow reads 139.56°, past the 130° its coordinate ends at (the row's own reading there is 136.77°, inside the measured 144.6°). Bound in the rest pose the map is refused for that pose's own elbow and seat as well (`tests/row/test_row_posemap.py` records each).
