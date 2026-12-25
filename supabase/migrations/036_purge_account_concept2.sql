-- 036_purge_account_concept2.sql
-- Additive + reversible (#1002). SplitIQ DEV ONLY.
--
-- NOT auto-applied. SplitIQ dev only (niytwgtsclzuhyggvbhd), and NEVER
-- production: 033's purge_account never goes to production (D32), so neither
-- does this. Not applied to any project yet. Apply only on Scott's explicit
-- yes, to dev, straight after 035 (apply order on dev: 035, then 036).
--
-- WHY
--   035 adds four per-user tables (concept2_tokens, concept2_oauth_state,
--   concept2_connections, concept2_pushes). Once they exist, 033's
--   purge_account refuses every call with PU001, because its coverage guard
--   no longer matches the live per-user tables. docs/COORDINATION.md
--   prescribes the fix: a later migration that re-creates purge_account and
--   raises the table count in web/scripts/__tests__/purge-account.test.mjs.
--
-- WHAT THIS DOES
--   1. Refuses to run (raises, nothing written) unless public.invite_codes and
--      public.sample_data_clear(uuid) are on this project (023 and 024, both
--      dev only), 033's purge_account exists, and 035's four tables exist.
--   2. create or replace public.purge_account with 033's body WORD FOR WORD,
--      except: c_covered lists 24 tables instead of 20, and four static
--      deletes, each counted with GET DIAGNOSTICS, run after strava_tokens and
--      before sample_data_rows, in the order concept2_pushes,
--      concept2_oauth_state, concept2_tokens, concept2_connections. Pushes go
--      before sessions, so the count is the row count rather than a cascade.
--      create or replace keeps the function's ACL (sql-createfunction.html);
--      the file still re-revokes from public, anon and authenticated and ends
--      by re-granting service_role.
--   3. Self-test SF036: 033's SF033 on synthetic users with a row in all 24
--      tables, rolled back by a sentinel, then catalogue assertions.
--
-- KNOWN LIMIT: another account's concept2_pushes row that points at this
-- account's session would be removed by the ON DELETE CASCADE from sessions.
-- It cannot arise through the app: concept2-push reads the session filtered on
-- the JWT's user id before it claims, and only service_role can write the
-- table. It is not checked, so the body stays 033's word for word.
--
-- Rollback: 036_purge_account_concept2_rollback.sql re-creates 033's body.
-- Roll it back before 035's rollback.
--
-- APPLY THIS FILE INSIDE ONE TRANSACTION (it opens its own). A failed
-- self-test rolls the whole file back.

begin;

do $$
begin
  if to_regclass('public.invite_codes') is null
     or to_regprocedure('public.sample_data_clear(uuid)') is null then
    raise exception '036: public.invite_codes and public.sample_data_clear(uuid) are not on this project; 036 is for SplitIQ dev only, never production';
  end if;
  if to_regprocedure('public.purge_account(uuid, text, boolean, boolean)') is null then
    raise exception '036: public.purge_account is missing; apply 033 first (dev only, never production)';
  end if;
  if to_regclass('public.concept2_tokens') is null
     or to_regclass('public.concept2_oauth_state') is null
     or to_regclass('public.concept2_connections') is null
     or to_regclass('public.concept2_pushes') is null then
    raise exception '036: the concept2 tables are missing; apply 035 first';
  end if;
  if to_regclass('public.sessions_no_strava') is null then
    raise exception '036: public.sessions_no_strava is missing; the cross-owner guard reads session owners through it';
  end if;
end $$;

create or replace function public.purge_account(
  p_user_id       uuid,
  p_confirm_email text,
  p_dry_run       boolean default true,
  p_allow_orphan  boolean default false
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  -- Every public base table with a user_id column or a foreign key to
  -- auth.users. The CI test and the PU001 guard below both compare against it.
  c_covered constant text[] := array[
    'anchors', 'bp_readings', 'coach_log', 'concept2_connections',
    'concept2_oauth_state', 'concept2_pushes', 'concept2_tokens',
    'exercise_prefs', 'injuries', 'lab_results', 'sample_data_rows',
    'sessions', 'strava_activity_cache', 'strava_oauth_state',
    'strava_session_links', 'strava_sync_state', 'strava_tokens',
    'strength_sets', 'strength_workouts', 'template_exercises', 'templates',
    'user_training_settings', 'vitals', 'workout_assignments'
  ];
  v_exists       boolean;
  v_email        text;
  v_banned_until timestamptz;
  v_meta         jsonb;
  v_invite       jsonb;
  v_invite_row   jsonb;
  v_live         text[];
  v_missing      text[];
  v_gone         text[];
  v_bad          text;
  v_step         text := 'none';
  v_counts       jsonb := '{}'::jsonb;
  v_sets         bigint;
  v_total        bigint;
  n              bigint;
begin
  -- 1. Null checks. A malformed id never gets here: the uuid cast fails first.
  if p_user_id is null or p_dry_run is null or p_allow_orphan is null then
    raise exception 'purge_account: user id, p_dry_run and p_allow_orphan are required'
      using errcode = '22023';
  end if;

  -- 2. The 024 lock key: one load, clear or purge at a time per user.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('sample_data:' || p_user_id::text, 0));

  -- 3. Confirm the account by its email, or require orphan mode.
  select true, u.email::text, u.banned_until, u.raw_app_meta_data
    into v_exists, v_email, v_banned_until, v_meta
    from auth.users u
   where u.id = p_user_id;
  v_exists := coalesce(v_exists, false);

  if v_exists then
    if p_allow_orphan then
      raise exception 'purge_account: the account still exists; orphan mode is only for an id already deleted in the dashboard'
        using errcode = 'PU005';
    end if;
    if p_confirm_email is null or v_email is null
       or pg_catalog.lower(pg_catalog.btrim(p_confirm_email)) <> pg_catalog.lower(v_email) then
      raise exception 'purge_account: the confirmation email does not match this account'
        using errcode = 'PU004';
    end if;
    -- 4. A real run needs the account banned first.
    if not p_dry_run
       and (v_banned_until is null or v_banned_until <= pg_catalog.now()) then
      raise exception 'purge_account: ban the account before a real purge (banned_until must be in the future)'
        using errcode = 'PU003';
    end if;
  else
    if not p_allow_orphan then
      raise exception 'purge_account: no account has this id; to purge rows a deleted account left behind, pass p_allow_orphan => true and a null email'
        using errcode = 'PU005';
    end if;
    if p_confirm_email is not null then
      raise exception 'purge_account: orphan mode takes a null email; there is no account to confirm against'
        using errcode = 'PU005';
    end if;
  end if;

  -- 5. The invite record, for the removal record. invite_codes is only read:
  -- the code stays spent, and a re-invite needs a new code.
  if v_exists then
    v_invite := pg_catalog.jsonb_build_object(
      'invite_id', v_meta ->> 'invite_id', 'bound_email', null,
      'uses', null, 'max_uses', null, 'found', false);
    if v_meta ->> 'invite_id' is not null then
      select pg_catalog.jsonb_build_object(
               'invite_id', c.id, 'bound_email', c.bound_email,
               'uses', c.uses, 'max_uses', c.max_uses, 'found', true)
        into v_invite_row
        from public.invite_codes c
       where c.id::text = v_meta ->> 'invite_id';
      v_invite := coalesce(v_invite_row, v_invite);
    end if;
  end if;

  -- 6. Coverage guard: the live per-user tables must be exactly c_covered.
  select coalesce(pg_catalog.array_agg(c.relname::text order by c.relname), '{}')
    into v_live
    from pg_catalog.pg_class c
    join pg_catalog.pg_namespace ns on ns.oid = c.relnamespace
   where ns.nspname = 'public'
     and c.relkind in ('r', 'p')
     and not c.relispartition
     and (exists (select 1 from pg_catalog.pg_attribute a
                   where a.attrelid = c.oid and a.attname = 'user_id'
                     and a.attnum > 0 and not a.attisdropped)
          or exists (select 1 from pg_catalog.pg_constraint k
                      where k.conrelid = c.oid and k.contype = 'f'
                        and k.confrelid = 'auth.users'::pg_catalog.regclass));
  select pg_catalog.array_agg(x order by x) into v_missing
    from pg_catalog.unnest(v_live) as x where x <> all (c_covered);
  select pg_catalog.array_agg(x order by x) into v_gone
    from pg_catalog.unnest(c_covered) as x where x <> all (v_live);
  if v_missing is not null or v_gone is not null then
    raise exception 'purge_account: the per-user tables changed; not covered: %, no longer present: %',
      coalesce(v_missing, '{}'), coalesce(v_gone, '{}')
      using errcode = 'PU001';
  end if;

  -- 7. Cross-owner guard: a foreign key or trigger would carry a delete into a
  -- row that is not this account's (another account's, or one with a null
  -- user_id). Refuse and name the table; Scott resolves it by hand.
  v_bad := case
    when exists (
      select 1 from public.strength_sets s
        join public.strength_workouts w on w.id = s.workout_id
       where (w.user_id = p_user_id and s.user_id is distinct from p_user_id)
          or (s.user_id = p_user_id and w.user_id is distinct from p_user_id))
      then 'strength_sets'
    -- Deleting this account's workout deletes its linked session (trigger), so
    -- the link must be to a session this account visibly owns.
    when exists (
      select 1 from public.strength_workouts w
       where w.user_id = p_user_id and w.session_id is not null
         and not exists (select 1 from public.sessions_no_strava s
                          where s.id = w.session_id and s.user_id = p_user_id))
      then 'strength_workouts'
    when exists (
      select 1 from public.strength_workouts w
        join public.sessions_no_strava s on s.id = w.session_id
       where s.user_id = p_user_id and w.user_id is distinct from p_user_id)
      then 'strength_workouts'
    when exists (
      select 1 from public.strength_workouts w
        join public.workout_assignments a on a.id = w.assignment_id
       where a.user_id = p_user_id and w.user_id is distinct from p_user_id)
      then 'strength_workouts'
    when exists (
      select 1 from public.strength_workouts w
        join public.templates t on t.id = w.template_id
       where t.user_id = p_user_id and w.user_id is distinct from p_user_id)
      then 'strength_workouts'
    when exists (
      select 1 from public.workout_assignments a
        join public.strength_workouts w on w.id = a.workout_id
       where w.user_id = p_user_id and a.user_id is distinct from p_user_id)
      then 'workout_assignments'
    when exists (
      select 1 from public.workout_assignments a
        join public.templates t on t.id = a.template_id
       where t.user_id = p_user_id and a.user_id is distinct from p_user_id)
      then 'workout_assignments'
    when exists (
      select 1 from public.template_exercises e
        join public.templates t on t.id = e.template_id
       where t.user_id = p_user_id and e.user_id is distinct from p_user_id)
      then 'template_exercises'
    when exists (
      select 1 from public.coach_log b
        join public.coach_log a on a.id = b.supersedes
       where a.user_id = p_user_id and b.user_id is distinct from p_user_id)
      then 'coach_log'
  end;
  if v_bad is not null then
    raise exception 'purge_account: cross-owner reference at %; a purge would change rows outside this account, so resolve it by hand first', v_bad
      using errcode = 'PU002';
  end if;

  -- 8. The deletes, children before parents. Static SQL, one table each.
  begin
    -- Strava first, cache before links (the cache references the links).
    v_step := 'strava_activity_cache';
    delete from public.strava_activity_cache where user_id = p_user_id;
    get diagnostics n = row_count;
    v_counts := v_counts || pg_catalog.jsonb_build_object(v_step, n);

    v_step := 'strava_session_links';
    delete from public.strava_session_links where user_id = p_user_id;
    get diagnostics n = row_count;
    v_counts := v_counts || pg_catalog.jsonb_build_object(v_step, n);

    v_step := 'strava_sync_state';
    delete from public.strava_sync_state where user_id = p_user_id;
    get diagnostics n = row_count;
    v_counts := v_counts || pg_catalog.jsonb_build_object(v_step, n);

    v_step := 'strava_oauth_state';
    delete from public.strava_oauth_state where user_id = p_user_id;
    get diagnostics n = row_count;
    v_counts := v_counts || pg_catalog.jsonb_build_object(v_step, n);

    v_step := 'strava_tokens';
    delete from public.strava_tokens where user_id = p_user_id;
    get diagnostics n = row_count;
    v_counts := v_counts || pg_catalog.jsonb_build_object(v_step, n);

    v_step := 'concept2_pushes';
    delete from public.concept2_pushes where user_id = p_user_id;
    get diagnostics n = row_count;
    v_counts := v_counts || pg_catalog.jsonb_build_object(v_step, n);

    v_step := 'concept2_oauth_state';
    delete from public.concept2_oauth_state where user_id = p_user_id;
    get diagnostics n = row_count;
    v_counts := v_counts || pg_catalog.jsonb_build_object(v_step, n);

    v_step := 'concept2_tokens';
    delete from public.concept2_tokens where user_id = p_user_id;
    get diagnostics n = row_count;
    v_counts := v_counts || pg_catalog.jsonb_build_object(v_step, n);

    v_step := 'concept2_connections';
    delete from public.concept2_connections where user_id = p_user_id;
    get diagnostics n = row_count;
    v_counts := v_counts || pg_catalog.jsonb_build_object(v_step, n);

    v_step := 'sample_data_rows';
    delete from public.sample_data_rows where user_id = p_user_id;
    get diagnostics n = row_count;
    v_counts := v_counts || pg_catalog.jsonb_build_object(v_step, n);

    -- Sessions before workouts: ON DELETE SET NULL clears this account's
    -- strength_workouts.session_id, so the workout delete trigger below finds
    -- no session left to delete, and the count here is every session.
    v_step := 'sessions';
    delete from public.sessions where user_id = p_user_id;
    get diagnostics n = row_count;
    v_counts := v_counts || pg_catalog.jsonb_build_object(v_step, n);

    -- Sets go with their workouts (ON DELETE CASCADE). Their sync trigger then
    -- finds no workout and re-syncs nothing. Counted before, because a
    -- cascaded delete is not in ROW_COUNT.
    v_step := 'strength_sets';
    select pg_catalog.count(*) into v_sets
      from public.strength_sets where user_id = p_user_id;

    v_step := 'strength_workouts';
    delete from public.strength_workouts where user_id = p_user_id;
    get diagnostics n = row_count;
    v_counts := v_counts || pg_catalog.jsonb_build_object(v_step, n);

    -- Deletes none after the cascade (the cross-owner guard keeps every set
    -- of this account inside its own workouts); here so no set can be left.
    v_step := 'strength_sets';
    delete from public.strength_sets where user_id = p_user_id;
    get diagnostics n = row_count;
    v_counts := v_counts || pg_catalog.jsonb_build_object(v_step, v_sets);

    v_step := 'workout_assignments';
    delete from public.workout_assignments where user_id = p_user_id;
    get diagnostics n = row_count;
    v_counts := v_counts || pg_catalog.jsonb_build_object(v_step, n);

    v_step := 'template_exercises';
    delete from public.template_exercises where user_id = p_user_id;
    get diagnostics n = row_count;
    v_counts := v_counts || pg_catalog.jsonb_build_object(v_step, n);

    v_step := 'templates';
    delete from public.templates where user_id = p_user_id;
    get diagnostics n = row_count;
    v_counts := v_counts || pg_catalog.jsonb_build_object(v_step, n);

    v_step := 'vitals';
    delete from public.vitals where user_id = p_user_id;
    get diagnostics n = row_count;
    v_counts := v_counts || pg_catalog.jsonb_build_object(v_step, n);

    v_step := 'exercise_prefs';
    delete from public.exercise_prefs where user_id = p_user_id;
    get diagnostics n = row_count;
    v_counts := v_counts || pg_catalog.jsonb_build_object(v_step, n);

    v_step := 'bp_readings';
    delete from public.bp_readings where user_id = p_user_id;
    get diagnostics n = row_count;
    v_counts := v_counts || pg_catalog.jsonb_build_object(v_step, n);

    v_step := 'injuries';
    delete from public.injuries where user_id = p_user_id;
    get diagnostics n = row_count;
    v_counts := v_counts || pg_catalog.jsonb_build_object(v_step, n);

    v_step := 'lab_results';
    delete from public.lab_results where user_id = p_user_id;
    get diagnostics n = row_count;
    v_counts := v_counts || pg_catalog.jsonb_build_object(v_step, n);

    v_step := 'user_training_settings';
    delete from public.user_training_settings where user_id = p_user_id;
    get diagnostics n = row_count;
    v_counts := v_counts || pg_catalog.jsonb_build_object(v_step, n);

    v_step := 'anchors';
    delete from public.anchors where user_id = p_user_id;
    get diagnostics n = row_count;
    v_counts := v_counts || pg_catalog.jsonb_build_object(v_step, n);

    -- Last, in one statement: the supersedes self-reference is NO ACTION and
    -- not deferrable, so it is checked once, after the whole statement.
    v_step := 'coach_log';
    delete from public.coach_log where user_id = p_user_id;
    get diagnostics n = row_count;
    v_counts := v_counts || pg_catalog.jsonb_build_object(v_step, n);

    if p_dry_run then
      raise exception using errcode = 'PUDRY',
        message = 'purge_account: dry run, every delete rolled back';
    end if;
  exception
    when sqlstate 'PUDRY' then
      null;
    when others then
      raise exception using errcode = 'PU006',
        message = pg_catalog.format(
          'purge_account: failed at %s, nothing was deleted: %s (SQLSTATE %s)',
          v_step, sqlerrm, sqlstate);
  end;

  select coalesce(pg_catalog.sum(e.value::bigint), 0) into v_total
    from pg_catalog.jsonb_each_text(v_counts) as e;

  return pg_catalog.jsonb_build_object(
    'status', case when v_total = 0 then 'nothing_found'
                   when p_dry_run then 'dry_run'
                   else 'purged' end,
    'dry_run', p_dry_run,
    'orphan', not v_exists,
    'user_id', p_user_id,
    'counts', v_counts,
    'total', v_total,
    'invite', v_invite);
