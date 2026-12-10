# Movement config

Every movement tool is driven by one config: plain frozen data in
`web/src/movements/<id>/movement.js`, assembled from the modules in
`web/src/<id>/constants/` and handed to the page and the 3D scene as an argument
(roadmap R12, #440; the shared shape is #758). Today there is one,
`SQUAT_MOVEMENT`. The row's (`movements/row/movement.js`) arrives with #760 and is
held to the same shape. A config holds **references** to its constants modules and
copies nothing, so each value has exactly one source.

Rules every config is held to (`web/src/movements/__tests__/movementShape.test.js`):

- It has every required key below, and no key that is neither required nor listed
  as optional.
- Plain data only: objects, arrays and primitives. No functions, no React, no logic.
- `movements/<id>/movement.js` imports from `<id>/constants/` and nowhere else.
- It is frozen at the top level and in every wrapper the config builds. A value
  re-exported from a constants module by identity is that module's, and its inner
  objects are not frozen (freezing them would cost shipped bytes).
- Every key is named in this document.
- Every reference has an `id`, and every citation resolves to one: each `sources`
  list and each `reference` string, wherever it sits (form-check items, metrics,
  the ranges in `references`, `equipment` dimensions).
- `timeline`, `layers`, `data`, `stage`, `body` and `brand` have the shapes below.
- `route.path` is the path `utils/movementRoute.js` maps to its `id`.
- Only the movement's own tool imports its config: for the squat, `SquatApp.jsx`.
  Since 5e it passes the config and the seams bound to `squat/` (the manifest
  URL, the capabilities, the worker, the summary, the timeline and the hash
  grammar) to `tool/ToolApp.jsx`, the page root every movement shares, in the
  movement-neutral shell in `web/src/tool/`. ToolApp hands the config, or the
  fields a function needs, on: each component in `tool/components/` takes it as
  its `movement` prop (5d), `useAnatomyViewState` as an argument, and
  `peakBandOf` the directions and bands. Neither the shell nor the anatomy runtime
  (`web/src/anatomy/`) imports it. A movement's data is handed in as an argument,
  which ESLint and `anatomy/__tests__/layering.test.js` both enforce.
- No shipped file outside `squat/constants/` and `movements/squat/` imports
  `phases.js`. The phases and the names of the rep's two halves reach the page
  through the config (R14, #442).

Its prose is held to the honesty rules by
`web/src/movements/__tests__/proseScan.test.js` (R16, #444): no EMG in a muscle
role, no "measured activation", no year in the activation copy, every region
named and none called "Other", the share copy never measured or recorded, and the
`referencesDoc` file present. Since 5d every rule has its subject in the squat's
config (the activation copy arrived then), so the scan's pending list is empty. A
rule listed there fails once its subject arrives, so the entry has to go. The squat's fixture-shaped checks (exact counts,
pinned strings, the numbers matched against its references doc) stay in
`web/src/squat/__tests__/content.test.js`.

The squat's own checks (each value is the constant itself, the stage equals the
scene style's numbers) are in `web/src/movements/squat/__tests__/movement.test.js`.

## Fields (the squat's values)

Required: `id`, `route`, `page`, `data`, `phases`, `timeline`, `muscles`,
`activation`, `guide`, `formCheck`, `metrics`, `method`, `references`,
`attribution`, `equipment`, `stage`, `layers`, `body`, `brand`, `referencesDoc`,
`share`. Optional: `velocity`, `copy`. `share` is the share strings by role
(`squat/constants/share.js`, `SQUAT_SHARE`, 5c). `copy` is the page's own words
by role (`squat/constants/copy.js`, `SQUAT_COPY`): 5c moved `staleLink`, 5d
the strings of the components in `tool/components/`, and 5e the page root's own
words (once `SquatApp.jsx`'s, now `ToolApp.jsx`'s) and `LoadStatus`'s ready
line: 105 keys, each pinned to a literal by `squat/__tests__/copy.test.js`.

| Field           | Shape                                                                                                                               | Source                                                                                                                | Read by                                                                                                                                                              |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`            | `'squat'`                                                                                                                           | literal                                                                                                               | `ToolApp.jsx` (the hero's test id, `squat-hero`)                                                                                                                     |
| `route`         | `{ path }`, `'/squat'`                                                                                                              | `constants/page.js` `ROUTE_PATH`                                                                                      | test only. `RouteRoot` and `utils/movementRoute.js` keep their own literal so the dashboard's first paint never loads the tool's chunk. A test pins that both agree. |
| `page`          | `{ title, description, heading }`                                                                                                   | `constants/page.js`                                                                                                   | `ToolApp.jsx` (document title, meta description), `ToolHeader` (the page's `h1`)                                                                                     |
| `data`          | `{ bin, manifest }`: file names, byte counts, sha256s (see below)                                                                   | `constants/dataAsset.js` `DATA_ASSET`                                                                                 | `ToolApp.jsx` → `useAnatomyData`. The decode worker still imports its module                                                                                         |
| `phases`        | the five phases: `index`, `id`, `name`, `heading`, `mode`, `goto`                                                                   | `constants/phases.js` `PHASES`                                                                                        | `useAnatomyViewState` (code count and names), `PhasePills`, `PhasesPane`, `ToolApp.jsx` (the phase strip)                                                            |
| `timeline`      | `{ kind: 'rep', directions }`: the rep's two halves, `['lowering', 'drive']`                                                        | literal; `constants/phases.js` `DIRECTION_NAMES`                                                                      | `useAnatomyViewState` (the half a frame is in, as the readout's word), `ToolApp.jsx` (which half a muscle peaks in)                                                  |
| `muscles`       | `{ regionNames, regionOf, synonyms }`                                                                                               | `constants/muscleRegions.js`, `constants/muscleSynonyms.js`                                                           | `ToolApp.jsx` → `buildMuscleIndex`, `topActivated`, `regionMuscles`; `StrainPanel` (`regionNames`)                                                                   |
| `activation`    | `{ bands, heatStops, topN, note, basis, none, legend }`                                                                             | `constants/activationBands.js` `ACT_BANDS`, `HEAT_STOPS`, `TOP_N`, `ACT_NOTE`, `ACT_BASIS`, `ACT_NONE`, `HEAT_LEGEND` | `ToolApp.jsx` → `topActivated`, `bandOf`, `peakBandOf`; `MuscleCard`, `StrainPanel`, `HeatmapLegend` (the words, 5d). `heatStops`: nothing yet                       |
| `guide`         | `{ panes, phasesIntro, phaseGuide, metricsIntro, measuredPane }`                                                                    | `constants/guide.js`                                                                                                  | `GuideDialog`, `GuidePanes`                                                                                                                                          |
| `formCheck`     | `{ label, items }`                                                                                                                  | `constants/formCheck.js`                                                                                              | `FormCheck`                                                                                                                                                          |
| `metrics`       | the eighteen metric rows                                                                                                            | `constants/metricsTable.js` `METRICS_TABLE`                                                                           | `GuidePanes` (`MetricsPane`)                                                                                                                                         |
| `method`        | the "Method and limits" pane                                                                                                        | `constants/method.js` `METHOD`                                                                                        | `GuidePanes` (`MethodPane`)                                                                                                                                          |
| `references`    | the fifteen cited sources                                                                                                           | `constants/references.js` `REFERENCES`                                                                                | `GuidePanes` (`SourcesPane`)                                                                                                                                         |
| `velocity`      | `[m/s, %1RM]` pairs, fastest first                                                                                                  | `constants/velocityTable.js` `MV_TABLE`                                                                               | the importer (PR4), not yet built                                                                                                                                    |
| `attribution`   | third-party credit lines and URLs                                                                                                   | `constants/attribution.js` `ATTRIBUTION`                                                                              | `AttributionFooter`                                                                                                                                                  |
| `equipment`     | `{ bar }` (see below)                                                                                                               | `constants/barbell.js` `BARBELL`                                                                                      | `ToolApp.jsx` → `useAnatomyScene` → `createAnatomyScene`                                                                                                             |
| `stage`         | `{ model, camera, light, groundSize }`: where the squat stands in the scene (see below)                                             | `constants/stage.js` `SQUAT_STAGE`                                                                                    | `ToolApp.jsx` → `useAnatomyScene` → `createAnatomyScene`                                                                                                             |
| `layers`        | `{ available, defaults, hashKey }` (see below)                                                                                      | `constants/layers.js` `SQUAT_LAYERS`                                                                                  | `useAnatomyViewState` (each layer's starting state), `ViewOptions` (the switches, 5d), `ToolApp.jsx` (`available`: the layers a link can hide)                       |
| `body`          | `null`                                                                                                                              | literal                                                                                                               | nothing: the squat page shows no body figures                                                                                                                        |
| `brand`         | `null`                                                                                                                              | literal                                                                                                               | nothing: the squat carries no brand                                                                                                                                  |
| `referencesDoc` | `'docs/squat/REFERENCES.md'`                                                                                                        | literal                                                                                                               | test only (`proseScan.test.js`)                                                                                                                                      |
| `share`         | the share strings by role: title, button and field labels, the waiting, copied, blocked and unavailable messages, close, `copiedMs` | `constants/share.js` `SQUAT_SHARE`                                                                                    | `ShareLink`                                                                                                                                                          |
| `copy`          | the shell's words by role (see above)                                                                                               | `constants/copy.js` `SQUAT_COPY`                                                                                      | `ToolApp.jsx` (`staleLink` and its own words, 5e), the components in `tool/components/` (5d)                                                                         |

Since 5d no shell component imports a squat constant: each reads its field from
the config it is handed. The decode worker is the one reader left on its module
(`data`).

## `phases` and `timeline`

The runtime's rep timeline (`anatomy/utils/rep.js`) knows phase codes and which half
of the rep a frame is in, and no words for either. `repInfo` takes the number of
phases, and `directionAt` returns `0` before the turn (the first maximum of depth)
and `1` from it. The words come from here:

- `phases[code]` names a phase. `index` is the manifest's `rep.ph` code and equals
  the entry's position in the list.
- `timeline.kind` is `'rep'` (a rep that plays once: the squat) or `'cycle'` (a
  cycle that loops: the row, #760). A cycle names its `phases` by events, with
  `from` and `to`, and its stroke rates as `rates { min, default, max, step }`.
  It has at least one phase, each phase's `to` is the next phase's `from` (the
  last closing on the first, as `anatomy/utils/cycle.js` requires), and
  `rates.default` sits on the `step` grid counted from `min`.
- `timeline.directions[half]` names a half of a rep: `['lowering', 'drive']`, in the
  order of the two activation series each muscle carries (`act[0]`, `act[1]`).

`useAnatomyViewState` puts both on the view: `series` is the index and `direction` is
the word, so the readout still reads `3.68 s · Lockout · 0% depth · drive`. The
activation functions (`activationAt`, `activationOf`, `topActivated`) take a position
and a series index. A cyclic movement has one series and passes `0`, which is the
default.

The phase chips work out their grid from the number of phases. Up to three share one
row. From four they take two rows that always balance: the first half (rounded down)
on top and the rest below, over `top × bottom` columns. For the squat's five that is
six columns, the first two chips spanning three and the last three spanning two.

## `data`

The movement's data files: `manifest` is `{ file, bytes, sha256 }`, plus exactly
one of `bin` (one file, `{ file, bytes, sha256, rawBytes }`: the squat) or `bins`
(several, keyed by bin id: the row's `{ body, motion }`, #760). The byte count is
the download's progress denominator; the sha256s pin the committed files.

## `layers`

| Key         | Meaning                                                                                              | Squat value                         |
| ----------- | ---------------------------------------------------------------------------------------------------- | ----------------------------------- |
| `available` | The movement's layers, in order, from `muscles`, `skeleton`, `skin` and `clothes`                    | `['muscles', 'skeleton']`           |
| `defaults`  | Each available layer's starting state, keyed exactly by `available`                                  | `{ muscles: true, skeleton: true }` |
| `hashKey`   | How a share link records them: `'hide'` lists the layers that are off, `'show'` the ones that are on | `'hide'`                            |

Today the view-state hook (`useAnatomyViewState`) and, since 5b, the share link
(`squatHash.js`, whose `LAYER_IDS` is `SQUAT_LAYERS.available`) read `layers`.
Since 5d the page's switches (`tool/components/ViewOptions.jsx`) read
`layers.available` too and keep no list of their own; `movement.test.js` holds the
config and the share link equal, and `controls.test.jsx` renders the switches from
another movement's config to show they follow it.

A link's hidden layers are turned off from their defaults. The scene's own
`setLayers` defaults are unchanged; the page always passes every layer it shows.

## `body` and `brand`

`body` is `null` or `{ stature, mass, segmentTable }`: the modelled figure's
dimensions, for a page that shows them. `brand` is `null` or
`{ mark, tokens, placement }`: the SplitIQ mark on the figure's clothing (#761).
The squat has neither.

## `equipment.bar`

What the scene builds the barbell from. All lengths are in metres.

| Key                            | Meaning                                                       |
| ------------------------------ | ------------------------------------------------------------- |
| `frame`                        | The pose frame the bar rides on (`'thorax'`)                  |
| `radius`                       | Shaft radius, used only when the manifest has no `meta.bar.r` |
| `length`                       | Shaft length, end to end                                      |
| `plateRadius`, `plateWidth`    | One plate's radius and thickness                              |
| `plateOffset`                  | Distance from the bar's centre to each plate                  |
| `sleeveRadius`, `sleeveLength` | Each sleeve's radius and length, flush with the shaft's end   |
| `segments`                     | Facets around every cylinder                                  |
| `metalness`, `roughness`       | The bar material                                              |

The manifest still owns two values, because the extraction measured them:
`meta.bar.c` is the bar's offset in the frame's rest space, and `meta.bar.r` is the
shaft radius (it wins over `radius`). The bar's colour is the `anatomyBar` palette
token, so it follows the theme.

`createAnatomyScene({ equipment })` takes `{ [kind]: spec } | null` and builds each
kind, in key order, with the builder registered for it in
`anatomy/scene/equipment/index.js`. The squat's is `{ bar }`, built by
`equipment/barbell.js`:

- **No bar** (`null`, `{}`, or `bar: null`): the scene builds no cylinders and no bar
  material. The empty equipment group is still added, so the scene graph keeps its
  order.
- **A bar, but the manifest has no `meta.bar`**: the build throws
  `equipment.bar needs manifest meta.bar`. The scene tears down what it had built,
  and `useAnatomyScene` reports `errorKind: 'build'`.
- **A kind with no builder**: the build throws `Unknown equipment "<kind>".`, the same
  way.

## `stage`

Where the movement stands in the 3D scene, by value. Every movement has one, and
`movementShape.test.js` checks its key set exactly: the four parts below, the keys
inside each, and `shadowCamera`'s six, with every number finite and every vector
three numbers long. The scene itself checks only that the four parts are there, so
a stage with a key missing inside one would draw a blank canvas with no error. `createAnatomyScene({ stage })`
takes the whole block or `null`:

| Key                                                                                       | Squat value                                                                             | The style's key it stands in for |
| ----------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- | -------------------------------- |
| `model.centre`, `model.radius`, `model.boundsRadius`                                      | `[0, 0.8, 0]`, `1.0`, `2.5`                                                             | `style.model`                    |
| `camera.target`, `camera.defaultAzimuth`, `camera.defaultPolar`, `camera.defaultDistance` | `[0, 0.8, 0]`, `Math.PI / 2 - 0.65`, `1.32`, `3.6`                                      | the same keys of `style.camera`  |
| `light.target`, `light.shadowCamera`                                                      | `[0, 0.8, 0]`, `{ left: -1.4, right: 1.4, top: 2.2, bottom: -0.5, near: 0.5, far: 10 }` | `style.lights.key`               |
| `groundSize`                                                                              | `8`                                                                                     | `style.groundSize`               |

- **No stage** (`null`): the scene reads the same numbers from
  `anatomy/constants/sceneStyle.js`, as it always has. They stay there as the
  default, because the share link's camera limits and two scene tests read them;
  `movement.test.js` checks every number in `SQUAT_STAGE` equals the style's with
  `Object.is`. They stay while the scene-graph pin's no-stage test needs them
  (#758, Gate 2).
- **A stage missing a part**: the build throws
  `The stage block needs model, camera, light and groundSize.`
- The stage is read once, at build. A theme change re-applies the style's light
  colours and intensities only. Field of view, clip planes, the camera's distance
  and polar limits, tweening, light positions and shadow settings stay scene style
  for every movement.
- The three targets are the same point for the squat on purpose: they are
  independent for a rower.

## Out of scope

The page root's own inline strings (once `SquatApp.jsx`'s, now
`tool/ToolApp.jsx`'s) moved into `copy` in 5e. The activation UI copy
(`ACT_NOTE` and the rest) arrived in 5d through `activation`, and the shell
components' strings through `copy`, so the prose scan covers them. The share copy (`share`) and `copy.staleLink` arrived in
5c.
`contrastPairs.js` stays out: it is test data, not a fact about the movement. Plate load is not data. Another implement
is a new builder in `anatomy/scene/equipment/` (the erg is #760). The mesh sets are
not config: they come from the data (`meta.sets`, or the default table in
`anatomy/utils/sets.js`), so the scene names no frame of the squat's (R13, #441).
