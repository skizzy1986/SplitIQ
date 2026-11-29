# Movement config: the squat

`web/src/movements/squat/movement.js` exports `SQUAT_MOVEMENT`: the squat as one
object (roadmap R12, #440). It gathers what the page and the 3D scene need to know
about the lift. It holds **references** to the modules in `web/src/squat/constants/`
and copies nothing, so each value still has exactly one source. Those modules stay
where they are until R21 folds them in.

Rules the tests hold it to (`web/src/movements/squat/__tests__/movement.test.js`):

- Plain data only: objects, arrays and primitives. No functions, no React, no logic.
- It imports from `squat/constants/` and nowhere else.
- The top level and every wrapper object it builds are frozen.
- Only the squat tool reads it: `SquatApp.jsx`, and four modules that take it as a
  default argument so a test can hand them another movement (`useAnatomyViewState`,
  `PhasePills` in `TimeControls.jsx`, `PhasesPane` in `GuidePanes.jsx`, `peakBandOf`
  in `utils/activation.js`). The anatomy runtime (`web/src/anatomy/`) never imports
  it. A movement's data is handed in as an argument, which ESLint and
  `anatomy/__tests__/layering.test.js` both enforce.
- No shipped file outside `squat/constants/` and `movements/squat/` imports
  `phases.js`. The phases and the names of the rep's two halves reach the page
  through this config (R14, #442).

## Fields

| Field         | Shape                                                                                   | Source                                                            | Read by                                                                                                                                                              |
| ------------- | --------------------------------------------------------------------------------------- | ----------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`          | `'squat'`                                                                               | literal                                                           | (reserved for a second movement)                                                                                                                                     |
| `route`       | `{ path }`, `'/squat'`                                                                  | `constants/page.js` `ROUTE_PATH`                                  | test only. `RouteRoot` and `utils/movementRoute.js` keep their own literal so the dashboard's first paint never loads the tool's chunk. A test pins that both agree. |
| `page`        | `{ title, description }`                                                                | `constants/page.js`                                               | `SquatApp.jsx` (document title, meta description)                                                                                                                    |
| `dataAsset`   | `{ bin, manifest }`: file names, byte counts, sha256s                                   | `constants/dataAsset.js` `DATA_ASSET`                             | via its module today (`useAnatomyData`, the decode worker)                                                                                                           |
| `phases`      | the five phases: `index`, `id`, `name`, `heading`, `mode`, `goto`                       | `constants/phases.js` `PHASES`                                    | `useAnatomyViewState` (code count and names), `PhasePills`, `PhasesPane`, `SquatApp.jsx` (the phase strip)                                                           |
| `timeline`    | `{ directions }`: the rep's two halves, `['lowering', 'drive']`                         | `constants/phases.js` `DIRECTION_NAMES`                           | `useAnatomyViewState` (the half a frame is in, as the readout's word), `SquatApp.jsx` (which half a muscle peaks in)                                                 |
| `muscles`     | `{ regionNames, regionOf, synonyms }`                                                   | `constants/muscleRegions.js`, `constants/muscleSynonyms.js`       | via its modules today                                                                                                                                                |
| `activation`  | `{ bands, heatStops, topN }`                                                            | `constants/activationBands.js` `ACT_BANDS`, `HEAT_STOPS`, `TOP_N` | via its module today                                                                                                                                                 |
| `guide`       | `{ panes, phasesIntro, phaseGuide, metricsIntro, measuredPane }`                        | `constants/guide.js`                                              | via its module today                                                                                                                                                 |
| `formCheck`   | `{ label, items }`                                                                      | `constants/formCheck.js`                                          | via its module today                                                                                                                                                 |
| `metrics`     | the eighteen metric rows                                                                | `constants/metricsTable.js` `METRICS_TABLE`                       | via its module today                                                                                                                                                 |
| `method`      | the "Method and limits" pane                                                            | `constants/method.js` `METHOD`                                    | via its module today                                                                                                                                                 |
| `references`  | the fifteen cited sources                                                               | `constants/references.js` `REFERENCES`                            | via its module today                                                                                                                                                 |
| `velocity`    | `[m/s, %1RM]` pairs, fastest first                                                      | `constants/velocityTable.js` `MV_TABLE`                           | the importer (PR4), not yet built                                                                                                                                    |
| `attribution` | third-party credit lines and URLs                                                       | `constants/attribution.js` `ATTRIBUTION`                          | via its module today                                                                                                                                                 |
| `equipment`   | `{ bar }` (see below)                                                                   | `constants/barbell.js` `BARBELL`                                  | `SquatApp.jsx` → `useAnatomyScene` → `createAnatomyScene`                                                                                                            |
| `stage`       | `{ model, camera, light, groundSize }`: where the squat stands in the scene (see below) | `constants/stage.js` `SQUAT_STAGE`                                | `SquatApp.jsx` → `useAnatomyScene` → `createAnatomyScene`                                                                                                            |

"Via its module today" means the components still import the constant directly.
The config makes the whole movement visible in one place now, and the readers move
onto it field by field in later slices.

## `phases` and `timeline`

The runtime's rep timeline (`anatomy/utils/rep.js`) knows phase codes and which half
of the rep a frame is in, and no words for either. `repInfo` takes the number of
phases, and `directionAt` returns `0` before the turn (the first maximum of depth)
and `1` from it. The words come from here:

- `phases[code]` names a phase. `index` is the manifest's `rep.ph` code and equals
  the entry's position in the list.
- `timeline.directions[half]` names a half: `['lowering', 'drive']`, in the order of
  the two activation series each muscle carries (`act[0]`, `act[1]`).

`useAnatomyViewState` puts both on the view: `series` is the index and `direction` is
the word, so the readout still reads `3.68 s · Lockout · 0% depth · drive`. The
activation functions (`activationAt`, `activationOf`, `topActivated`) take a position
and a series index. A cyclic movement has one series and passes `0`, which is the
default.

The phase chips work out their grid from the number of phases. Up to three share one
row. From four they take two rows that always balance: the first half (rounded down)
on top and the rest below, over `top × bottom` columns. For the squat's five that is
six columns, the first two chips spanning three and the last three spanning two.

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

Where the squat stands in the 3D scene, by value. `createAnatomyScene({ stage })`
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
  `Object.is`. Removing the style's copies is #758's.
- **A stage missing a part**: the build throws
  `The stage block needs model, camera, light and groundSize.`
- The stage is read once, at build. A theme change re-applies the style's light
  colours and intensities only. Field of view, clip planes, the camera's distance
  and polar limits, tweening, light positions and shadow settings stay scene style
  for every movement.
- The three targets are the same point for the squat on purpose: they are
  independent for a rower.

## Out of scope

The config does not hold the share copy (`share.js`), the activation UI copy
(`ACT_NOTE`, `STALE_LINK` and the rest), or `contrastPairs.js`. Those are UI and
test data, not facts about the movement. Plate load is not data. Another implement
is a new builder in `anatomy/scene/equipment/` (the erg is #760). The mesh sets are
not config: they come from the data (`meta.sets`, or the default table in
`anatomy/utils/sets.js`), so the scene names no frame of the squat's (R13, #441).