end;
$fn$;

revoke all on function public.purge_account(uuid, text, boolean, boolean)
  from public, anon, authenticated;

comment on function public.purge_account(uuid, text, boolean, boolean) is
  'SplitIQ dev only (#795, #1002): delete every row one account owns in the 24 per-user public tables, so the user can then be deleted in the dashboard. Dry run by default. Needs the account''s email, and a ban for a real run; orphan mode (p_allow_orphan, null email) for an id already deleted. Never reads sessions or strava_*. service_role only.';

-- ---------------------------------------------------------------------------
-- Self-test SF036 on synthetic users, in a subtransaction that always rolls
-- back (the 023/024 pattern). A failed assertion raises a normal error and
-- rolls the whole file back. Runs as the migration role, which owns the
-- function, before EXECUTE is granted to anyone.
-- ---------------------------------------------------------------------------
do $selftest$
declare
  ua    constant uuid := 'f0360000-0000-4000-8000-00000000000a';
  ub    constant uuid := 'f0360000-0000-4000-8000-00000000000b';
  uc    constant uuid := 'f0360000-0000-4000-8000-00000000000c';
  ea    constant text := 'sf036-a@invalid.example';
  eb    constant text := 'sf036-b@invalid.example';
  inv_a constant uuid := 'f0360000-0000-4000-8000-0000000001a0';
  c_expect constant jsonb := '{
    "strava_activity_cache": 1, "strava_session_links": 1,
    "strava_sync_state": 1, "strava_oauth_state": 1, "strava_tokens": 1,
    "sample_data_rows": 1, "sessions": 2, "strength_workouts": 1,
    "strength_sets": 2, "workout_assignments": 1, "template_exercises": 1,
    "templates": 1, "vitals": 1, "exercise_prefs": 1, "bp_readings": 1,
    "injuries": 1, "lab_results": 1, "user_training_settings": 1,
    "anchors": 1, "coach_log": 2, "concept2_pushes": 1,
    "concept2_oauth_state": 1, "concept2_tokens": 1, "concept2_connections": 1}';
  u      uuid;
  v_tag  text;
  v_n    integer;
  v_ex   text;
  v_sid  bigint;
  v_tpl  uuid;
  v_asg  uuid;
  v_wk   uuid;
  v_log  uuid;
  v_msg  text;
  r      jsonb;
  rb0    jsonb;
  rb1    jsonb;
