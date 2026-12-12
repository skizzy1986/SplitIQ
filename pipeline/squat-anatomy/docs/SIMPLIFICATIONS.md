# Where the models still simplify the anatomy

The movement models are a reference and are held to the body (`VISION.md`, "The anatomy engine is the spine"; `CLAUDE.md` rule 8). This file is the honest list of where they do not yet meet that standard. It is a list of debts, not of accepted choices.

- A PR that leaves something simplified adds a row here in the same PR.
- A PR that fixes a row removes it.
- "Effect" says whether the simplification can change a pose or a limit check. "Not measured" means nobody has run it; it does not mean "none".

## What has been audited

| Part of the models | Audited? |
|---|---|
| Rowing model: arm, forearm and hand | Yes, during #956 (December 2026). #956 completes this table for the arm and removes the rows it fixes. |
| Rowing model: legs, trunk, shoulder girdle, the machine | No. The rows below are only what turned up while working on the arm. |
| Squat model | No. |

An unaudited part is not a clean part. Auditing each is work still to be filed.

## The list

Paths are relative to `pipeline/squat-anatomy/`. The hand is built once in `squat/model/arm.py` (`load_arm`) and both movements use it through `core/arm.py`, so the hand rows apply to the squat's grip as well.

| # | What the body does | What the model does | Where | Effect | Handled in |
|---|---|---|---|---|---|
| 1 | The thumb moves at its base (the joint between the wrist and the thumb's first bone), which is how it wraps round a bar or a handle. | The thumb's first bone is fixed in the hand. The thumb moves at two hinges only. | `squat/model/arm.py`, the two `FJ` entries for parts 11, 28 and 29 | Under measurement in #956 | Scott has ruled the joint is to be added (2026-12-13) |
| 2 | The fingers spread and close at the knuckles as well as bending. | Each finger joint is a single bending hinge. Nothing spreads. | `squat/model/arm.py`, `CH` and `FJ` | Not measured | Not yet filed |
| 3 | Each finger joint bends about an axis set by the shape of the joint. | Each hinge's axis is the screw axis between the bone at rest and the same bone in the squat's closed grip. | `squat/model/arm.py`, `jax` | Under measurement in #956 | #956 reports; a fix is not yet filed |
| 4 | Every finger and thumb joint has a range. | The rowing arm's solve applies no limit to any finger or thumb joint. | `row/model/armrow.py` | Under measurement in #956 | #956 |
| 5 | A rower's grip changes shape through the stroke. | The fingers and thumb are frozen in the grip taken at the catch. | `row/model/armrow.py` | Under measurement in #956 | #956 |
| 6 | The wrist bends and tilts through the stroke; rowers have been measured doing so. | The wrist is held flat by a coaching rule. | `row/model/armrow.py` | Under measurement in #956 | #956 |
| 7 | The shoulder and the elbow have measured ranges of movement. | The rowing arm's limits on shoulder elevation, plane of elevation and elbow bend (`LIMITS`) are estimates; the code says no source gives them. | `row/model/armrow.py` | Under measurement in #956 | #956 |
| 8 | The elbow bends about an axis set by the end of the upper-arm bone, and the forearm sits on that axis. | The elbow's axis is the screw axis between the upper-arm and forearm bones of the squat's posed arm. | `squat/model/arm.py`, `ELB` | Under measurement in #956 | #956 |
| 9 | The shoulder blade moves on the rib cage, driven by its muscles. | The rowing model moves it along a modelled schedule between two set angles. It is not solved. | `row/model/stroke.py`, `GIRDLE_CATCH` and `GIRDLE_FINISH` | Not measured | Not yet filed |
| 10 | The handle travels at a height set by the machine and the rower. | The handle's height is inferred from the rowing data, and is labelled as inferred. | `row/model/erg.py`, `handle_y` | Not measured | Not yet filed |
