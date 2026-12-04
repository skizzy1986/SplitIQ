# SplitIQ dev database

The public-facing database for invited testers, pull-request previews and
development (D32, [#716](https://github.com/skizzy1986/SplitIQ/issues/716)).
Production is Scott's private database and is never a tester backend.

| | Project | Region |
|---|---|---|
| Dev | `niytwgtsclzuhyggvbhd` | Sydney (ap-southeast-2) |
| Production | `swdrueaserjzhuxnzmeu` | Tokyo |

No key, token or password belongs in this file. The dev project URL is public.

## What dev holds

At the build (below): production's structure and the public exercise
catalogue only. No sessions, vitals, health records, anchors, coach log, Strava
data, backups, templates, strength logs, accounts or secrets. Since then, dev
also has the tester-launch migrations 022 to 031 and the `invite-signup`
function (see [Changes since the build](#changes-since-the-build)), so it can
now hold invite codes, tester accounts, and the rows testers create, including
labelled sample data. Personal rows are never copied from production, and tester
rows are never copied back to it.

## How it was built (25 November 2026)

The repo migrations cannot rebuild the database from zero (see the note on `000`
in `supabase/migrations/manifest.json`), so dev was not built by replaying them.
The structure was read from production's catalog and applied to dev in one
transaction. Production was only read through catalog queries: no table rows.

1. **`014_revoke_default_function_execute`**, applied to dev first (the one
   numbered migration on dev).
2. **`baseline_schema_from_prod_catalog`**, applied as one transaction (counts
   are as built; see the log below for today's):
   extensions `pg_cron`, `http` and `pg_net` (no cron jobs); 18 functions; 21
   tables; constraints; 18 indexes; 8 views (with `security_invoker` kept); 5
   triggers; row-level security on all 21 tables; 22 policies; grants matching
   production's; comments. Structure only, no `INSERT` of data.
3. **Exercise seed**, `supabase/seed/exercises.sql`: 873 rows, run as a plain
   statement. `on conflict (id) do nothing` makes a re-run a no-op.
4. **`revoke_rls_auto_enable_execute`**: the platform's `rls_auto_enable()`
   helper is not callable by `anon`, `authenticated` or `PUBLIC`.

The baseline is not a numbered file in `supabase/migrations/`, and dev's
migration list is not the same as production's. Compare structure, not
migration names.

### Checks run afterwards

- **Fidelity.** One md5 per object (columns, constraints, indexes, policies,
  functions with bodies, grants on functions and relations, views, triggers,
  comments, extensions, event triggers) was computed on both projects and
  diffed. Dev has 631 items and production 628. Every shared item is identical.
  The only differences are allowed: dev has the platform's `ensure_rls` event
  trigger and its `rls_auto_enable()` helper (production has neither), and two
  extension patch versions differ (`pg_net` and `supabase_vault`).
- **Emptiness (counts on dev only, at build time).** Every public table had 0
  rows except
  `exercises` (873). `auth.users`, `auth.identities`, `auth.sessions`,
  `storage.buckets`, `storage.objects`, `vault.secrets` and `cron.job` were 0.
  That no longer holds once testers sign up; it hasn't been re-counted.
- **Exercise fingerprint.** The query below returns
  `149ed35cc65128b5ee354a997d7fdd79` on dev, the same value the seed generator
  pins and production returns.
- **Advisors.** No security errors. The remaining findings mirror production's
  design (policy-less server-only tables, a mutable search path on
  `fn_touch_updated_at`, `pg_net` in `public`, per-row `auth.uid()` in policies,
  one duplicate `vitals` index, unindexed foreign keys). They are left as they
  are so dev stays a faithful copy; any fix is a migration that goes to dev
  first, then production.

```sql
select md5(string_agg(concat_ws('|', id, name, force, level, mechanic,
  equipment, array_to_string(primary_muscles, ','),
  array_to_string(secondary_muscles, ','), array_to_string(instructions, '§'),
  category, array_to_string(images, ',')), E'\n' order by id collate "C"))
from public.exercises;
```

## Changes since the build

Every migration or function applied to dev after the build, newest last. Add a
line for each new one: what, when (Perth time), who approved it, and the PR.

| What | When (AWST) | Approved | PR |
|---|---|---|---|
| Migration `022_sessions_unique_per_user` (per-owner session key) | 25 Nov 2026, about 6:30 PM | Scott, 6:28 PM | #807 |
| Migration `023_invite_codes` (invite tables and claim/release functions) | 25 Nov 2026, about 6:30 PM | Scott, 6:28 PM | #808 |
| Migration `024_sample_data` (sample-data ledger and load/clear functions) | 25 Nov 2026, about 6:30 PM | Scott, 6:28 PM | #812 |
| Edge function `invite-signup` v1, `verify_jwt` off, built from #812's branch | 25 Nov 2026, about 6:30 PM | Scott, 6:28 PM | #812 (code in #808) |
| Migration `025_set_my_rowing_cp` (`set_my_rowing_cp` for testers) | 26 Nov 2026, 11:49 AM | Scott, 11:48 AM | #817 |
| Migration `026_sample_data_no_cp_anchor` (`sample_data_load` no longer inserts the 200 W `rowing_cp` placeholder) | 27 Nov 2026, 8:40 AM | Scott, 8:38 AM | #825 |
| Migration `027_user_training_settings` (`user_training_settings`, `log_my_resting_hr`, `rate_my_session`, depth backfill) | 27 Nov 2026, 2:01 PM | Scott, 2:00 PM (a first attempt at about 11:03 AM, on his 11:01 AM yes, rolled back on a self-test bug) | #826 |
| Migration `028_anchor_provenance` (`save_my_cp`, `save_my_hr_anchor`, provenance columns and a lock on `anchors`) | 28 Nov 2026, 9:02 AM | Scott, 9:00 AM | #840 |
| Migration `031_drop_set_my_rowing_cp` (drops leftover `set_my_rowing_cp`; 028's writers stay) | 29 Nov 2026, 2:41 AM | Scott, 2:38 AM | #849 |
| Auth setting: minimum password length 8 (dashboard, Email provider; required characters unchanged), matching `invite-signup` and the app (#925, D6 as changed by Scott) | 4 Dec 2026, by 7:14 AM (set by Scott) | Scott, 4 Dec 2026 | #938 |
| Edge function `invite-signup` v2 (leaked-password check, 8-character minimum; platform version 5), `verify_jwt` off, from `main` at `d45ccd8` | 4 Dec 2026, 8:54 AM | Scott, 4 Dec 2026 | #938 |
| Migration `033_purge_account` (`purge_account`, service_role only, for removing a tester) | 4 Dec 2026, 9:32 AM | Scott, 4 Dec 2026 | #937 |
| Migration `034_strength_sync_owner_scope` (owner check in the strength session sync; same-owner workout → session and set → workout keys) | 4 Dec 2026, 10:24 AM | Scott, 4 Dec 2026 | #943 |

Each migration ran its own self-test on apply. `INVITE_SIGNUP_ENABLED` is set
to `true` on dev, so `invite-signup` takes sign-ups. Before it was set, the
function answered `disabled`. These are on dev
only; production has none of them (023, 024, 025, 026, 031 and `invite-signup` never go there,
D32; 027 and 028 are dev only so far and go to production only on Scott's separate yes, after 022).

### Apply record: 026 (27 Nov 2026, 8:40 AM AWST)

Applied to dev only (`niytwgtsclzuhyggvbhd`), never production, with the Supabase
connector's `apply_migration` (name `026_sample_data_no_cp_anchor`, version
`20261127004011`), sending `026_sample_data_no_cp_anchor.sql` from #825's head
`9b9f783` byte for byte (20,704 bytes). Scott's yes: 8:38 AM AWST, 27 Nov 2026.
Existing sample CP anchors on dev were left in place. No rows were read from
`sessions`, `strava_*` or `backup_snapshots`, and no rows were deleted.

Read-back, catalogue only:

| Check | Before | After |
|---|---|---|
| `sample_data_load(uuid,date,boolean)` mentions `rowing_cp` or inserts into `public.anchors` | yes | **no** (also no `v_aid`) |
| Still has `c_cp := 200` (scale for sample session watts) | yes | yes |
| `prosecdef`, `proconfig` | true, `search_path=""` | true, `search_path=""` (unchanged, H 41 amendment) |
| ACL | `postgres`, `service_role` execute | `postgres`, `service_role` execute |
| `anon`, `authenticated` can execute the loader and `sample_data_clear` | no | no |
| `authenticated` can execute `load_my_sample_data` and `clear_my_sample_data`; `anon` cannot | yes, no | yes, no |
| `sample_data_clear`, `load_my_sample_data`, `clear_my_sample_data` definition md5 | `cdf05bea…`, `7a0cda55…`, `bb79c66e…` | identical |
| Loader definition md5 | `2930f6c4…` | `0101f2d9…` |
| Function comment | 024's | 026's ("Does not insert a rowing_cp anchor") |
| Migration listed | no | `026_sample_data_no_cp_anchor`, `20261127004011` |
| SF026 self-test | not run | ran inside the migration transaction and passed (the apply would have failed otherwise); it ends in a rolled-back sentinel, and a count-only check afterwards found 0 synthetic users, anchors, ledger rows or workouts |

Counts after these changes (catalogue only, 26 Nov 2026): 24 public tables,
all with row-level security on; 23 policies; 8 views. The build's 21 tables and
22 policies plus `invite_codes`, `invite_attempts`, `sample_data_rows` and its
one owner-select policy. By the migration files, 023, 024 and 025 add 7 functions to
the build's 18.

### Apply record: 027 (27 Nov 2026, 2:01 PM AWST)

Applied to dev only (`niytwgtsclzuhyggvbhd`), never production, with the Supabase
connector's `apply_migration` (name `027_user_training_settings`, version
`20261127060130`), sending `027_user_training_settings.sql` from #826's head
`9de1809` byte for byte (31,059 bytes). Scott's yes: 2:00 PM AWST, 27 Nov 2026.
No rows were read from `sessions`, `strava_*` or `backup_snapshots`, and no rows
were deleted. The only row the migration wrote is the depth backfill (below).

**Earlier attempt, rolled back.** The first apply, at about 11:03 AM AWST on
Scott's 11:01 AM yes, sent #826's head `0165b9b`. Its self-test stopped it with
`027 self-test rate: sRPE alone on a linked row failed`, and the whole
transaction rolled back. Read back afterwards: no `user_training_settings`, 24
tables, 23 policies, 26 functions, 8 migrations and no synthetic users, the same
as before. The fault was in the self-test, not the migration: a count in the same
SQL expression as the `rate_my_session` call reads the statement's snapshot and
cannot see the call's own write. `9de1809` gives each call its own statement
and changes self-test lines only.

Read-back, catalogue only (row contents were not read):

| Check | Before | After |
|---|---|---|
| Pre-check: `rowing_cp` anchors, with no user or an orphaned user | 2 anchors, 0 and 0 | not rerun |
| `public.user_training_settings` | absent | present: `user_id` (uuid, not null, default `auth.uid()`, primary key, foreign key to `auth.users` on delete cascade), `hr_path`, `hr_path_chosen_on`, `birth_year` (smallint), `time_zone`, `base_block_started_on`, `screening_completed_on`, `hr_caution` (not null, false), `depth` (not null, 'simple'), `created_at` and `updated_at` (not null, now()) |
| Check constraints | none | `hr_path` in ('strap','rpe'); `depth` in ('simple','expert'); `birth_year` 1900 to 2100; `time_zone` matches `^[A-Za-z0-9_+/-]{1,64}$` |
| Row-level security | none | on (not forced); one policy, `user_training_settings_owner`, `ALL` to `authenticated`, `user_id = (select auth.uid())` for both `using` and `with check` |
| Table grants | none | `authenticated`: select, delete. `service_role`: select, insert, update, delete. `anon` and `public`: none. |
| Column grants (insert and update) | none | `authenticated` on the eight settings columns and `updated_at`. Not `user_id`, not `created_at`. |
| `log_my_resting_hr(date,integer)`, `rate_my_session(bigint,integer,integer)` | absent | `prosecdef = false`, `search_path=""`, ACL `postgres`, `authenticated`; execute: `authenticated` yes, `anon` no, `service_role` no |
| Depth backfill ('expert' rows, count only) | 0 (expected 1 from the pre-check) | 1; the table holds 1 row in total |
| Migration listed | no | `027_user_training_settings`, `20261127060130` |
| SF027 self-test | not run | ran inside the migration transaction and passed (the apply would have failed otherwise); a count-only check afterwards found 0 `f0270000` synthetic users |
| Public tables, policies, functions | 24, 23, 26 | 25, 24, 28 (+2); row-level security off on 0 tables |

Counts after 027 (catalogue only, 27 Nov 2026): 25 public tables, all with row-level
security on; 24 policies. The 023 to 026 counts above are the history; 027 adds
`user_training_settings`, its one owner policy and two functions.

### Apply record: 028 (28 Nov 2026, 9:02 AM AWST)

Applied to dev only (`niytwgtsclzuhyggvbhd`), never production, with the Supabase
connector's `apply_migration` (name `028_anchor_provenance`, version
`20261128010235`), sending `028_anchor_provenance.sql` from #840's head
`5f5d47b` byte for byte (32,044 bytes, md5 `9f2c2d0a164b5edd01764d0260f9b641`).
Scott's yes: 9:00 AM AWST, 28 Nov 2026. No rows were read from `sessions`,
`strava_*` or `backup_snapshots`, and no rows were deleted. 028 writes no
rows: the only writes are the self-test's, and they roll back.

Read-back, catalogue only (row contents were not read):

| Check | Before | After |
|---|---|---|
| `anchors` rows (count only) | 2 | 2 (unchanged) |
| `public.save_my_cp(...)`, `public.save_my_hr_anchor(...)` | absent | present: `prosecdef = false`, `search_path=""`, ACL `postgres`, `authenticated`; execute: `authenticated` yes, `anon` no, `service_role` no, `public` no |
| `public.set_my_rowing_cp(integer)` | present: `prosecdef = false`, `search_path=""`, ACL `postgres`, `authenticated` | unchanged (same signature, invoker, empty search path and grants) |
| New columns on `public.anchors` | absent | `reason` (text, null allowed, check `anchors_reason_check`: 14 codes, no `age_estimate`); `rule_id` (text); `rule_version` (integer); `provenance` (jsonb, check `anchors_provenance_object`: object or null); `locked` (boolean, not null, default false) |
| Index `anchors_history` | absent | present: `(user_id, key, valid_from DESC, created_at DESC)` |
| Policy on `anchors` | one, `anchors_owner`, `ALL` to `authenticated`, `user_id = auth.uid()` for both `using` and `with check` | unchanged |
| Migration listed | no | `028_anchor_provenance`, `20261128010235` |
| SF028 self-test | not run | ran inside the migration transaction and passed (the apply would have failed otherwise); a count-only check afterwards found 0 `f028` synthetic users |
| Public tables, policies, functions | 25, 24, 28 | 25, 24, 30 (+2); row-level security off on 0 tables |

Counts now (catalogue only, 28 Nov 2026): 25 public tables, all with row-level
security on; 24 policies; 30 public functions. Tables and policies are
unchanged from 027; 028 adds the two writers, five columns on `anchors` and
the `anchors_history` index.


### Apply record: 031 (29 Nov 2026, 2:41 AM AWST)

Applied to SplitIQ dev only (`niytwgtsclzuhyggvbhd`), never production, with the Supabase
connector's `apply_migration` (name `031_drop_set_my_rowing_cp`, version
`20261128184158`), sending `031_drop_set_my_rowing_cp.sql` from #849's head
`3d0819f` byte for byte (7,061 bytes, md5 `59c1e5ac277b98bffcb499d026a752f1`).
Scott's yes: 2:38 AM AWST, 29 Nov 2026. No rows were read from `sessions`,
`strava_*` or `backup_snapshots`, and no rows were deleted. 031 writes no
rows: the self-test is catalogue only.

Read-back, catalogue only (row contents were not read):

| Check | Before | After |
|---|---|---|
| `public.set_my_rowing_cp(integer)` | present: `prosecdef = false`, `search_path=""`, ACL `postgres`, `authenticated`; definition md5 `0a1a4bec…` | **absent** |
| `public.save_my_cp(...)`, `public.save_my_hr_anchor(...)` | present: `prosecdef = false`, `search_path=""`, execute: `authenticated` yes, `anon` no, `service_role` no; definition md5 `74ae4ba7…` and `89b1d5c1…` | unchanged (same definition md5, invoker, empty search path and grants) |
| Columns on `public.anchors` (`reason`, `rule_id`, `rule_version`, `provenance`, `locked`) | present | unchanged |
| Index `anchors_history` | present: `(user_id, key, valid_from DESC, created_at DESC)` | unchanged |
| Policy on `anchors` | one, `anchors_owner`, `ALL` to `authenticated`, `user_id = auth.uid()` for both `using` and `with check` | unchanged |
| Migration listed | no | `031_drop_set_my_rowing_cp`, `20261128184158` |
| 031 self-test | not run | ran inside the migration transaction and passed (the apply would have failed otherwise); catalogue only, no sentinel |
| Public tables, policies, functions | 25, 24, 30 | 25, 24, 29 (−1); row-level security off on 0 tables |

Counts now (catalogue only, 29 Nov 2026): 25 public tables, all with row-level
security on; 24 policies; 29 public functions. Tables and policies are
unchanged from 028; 031 drops `set_my_rowing_cp` only.

### Apply record: 033 (4 Dec 2026, 9:32 AM AWST)

Applied to SplitIQ dev only (`niytwgtsclzuhyggvbhd`), never production. The
Supabase connector's `apply_migration` did it (name `033_purge_account`,
version `20261204013209`). It sent `033_purge_account.sql` byte for byte from
`main` at `1d960c7` (#937): 37,834 bytes, md5 `3ce64138219b2acb49e78f1b873321a2`.
Scott's yes came on 4 Dec 2026. No rows were read from `sessions`, `strava_*` or
`backup_snapshots`, and no real rows were deleted. The SF033 self-test writes
synthetic rows and rolls them back.

Read-back, catalogue and counts only (row contents were not read):

| Check | Before | After |
|---|---|---|
| `public.purge_account(uuid, text, boolean, boolean)` | absent | present: `prosecdef = true`, `search_path=""`, owner `postgres`; execute: `service_role` yes, `authenticated` no, `anon` no, `PUBLIC` no; definition md5 `e73dc5ee…` |
| Migration listed | no | `033_purge_account`, `20261204013209` |
| SF033 self-test | not run | ran inside the migration transaction and passed (the apply would have failed otherwise). A count-only check afterwards found 0 `sf033` users, 0 `sf033` invite rows, 0 `SF033` sessions and no `sf033_probe` table or `sf033_boom` function |
| Security advisors | | nothing new; the findings listed are the ones already known |
| Public tables, policies, functions | 25, 24, 29 | 25, 24, 30 (+1); row-level security off on 0 tables |

Counts now (catalogue only, 4 Dec 2026): 25 public tables, all with row-level
security on; 24 policies; 30 public functions.

### Apply record: 034 (4 Dec 2026, 10:24 AM AWST)

Applied to SplitIQ dev only (`niytwgtsclzuhyggvbhd`), never production. The
Supabase connector's `apply_migration` did it (name
`034_strength_sync_owner_scope`, version `20261204022437`). It sent
`034_strength_sync_owner_scope.sql` byte for byte from `main` at `0d39f81`
(#943): 29,004 bytes, md5 `9df4d4a8993f948746a644c67c36b685`; the statement
stored in `supabase_migrations.schema_migrations` has the same md5. Scott's yes
came on 4 Dec 2026. No real rows were read or changed: the pre-check reads
booleans only, and the SF034A and SF034B self-tests write synthetic rows and
roll them back.

Pre-flight, catalogue and booleans only: PostgreSQL 17 (`170012`); both function
bodies were the ones 034 was written against (md5 `610f36f6…`, `5052f336…`);
022's `sessions_user_date_label_key` and `sessions_no_strava` present; neither
pre-check case existed; no other active connections.

Read-back, catalogue and counts only (row contents were not read):

| Check | Before | After |
|---|---|---|
| `fn_sync_strength_session(uuid)` body md5 | `610f36f6…` | `15227232…` (owner check on the session delete and the set aggregate) |
| `trg_strength_workout_sync()` body md5 | `5052f336…` | `71f4531a…` (owner check on the session delete) |
| Both functions: definer, search path, owner, ACL | true, `search_path=public`, `postgres`, `postgres` and `service_role` execute | unchanged |
| Unique keys | `sessions_pkey`, `strength_workouts_pkey` | plus `sessions_id_user_id_key` and `strength_workouts_id_user_id_key`, both `UNIQUE (id, user_id)` |
| Workout → session key | `strength_workouts_session_id_fkey`: `(session_id)` → `sessions(id)` `ON DELETE SET NULL` | `strength_workouts_session_owner_fkey`: `(session_id, user_id)` → `sessions(id, user_id)` `ON DELETE SET NULL (session_id)`; the old key is gone |
| Set → workout key | `strength_sets_workout_id_fkey`: `(workout_id)` → `strength_workouts(id)` `ON DELETE CASCADE` | `strength_sets_workout_owner_fkey`: `(workout_id, user_id)` → `strength_workouts(id, user_id)` `ON DELETE CASCADE`; the old key is gone |
| Migration listed | no | `034_strength_sync_owner_scope`, `20261204022437` |
| SF034A, catalogue k1–k6, SF034B self-tests | not run | ran inside the migration transaction and passed (the apply would have failed otherwise). A count-only check afterwards found 0 `f0340000` workouts or sets and 0 `sf034` sessions |
| Security advisors | | nothing new; the findings listed are the ones already known |
| Performance advisors | | the two new keys are listed as unindexed foreign keys (INFO). `ss_workout_idx` on `strength_sets (workout_id)` already serves the set → workout lookup; `strength_workouts.session_id` had no index before 034 either |
| Public tables, policies, functions | 25, 24, 30 | 25, 24, 30 (unchanged; `CREATE OR REPLACE` only) |

Counts now (catalogue only, 4 Dec 2026): 25 public tables, all with row-level
security on; 24 policies; 30 public functions. Next on dev: Scott re-runs
`web/scripts/isolation-two-accounts.mjs`, which is the only check of the
strength embed over PostgREST across the new keys.


## Vercel

On the `splitiq` project, `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` are
split by environment:

| Variable | Production | Preview |
|---|---|---|
| `VITE_SUPABASE_URL` | production project | dev project |
| `VITE_SUPABASE_ANON_KEY` | production client key | dev client key |

Preview builds therefore talk to dev, and the official site and `android-latest`
keep talking to production. The production-only integration variables
(`SUPABASE_*`, `NEXT_PUBLIC_SUPABASE_*`, `POSTGRES_*`) are untouched. Vite reads
these at build time, so a preview built before the split still points at
production until it is rebuilt.

The GitHub Actions secrets `SUPABASE_URL` and `SUPABASE_ANON_KEY` build
`android-latest` against production and stay as they are. A testers APK uses
separate secrets (#794).

## Rules

- Migrations go to dev first, are rehearsed there, then go to production after
  Scott's explicit yes. Applying a migration to either project is never part of
  a pull request.
- Functions that need Scott's Google Health or Strava credentials are not
  deployed to dev. `invite-signup` is deployed to dev, and it needs no
  personal credentials. Strava for testers (#800) and testers adding their own health
  data (#801) stay off until Scott turns them on.
- Public sign-up stays off on both projects.
- To refresh dev after a production migration, apply the same migration file to
  dev, then re-run the fidelity comparison. Do not copy rows. Log every apply or
  deploy in [Changes since the build](#changes-since-the-build). The fidelity
  comparison will now also show 022 to 028 as dev-only differences, until 022
  reaches production.

## Removing a tester

How to remove one tester and everything they hold from dev
([#795](https://github.com/skizzy1986/SplitIQ/issues/795)): ban the account,
purge its rows, then delete the user in the dashboard. Dev only: nothing here is
ever run against production.

**Before the first removal.** Migration `033_purge_account` is applied to dev
(4 Dec 2026, see "Apply record: 033"). Migration `034_strength_sync_owner_scope`,
which the rehearsal waits on (#935), is applied too (4 Dec 2026, see "Apply
record: 034"). Its first use, a two-account rehearsal,
needs a separate yes. The JWT window on dev is not
measured yet: `rehearse` measures it, and the figure goes here after the
rehearsal.

**Who runs it.** Scott runs `web/scripts/remove-tester.mjs` and reads its
output. Its counts include `sessions` and the `strava_*` tables, so agents never
run it or read what it prints. It takes `SPLITIQ_SUPABASE_URL` (the dev URL; it
refuses any other host), `SPLITIQ_SERVICE_ROLE_KEY` and `SPLITIQ_CONFIRM_EMAIL`
(the tester's email). It never prints a key. It refuses an account that is not
a tester (`app_metadata.tester`) unless you pass `--non-tester`. Exit 0 means
done, 1 means refused or failed (with the HTTP status and error code), and 2
means a usage or environment error.

**The removal record is private.** `inspect` and `purge` print a REMOVAL
RECORD: the id, email, sign-in dates, ban, `invite_id`, `bound_email` and a
count per table. Keep it in SplitIQ-ops or your own notes. Never commit it to
this repo, and never paste it into an issue or a PR.

1. **Storage and snapshot checks.** In the dev dashboard, confirm there is no
   storage bucket holding the tester's files and no backup snapshot that holds
   their rows. Dev had no buckets and no cron jobs on 2 Dec 2026, so neither
   should exist. `backup_snapshots` has no `user_id` and cannot be purged per
   user, and agents never read it.
2. **Inspect.** `node web/scripts/remove-tester.mjs inspect <user_id>`. This
   checks the email, then prints the REMOVAL RECORD. It deletes nothing.
3. **Ban.** `node web/scripts/remove-tester.mjs ban <user_id>`. This sends
   `{"ban_duration":"876000h"}` to the admin API and reads `banned_until` back.
   The next sign-in is refused with `user_banned`. To undo a ban, set
   `ban_duration` to `"none"` in the dashboard or with the admin API.
4. **Wait out the JWT window.** A token issued before the ban stays valid until
   it expires. Wait the measured window before the purge.
5. **Purge.** Run `purge <user_id>` first. It prints the REMOVAL RECORD and does
   a dry run, which deletes nothing. Then run `purge <user_id> --commit`. The
   function refuses a real run unless the account is banned (`PU003`) and the
   email matches (`PU004`). It refuses if a per-user table is not covered
   (`PU001`), or if another account's rows point at this one's (`PU002`, naming
   the table: resolve it by hand first). Any other failure rolls back and names
   the table (`PU006`). The invite code stays spent, so a re-invite needs a new
   code.
6. **Delete the user.** Scott deletes the user in the dev dashboard
   (Authentication, Users).
7. **Verify.** `node web/scripts/remove-tester.mjs verify <user_id>` checks that
   the auth user is gone and that no per-user table holds a row for the id. If
   rows remain (say a deletion happened before the purge), run
   `purge <user_id> --orphan` and then `purge <user_id> --orphan --commit`.
   Orphan mode takes no email. Then run `verify` again.

**Rehearsal.** `node web/scripts/remove-tester.mjs rehearse` also needs
`SPLITIQ_SUPABASE_ANON_KEY`. It makes a throwaway tester account, signs in once
and reports the JWT window (`exp` − `iat`) without printing the token. It then
checks that a real purge is refused before the ban (`PU003`), bans the account,
checks that the next sign-in is refused with `user_banned`, purges it, deletes it
and checks that no row is left. The two-account rehearsal runs steps 2 to 7 on
two throwaway testers, A and B, each made by minting a one-use code with
`web/scripts/mint-invite-code.mjs` and redeeming it through `invite-signup`. First save a CP as A in the app, so that A holds
an `anchors` row. Before A's purge, a dashboard delete of A must then fail,
because the `anchors` foreign key is NO ACTION. After the delete, B's `inspect`
counts must be the same as before. An account with no email (phone only) cannot
pass the email confirmation; delete it first, then purge it in orphan mode.

If the purge fails, read the error code, fix the cause and run the step again.
A second purge of an account already purged deletes 0 rows in every table.

## Still open on #716

- `web/.env.example` with the dev URL and client key as defaults (Gate 2 item 4,
  one-off exception to `block-secret-commit.sh`).
- Local development and agent sessions pointed at dev (`docs/CLOUD_ENVIRONMENT.md`
  lists the host; the environment itself lives in claude.ai).
- `docs/DEV_ENVIRONMENTS.md` exists only on draft PR #689.
- Dashboard logins for Scott and Paul. Testers use the invite form instead
  ([#791](https://github.com/skizzy1986/SplitIQ/issues/791)).

## Superseded

The `supabase db dump` walkthrough written on 25 November is superseded by the
catalog build above. Nothing needs to be dumped, and there is no dump file to
delete.
