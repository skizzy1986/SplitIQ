-- 034_strength_sync_owner_scope_rollback.sql
-- Reverses 034_strength_sync_owner_scope.sql (#935). NOT auto-applied.
--
-- This RE-OPENS the #935 gap: the sync functions lose their owner check and
-- the links lose their same-owner keys. Run it only on Scott's word, and only
-- to undo a 034 apply.
--
-- Order of operations, in one transaction:
--   1. Refuses to run unless 034 is what is live: its two foreign keys exist
--      and md5(prosrc) of both functions is 034's.
--   2. Re-adds the single-column keys:
--        strength_workouts_session_id_fkey (session_id) -> sessions (id)
--          ON DELETE SET NULL
--        strength_sets_workout_id_fkey (workout_id) -> strength_workouts (id)
--          ON DELETE CASCADE
--   3. Drops 034's two same-owner keys, then its two (id, user_id) unique keys.
--      No CASCADE: if a later migration has a key that needs one of them
--      (#650's captured_series may), the drop fails and nothing changes.
--   4. CREATE OR REPLACE of both functions with the bodies from before 034
--      (022's fn_sync_strength_session and 007's trg_strength_workout_sync, as
--      live on dev on 4 Dec 2026). The owner and the ACL stay as they are.
--   5. Catalogue self-test: md5(prosrc) is back to the pre-034 values, and the
--      keys are as they were before 034.
-- It writes no rows.

begin;

do $$
begin
  if to_regclass('public.strength_workouts') is null
     or not exists (select 1 from pg_catalog.pg_constraint
                     where conrelid = 'public.strength_workouts'::regclass
                       and conname = 'strength_workouts_session_owner_fkey')
     or not exists (select 1 from pg_catalog.pg_constraint
                     where conrelid = 'public.strength_sets'::regclass
                       and conname = 'strength_sets_workout_owner_fkey') then
    raise exception '034 rollback: 034''s same-owner keys are not on this project; nothing to undo';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p
       where p.oid = to_regprocedure('public.fn_sync_strength_session(uuid)'))
     is distinct from '152272324ee2b8f26330dcd2e52b509c'
     or (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p
          where p.oid = to_regprocedure('public.trg_strength_workout_sync()'))
     is distinct from '71f4531a2278d0fba0e0b0907a0365d9' then
    raise exception '034 rollback: the sync functions are not 034''s bodies; a later migration changed them, so stop and compare';
  end if;
end $$;

lock table public.sessions, public.strength_workouts in access exclusive mode;
lock table public.strength_sets in share row exclusive mode;

alter table public.strength_workouts
  add constraint strength_workouts_session_id_fkey
  foreign key (session_id) references public.sessions (id) on delete set null;
alter table public.strength_sets
  add constraint strength_sets_workout_id_fkey
  foreign key (workout_id) references public.strength_workouts (id) on delete cascade;

alter table public.strength_workouts
  drop constraint strength_workouts_session_owner_fkey;
alter table public.strength_sets
  drop constraint strength_sets_workout_owner_fkey;
alter table public.strength_workouts
  drop constraint strength_workouts_id_user_id_key;
alter table public.sessions
  drop constraint sessions_id_user_id_key;

-- fn_sync_strength_session: the definition before 034 (022's, verbatim)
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
      delete from public.sessions where id = w.session_id;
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
    where s.workout_id = w_id and s.is_warmup = false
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

-- trg_strength_workout_sync: the definition before 034 (007's, verbatim)
CREATE OR REPLACE FUNCTION public.trg_strength_workout_sync()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if tg_op = 'DELETE' then
    if old.session_id is not null then
      delete from public.sessions where id = old.session_id;
    end if;
    return old;
  end if;
  perform public.fn_sync_strength_session(new.id);
  return new;
end; $function$;

-- Catalogue self-test: the bodies and the keys are as they were before 034.
do $$
declare
  sw constant regclass := 'public.strength_workouts'::regclass;
  ss constant regclass := 'public.strength_sets'::regclass;
begin
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p
       where p.oid = 'public.fn_sync_strength_session(uuid)'::regprocedure)
       <> '610f36f6b796e136052d2f416ffee23c'
     or (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p
          where p.oid = 'public.trg_strength_workout_sync()'::regprocedure)
       <> '5052f3366d5327e36ca5243c91e1fa84' then
    raise exception '034 rollback self-test: the function bodies are not the pre-034 ones';
  end if;
  if not exists (select 1 from pg_catalog.pg_constraint c
                  where c.conrelid = sw and c.conname = 'strength_workouts_session_id_fkey'
                    and c.contype = 'f' and c.confdeltype = 'n' and c.confdelsetcols is null)
     or not exists (select 1 from pg_catalog.pg_constraint c
                     where c.conrelid = ss and c.conname = 'strength_sets_workout_id_fkey'
                       and c.contype = 'f' and c.confdeltype = 'c') then
    raise exception '034 rollback self-test: the single-column keys are not back';
  end if;
  if exists (select 1 from pg_catalog.pg_constraint c
              where c.conname in ('strength_workouts_session_owner_fkey',
                                  'strength_sets_workout_owner_fkey',
                                  'strength_workouts_id_user_id_key',
                                  'sessions_id_user_id_key')
                and c.conrelid in ('public.sessions'::regclass, sw, ss)) then
    raise exception '034 rollback self-test: a 034 key is still there';
  end if;
end $$;

commit;

notify pgrst, 'reload schema';
