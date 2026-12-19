# Adding a new movement — what exists and what's missing

The long-term idea is that `/squat` becomes the first of several movements (deadlift,
front squat, lunge, overhead press…), each a new **data release + config**, not a new
tool. This page is honest about how far the code is from that today.

## The contract a movement has to meet

A movement is two files produced by the offline pipeline, in the format documented in
[`docs/squat/ARCHITECTURE.md`](../squat/ARCHITECTURE.md):

| File | Holds |
|---|---|
| `<movement>-manifest.json` | An index of every typed array (`{o, n, t, shape?, b?}`) plus `meta` (all model metadata). The squat's also has `st_meta` / `sa_meta` (dequantisation constants for its two rigid sets). |
| `<movement>-anatomy.bin` | One gzip stream of all arrays, 8-byte aligned. A movement may split its arrays over several bins: every entry then names its bin in `b`, with `o` the offset within that bin, and the manifest ends with `bins`, a lock of each bin's raw bytes and sha256. |

The runtime posing maths is fully specified in [`docs/squat/SKINNING.md`](../squat/SKINNING.md)
and implemented, pure and fixture-tested, in `web/src/anatomy/utils/`.

**What the runtime reads** (anything a new movement's data must provide):

| Consumer | Reads |
|---|---|
| `anatomy/utils/poseModel.js` | array `frames`; `meta.S`, `meta.frames`, `meta.static`; the mesh sets, from `meta.sets` or the default table (below), and for each set the arrays its deform kind needs; `cv_pos`, `cv_quat`, `meta.curves` and `meta.LQ` only if a set is curve-skinned |
| `anatomy/scene/createAnatomyScene.js` | bone arrays `bone_<g>_*` and `meta.bones`; `meta.muscles`; for every mesh set in the poser's list, `<name>_idx`, a rigid set's `<name>_pos` (with its `c`, `s` and `frame`), and for a muscle set `<name>_mid` and `<name>_tw` if there is one; `meta.bar` when the movement has a bar. A manifest with `bins` is read from its buffers by bin id |
| `squat/utils/repSummary.js` (squat UI only) | `meta.readout`, `meta.rep`, `meta.arm`, `meta.bw`, `meta.muscles` |

## Mesh sets: `meta.sets`

A mesh set is a group of vertices posed one way. A manifest declares its sets in
`meta.sets`, an object whose key order is the build order. `anatomy/utils/sets.js`
turns the declaration into one list, and the poser builds from that list.
`checkSets` (`anatomy/utils/manifestSets.js`) checks a declaration before the data is
downloaded.

| Key | For | Meaning |
|---|---|---|
| name (the key) | all | `/^[a-z][a-z0-9]*$/`. It prefixes the set's arrays, and a number-like key would be reordered by JSON object order |
| `deform` | all | `'rigid'` (rides one frame), `'blend2'` (two neighbours of a frame chain, SKINNING.md §2), `'curve'` (§1) or `'dqs'` (dual quaternions, §12). A set is never posed by one kind and then another |
| `layer` | all | `'muscles'`, `'skin'` or `'clothes'`. The skeleton is `meta.bones` |
| `mirror` | all | Required, and exactly `true` or `false`. `true`: right-side geometry, drawn on the right and mirrored on the left. `false`: a midline mesh, drawn once. A set that left it out would be drawn on one side with no message, so `checkSets` refuses it |
| `nv` | all | Vertex count |
| `frame` | rigid | A name in `meta.frames`, or `'@name'` in `meta.static` |
| `frames` | blend2, dqs | Names in `meta.frames`. blend2: at least two, the chain. dqs: 1 to 256, the influence list |
| `c`, `s` | rigid, blend2, dqs | Dequantisation of `<name>_pos`: `value·s + c[axis]` |

| Array | For | Type and count |
|---|---|---|
| `<name>_idx` | all | `<u2` or `<u4`, whole triangles |
| `<name>_mid` | `muscles` layer | `\|u1`, `nv`: index into `meta.muscles` |
| `<name>_tw` | optional | `\|u1`, `nv`: tendon weight. Absent means zeros |
| `<name>_pos` | rigid, blend2, dqs | `<i2`, `nv·3` |
| `<name>_i0`, `<name>_w` | blend2 | `\|u1`, `nv` each: weight `w/255` on frame `i0` of the set's `frames`, the rest on the next one |
| `<name>_bi`, `<name>_bw` | dqs | `\|u1`, `nv·4` each: four influence slots per vertex (SKINNING.md §12) |
| `<name>_c1`, `_c2`, `_w` (`\|u1`), `_s1`, `_s2` (`<u2`), `_l1`, `_l2` (`<i2`, `nv·3`) | curve | The squat's `cm_*` binding, under the set's own name. A curve set also needs `meta.curves`, `meta.LQ`, `cv_pos` and `cv_quat`, in the squat's layout and quantisation |

**The default table.** A manifest with no `meta.sets` gets the squat's four sets, in
this order, all in the `muscles` layer. The table lives in `sets.js`, and the squat's
manifest relies on it:

| Order | Name | Deform | Mirror | Frames | `nv`, `c`, `s` from | Tendon weights |
|---|---|---|---|---|---|---|
| 1 | `cm` | curve | yes | none | `meta.cm_nv` | `cm_tw` |
| 2 | `lb` | blend2 | yes | `meta.lbs.frames` | `meta.lbs` | none |
| 3 | `st` | rigid | yes | `'thorax'` | `st_meta` | `st_tw` |
| 4 | `sa` | rigid | no | `'thorax'` | `sa_meta` | `sa_tw` |

The poser and the scene both read this one list, so the order the sets are posed,
built and coloured in cannot drift apart. The scene draws each set in its layer:

- **muscles**: the vertex-coloured muscle material, from `meta.muscles` (the anatomy
  colours, the heatmap or the strain focus), with the tendon blend from `<name>_tw`;
- **skin** and **clothes**: one plain material each, coloured from the palette key of
  the same name (`bodyPalette` in `anatomy/utils/sceneColours.js` reads the `scene*`
  tokens). The groups and material for these layers exist only when a set declares
  the layer, and a palette without the colour is refused:
  `The palette has no "<layer>" colour.` The `skin` and `clothes` groups are created,
  after the skeleton and muscle groups, in the order those layers first appear in the
  set list.

A mirrored set is drawn on the right and again in the mirrored left group; a midline
set once. A rigid set rides its frame; a deforming set draws the buffer the poser
writes. `setLayers({ muscles, skeleton, skin, clothes })` switches the layers (each on
unless passed `false`); a hidden layer's sets are not posed, and a layer shown again is
posed at the current position before it is drawn.

## A cyclic movement: the `cycle` manifest

A rep has a start and an end. A stroke repeats, and how long each part of it lasts
depends on the rate. A movement of that kind writes `meta.timeline: 'cycle'` and this
contract, which `checkCycleManifest` (`anatomy/utils/manifestCycle.js`) checks before
the download:

| Part | Contract |
|---|---|
| `meta.S` | The cycle grid: `ns ≥ 3` numbers, `S[i] = i / (ns − 1)`. The last sample is the **closing duplicate**: every per-sample table repeats its sample-0 value there, so the last interval interpolates back to the start |
| `meta.readout` | `ns` objects, the last equal to the first. The web checks only the count |
| `meta.frames`, array `frames` | As the squat's: `[sample][frame][px, py, pz, qx, qy, qz, qw]`, unit quaternions, no scale. Each frame maps the rest space of whatever is attached to it to scene space. Metres; +y up, floor at y = 0; +z to the athlete's right |
| `meta.static`, `meta.bones` | As the squat's |
| `meta.muscles` | Each has `name` and `tendon`. `act`, where present, is **one** series, `[[ns integers 0–255]]`, closing. No `act`, or `act: null` (how the squat writes its tendons), means no estimate |
| `meta.sets` | Required, even when it is empty (`{}`). The default table is the squat's, so `checkCycleManifest` refuses a cycle manifest without the key rather than let it fall through to the squat's four sets. `checkSets` checks what is declared |
| `meta.stroke.events` | `{eventId: u}`, each `u` a cycle position in [0, 1). At least one |
| `meta.stroke.rates` | `[{spm, at}]`, at least one, `spm` ascending. `at` is `{eventId: f}`: the fraction of the period, strictly between 0 and 1, at which the cycle reaches that event. Anything else in a rate entry or in `meta.stroke` is the dataset's own and is not read by the runtime |

**How time maps to a pose.** For a listed rate the period is `60 / spm`. The knots are
`(0, 0)`, then `(f, events[id])` for each timed event in order of `f`, then `(1, 1)`,
and they must rise strictly in both columns, so an event at `u = 0` is never timed. At
time `t`, the cycle position `u` is the straight-line interpolation of the knots at
`(t mod T) / T`, and `u` is the pose position the poser samples exactly as it samples
a rep's depth. With `at: {}` time runs evenly round the cycle. With the cycle starting
at the catch and `at: {finish: 0.385}`, the drive takes 38.5% of the period at that
rate. `anatomy/utils/cycle.js` builds this timeline (`cycleInfo`): frames that fill the
period exactly, each with its cycle position and phase code, where a phase is a span
between two events named by the movement config.

**What the web does not check.** The pipeline's own tests must:

- that the arrays close (frames and curve samples at the last sample equal sample 0);
- that quaternions are unit;
- that a midline set's left frames really are mirror images;
- the order of a dual-quaternion vertex's slots (largest weight first, equal weights by
  the lower frame index, an unused slot repeating slot 0, no frame named twice). The web
  checks only that every slot names one of the set's frames and that the weights sum to
  255, then takes slot 0 as the pivot on trust. The pipeline's `dense()`
  (`row/skinfixture.py`) refuses slots that break the order, and `pack_slots` writes
  them in it;