begin
  begin
    select min(e.id) into v_ex from public.exercises e;
    if v_ex is null then
      raise exception '036 self-test: the exercise catalogue is empty; exercise_prefs needs one exercise';
    end if;

    insert into public.invite_codes (id, code_hash, max_uses, uses, expires_at, bound_email)
    values (inv_a, md5('sf036-invite-1') || md5('sf036-invite-2'), 1, 1,
            now() + interval '1 day', ea);
    insert into auth.users (id, email, raw_app_meta_data) values
      (ua, ea, jsonb_build_object('tester', true, 'invite_id', inv_a::text)),
      (ub, eb, jsonb_build_object('tester', true));

    -- One row in every covered table for both users; three tables get two.
    foreach u in array array[ua, ub] loop
      v_tag := case when u = ua then 'a' else 'b' end;
      v_tpl := md5('sf036-template-' || v_tag)::uuid;
      v_asg := md5('sf036-assignment-' || v_tag)::uuid;
      v_wk  := md5('sf036-workout-' || v_tag)::uuid;
      v_log := md5('sf036-log-' || v_tag)::uuid;

      insert into public.sessions (user_id, date, type, label, status, source)
      values (u, '11/20/26', 'erg', 'SF036 erg', 'logged', 'sf036');
      select s.id into v_sid from public.sessions_no_strava s
       where s.user_id = u and s.label = 'SF036 erg';
      insert into public.strava_session_links (session_id, user_id, strava_activity_id, origin)
      values (v_sid, u, case when u = ua then 903601 else 903602 end, 'adopted');
      insert into public.strava_activity_cache (session_id, user_id, strava_activity_id, payload)
      values (v_sid, u, case when u = ua then 903601 else 903602 end, '{}'::jsonb);
      insert into public.strava_sync_state (user_id, backfill_from) values (u, date '2026-11-01');
      insert into public.strava_oauth_state (state_hash, user_id) values (md5('sf036-state-' || v_tag), u);
      insert into public.strava_tokens (user_id, athlete_id, access_token, refresh_token, expires_at, scope)
      values (u, 903600, 'sf036-not-a-token', 'sf036-not-a-token', now() + interval '1 hour', 'read');
      insert into public.sample_data_rows (user_id, table_name, row_id) values (u, 'sessions', v_sid::text);
      insert into public.concept2_pushes (session_id, user_id, status, claim_id, sent_at, c2_result_id)
      values (v_sid, u, 'sent', gen_random_uuid(), now(), case when u = ua then 903611 else 903612 end);
      insert into public.concept2_oauth_state (state_hash, user_id, weight_class)
      values (md5('sf036-c2-state-' || v_tag), u, 'H');
      insert into public.concept2_tokens (user_id, access_token, refresh_token, expires_at, scope)
      values (u, 'sf036-not-a-token', 'sf036-not-a-token', now() + interval '1 hour', 'results:write');
      insert into public.concept2_connections (user_id, weight_class, connected_at)
      values (u, 'L', now());

      insert into public.templates (id, user_id, name) values (v_tpl, u, 'SF036 template');
      insert into public.template_exercises (user_id, template_id, exercise_name)
      values (u, v_tpl, 'SF036 exercise');
      insert into public.workout_assignments (id, user_id, template_id) values (v_asg, u, v_tpl);
      insert into public.strength_workouts
        (id, user_id, workout_date, label, status, template_id, assignment_id, started_at, completed_at)
      values (v_wk, u, date '2026-11-21', 'SF036 workout', 'completed', v_tpl, v_asg,
              timestamptz '2026-11-21 08:00+00', timestamptz '2026-11-21 08:50+00');
      update public.workout_assignments set workout_id = v_wk where id = v_asg;
      -- The set trigger turns the completed workout into its Log row.
      insert into public.strength_sets (user_id, workout_id, exercise_name, set_index, weight_kg, reps)
      values (u, v_wk, 'SF036 exercise', 1, 50, 5), (u, v_wk, 'SF036 exercise', 2, 50, 5);

      insert into public.vitals (user_id, date, rhr_bpm) values (u, date '2026-11-20', 50);
      insert into public.exercise_prefs (user_id, exercise_id, rest_seconds) values (u, v_ex, 90);
      insert into public.bp_readings (user_id, measured_at, sys_mmhg, dia_mmhg)
      values (u, timestamptz '2026-11-20 07:00+00', 120, 80);
      insert into public.injuries (user_id, region) values (u, 'SF036 knee');
      insert into public.lab_results (user_id, collected_on, panel, marker, value, unit)
      values (u, date '2026-11-20', 'other', 'SF036', 1, 'u');
      insert into public.user_training_settings (user_id) values (u);
      insert into public.anchors (user_id, key, value) values (u, 'sf036_key', '1');
      -- A supersedes chain inside one account: deleted in one statement.
      insert into public.coach_log (id, user_id, entry_type, body, author)
      values (v_log, u, 'diary', 'SF036 entry', 'scott');
      insert into public.coach_log (user_id, entry_type, body, author, supersedes)
      values (u, 'decision', 'SF036 supersedes', 'scott', v_log);
    end loop;

    -- A session with no owner. It must never be touched.
    insert into public.sessions (user_id, date, type, label, status, source)
    values (null, '11/20/26', 'erg', 'SF036 no owner', 'logged', 'sf036');

    if (select count(*) from public.sessions_no_strava where user_id = ua) <> 2 then
      raise exception '036 self-test: fixture: expected 2 sessions for A (erg and the workout Log row)';
    end if;

    -- t1. Refusals, each before any delete.
    begin
      perform public.purge_account(null, ea);
      raise exception '036 self-test t1: a null id was accepted';
    exception when sqlstate '22023' then null;
    end;
    begin
      perform public.purge_account(ua, ea, null);
      raise exception '036 self-test t1: a null p_dry_run was accepted';
    exception when sqlstate '22023' then null;
    end;
    begin
      perform public.purge_account(ua, eb);
      raise exception '036 self-test t1: another account''s email was accepted';
    exception when sqlstate 'PU004' then null;
    end;
    begin
      perform public.purge_account(ua, null);
      raise exception '036 self-test t1: a null email was accepted for a live account';
    exception when sqlstate 'PU004' then null;
    end;
    begin
      perform public.purge_account(uc, null);
      raise exception '036 self-test t1: an unknown id was accepted without orphan mode';
    exception when sqlstate 'PU005' then null;
    end;
    begin
      perform public.purge_account(ua, null, true, true);
      raise exception '036 self-test t1: orphan mode was accepted for a live account';
    exception when sqlstate 'PU005' then null;
    end;
    begin
      perform public.purge_account(uc, ea, true, true);
      raise exception '036 self-test t1: orphan mode was accepted with an email';
    exception when sqlstate 'PU005' then null;
    end;
    begin
      perform public.purge_account(ua, ea, false);
      raise exception '036 self-test t1: a real purge of an unbanned account was accepted';
    exception when sqlstate 'PU003' then null;
    end;

    -- t2. Dry run: full counts, nothing deleted, email matched loosely.
    r := public.purge_account(ua, '  SF036-A@Invalid.Example ');
    if r ->> 'status' <> 'dry_run' or (r -> 'dry_run')::boolean is not true
       or (r -> 'orphan')::boolean or r -> 'counts' <> c_expect
       or (r ->> 'total')::int <> 27 then
      raise exception '036 self-test t2: dry run reported %', r;
    end if;
    r := public.purge_account(ua, ea);
    if r -> 'counts' <> c_expect
       or (select count(*) from public.sessions_no_strava where user_id = ua) <> 2
       or (select count(*) from public.coach_log where user_id = ua) <> 2 then
      raise exception '036 self-test t2: the dry run deleted something';
    end if;
    rb0 := public.purge_account(ub, eb);
    if rb0 -> 'counts' <> c_expect then
      raise exception '036 self-test t2: B fixture counts are %', rb0;
    end if;

    -- t3. Coverage guard: a new per-user table that the purge does not cover.
    begin
      create table public.sf036_probe (user_id uuid);
      perform public.purge_account(ua, ea);
      raise exception '036 self-test t3: an uncovered per-user table was not refused';
    exception when sqlstate 'PU001' then
      get stacked diagnostics v_msg = message_text;
      if position('sf036_probe' in v_msg) = 0 then
        raise exception '036 self-test t3: PU001 did not name the table (%)', v_msg;
      end if;
    end;

    -- t4. Cross-owner guard: B's rows that point at A's rows.
    begin
      insert into public.coach_log (user_id, entry_type, body, author, supersedes)
      values (ub, 'decision', 'SF036 cross-owner', 'scott', md5('sf036-log-a')::uuid);
      perform public.purge_account(ua, ea);
      raise exception '036 self-test t4: a cross-owner coach_log reference was not refused';
    exception when sqlstate 'PU002' then
      get stacked diagnostics v_msg = message_text;
      if position('coach_log' in v_msg) = 0 then
        raise exception '036 self-test t4: PU002 did not name coach_log (%)', v_msg;
      end if;
    end;
    begin
      insert into public.template_exercises (user_id, template_id, exercise_name)
      values (ub, md5('sf036-template-a')::uuid, 'SF036 cross-owner');
      perform public.purge_account(ua, ea);
      raise exception '036 self-test t4: a cross-owner template_exercises row was not refused';
    exception when sqlstate 'PU002' then
      get stacked diagnostics v_msg = message_text;
      if position('template_exercises' in v_msg) = 0 then
        raise exception '036 self-test t4: PU002 did not name template_exercises (%)', v_msg;
      end if;
    end;
    -- Pairs with no same-owner foreign key (#935's 034 adds one only for
    -- workout -> session and set -> workout), so these stay reachable.
    begin
      update public.strength_workouts set template_id = md5('sf036-template-a')::uuid
       where id = md5('sf036-workout-b')::uuid;
      perform public.purge_account(ua, ea);
      raise exception '036 self-test t4: B''s workout on A''s template was not refused';
    exception when sqlstate 'PU002' then
      get stacked diagnostics v_msg = message_text;
      if position('strength_workouts' in v_msg) = 0 then
        raise exception '036 self-test t4: PU002 did not name strength_workouts (%)', v_msg;
      end if;
    end;
    begin
      update public.workout_assignments set workout_id = md5('sf036-workout-a')::uuid
       where id = md5('sf036-assignment-b')::uuid;
      perform public.purge_account(ua, ea);
      raise exception '036 self-test t4: B''s assignment pointing at A''s workout was not refused';
    exception when sqlstate 'PU002' then
      get stacked diagnostics v_msg = message_text;
      if position('workout_assignments' in v_msg) = 0 then
        raise exception '036 self-test t4: PU002 did not name workout_assignments (%)', v_msg;
      end if;
    end;

    -- t5. Any other error becomes PU006, names the table, and rolls back.
    begin
      create function public.sf036_boom() returns trigger
      language plpgsql set search_path = '' as $boom$
      begin
        raise exception 'sf036 boom';
      end;
      $boom$;
      create trigger sf036_boom before delete on public.vitals
        for each row execute function public.sf036_boom();
      perform public.purge_account(ua, ea);
      raise exception '036 self-test t5: an error in a delete was not reported';
    exception when sqlstate 'PU006' then
      get stacked diagnostics v_msg = message_text;
      if position('failed at vitals' in v_msg) = 0 then
        raise exception '036 self-test t5: PU006 did not name vitals (%)', v_msg;
      end if;
    end;
    if public.purge_account(ua, ea) -> 'counts' <> c_expect then
      raise exception '036 self-test t5: a failed purge left a change behind';
    end if;

    -- t6. Negative control: the dashboard delete fails while A has rows
    -- (anchors and coach_log are NO ACTION).
    begin
      delete from auth.users where id = ua;
      raise exception '036 self-test t6: auth user A was deleted while it still had rows';
    exception when foreign_key_violation then null;
    end;

    -- t7. Ban, then the real purge: the same counts as the dry run, and the
    -- invite record.
    update auth.users set banned_until = now() + interval '876000 hours' where id = ua;
    r := public.purge_account(ua, ea, false);
    if r ->> 'status' <> 'purged' or (r -> 'dry_run')::boolean
       or r -> 'counts' <> c_expect or (r ->> 'total')::int <> 27 then
      raise exception '036 self-test t7: real purge reported %', r;
    end if;
    if r -> 'invite' <> jsonb_build_object('invite_id', inv_a, 'bound_email', ea,
                                           'uses', 1, 'max_uses', 1, 'found', true) then
      raise exception '036 self-test t7: invite record was %', r -> 'invite';
    end if;

    -- t8. Nothing of A is left, and a second run deletes 0 everywhere.
    r := public.purge_account(ua, ea, false);
    if r ->> 'status' <> 'nothing_found' or (r ->> 'total')::int <> 0
       or (select count(*) from jsonb_object_keys(r -> 'counts')) <> 24
       or exists (select 1 from jsonb_each_text(r -> 'counts') e where e.value <> '0') then
      raise exception '036 self-test t8: a second run reported %', r;
    end if;
    if exists (select 1 from public.sessions_no_strava where user_id = ua)
       or exists (select 1 from public.strength_workouts where user_id = ua)
       or exists (select 1 from public.strength_sets where user_id = ua)
       or exists (select 1 from public.coach_log where user_id = ua)
       or exists (select 1 from public.anchors where user_id = ua)
       or exists (select 1 from public.templates where user_id = ua)
       or exists (select 1 from public.vitals where user_id = ua) then
      raise exception '036 self-test t8: a row of A survived the purge';
    end if;

    -- t9. B is untouched: the same counts before and after.
    rb1 := public.purge_account(ub, eb);
    if rb1 -> 'counts' <> rb0 -> 'counts' or rb1 -> 'counts' <> c_expect then
      raise exception '036 self-test t9: B changed (% then %)', rb0, rb1;
    end if;

    -- t10. The session with no owner is untouched.
    if (select count(*) from public.sessions_no_strava
         where user_id is null and label = 'SF036 no owner') <> 1 then
      raise exception '036 self-test t10: a session with a null user_id was touched';
    end if;

    -- t11. The dashboard delete now succeeds; then orphan mode.
    delete from auth.users where id = ua;
    get diagnostics v_n = row_count;
    if v_n <> 1 then
      raise exception '036 self-test t11: auth user A was not deleted after the purge';
    end if;
    begin
      perform public.purge_account(ua, ea);
      raise exception '036 self-test t11: a deleted account was purged without orphan mode';
    exception when sqlstate 'PU005' then null;
    end;
    insert into public.vitals (user_id, date, rhr_bpm) values (ua, date '2026-11-22', 51);
    r := public.purge_account(ua, null, false, true);
    if r ->> 'status' <> 'purged' or (r -> 'orphan')::boolean is not true
       or (r -> 'counts' ->> 'vitals')::int <> 1 or (r ->> 'total')::int <> 1
       or r -> 'invite' <> 'null'::jsonb then
      raise exception '036 self-test t11: orphan purge reported %', r;
    end if;
    r := public.purge_account(ua, null, false, true);
    if r ->> 'status' <> 'nothing_found' then
      raise exception '036 self-test t11: a second orphan purge reported %', r;
    end if;
    r := public.purge_account(uc, null, true, true);
    if r ->> 'status' <> 'nothing_found' or (r ->> 'total')::int <> 0 then
      raise exception '036 self-test t11: an id that matches nothing reported %', r;
    end if;

    -- t12. The invite stays spent: invite_codes was only read.
    if (select c.uses from public.invite_codes c where c.id = inv_a) <> 1
       or (select c.max_uses from public.invite_codes c where c.id = inv_a) <> 1 then
      raise exception '036 self-test t12: the invite code changed';
    end if;

    raise exception using errcode = 'SF036', message = 'rollback synthetic rows';
  exception when sqlstate 'SF036' then
    null;
  end;
