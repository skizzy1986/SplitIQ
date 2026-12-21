-- 036_purge_account_concept2_rollback.sql
-- Reverses 036_purge_account_concept2.sql (#1002). NOT auto-applied. SplitIQ
-- dev only, and NEVER production: 036 never goes to production, so there is
-- nothing to reverse there.
--
-- It re-creates purge_account with 033's body byte for byte (20 tables), so
-- run it immediately before 035_concept2_logbook_rollback.sql: while the four
-- concept2 tables still exist, 033's body refuses every call with PU001, by
-- design. create or replace keeps the ACL; the grants are restated anyway.
-- It writes no rows.

begin;

do $$
begin
  if to_regprocedure('public.purge_account(uuid, text, boolean, boolean)') is null then
    raise exception '036 rollback: public.purge_account is not on this project; nothing to reverse (dev only, never production)';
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
    'anchors', 'bp_readings', 'coach_log', 'exercise_prefs', 'injuries',
    'lab_results', 'sample_data_rows', 'sessions', 'strava_activity_cache',
    'strava_oauth_state', 'strava_session_links', 'strava_sync_state',
    'strava_tokens', 'strength_sets', 'strength_workouts',
    'template_exercises', 'templates', 'user_training_settings', 'vitals',
    'workout_assignments'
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
grant execute on function public.purge_account(uuid, text, boolean, boolean) to service_role;

comment on function public.purge_account(uuid, text, boolean, boolean) is
  'SplitIQ dev only (#795): delete every row one account owns in the 20 per-user public tables, so the user can then be deleted in the dashboard. Dry run by default. Needs the account''s email, and a ban for a real run; orphan mode (p_allow_orphan, null email) for an id already deleted. Never reads sessions or strava_*. service_role only.';

do $$
begin
  if position('concept2_' in pg_catalog.pg_get_functiondef(
       'public.purge_account(uuid, text, boolean, boolean)'::regprocedure)) > 0 then
    raise exception '036 rollback: purge_account still covers the concept2 tables';
  end if;
end $$;

commit;

notify pgrst, 'reload schema';
