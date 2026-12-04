-- 034_strength_sync_owner_scope.sql
-- Owner check in the strength session sync, plus same-owner links (#935).
-- Reversible.
--
-- NOT auto-applied. Dev first (SplitIQ dev, niytwgtsclzuhyggvbhd), on Scott's
-- explicit yes; production only on his separate yes, after 022 (#790). This
-- file is not applied to any project yet.
--
-- WHY
--   fn_sync_strength_session and trg_strength_workout_sync keep a completed
--   strength workout's Log row in public.sessions, and remove it when the
--   workout is reopened or deleted. They are SECURITY DEFINER, so row-level
--   security does not scope what they write; their session deletes matched by
--   id alone. This scopes every session write they make to the workout
--   owner's own rows, and makes the schema keep each link (workout -> session,
--   set -> workout) inside one owner.
--
-- WHAT THIS DOES
--   1. Refuses to run (raises a fixed message, nothing written) unless: the
--      server is PostgreSQL 15 or later; 022's sessions_user_date_label_key
--      exists (the sync upserts on it, and PL/pgSQL would only find it missing
--      at run time); public.sessions_no_strava exists; and md5(prosrc) of both
--      functions is exactly the definition this file was written against (the
--      022 body and the 007 body, as live on dev on 4 Dec 2026).
--   2. Locks sessions, strength_workouts and strength_sets ACCESS EXCLUSIVE
--      in one statement (the key changes take that lock on each anyway), so
--      no row changes between the pre-check and the new keys, and no lock is
--      upgraded mid-file, which could deadlock with a reader of the sets.
--   3. Pre-check, true or false only: every linked workout's session is its
--      owner's own (read through sessions_no_strava), and every set has its
--      workout's owner. Otherwise it stops with a fixed message and names no
--      row; Scott resolves it by hand.
--   4. CREATE OR REPLACE of both functions: the live bodies verbatim, plus
--      "and user_id = w.user_id" on the session delete for a workout that is
--      not completed, "and s.user_id = w.user_id" in the per-exercise
--      aggregate, and "and user_id = old.user_id" on the trigger's delete.
--      CREATE OR REPLACE keeps the owner and the ACL (service_role only), so
--      there is no GRANT or REVOKE here.
--   5. Self-test SF034A, before the keys exist: the owner check alone keeps
--      another account's session and Log row as they were.
--   6. UNIQUE (id, user_id) on sessions and strength_workouts, then the
--      same-owner foreign keys, each replacing the old single-column one in
--      the same transaction (two keys between the same tables would make the
--      PostgREST embed strength_workouts -> strength_sets ambiguous):
--        strength_workouts (session_id, user_id) -> sessions (id, user_id)
--          ON DELETE SET NULL (session_id)
--        strength_sets (workout_id, user_id) -> strength_workouts (id, user_id)
--          ON DELETE CASCADE
--   7. Catalogue self-test, then self-test SF034B, signed in as a synthetic
--      account through the role and JWT claims PostgREST sets: a link to
--      another account's row is refused; the owner's own sync still saves,
--      unlinks and deletes; deleting a session unlinks its workout and keeps
--      the workout's owner. Synthetic rows only, always rolled back (sentinel
--      SQLSTATE 'SF034', the 022/025/033 pattern).
--
-- POSTGRESQL FACTS THIS RELIES ON (PostgreSQL 17 manual, CREATE TABLE):
--   * "SET NULL [ ( column_name [, ... ] ) ] ... A subset of columns can only
--     be specified for ON DELETE actions" (new in 15). Without the column
--     list, deleting a session would also null strength_workouts.user_id,
--     which is NOT NULL, and every session delete with a linked workout
--     (033's purge included) would fail.
--   * MATCH SIMPLE, the default: "if any of them are null, the row is not
--     required to have a match". strength_workouts.user_id and
--     strength_sets.user_id are NOT NULL, so only a null session_id is
--     exempt, which is an unlinked workout.
--   * The referenced columns "must be the columns of a non-deferrable unique
--     or primary key constraint", hence UNIQUE (id, user_id); id is already
--     the primary key, so the new keys cannot fail on data.
--
-- Rollback: 034_strength_sync_owner_scope_rollback.sql. It re-opens #935, so
-- only on Scott's word.
--
-- APPLY THIS FILE INSIDE ONE TRANSACTION (it opens its own). A failed guard or
-- self-test rolls the whole file back.

begin;

do $$
begin
  if pg_catalog.current_setting('server_version_num')::integer < 150000 then
    raise exception '034: needs PostgreSQL 15 or later (ON DELETE SET NULL with a column list)';
  end if;
  if not exists (select 1 from pg_catalog.pg_constraint
                  where conrelid = 'public.sessions'::regclass
                    and conname = 'sessions_user_date_label_key' and contype = 'u') then
    raise exception '034: apply 022_sessions_unique_per_user first; the strength sync upserts on its key';
  end if;
  if to_regclass('public.sessions_no_strava') is null then
    raise exception '034: public.sessions_no_strava is missing; the pre-check and self-tests read sessions through it';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p
       where p.oid = to_regprocedure('public.fn_sync_strength_session(uuid)'))
     is distinct from '610f36f6b796e136052d2f416ffee23c' then
    raise exception '034: fn_sync_strength_session is not the definition this file was written against; stop and compare';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p
       where p.oid = to_regprocedure('public.trg_strength_workout_sync()'))
     is distinct from '5052f3366d5327e36ca5243c91e1fa84' then
    raise exception '034: trg_strength_workout_sync is not the definition this file was written against; stop and compare';
  end if;
