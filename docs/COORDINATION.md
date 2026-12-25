# Coordination

How Claude Code, Codex, Scott and the Grok bots stay out of each other's way. Read this
before starting work. The official decision log is the private ops repo's
`docs/ROADMAP.md`. `VISION.md` still wins where docs disagree;
see the VISION.md rule below.

Last updated: 20 December 2026, 11:53 Perth (UTC+8). Re-query GitHub
before treating the status section as live.

## Roadmap order (D31)

Scott confirmed this order on 25 November 2026 at 10:48 Perth:

- **Now:** the PM5 live session loop (live erg).
- Claude Code's [#755](https://github.com/skizzy1986/SplitIQ/issues/755) (pipeline
  R20, slice 2) merged on 25 November as `5def051`
  ([#803](https://github.com/skizzy1986/SplitIQ/pull/803)).
- [#756](https://github.com/skizzy1986/SplitIQ/issues/756) (build, route and
  bundle budgets, R15) merged on 25 November as `ef08928`
  ([#814](https://github.com/skizzy1986/SplitIQ/pull/814)), once the #776 Supabase
  cut ([#779](https://github.com/skizzy1986/SplitIQ/pull/779)) had landed. Scott
  lifted the hold.
- **D34** (Scott, 29 November): the hold on
  [#757](https://github.com/skizzy1986/SplitIQ/issues/757)–[#761](https://github.com/skizzy1986/SplitIQ/issues/761)
  is lifted. D31 had held them until the first gym-backed live slice was through.
  The slices go in order, each through its own gates. #757 (the anatomy
  runtime) merged on 29 November as `d0557b3`
  ([#854](https://github.com/skizzy1986/SplitIQ/pull/854)) and `719205b`
  ([#878](https://github.com/skizzy1986/SplitIQ/pull/878)).
- **D35** (Scott, 29 November): the Grok bots build
  [#758](https://github.com/skizzy1986/SplitIQ/issues/758), the movement-neutral
  tool shell. D33 had left that open until #757 settled the shared config
  shape. The terms are in "#758 lane call (D35)" below. Claude Code keeps #759,
  #760 and the rest of #761.
- **D36** (Scott, 29 November): the rowing tool
  ([#753](https://github.com/skizzy1986/SplitIQ/issues/753)) is finished before
  the squat H1 product work starts. D31 had held that work until the first
  gym-backed live slice was through. Held, not dropped.
- **D33** (Scott, 27 November, 14:12 Perth) handed two rowing pieces to the Grok
  bots, plus a third later:
  - [#827](https://github.com/skizzy1986/SplitIQ/issues/827): the SplitIQ mark
    as vector paths, and the rower's skin, clothing and erg scene tokens. This is
    the design part of #761. Merged on 28 November as `9cde25e`
    ([#832](https://github.com/skizzy1986/SplitIQ/pull/832)).
  - [#828](https://github.com/skizzy1986/SplitIQ/issues/828): visual baselines
    for `/squat` and `/row`. Merged on 28 November as `a4b61a6`
    ([#830](https://github.com/skizzy1986/SplitIQ/pull/830)).
  - Later, once the row page (#760) exists: its Spanish.
- `/row` is the second flagship movement after the live loop, per
  [#753](https://github.com/skizzy1986/SplitIQ/issues/753) (D30, which supersedes
  D2 and D5). Epics [#646](https://github.com/skizzy1986/SplitIQ/issues/646)
  (live erg and session pages) and
  [#719](https://github.com/skizzy1986/SplitIQ/issues/719) (multi-account
  production) are tracked on the ops roadmap; D31 does not rank #719 against the
  live loop.

## Who owns what

| Owner | Owns | Leaves alone |
|---|---|---|
| Claude Code | Pipeline slices [#755](https://github.com/skizzy1986/SplitIQ/issues/755)–[#761](https://github.com/skizzy1986/SplitIQ/issues/761), except #758 (the tool shell, D35) and #761's design part (#827); seat sensor [#731](https://github.com/skizzy1986/SplitIQ/issues/731)–[#738](https://github.com/skizzy1986/SplitIQ/issues/738). From D38: #747a, sending the interval workout to the PM5 over CSAFE ([#747](https://github.com/skizzy1986/SplitIQ/issues/747) as narrowed on 25 November). [#906](https://github.com/skizzy1986/SplitIQ/issues/906), the arm and shoulder muscle rig and trunk blend: `pipeline/squat-anatomy/row/`, `core/wrap.py`, `core/simm.py`, `NOTICE.md`, and the row fixture files under `web/src/anatomy/utils/__tests__/fixtures/cycle/`. One pipeline PR open at a time; #911, #932, #934 and #946 do not open a pipeline PR while one of #906's is open | Live erg except #747a, home, v10 design, and bundle headroom; the #758 tool shell while the bots build it; the four PM5-lane files named in the #747a lane call below until #747a's turn |
| Grok bots (Orchestrator files the PRs; Live Session, Sound, Data & Modelling, Release, Product) | Live erg except #747a (D38), home and v10 design, bundle headroom. Product owns input on `VISION.md`. From D33: [#827](https://github.com/skizzy1986/SplitIQ/issues/827) (the mark and the rower's scene tokens) and [#828](https://github.com/skizzy1986/SplitIQ/issues/828) (the tool visual baselines), both merged. From D35: [#758](https://github.com/skizzy1986/SplitIQ/issues/758) (the movement-neutral tool shell) | `pipeline/` (including the squat goldens and `pipeline/squat-anatomy/row/`), `hardware/seat-sensor/`; and the rowing slices' files: `web/src/anatomy/scene/`, `web/src/row/`, `web/src/movements/` and `web/scripts/movementAssets.mjs`, except what the #758 lane call below opens |
| SplitIQ bot team, led by the Orchestrator (decision 14, #819) | The #819 package: hidden CP, base block, CP tests and adaptive calibration, as scoped in the ops Gate 2 brief. Slices S0–S9, S4b, S6b, SL, A1, A3r and A6 | Slice S2b (the live-erg lane builds it), `ErgLiveView.jsx`, `pm5Bluetooth.js` and `usePM5.js`; the held slices A2, A3m, A4 and the rest of A5 until series capture |
| Codex | Isolated rowing previews for Scott to review (D40) | Production anatomy, the shared tool shell, the public row page and live-session integration |
| Scott only | Rowing coaching methodology, visual acceptance and product decisions (D40). Strava issues #632, #639, #644, #660–#666, #668, #669, #673 | — |

Do not rewrite Claude's issues. Do not start a second branch for work Claude already
owns. Do not read Strava data; query `public.sessions_no_strava`.

## Rowing preview and handoff (D40)

Scott agreed on 15 December 2026 that Codex can prototype rowing movement
in an isolated worktree. The aim is to make the legs, body and arms easy to
follow separately, then show how they overlap in a fluid stroke. The pick
drill builds from arms only to arms and body, half slide and full slide.

- **Codex** compares timing, phase transitions and drill playback with Scott.
  Keep experiments and generated motion data in the preview. Pass the
  examples and findings to the production owners for review.
- **Claude Code** owns biomechanics, anatomical validation, the rig and the
  public [row page (#760)](https://github.com/skizzy1986/SplitIQ/issues/760).
  Any motion proposed as a reference must meet the standard in `VISION.md`.
- **The Grok team** owns the live-session interface and integration of the
  [live figure and warm-up drills (#752)](https://github.com/skizzy1986/SplitIQ/issues/752).
  The figure follows the workout's target rate and never judges the athlete.
  The PM5 order and the #747a exception still apply.

Scott decides which demonstrations to adopt. Preview approval leaves the
production issues, review gates and merge approvals in place.

## #747a lane call (D38)

Recorded 2 December 2026, 22:13 Perth (UTC+8). Scott handed #747a from the
bots to Claude Code: sending the interval workout from the phone to the PM5
over CSAFE. That is [#747](https://github.com/skizzy1986/SplitIQ/issues/747)
as narrowed on 25 November, under
[#744](https://github.com/skizzy1986/SplitIQ/issues/744), with the 1 December
ruling on #744 (at most one target per interval).

- **Builder:** Claude Code, through the factory pipeline. Research and Spec
  first; nothing is built before Scott's Gate 2 yes. Each PR gets Gate 3 and
  his explicit yes before merge.
- **Hands off for now:** `web/src/services/pm5Bluetooth.js`,
  `web/src/hooks/usePM5.js`, `web/src/views/ErgLiveView.jsx` and
  `web/src/live-erg/LiveErgSession.jsx`.
  [#786](https://github.com/skizzy1986/SplitIQ/pull/786) and
  [#914](https://github.com/skizzy1986/SplitIQ/pull/914) have merged.
  [#730](https://github.com/skizzy1986/SplitIQ/pull/730) is still open on
  them but is last in the lane order below, so it holds no turn until then.
- **Lane turn:** #747a work outside those four files can go ahead after
  Gate 2. The wiring into them (S2, then S3) waits for its turn in the PM5
  lane order below.

## PM5 lane order

On 20 December Scott gave Codex the next PM5 turn for [#996](https://github.com/skizzy1986/SplitIQ/issues/996) only, ahead of #883.

On 20 December Scott assigned the [#747](https://github.com/skizzy1986/SplitIQ/issues/747)
interval send (S2) to Codex ahead of #883. This changes the order below
for S2 only. The piece chooser (S3) still needs its own PR.

Recorded 12 December 2026, 10:29 Perth (UTC+8), from Scott. It replaces the
order recorded on [#747](https://github.com/skizzy1986/SplitIQ/issues/747) on
2 December (#914 → #881 → #883 → S2 → S3 → #910 → #784). One PR at a time
takes the lane, in this order:

1. [#923](https://github.com/skizzy1986/SplitIQ/pull/923), for
   [#881](https://github.com/skizzy1986/SplitIQ/issues/881): phone-driven
   intervals in Just Row. Merged on 12 December as `3713ebf`; the lane
   passes to #882.
2. [#882](https://github.com/skizzy1986/SplitIQ/issues/882): switching screens
   orphans the PM5 connection.
3. [#958](https://github.com/skizzy1986/SplitIQ/issues/958): no Disconnect
   button when the live session is stuck.
4. [#883](https://github.com/skizzy1986/SplitIQ/issues/883): clear the phone's
   plan and follow the PM5's intervals.
5. #747a S2, then S3 (the piece chooser).
6. [#910](https://github.com/skizzy1986/SplitIQ/issues/910): an easy piece by
   metres or time with no target.
7. The v10 layout.
8. [#730](https://github.com/skizzy1986/SplitIQ/pull/730), for
   [#729](https://github.com/skizzy1986/SplitIQ/issues/729): stroke ratio and
   drive length. It rebases, re-measures and gets its real-erg check when its
   turn comes.

#730 may stay open as a draft until then. While it waits it blocks no edit to
`ErgLiveView.jsx` or the other lane files, and it does not count as the lane's
open PR.

## Orchestrator role on SplitIQ dev (D39)

Recorded 2 December 2026, Perth (UTC+8). Scott gave the Orchestrator bot access
to SplitIQ dev, "with a clearly delineated role". It was one of the four items
gating the first tester invites ([#788](https://github.com/skizzy1986/SplitIQ/issues/788)).
Once testers sign up, dev holds real people's rows, so the role is written down
before the first invite.

- **Who:** the Orchestrator only. The other bots get no database connection.
- **Where:** SplitIQ dev (`niytwgtsclzuhyggvbhd`) only, never production.
  - The Supabase connector is scoped to the project
    (`https://mcp.supabase.com/mcp?project_ref=niytwgtsclzuhyggvbhd&features=database,debugging,docs`).
  - Project scoping turns the account tools off, so production cannot be
    reached through it.
  - Scott sets this up on the bots' platform; Claude Code cannot see or change
    it.
- **Allowed without asking:**
  - catalogue queries (`pg_catalog`, `information_schema`), tables, migrations,
    the security and performance advisors, and logs;
  - count-only queries on tables other than `sessions`, `strava_*` and
    `backup_snapshots`. A result never holds a `user_id`, an email or a row value.
- **Allowed only with Scott's explicit yes, given each time:**
  - Applying a migration file that is merged on `main`. Send it byte for byte
    with `apply_migration`, named after the file stem.
  - Then do the read-back, and add an apply record to `docs/DEV_DATABASE.md`.
- **Never:**
  - read tester rows, or copy any of their contents into an issue, PR, prompt
    or log (this includes emails from `auth.users`);
  - read `sessions`, a `strava_*` table or `backup_snapshots` in any form;
  - insert, update or delete rows, including invite codes, sample data and
    anchors;
  - run DDL through `execute_sql`;
  - deploy edge functions, or change secrets or Auth settings;
  - ban, purge or delete a user (the #795 runbook is Scott's);
  - touch production.
- **How this is enforced:** the project scope is mechanical. Everything else is a
  rule. The connector runs as a privileged Postgres role, so row-level security
  does not limit it, and a read-only connector would still read every row.
- **Claude Code** keeps its own lane: it applies the migrations it builds, on
  Scott's yes, as before.

## #819 lane call (decision 14)

Recorded 27 November 2026, Perth (UTC+8). Scott gave his Gate 2 yes to all 14
decisions of the ops brief at 12:21 AM, and confirmed the builder at 1:12 AM.
The brief is `history/cp-onboarding-819/gate2-brief.md` in the private ops repo
([ops #12](https://github.com/skizzy1986/SplitIQ-ops/pull/12), merged). The
package is tracked on [#819](https://github.com/skizzy1986/SplitIQ/issues/819).

- **Builder:** the SplitIQ bot team, led by the Orchestrator, builds the #819
  package. Claude Code does not. Claude helped shape the spec only.
  Each slice is its own PR, with Gate 3 and Scott's explicit yes before merge.
- **Scoped exception, not a general change of lanes.** The exception covers the
  #819 package only:
  - `web/src/views/mobile/MobileToday.jsx` and `web/src/views/OverviewView.jsx`:
    targeted insertions only (an import plus one element) and the copy lines
    the brief lists. Check open home-lane PRs first.
  - Session-page components (#646 epic) get the S2 copy edits and slice SL's
    zone-logic changes: per-date zones in `web/src/views/SessionView.jsx`, the
    per-date CP and `date_iso` select in `web/src/hooks/useErgSessions.js`,
    and the value `web/src/components/session/ZoneBar.jsx` states. This is
    logic, not copy only.
  - **`ErgLiveView.jsx` is untouched by this package**, and so are
    `pm5Bluetooth.js` and `usePM5.js`. The live-erg lane owns slice S2b
    (`web/src/live-erg/*`). The legacy PM5 logger keeps its RPE default of 5
    until it is retired (decision 10(c), chosen by Scott).
  - No budget raise without Scott's OK in the PR body.
- **Migrations 026 to 031, and 033, are dev only.** Each needs Scott's explicit
  yes before it is applied, and 026, 031 and 033 (#795's `purge_account`) never
  go to production. A new per-user table (for example #650's
  `captured_series`) reaches the purge through a later migration that
  re-creates `purge_account`, numbered after 033, and raises the table count
  in `web/scripts/__tests__/purge-account.test.mjs` to match.
- **#646 owner:** the epic has no assignee, so the notice goes on #646 itself.

## #758 lane call (D35)

Recorded 29 November 2026, 17:56 Perth (UTC+8). D33 had kept
[#758](https://github.com/skizzy1986/SplitIQ/issues/758) with Claude Code until
#757 settled the config shape the squat and the row share. #757 merged on
29 November, and Scott then gave #758 to the bots.

- **Builder:** the Grok bot team builds #758: the movement-neutral tool shell
  (`web/src/tool/`) and the shared config shape. Claude Code does not. One
  extraction per PR, as the issue says, each with Gate 3 and Scott's explicit
  yes before merge.
- **Scoped exception, not a general change of lanes.** For #758 only, the bots
  may change the rowing slices' web files that the slice's Gate 2 spec names:
  files under `web/src/squat/`, `web/src/movements/`, `web/src/row/` and
  `web/src/anatomy/`, and `web/scripts/movementAssets.mjs` if the spec needs
  it. The spec names every file before any code is written.
- **Still closed:** `pipeline/` and `hardware/seat-sensor/` in full, and the
  squat's data files in `web/src/squat/assets/`. No budget raise without
  Scott's OK in the PR body.
- **The squat does not change.** The acceptance criteria on #758 hold after
  every extraction, and so do the two pins #757 added
  (`poseModel.characterisation.test.js` and
  `sceneGraph.characterisation.test.js`). A pin's fixture is not re-captured
  to make a refactor pass. The comments on #758 list what #757 left for this
  slice, and the one item that touches a pin.
- **Claude Code keeps** [#759](https://github.com/skizzy1986/SplitIQ/issues/759)
  (the row dataset), [#760](https://github.com/skizzy1986/SplitIQ/issues/760)
  (the row page) and the rest of
  [#761](https://github.com/skizzy1986/SplitIQ/issues/761). #759 needs nothing
  from #758. #760 depends on both, so it starts after both have merged.

## VISION.md

`VISION.md` underpins Claude Code's anatomy and movement model work, and
still wins where docs disagree. SplitIQ Product (the Grok product lead)
owns input on it: proposed changes go through Product and need Scott's
yes. Claude should flag any `VISION.md` assumptions it relies on, or
needs changed, as a comment on the relevant issue. Do not edit
`VISION.md` outside that path.

## Backends (D32)

Recorded 25 November 2026, 12:32 Perth, in the private ops `docs/ROADMAP.md`
([ops #10](https://github.com/skizzy1986/SplitIQ-ops/pull/10), merged).

- **Production** is Scott's private database. Licensing gates such as R2 do
  not restrict his own use of it.
- **SplitIQ dev** is the public-facing database for invited testers, previews
  and development.
- Testers never get a production account. Do not copy personal rows from
  production into dev (schema and the repo exercise catalogue only).
- Do not point `android-latest` or the production website at dev. Testers get
  a separate URL and a separate app.
- Closed testing is tracked by
  [#788](https://github.com/skizzy1986/SplitIQ/issues/788) and runs alongside
  [#747](https://github.com/skizzy1986/SplitIQ/issues/747).

A tester slice that edits `web/src/views/ErgLiveView.jsx` takes its turn in
the PM5 lane order above, like any other PR on the lane files.

## Handoff rules

- Rail: issue → branch `<type>/<issue>-<slug>` → PR
  `<type>(<scope>): <change> (#<issue>)` → CI → squash-merge only on Scott's
  explicit yes. Nobody merges without that yes.
- Bundle budgets are raised per PR, only with Scott's OK in the PR body (#504).
  Since #756, the movement, shared 3D and data-file budgets sit in
  `web/scripts/movementAssets.mjs`, each beside its dated comment. The
  dashboard's stay in `web/scripts/check-bundle-size.mjs`.
- One open PR at a time may touch the PM5 lane:
  `web/src/services/pm5Bluetooth.js`, `web/src/hooks/usePM5.js`,
  `web/src/views/ErgLiveView.jsx`. The turn order is "PM5 lane order" above;
  a draft parked further down that order (#730) does not hold the lane.
  One pipeline-core PR at a time. Do not wipe
  `pipeline/squat-anatomy/row/` (the #762 spike lives there).
- Locale files are regenerated, not merged by hand (`npm run i18n:review`).
- Before touching a shared file, check open PRs. Shared files include:
  - `web/src/RouteRoot.jsx`
  - `web/scripts/check-bundle-size.mjs`
  - `web/scripts/movementAssets.mjs`: the movement registry. It drives tool chunk
    naming, the Workbox ignores and caches, the movement budgets and the APK strip.
  - `web/vite.config.js`. Since #756 its `runtimeCaching` and `globIgnores` are
    built from the registry.
  - `web/vercel.json`. `vercelRewrites.test.js` holds its rewrites and headers
    equal to the registry.
  - `web/src/live-erg/liveErgFlag.js`
  - the PM5 BLE files above
  - `web/src/locales/**` and `docs/i18n/REVIEW-es-CO.md`
- Claude Code in CI (`.github/workflows/claude.yml`) runs only when an issue
  comment, a PR review, a PR review comment, or a new issue's title or body
  starts with the mention (an at-sign followed by `claude`). A mention anywhere
  else starts nothing (#912). A run can push and comment and is billed to the
  API key, so automated posts never start with the mention.

## How to flag a clash

Leave a comment on the relevant issue, or add a short note under Current status
in this file and open a PR. Do not silently edit `main`.

## Current status

As of 25 November 2026, 23:34 Perth (UTC+8), queried with `gh`. An item marked
"as of 11:09" was not re-checked.

- #996 and Story Player [#1001](https://github.com/skizzy1986/SplitIQ/pull/1001) may overlap in bundle limits. Whichever lands second must remeasure after rebasing.
- 29 November 2026, 17:56 Perth: #757 is merged
  ([#854](https://github.com/skizzy1986/SplitIQ/pull/854),
  [#878](https://github.com/skizzy1986/SplitIQ/pull/878)). Its Gate 2 and
  Gate 3 records are on the issue. The cycle manifest contract
  it sets for the row dataset is two comments on
  [#759](https://github.com/skizzy1986/SplitIQ/issues/759), and what it left
  for later slices is a comment on each of #758, #760 and #761. #758 is the
  bots' to build (D35); no spec, branch or PR exists for it yet.
- Draft [#848](https://github.com/skizzy1986/SplitIQ/pull/848) (seat-sensor
  firmware) edits this file and will need a rebase. It edits the Claude Code row
  of "Who owns what" and labels its decision D34. This file has used D34 for the
  rowing hold since [#852](https://github.com/skizzy1986/SplitIQ/pull/852), and
  D35 and D36 are now taken too. Whoever rebases #848 keeps both edits to the row
  and takes the number the ops log gives that decision.
- Gate 2 for the #819 package (hidden CP, base block, CP tests, adaptive
  calibration) cleared on 27 November 2026, Perth. The lane call is recorded in
  "#819 lane call (decision 14)" above. The first slices are this note and S0
  (Sentry redaction); neither has a migration.
- Main is `ef08928`, after [#814](https://github.com/skizzy1986/SplitIQ/pull/814)
  merged at 23:23 Perth. That was #756: one movement registry, `/row` as a
  `noindex` placeholder, and the squat byte-identical. The row's three data
  files are registered as pending until #760.
- Merged earlier on 25 November, all Perth times:
  - [#779](https://github.com/skizzy1986/SplitIQ/pull/779), the Supabase cut
    from #776, at 11:08;
  - [#777](https://github.com/skizzy1986/SplitIQ/pull/777), the build number on
    the splash, at 11:23;
  - [#775](https://github.com/skizzy1986/SplitIQ/pull/775), plan a workout before
    connecting the PM5, at 12:11;
  - [#803](https://github.com/skizzy1986/SplitIQ/pull/803), #755 pipeline core,
    at 13:25.
- As of 11:09: Testing APK 1.3.0+1254 includes the #740 pace flicker fix. Its gym
  check was still open then: row 2+ minutes and confirm pace, stroke rate and
  watts hold.
- 12 December 2026, 10:36 Perth, queried with `gh`:
  [#786](https://github.com/skizzy1986/SplitIQ/pull/786) (voice cues, #785)
  merged on 2 December at 22:35 Perth, and
  [#914](https://github.com/skizzy1986/SplitIQ/pull/914) (the simulated PM5,
  #909) at 23:50. [#923](https://github.com/skizzy1986/SplitIQ/pull/923)
  (#881) merged on 12 December at 10:36 Perth as `3713ebf`, so #882 is next
  in the PM5 lane order. When rebasing, regenerate `docs/i18n/REVIEW-es-CO.md` with `npm run i18n:review`;
  never merge it by hand.
- [#778](https://github.com/skizzy1986/SplitIQ/pull/778), the draft findings for
  #776, is still open, and so is #776 itself.
- [#730](https://github.com/skizzy1986/SplitIQ/pull/730) (stroke ratio and drive
  length, #729) is still a draft and is last in the PM5 lane order. It needs a
  rebase, a re-measure and a real-erg check when its turn comes. Until then it
  blocks nothing.
- Seat-sensor work is on draft [#738](https://github.com/skizzy1986/SplitIQ/pull/738)
  (`claude/project-thread-4vcvgb`).
- Do not merge [#703](https://github.com/skizzy1986/SplitIQ/pull/703),
  [#712](https://github.com/skizzy1986/SplitIQ/pull/712) or
  [#670](https://github.com/skizzy1986/SplitIQ/pull/670).
- Bundle figures: re-measure with `npm run build && npm run size` in CI's env (no
  `.env`, the placeholder `VITE_SENTRY_DSN`). #814's body holds the exact before
  and after against `5def051`. Do not quote figures here.