- that no two frames a dual-quaternion vertex blends pass half a turn apart between
  two samples. The web takes each influence on its pivot's side by the sign of their
  quaternions' dot, so where that sign changes inside a step the vertex jumps. The
  row's build refuses such a dataset, and any such pair more than 170° apart
  (`row/skinfixture.py:blend_sides`);
- that event ids fit `/^[a-z][A-Za-z0-9]*$/`. The web checks an event's position, not
  its name.

The small synthetic dataset in `web/src/anatomy/utils/__tests__/fixtures/cycle/` is a
complete example of this contract (SKINNING.md §12).

## What's already movement-neutral

- **The posing runtime** (`web/src/anatomy/utils/`): depth sampling, body frames,
  curve-skinned muscles, two-frame linear blend, dual-quaternion skinning, mirroring
  and colour. The sample count comes from the data (`meta.S.length`), and so do the
  mesh sets; the only squat names left in it are the default table's.
- **The timelines** (`anatomy/utils/rep.js` and `cycle.js`): a rep that runs from
  start to end, and a cycle that wraps. Both know phase codes, not names. `rep.js`
  gives the half of the rep a frame is in as an index; the movement config names it.
- **The 3D scene** (`web/src/anatomy/scene/`): builds whatever bones and mesh sets
  the data describes, each set in its layer, and the equipment the movement config
  names, through a registry (`scene/equipment/`). Where the movement stands (the
  model's extent, the camera's home view, the key light's aim and shadow box, the
  ground) is the config's `stage`; with none, the scene uses the squat's numbers in
  `anatomy/constants/sceneStyle.js`. The empty **body** group is still there, a seam
  #758 removes.