end $$;

lock table public.sessions, public.strength_workouts, public.strength_sets in access exclusive mode;

-- Pre-check (Gate 2, decision 6): booleans only, so a failure names no row.
do $$
begin
  if exists (
    select 1 from public.strength_workouts w
     where w.session_id is not null
       and not exists (select 1 from public.sessions_no_strava s
                        where s.id = w.session_id and s.user_id = w.user_id)) then
    raise exception '034: a strength workout links to a session that is not visibly its owner''s; resolve it by hand, then re-run';
  end if;
  if exists (
    select 1 from public.strength_sets s
      join public.strength_workouts w on w.id = s.workout_id
     where s.user_id <> w.user_id) then
    raise exception '034: a strength set belongs to a workout with another owner; resolve it by hand, then re-run';
  end if;
end $$;

-- The ACLs before the replace, kept for the catalogue self-test in
-- transaction-local settings (the 031 pattern; nothing is written).
select
  pg_catalog.set_config('s034.acl_sync', (
    select coalesce(p.proacl::text, '') from pg_catalog.pg_proc p
     where p.oid = to_regprocedure('public.fn_sync_strength_session(uuid)')), true),
  pg_catalog.set_config('s034.acl_trg', (
    select coalesce(p.proacl::text, '') from pg_catalog.pg_proc p
     where p.oid = to_regprocedure('public.trg_strength_workout_sync()')), true);