end $selftest$;

grant execute on function public.purge_account(uuid, text, boolean, boolean) to service_role;

-- Catalogue assertions: definer, empty search path, owner, service_role the
-- only caller, and the body covers the concept2 tables.
do $$
declare
  fn constant regprocedure := 'public.purge_account(uuid, text, boolean, boolean)'::regprocedure;
begin
  if not exists (select 1 from pg_catalog.pg_proc p
                  where p.oid = fn and p.prosecdef
                    and p.proconfig @> array['search_path=""']
                    and pg_catalog.pg_get_userbyid(p.proowner) = 'postgres') then
    raise exception '036 self-test: purge_account must be SECURITY DEFINER, owned by postgres, with an empty search_path';
  end if;
  if exists (select 1 from pg_catalog.pg_proc p, pg_catalog.aclexplode(p.proacl) a
              where p.oid = fn and a.grantee = 0) then
    raise exception '036 self-test: PUBLIC can execute purge_account';
  end if;
  if has_function_privilege('anon', fn, 'execute')
     or has_function_privilege('authenticated', fn, 'execute') then
    raise exception '036 self-test: a browser role can execute purge_account';
  end if;
  if not has_function_privilege('service_role', fn, 'execute') then
    raise exception '036 self-test: service_role cannot execute purge_account';
  end if;
  if position('delete from public.concept2_pushes where user_id = p_user_id' in pg_catalog.pg_get_functiondef(fn)) = 0 then
    raise exception '036 self-test: purge_account does not delete from concept2_pushes';
  end if;
  if to_regclass('public.sf036_probe') is not null
     or to_regprocedure('public.sf036_boom()') is not null then
    raise exception '036 self-test: a self-test object survived the rollback';
  end if;
end $$;

commit;

notify pgrst, 'reload schema';