- **The data loader** (`squat/hooks/useAnatomyData`, and the decode protocol in
  `anatomy/workers/decodeBins.js`: `serveBin` for one bin, `serveBins` for several):
  decodes any manifest + bin pair. Each movement has its own small worker entry that
  bundles its bins with `?url` and hands them to the protocol; the squat's is
  `squat/workers/anatomyDecode.worker.js`.
- **The manifest array readers** (`anatomy/utils/entries.js`: `DTYPES`, `isArrayEntry`,
  `arrayEntries`; `anatomy/utils/arrays.js`: `viewArray`, which reads one buffer or
  several bins) and `anatomy/utils/dequantise.js`. Any movement's manifest is read the
  same way, so these sit under `anatomy/`. The layering inversion PR1 left behind —
  `anatomy/` importing them from `squat/utils/` — is **resolved**.
- **The manifest checks**, split so a movement carries only the rules its data can
  break: `anatomy/utils/manifest.js` (the rules every manifest shares and the one-bin
  form), `manifestBins.js` (a manifest that locks several bins), `manifestCycle.js`
  (a cyclic timeline) and `manifestSets.js` (declared mesh sets). Each movement's
  binding names its timeline kind: `squat/utils/manifest.js` keeps only
  `validateManifest`, the squat's binding to a `rep` timeline in one bin, and a cycle
  movement calls `checkCycleManifest` and `checkSets`.
