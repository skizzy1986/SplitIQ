# Third-party notices

The code in this repository is proprietary and covered by the root
[`LICENSE`](LICENSE), plus any written permissions recorded in
[`PERMISSIONS.md`](PERMISSIONS.md). The files below are not: they are third-party
material, or derived from it, and carry their own terms. Those terms apply whatever
`PERMISSIONS.md` allows.

## BodyParts3D — CC BY-SA 2.1 JP

- `web/src/squat/assets/squat-anatomy.bin`
- `web/src/squat/assets/squat-manifest.json`
- the rowing anatomy data, `row-manifest.json`, `anatomy-body.bin` and
  `row-motion.bin`, which `python -m row build` writes with a `LICENSE.md` beside
  them
- the rowing stage caches that data is built from, in
  `pipeline/squat-anatomy/pipeline/row/`: `pathmodel.json`, `stroke.npz`,
  `armik.npz`, `upper.npz`, `motion.npz` and `tables.json`

Anatomical geometry derived from **BodyParts3D**, © The Database Center for
Life Science (DBCLS), <https://lifesciencedb.jp/bp3d/>, licensed under
[CC BY-SA 2.1 Japan](https://creativecommons.org/licenses/by-sa/2.1/jp/deed.en).
The derived data in the two squat files is shared under the same licence; see
`web/src/squat/assets/LICENSE.md`. The squat tool credits BodyParts3D on every
screen that can show the anatomy. The rowing data and its caches are shared under
the same licence too; see `pipeline/squat-anatomy/pipeline/row/LICENSE.md`, the
same text the build writes beside the three rowing files.

The same applies to the pipeline that generates them, `pipeline/squat-anatomy/`.
Its geometry-bearing stage outputs (`pipeline/v3/base.html`, `*.npy`, `*.npz`, `*.pkl`),
and the rowing caches listed above, built on the squat data, are BodyParts3D-derived
and shared under CC BY-SA 2.1 JP. The source
BodyParts3D STLs aren't committed; `scripts/fetch_stl.sh` fetches them from the public
BodyParts3D repository. The pipeline's own code is covered by the root `LICENSE`,
except `core/wrap.py` and the spline in `core/simm.py` (see the next section).

BodyParts3D now carries two licence statements. The database's licence page has
said CC BY 4.0 since its update of 2025-02-27, while the OBJ files of the
BodyParts3D 4.0 archive that `python -m row fetch skin` downloads still open with
the grant "BodyParts3D, (c) The Database Center for Life Science licensed under CC
Attribution-Share Alike 2.1 Japan". The data here was derived under
CC BY-SA 2.1 JP and is kept under it; both statements are recorded in
`pipeline/squat-anatomy/row/inputs.py`.

## OpenSim musculoskeletal models and code

The squat model's leg-muscle paths follow these published models. No model
file (`.osim`) is redistributed here, and the squat data holds no geometry from
them; their paths were used, in the separate source project, to shape the muscle
curves inside the BodyParts3D-derived data above.

The rowing dataset's leg-muscle paths are generated in this repository. Their
via points are taken from the BodyParts3D-derived squat data. Their wrap
cylinders start from the cylinders of the LaiUhlrich2022 model (Rajagopal 2016,
Lai 2017, Uhlrich 2022), read from `stanfordnmbl/opencap-core` at a pinned
commit; the model file is not redistributed. What is committed from it, in
`pipeline/squat-anatomy/pipeline/row/pathmodel.json`, is 24 wrap cylinders: each
one's position, axis and radius after fitting to the squat data, and, carried
from the model unfitted, its name, the bone it sits on, its side, the part of the
path it applies to, its length (scaled to the bone) and a flag on the cylinders
of a muscle that the model wraps over two objects.

The wrapping routine in `pipeline/squat-anatomy/core/wrap.py` is a modified port
of OpenSim 4.6 (`WrapCylinder.cpp`, `GeometryPath.cpp`, `WrapMath.cpp`),
Copyright (c) 2005-2017 Stanford University and the Authors. That file is
licensed under the Apache License 2.0, not the root `LICENSE`: a copy of the
licence is in `pipeline/squat-anatomy/licenses/Apache-2.0.txt`, and OpenSim's own
`NOTICE` file is reproduced in `pipeline/squat-anatomy/licenses/OpenSim-NOTICE.txt`.
The function `spline()` in `pipeline/squat-anatomy/core/simm.py` is likewise a
modified port of OpenSim 4.6 (`SimmSpline.cpp`, `SimmMacros.h`), Copyright (c)
2005-2017 Stanford University and the Authors, and is licensed under the Apache
License 2.0 with the same two files; that file's header carries OpenSim's notice
and lists the changes. The rest of that file is this project's own code.
OpenSim asks its users to cite Delp SL, Anderson FC, Arnold AS, Loan P, Habib A,
John CT, Guendelman E, Thelen DG (2007), OpenSim: Open-source Software to Create
and Analyze Dynamic Simulations of Movement, *IEEE Transactions on Biomedical
Engineering*; and Seth A, Sherman M, Reinbolt JA, Delp SL (2011), OpenSim: a
musculoskeletal modeling and simulation framework for in silico investigations
and exchange, *Procedia IUTAM*.

| Model | Citation | Distributed by | Terms (verified 2026-11-04) |
|---|---|---|---|
| Full-body model | Rajagopal A, et al. (2016). Full-body musculoskeletal model for muscle-driven simulation of human gait. *IEEE Trans Biomed Eng*. | SimTK project `full_body` | "MIT Use Agreement" — <https://simtk.org/frs/?group_id=773> |
| Deep-flexion update | Lai AKM, Arnold AS, Wakeling JM (2017). Why are antagonist muscles co-activated in my simulation? *Ann Biomed Eng*. | SimTK project `model-high-flex` | "MIT Use Agreement" — <https://simtk.org/frs/?group_id=1302> |
| OpenCap model | Uhlrich SD, et al. (2022) model, as shipped with OpenCap | `stanfordnmbl/opencap-core` | Apache-2.0 — <https://github.com/stanfordnmbl/opencap-core> |

How the terms above were verified, and what was not:

- **SimTK "MIT Use Agreement" (Rajagopal 2016, Lai 2017).** The label was read on each
  project's SimTK download page (the `frs` links above), where SimTK shows the licence a
  download is offered under. The full text of the agreement itself — normally shown in a
  click-through at download time — was **not** read, so its exact conditions beyond
  that label are unconfirmed.
- **Uhlrich 2022 via `opencap-core`.** The Apache-2.0 entry is the licence of the
  `stanfordnmbl/opencap-core` repository. That this repository is the route by which the
  source project obtained the Uhlrich 2022 model is **unconfirmed** — the model is also
  distributed elsewhere, and the source project does not say which copy it used. If it
  came another way, that route's terms apply instead.
- **The rowing generator's copy of the model (2026-11-30).** Here the route is known:
  `python -m row fetch model` reads `opensimPipeline/Models/LaiUhlrich2022.osim` from
  `stanfordnmbl/opencap-core` at commit `e5d29f12e725a2e14e6e4e85617834685f738753` and
  checks its sha256 (`pipeline/squat-anatomy/row/inputs.py`). The file names its credits
  (Rajagopal 2016, Lai 2017, Uhlrich 2022) and states no licence of its own. The
  repository now also resolves as `opencap-org/opencap-core`.
- **The ported routine (2026-11-30).** The licence and notices of the ported routine
  were read first-hand in opensim-core at tag 4.6 (commit
  `52094cc61c3e795552c658e34a73d083f4662c6b`), `LICENSE.txt` and `NOTICE`.

The `opensim-org/opensim-models` repository, which the source project names as
its route to these models, states no licence of its own; the terms above are
those of each model's distributing project. Each asks that the model's paper be
cited, which the tool does in its Sources list.

## Rowing biomechanics data (Engstrom et al. 2023) — MIT

- `pipeline/squat-anatomy/pipeline/row/stroke.npz` and the caches built on it
  (`armik.npz`, `upper.npz`, `motion.npz`, `tables.json`)
- the rowing anatomy data built from them (see BodyParts3D above)

The rowing stroke's timing, the shape of its joint curves and the erg's ankle and
handle heights are read from the data of Engstrom, Anderson, Bez, Agresta & Telfer
(2023), *PLOS ONE* 18(5): e0285676,
[`Telfer/Rowing_Biomechanics`](https://github.com/Telfer/Rowing_Biomechanics) at
commit `9d3ff4717065a45fe54d09cc081dc762d9bd5a61`. The data itself isn't
committed: `python -m row fetch rowing` fetches it and checks every file's sha256
(`pipeline/squat-anatomy/row/inputs.py`). The stroke is not a recording but a
modelled pose: the coaching sequence shaped from measured curves (Engstrom et al.
2023, 22 spm group mean, n = 11), with elite ends (Rios 2024).

The dataset's licence, verbatim from its `LICENSE` at that commit:

```text
MIT License

Copyright (c) 2023 Telfer

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Published reference values

Numbers used as targets and reference ranges are facts reported in the cited
papers, listed with citations in `docs/squat/REFERENCES.md` and in the tool's
Sources pane, and, for the rowing stroke, in `docs/row/REFERENCES.md` (generated
by `python -m row references`).

## free-exercise-db — The Unlicense (public domain)

- `supabase/seed/free-exercise-db/exercises.json` (verbatim upstream file)
- `supabase/seed/exercises.sql` (generated from it by
  `web/scripts/generate-exercise-seed.mjs`)
- the 873 rows of the production `exercises` table, which those files reproduce

The exercise catalogue comes from **free-exercise-db**,
<https://github.com/yuhonas/free-exercise-db>, at commit
`5197c055b356498944328bd00178b64a5e9f422c` (2024-01-16), file
`dist/exercises.json` (git blob `99d414913b62e96263f31d1babe5bb50d13444f5`).
Upstream's README says it restructured the data from
[`wrkout/exercises.json`](https://github.com/wrkout/exercises.json).

Licensed under [The Unlicense](https://unlicense.org/), from the upstream
`LICENSE.md` at that commit; `wrkout/exercises.json` is also Unlicense (GitHub
licence API). It is a public-domain dedication and requires no attribution; it is
credited here as provenance.

The exercise images are **not** redistributed here: `web/src/StrengthLogger.jsx`
loads them from `cdn.jsdelivr.net/gh/yuhonas/free-exercise-db@main/exercises/`.

How this was verified, and what was not (2026-11-15):

- **Verified:** the committed JSON is byte-identical to the upstream file at the
  pinned commit (its git blob sha is checked by a test), and the 873 production
  rows match it: an md5 fingerprint over all 11 data columns, read from
  production, equals the one computed from the file
  (`149ed35cc65128b5ee354a997d7fdd79`).
- **Verified:** the repository-level licence, from `LICENSE.md` at the pinned
  commit.
- **Not established:** the provenance of the images and of the individual
  instruction texts beyond the repository's licence file.