-- fn_sync_strength_session: live definition, session writes scoped to the owner
CREATE OR REPLACE FUNCTION public.fn_sync_strength_session(w_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  w            public.strength_workouts%rowtype;
  v_date_txt   text;
  v_duration   text;
  v_exercises  jsonb;
  v_prs        int;
  v_secs       numeric;
  v_sid        bigint;
begin
  select * into w from public.strength_workouts where id = w_id;
  if not found then return; end if;

  -- Not completed → remove any rollup row + unlink, then stop
  if w.status <> 'completed' then
    if w.session_id is not null then
      delete from public.sessions where id = w.session_id and user_id = w.user_id;
      update public.strength_workouts set session_id = null where id = w_id;
    end if;
    return;
  end if;

  v_date_txt := to_char(w.workout_date, 'FMMM') || '/' ||
                to_char(w.workout_date, 'FMDD') || '/' ||
                to_char(w.workout_date, 'YY');

  v_secs := extract(epoch from (coalesce(w.completed_at, now()) - coalesce(w.started_at, w.created_at)));
  if v_secs is null or v_secs <= 0 then
    v_duration := null;
  elsif v_secs >= 3600 then
    v_duration := floor(v_secs/3600) || 'h' || lpad(floor(mod(v_secs,3600)/60)::text,2,'0') || 'm';
  else
    v_duration := floor(v_secs/60) || 'm';
  end if;

  -- Per-exercise aggregates for this workout
  with agg as (
    select
      s.exercise_id,
      max(s.exercise_name)            as name,
      max(s.weight_kg)                as top_weight,
      sum(s.weight_kg * s.reps)       as volume,
      max(s.weight_kg * (1 + s.reps::numeric/30)) as e1rm,
      min(s.created_at)               as first_seen
    from public.strength_sets s
    where s.workout_id = w_id and s.user_id = w.user_id and s.is_warmup = false
      and s.weight_kg is not null and s.reps is not null
    group by s.exercise_id
  ),
  prior as (
    select m.exercise_id, max(m.e1rm_kg) as prev_best
    from public.strength_set_metrics m
    where m.user_id = w.user_id
      and m.workout_status = 'completed'
      and m.workout_id <> w_id
    group by m.exercise_id
  ),
  flagged as (
    select a.*, (a.e1rm > coalesce(p.prev_best, 0)) as is_pr
    from agg a left join prior p on p.exercise_id = a.exercise_id
  )
  select
    coalesce(jsonb_agg(jsonb_build_object(
      'name',   name,
      'weight', round(top_weight,1) || 'kg',
      'volume', to_char(round(volume,0), 'FM999G999G999') || 'kg',
      'e1rm',   round(e1rm,1) || 'kg',
      'pr',     is_pr
    ) order by first_seen), '[]'::jsonb),
    count(*) filter (where is_pr)
  into v_exercises, v_prs
  from flagged;

  -- Upsert the rollup session row (user_id, date, label), idempotent per user
  insert into public.sessions
    (date, type, label, duration, srpe, prs, exercises, status, user_id, source)
  values
    (v_date_txt, w.session_type, w.label, v_duration, w.srpe,
     coalesce(v_prs,0), v_exercises, 'actual', w.user_id, 'strength_logger')
  on conflict (user_id, date, label) do update set
    type      = excluded.type,
    duration  = excluded.duration,
    srpe      = excluded.srpe,
    prs       = excluded.prs,
    exercises = excluded.exercises,
    status    = 'actual',
    source    = 'strength_logger'
  returning id into v_sid;

  if w.session_id is distinct from v_sid then
    update public.strength_workouts set session_id = v_sid where id = w_id;
  end if;
end;
$function$;

-- trg_strength_workout_sync: live definition, the delete scoped to the owner
CREATE OR REPLACE FUNCTION public.trg_strength_workout_sync()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if tg_op = 'DELETE' then
    if old.session_id is not null then
      delete from public.sessions where id = old.session_id and user_id = old.user_id;
    end if;
    return old;
  end if;
  perform public.fn_sync_strength_session(new.id);
  return new;
end; $function$;

-- ---------------------------------------------------------------------------
-- Self-test SF034A, before the keys: the owner check on its own. A link that
-- crosses owners can still be made here (by the migration role, which owns
-- the tables), so this proves the functions leave the other account's rows
-- alone whatever the link says. Synthetic rows, always rolled back.
-- ---------------------------------------------------------------------------
do $sf034a$
declare
  ua  constant uuid := 'f0340000-0000-4000-8000-00000000000a';
  ub  constant uuid := 'f0340000-0000-4000-8000-00000000000b';
  wa  constant uuid := 'f0340000-0000-4000-8000-0000000000a1';
  wb  constant uuid := 'f0340000-0000-4000-8000-0000000000b1';
  sb  bigint;
  sbw bigint;
  v_before jsonb;
  v_after  jsonb;
begin
  begin
    insert into public.sessions (user_id, date, type, label, status, source)
    values (ub, '11/20/26', 'Erg', 'SF034 B erg', 'logged', 'sf034');
    select s.id into sb from public.sessions_no_strava s
     where s.user_id = ub and s.label = 'SF034 B erg';
    if sb is null then
      raise exception '034 self-test a0: fixture: B''s session is not visible';
    end if;
    insert into public.strength_workouts (id, user_id, workout_date, label, status, session_id)
    values (wa, ua, date '2026-11-20', 'SF034 A workout', 'in_progress', sb);

    -- a1. A status change on A's workout leaves B's session.
    update public.strength_workouts set status = 'abandoned' where id = wa;
    if not exists (select 1 from public.sessions_no_strava s where s.id = sb and s.user_id = ub) then
      raise exception '034 self-test a1: a status change removed another account''s session';
    end if;
    if (select w.session_id from public.strength_workouts w where w.id = wa) is not null then
      raise exception '034 self-test a1: the workout was not unlinked';
    end if;

    -- a2. A set on A's workout (the set trigger re-syncs it) leaves B's session.
    update public.strength_workouts set session_id = sb where id = wa;
    insert into public.strength_sets (user_id, workout_id, exercise_name, set_index, weight_kg, reps)
    values (ua, wa, 'SF034 A lift', 1, 60, 5);
    if not exists (select 1 from public.sessions_no_strava s where s.id = sb and s.user_id = ub) then
      raise exception '034 self-test a2: a set re-sync removed another account''s session';
    end if;

    -- a3. Deleting A's workout leaves B's session.
    update public.strength_workouts set session_id = sb where id = wa;
    delete from public.strength_workouts where id = wa;
    if not exists (select 1 from public.sessions_no_strava s where s.id = sb and s.user_id = ub) then
      raise exception '034 self-test a3: a workout delete removed another account''s session';
    end if;

    -- a4. A set of A's on B's completed workout does not change B's Log row.
    insert into public.strength_workouts (id, user_id, workout_date, label, status)
    values (wb, ub, date '2026-11-21', 'SF034 B workout', 'in_progress');
    insert into public.strength_sets (user_id, workout_id, exercise_name, set_index, weight_kg, reps)
    values (ub, wb, 'SF034 B lift', 1, 80, 5);
    update public.strength_workouts set status = 'completed' where id = wb;
    select w.session_id into sbw from public.strength_workouts w where w.id = wb;
    select s.exercises into v_before from public.sessions_no_strava s
     where s.id = sbw and s.user_id = ub;
    if v_before is null or position('SF034 B lift' in v_before::text) = 0 then
      raise exception '034 self-test a4: fixture: B''s Log row was not written';
    end if;
    insert into public.strength_sets (user_id, workout_id, exercise_name, set_index, weight_kg, reps)
    values (ua, wb, 'SF034 A lift', 1, 200, 5);
    select s.exercises into v_after from public.sessions_no_strava s
     where s.id = sbw and s.user_id = ub;
    if v_after is distinct from v_before then
      raise exception '034 self-test a4: another account''s set changed the Log row';
    end if;

    raise exception using errcode = 'SF034', message = 'rollback synthetic rows';
  exception when sqlstate 'SF034' then
    null;
  end;
end $sf034a$;

-- Same-owner keys. The unique keys come first: a foreign key needs one on the
-- referenced columns. Each old key is dropped once its replacement is in.
alter table public.sessions
  add constraint sessions_id_user_id_key unique (id, user_id);
alter table public.strength_workouts
  add constraint strength_workouts_id_user_id_key unique (id, user_id);

alter table public.strength_workouts
  add constraint strength_workouts_session_owner_fkey
  foreign key (session_id, user_id) references public.sessions (id, user_id)
  on delete set null (session_id);
alter table public.strength_workouts
  drop constraint strength_workouts_session_id_fkey;

alter table public.strength_sets
  add constraint strength_sets_workout_owner_fkey
  foreign key (workout_id, user_id) references public.strength_workouts (id, user_id)
  on delete cascade;
alter table public.strength_sets
  drop constraint strength_sets_workout_id_fkey;

-- ---------------------------------------------------------------------------
-- Catalogue self-test: the keys, their delete actions, one key per pair, and
-- the two functions as they should be.
-- ---------------------------------------------------------------------------
do $$
declare
  fn_sync constant regprocedure := 'public.fn_sync_strength_session(uuid)'::regprocedure;
  fn_trg  constant regprocedure := 'public.trg_strength_workout_sync()'::regprocedure;
  se constant regclass := 'public.sessions'::regclass;
  sw constant regclass := 'public.strength_workouts'::regclass;
  ss constant regclass := 'public.strength_sets'::regclass;
  se_id int2; se_uid int2; sw_id int2; sw_uid int2; sw_sid int2; ss_wid int2; ss_uid int2;
  n integer;
begin
  select a.attnum into se_id  from pg_catalog.pg_attribute a where a.attrelid = se and a.attname = 'id';
  select a.attnum into se_uid from pg_catalog.pg_attribute a where a.attrelid = se and a.attname = 'user_id';
  select a.attnum into sw_id  from pg_catalog.pg_attribute a where a.attrelid = sw and a.attname = 'id';
  select a.attnum into sw_uid from pg_catalog.pg_attribute a where a.attrelid = sw and a.attname = 'user_id';
  select a.attnum into sw_sid from pg_catalog.pg_attribute a where a.attrelid = sw and a.attname = 'session_id';
  select a.attnum into ss_wid from pg_catalog.pg_attribute a where a.attrelid = ss and a.attname = 'workout_id';
  select a.attnum into ss_uid from pg_catalog.pg_attribute a where a.attrelid = ss and a.attname = 'user_id';

  -- k1. The unique keys.
  select count(*) into n from pg_catalog.pg_constraint c
   where c.contype = 'u'
     and ((c.conrelid = se and c.conname = 'sessions_id_user_id_key'
           and c.conkey = array[se_id, se_uid])
       or (c.conrelid = sw and c.conname = 'strength_workouts_id_user_id_key'
           and c.conkey = array[sw_id, sw_uid]));
  if n <> 2 then
    raise exception '034 self-test k1: the (id, user_id) unique keys are not both in place';
  end if;

  -- k2. Workout -> session: same owner, ON DELETE SET NULL (session_id) only.
  select count(*) into n from pg_catalog.pg_constraint c
   where c.conrelid = sw and c.contype = 'f' and c.confrelid = se
     and c.conname = 'strength_workouts_session_owner_fkey'
     and c.conkey = array[sw_sid, sw_uid] and c.confkey = array[se_id, se_uid]
     and c.confdeltype = 'n' and c.confdelsetcols = array[sw_sid]
     and c.confmatchtype = 's' and c.convalidated;
  if n <> 1 then
    raise exception '034 self-test k2: strength_workouts_session_owner_fkey is missing or not ON DELETE SET NULL (session_id)';
  end if;

  -- k3. Set -> workout: same owner, ON DELETE CASCADE.
  select count(*) into n from pg_catalog.pg_constraint c
   where c.conrelid = ss and c.contype = 'f' and c.confrelid = sw
     and c.conname = 'strength_sets_workout_owner_fkey'
     and c.conkey = array[ss_wid, ss_uid] and c.confkey = array[sw_id, sw_uid]
     and c.confdeltype = 'c' and c.confmatchtype = 's' and c.convalidated;
  if n <> 1 then
    raise exception '034 self-test k3: strength_sets_workout_owner_fkey is missing or not ON DELETE CASCADE';
  end if;

  -- k4. Exactly one key per pair: the old ones are gone.
  if (select count(*) from pg_catalog.pg_constraint c
       where c.conrelid = sw and c.contype = 'f' and c.confrelid = se) <> 1
     or (select count(*) from pg_catalog.pg_constraint c
          where c.conrelid = ss and c.contype = 'f' and c.confrelid = sw) <> 1 then
    raise exception '034 self-test k4: more than one foreign key between a pair; the old key is still there';
  end if;

  -- k5. Both functions: definer, search_path public, owner and ACL as before.
  select count(*) into n from pg_catalog.pg_proc p
   where p.oid in (fn_sync, fn_trg) and p.prosecdef
     and p.proconfig = array['search_path=public']
     and pg_catalog.pg_get_userbyid(p.proowner) = 'postgres';
  if n <> 2 then
    raise exception '034 self-test k5: a sync function lost SECURITY DEFINER, its search_path or its owner';
  end if;
  if (select coalesce(p.proacl::text, '') from pg_catalog.pg_proc p where p.oid = fn_sync)
       <> pg_catalog.current_setting('s034.acl_sync')
     or (select coalesce(p.proacl::text, '') from pg_catalog.pg_proc p where p.oid = fn_trg)
       <> pg_catalog.current_setting('s034.acl_trg') then
    raise exception '034 self-test k5: a sync function''s EXECUTE grants changed';
  end if;

  -- k6. The owner checks are in the bodies, and the bodies are this file's.
  if not exists (select 1 from pg_catalog.pg_proc p
                  where p.oid = fn_sync
                    and p.prosrc like '%delete from public.sessions where id = w.session_id and user_id = w.user_id;%'
                    and p.prosrc like '%where s.workout_id = w_id and s.user_id = w.user_id and%'
                    and pg_catalog.md5(p.prosrc) = '152272324ee2b8f26330dcd2e52b509c') then
    raise exception '034 self-test k6: fn_sync_strength_session is not this file''s owner-scoped body';
  end if;
  if not exists (select 1 from pg_catalog.pg_proc p
                  where p.oid = fn_trg
                    and p.prosrc like '%delete from public.sessions where id = old.session_id and user_id = old.user_id;%'
                    and pg_catalog.md5(p.prosrc) = '71f4531a2278d0fba0e0b0907a0365d9') then
    raise exception '034 self-test k6: trg_strength_workout_sync is not this file''s owner-scoped body';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Self-test SF034B, after the keys. A is signed in through the same role and
-- claims PostgREST sets (the 025 pattern); reads go back to the migration role,
-- because sessions_no_strava is not granted to authenticated. Synthetic rows,
-- always rolled back.
-- ---------------------------------------------------------------------------
do $sf034b$
declare
  ua  constant uuid := 'f0340000-0000-4000-8000-00000000000a';
  ub  constant uuid := 'f0340000-0000-4000-8000-00000000000b';
  wa1 constant uuid := 'f0340000-0000-4000-8000-0000000000a1';
  wa2 constant uuid := 'f0340000-0000-4000-8000-0000000000a2';
  wa3 constant uuid := 'f0340000-0000-4000-8000-0000000000a3';
  wb  constant uuid := 'f0340000-0000-4000-8000-0000000000b1';
  sb    bigint;
  v_sid bigint;
begin
  begin
    -- Fixture, as the migration role: B's session and B's workout.
    insert into public.sessions (user_id, date, type, label, status, source)
    values (ub, '11/20/26', 'Erg', 'SF034 B erg', 'logged', 'sf034');
    select s.id into sb from public.sessions_no_strava s
     where s.user_id = ub and s.label = 'SF034 B erg';
    insert into public.strength_workouts (id, user_id, workout_date, label, status)
    values (wb, ub, date '2026-11-21', 'SF034 B workout', 'in_progress');

    perform pg_catalog.set_config('request.jwt.claim.sub', ua::text, true);
    perform pg_catalog.set_config('request.jwt.claims',
      pg_catalog.json_build_object('sub', ua, 'role', 'authenticated')::text, true);
    set local role authenticated;

    -- b1. A cannot link a workout to B's session, by insert or by update.
    begin
      insert into public.strength_workouts (id, user_id, workout_date, label, status, session_id)
      values (wa1, ua, date '2026-11-20', 'SF034 A link', 'in_progress', sb);
      raise exception '034 self-test b1: a workout was linked to another account''s session on insert';
    exception when foreign_key_violation then
      null;
    end;
    insert into public.strength_workouts (id, user_id, workout_date, label, status)
    values (wa1, ua, date '2026-11-20', 'SF034 A workout', 'in_progress');
    begin
      update public.strength_workouts set session_id = sb where id = wa1;
      raise exception '034 self-test b1: a workout was linked to another account''s session on update';
    exception when foreign_key_violation then
      null;
    end;

    -- b2. A cannot add a set to B's workout.
    begin
      insert into public.strength_sets (user_id, workout_id, exercise_name, set_index, weight_kg, reps)
      values (ua, wb, 'SF034 A lift', 1, 60, 5);
      raise exception '034 self-test b2: a set was added to another account''s workout';
    exception when foreign_key_violation then
      null;
    end;

    -- b3. A's own sync still saves, unlinks on reopen, and deletes with the workout.
    insert into public.strength_sets (user_id, workout_id, exercise_name, set_index, weight_kg, reps)
    values (ua, wa1, 'SF034 A lift', 1, 60, 5);
    update public.strength_workouts set status = 'completed' where id = wa1;
    reset role;
    select w.session_id into v_sid from public.strength_workouts w where w.id = wa1;
    if v_sid is null or not exists (
         select 1 from public.sessions_no_strava s
          where s.id = v_sid and s.user_id = ua and s.label = 'SF034 A workout'
            and s.status = 'actual' and s.source = 'strength_logger') then
      raise exception '034 self-test b3: completing A''s workout did not save A''s Log row';
    end if;

    set local role authenticated;
    update public.strength_workouts set status = 'in_progress' where id = wa1;
    reset role;
    if exists (select 1 from public.sessions_no_strava s where s.id = v_sid)
       or (select w.session_id from public.strength_workouts w where w.id = wa1) is not null then
      raise exception '034 self-test b3: reopening A''s workout did not remove and unlink its Log row';
    end if;

    set local role authenticated;
    update public.strength_workouts set status = 'completed' where id = wa1;
    reset role;
    select w.session_id into v_sid from public.strength_workouts w where w.id = wa1;
    if v_sid is null then
      raise exception '034 self-test b3: completing A''s workout again did not link a Log row';
    end if;
    set local role authenticated;
    delete from public.strength_workouts where id = wa1;
    reset role;
    if exists (select 1 from public.sessions_no_strava s where s.id = v_sid) then
      raise exception '034 self-test b3: deleting A''s workout did not remove its Log row';
    end if;

    -- b4. Deleting a session unlinks its workout and keeps the workout's owner
    -- (the column list on SET NULL). The delete runs as the migration role, as
    -- 033's purge does.
    set local role authenticated;
    insert into public.strength_workouts (id, user_id, workout_date, label, status)
    values (wa2, ua, date '2026-11-22', 'SF034 A second', 'in_progress');
    insert into public.strength_sets (user_id, workout_id, exercise_name, set_index, weight_kg, reps)
    values (ua, wa2, 'SF034 A lift', 1, 65, 5);
    update public.strength_workouts set status = 'completed' where id = wa2;
    reset role;
    select w.session_id into v_sid from public.strength_workouts w where w.id = wa2;
    if v_sid is null then
      raise exception '034 self-test b4: fixture: A''s second workout has no Log row';
    end if;
    delete from public.sessions where id = v_sid and user_id = ua;
    if not exists (select 1 from public.strength_workouts w
                    where w.id = wa2 and w.session_id is null and w.user_id = ua
                      and w.status = 'completed') then
      raise exception '034 self-test b4: deleting a session did not unlink its workout with the owner kept';
    end if;

    -- b5. A workout delete cascades to its own sets only.
    set local role authenticated;
    insert into public.strength_workouts (id, user_id, workout_date, label, status)
    values (wa3, ua, date '2026-11-23', 'SF034 A third', 'in_progress');
    insert into public.strength_sets (user_id, workout_id, exercise_name, set_index, weight_kg, reps)
    values (ua, wa3, 'SF034 A lift', 1, 70, 5);
    delete from public.strength_workouts where id = wa3;
    reset role;
    if exists (select 1 from public.strength_sets s where s.workout_id = wa3) then
      raise exception '034 self-test b5: a workout delete left its sets behind';
    end if;

    -- b6. B is untouched throughout.
    if not exists (select 1 from public.sessions_no_strava s where s.id = sb and s.user_id = ub)
       or not exists (select 1 from public.strength_workouts w
                       where w.id = wb and w.user_id = ub and w.session_id is null)
       or exists (select 1 from public.strength_sets s where s.workout_id = wb) then
      raise exception '034 self-test b6: B''s rows changed';
    end if;

    raise exception using errcode = 'SF034', message = 'rollback synthetic rows';
  exception when sqlstate 'SF034' then
    null;
  end;
end $sf034b$;

commit;

notify pgrst, 'reload schema';