- **Theme tokens** are named `anatomy*`, not `squat*` — including the activation
  heatmap's four ramp stops (`anatomyHeat{Low,Mid,High,Peak}`) and the scene's
  `setActivation(weights | null)`, which takes one 0–1 weight per muscle and knows
  nothing about squats.

## What's still squat-specific

- **The view state.** The controls run on `meta.rep` time through
  `squat/hooks/useAnatomyViewState.js`, whose reducer stops at the last frame and clamps
  a step at both ends. The phase names and the names of the rep's two halves now come
  from the movement config (`phases`, `timeline.directions`), so a press or a lunge
  brings its own. A movement whose load does not turn at maximum depth still needs a
  different rule for the turn, and a cyclic movement needs a view state that wraps
  (`cycle.js` is the timeline for it; the reducer and the rate control are #758 and
  #760).
- **Equipment.** The scene builds what the movement config's `equipment` names, one
  builder per kind, registered in `anatomy/scene/equipment/index.js`; an unregistered
  kind is refused (`Unknown equipment "<kind>".`). The only builder today is the
  barbell (`equipment/barbell.js`, sized by `squat/constants/barbell.js`), which still
  needs `meta.bar` in the manifest for its position. A dumbbell, a kettlebell or the
  rower's erg (#760) is a new builder module registered there, not new scene code. A
  builder makes nothing at module scope: a static import runs before the scene turns
  colour management off.
- **The region map.** `squat/constants/muscleRegions.js` names eleven regions ordered
  the way a squat loads, and `REGION_OF` assigns each of the 118 muscles to one *by
  index into `meta.muscles`*. Both are authored judgements about this movement: a press
  would group the same anatomy differently, and a different mesh set would renumber it.
- **The activation bands.** Low / Moderate / High cut at 0.30 and 0.60 of `act/255`
  (`squat/constants/activationBands.js`) are this model's own colour-ramp stops, so a
  movement built from a different ramp needs its own.
- **All the coaching content** in `web/src/squat/constants/` (guide prose, phases, form
  check, metrics table, sources) and the readout summary in `squat/utils/repSummary.js`.
- **The route, assets and bundle gates** are no longer hard-wired to `/squat`: they
  come from one registry, `web/scripts/movementAssets.mjs`, and a new movement adds its
  entries there. A movement is one entry (route, lazy root, entry and total budgets set
  by the #504 rule) and each data file is another (stem, cache, budget, or `pending`
  until it lands). The build's `anatomy-` chunk names, the
  precache ignores and runtime caches, `npm run size`, the APK strip and the
  `vercel.json` rules all derive from it; `vercel.json` stays literal and a test holds
  it to the registry. RouteRoot and `utils/movementRoute.js` keep their own literal
  route table so no build data reaches a first paint, and a registry test keeps the
  two in step.

The `movement` config now exists: `web/src/movements/squat/movement.js`
(`SQUAT_MOVEMENT`), with its field-by-field contract in
[`docs/movements/MOVEMENT_CONFIG.md`](../movements/MOVEMENT_CONFIG.md), which
`web/src/movements/__tests__/movementShape.test.js` checks every config on disk
against. The phases and the
rep's two halves are read through it; most of the rest of the tool still reads its
constants directly, so a second movement is a second file of that shape plus the items
above.

## The data pipeline

The data files are produced by the **`squat-anatomy`** Python project
(BodyParts3D meshes, OpenSim-derived muscle paths, kinetics, activation). It lives
at [`pipeline/squat-anatomy/`](../../pipeline/squat-anatomy/). Start with its
`README.md`, `CLAUDE.md` (working rules) and `docs/ARCHITECTURE.md`, then
[`ARCHIVE.md`](../../pipeline/squat-anatomy/ARCHIVE.md) for what is committed and
what isn't. It holds one package per movement over a shared, movement-neutral
`core/`.

**The squat** (`python -m squat`) builds one HTML page that carries its data, and
the extractor turns the page into the two files `/squat` ships. To rebuild the squat
page and data (about a minute, plus the one-off STL fetch):

```bash
cd pipeline/squat-anatomy && pip install -r requirements.txt
```

```bash
scripts/fetch_stl.sh
```

```bash
python -m squat build && python -m squat verify dist/squat.html
```

**The rowing stroke** (`python -m row`, #759) writes its data files directly, with
no page and no extractor. Its stages each write one cache, committed under
`pipeline/row/` and pinned by sha256 (`python -m row list` shows every stage, what it
reads, what it needs fetched and how long it takes). The build packs those caches,
with the shipped squat, into a manifest and two bins through `core/datafile.py`.
It only copies, casts and does arithmetic, so it writes the same bytes on any CPU,
`row/golden.py` pins them, and it needs nothing fetched:

```bash
python -m row build && python -m row verify dist/row
```

Around the build, `python -m row evidence` prints the stroke's Gate 1 table, each
target's expected value and source against what the build gives, and
`python -m row references` writes [`docs/row/REFERENCES.md`](../row/REFERENCES.md).
`python -m row rowfixture` cuts the small fixture that
`web/src/anatomy/utils/__tests__/rowCutFixture.test.js` poses. Everywhere the
stroke is described it says what it is: a modelled pose: the coaching sequence
shaped from measured curves (Engstrom et al. 2023, 22 spm group mean, n = 11), with
elite ends (Rios 2024). Its force and its activation are modelled estimates, never
EMG.

A new movement takes the rowing stroke's route: its own stages (poses, frames,
curves and activation) writing committed caches, and a build step that writes its
data files with `core/datafile.py`. Two cautions:
- **Some squat data has no generator.** It comes from the v1 page, whose code was
  lost (see ARCHIVE.md). The rowing stroke builds on the squat's committed data (the
  shipped files and the `pipeline/v3/` caches) rather than regenerating it; a new
  movement that needs data of that kind does the same, or brings its own route to it:
  frames, curve definitions, static foot matrices.
- **Stages run in Python on your computer.** Claude chat can read and explain them; to
  run them you need Python locally or Claude Code.

## Licensing to keep in mind for new movements

- Anatomy meshes come from **BodyParts3D (CC BY-SA 2.1 JP)**. Derived geometry must
  carry the same licence and attribution (see `NOTICE.md`, `web/src/squat/assets/LICENSE.md`).
  The rowing build writes its own `LICENSE.md` beside its data files, so each
  movement's files carry their licence with them. BodyParts3D's licence page now says
  CC BY 4.0; the data here is kept under CC BY-SA 2.1 JP, and `NOTICE.md` records both
  statements.
- The OpenSim musculoskeletal models have their own terms (noted in `NOTICE.md`).
- Measured datasets have their own terms. Check before using any of their numbers in
  a shipped movement (see `docs/squat/LAB_DATA.md` for OpenCap). The rowing stroke's
  curves and timing come from the Engstrom et al. (2023) data, under the MIT licence;
  `NOTICE.md` gives its notice verbatim.

## Checklist when the data is regenerated

The two data files are pinned by sha256 **and** byte count in
`web/src/squat/constants/dataAsset.js`, so a re-run of the pipeline fails
`web/src/squat/__tests__/content.test.js` before anything can silently drift. Work
through these before updating those pins:

- **Re-derive `REGION_OF`** in `web/src/squat/constants/muscleRegions.js`. It is keyed
  by index into `meta.muscles`, so a reordered, added or removed muscle moves every
  assignment after it. Re-derive the named 118-row table in
  `web/src/squat/__tests__/muscleIndex.test.js` in the same change — the test asserting
  the two agree is what makes the index-keying safe.
- **Re-check the slugs are still unique.** `slugify` is a function, not a table, so a
  new muscle name could collide; `muscleIndex.test.js` asserts 118 distinct slugs.
  A renamed muscle also breaks any `#m=` link already shared, which the tool reports
  rather than hiding.
- **Re-check the band distribution.** `activation.test.js` pins how many muscles peak in
  each band; if the activation arrays change those counts change with them.
- **Re-run the posing fixture** (`web/src/anatomy/utils/__tests__/poseModel.test.js`
  pins `raw_sha256`) and `npm run build && npm run size` for the data budget.
- **The rowing data** is pinned in the pipeline, in `row/golden.py`: the manifest's
  bytes and sha256, and each bin's raw bytes and raw sha256. A build that moves any of
  them is re-pinned all together, from one build, and `python -m row rowfixture`
  re-cuts the web fixture from that build (`tests/row/test_row_rowfixture.py` compares
  the two).
