-- 035_concept2_logbook_rollback.sql
-- Reverses 035_concept2_logbook.sql (#1002). NOT auto-applied.
--
-- WHAT IT COSTS. Undeploy concept2-connect, concept2-oauth-callback and
-- concept2-push first, or each answers 502. Dropping concept2_tokens drops
-- every stored Concept2 credential (each user reconnects after a re-apply);
-- dropping concept2_pushes drops the record of which sessions were sent, and
-- the Logbook results themselves stay on Concept2. Export first if that
-- record matters.
--
-- ORDER. Run it only after 036_purge_account_concept2_rollback.sql on dev: a
-- purge_account that still deletes from the concept2 tables would fail on
-- every call once they are gone, so this file refuses while it does. Then:
-- drop the claim function, drop the tables (pushes, connections, state,
-- tokens), and restore 020's backup_snapshot() byte for byte. The tables go
-- before the function is restored, so there is never a moment a credential
-- table exists and is exported. The explicit grant select on
-- sessions_no_strava to service_role is left in place: service_role may have
-- held it before 035, and taking it away could break another reader.
--
-- One transaction (it opens its own), as postgres.

begin;

do $$
begin
  if current_user <> 'postgres' then
    raise exception '035 rollback must run as postgres (owner of backup_snapshot()): current_user=%', current_user;
  end if;
  if to_regprocedure('public.purge_account(uuid, text, boolean, boolean)') is not null
     and position('concept2_' in pg_catalog.pg_get_functiondef(
           'public.purge_account(uuid, text, boolean, boolean)'::regprocedure)) > 0 then
    raise exception '035 rollback: purge_account still deletes from the concept2 tables; run 036_purge_account_concept2_rollback.sql first';
  end if;
end $$;

drop function if exists public.concept2_claim_push(uuid, bigint, integer);
drop table if exists public.concept2_pushes;
drop table if exists public.concept2_connections;
drop table if exists public.concept2_oauth_state;
drop table if exists public.concept2_tokens;

-- 020's backup_snapshot(), byte for byte.
create or replace function public.backup_snapshot()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  -- Tables never exported. backup_snapshots would nest every earlier snapshot.
  -- The strava_* tables hold OAuth credentials and Strava sync state (018).
  -- Coverage relies on the owner bypassing RLS: never FORCE RLS on a public
  -- table (017's self-test refuses it), or that table exports only some rows.
  v_excluded constant text[] := array['backup_snapshots', 'strava_activity_cache', 'strava_oauth_state', 'strava_session_links', 'strava_sync_state', 'strava_tokens'];
  v_rel      text;
  v_count    bigint;
  v_rows     jsonb;
  v_counts   jsonb := '{}'::jsonb;
  v_tables   jsonb := '{}'::jsonb;
begin
  for v_rel in
    select c.relname::text
      from pg_catalog.pg_class c
     where c.relnamespace = 'public'::regnamespace
       and c.relkind in ('r', 'p')
       and not c.relispartition
       and c.relname::text <> all (v_excluded)
     order by c.relname
  loop
    execute format(
      'select count(*), coalesce(jsonb_agg(t), ''[]''::jsonb) from public.%I t',
      v_rel
    ) into v_count, v_rows;
    v_counts := v_counts || jsonb_build_object(v_rel, v_count);
    v_tables := v_tables || jsonb_build_object(v_rel, v_rows);
  end loop;

  return jsonb_build_object(
    'schema_version', 2,
    'exported_at', now(),
    'excluded', to_jsonb(v_excluded),
    'counts', v_counts,
    'tables', v_tables
  );
end;
$function$;

revoke all on function public.backup_snapshot() from public, anon, authenticated;
grant execute on function public.backup_snapshot() to service_role;

-- Read-back from the catalogue only (no snapshot is taken, so no row is read).
do $$
begin
  if position('array[''backup_snapshots'', ''strava_activity_cache'', ''strava_oauth_state'', ''strava_session_links'', ''strava_sync_state'', ''strava_tokens''];'
              in pg_catalog.pg_get_functiondef('public.backup_snapshot()'::regprocedure)) = 0 then
    raise exception '035 rollback: backup_snapshot() does not carry 020''s exclusion list';
  end if;
  if to_regclass('public.concept2_tokens') is not null
     or to_regclass('public.concept2_oauth_state') is not null
     or to_regclass('public.concept2_connections') is not null
     or to_regclass('public.concept2_pushes') is not null then
    raise exception '035 rollback: a concept2 table still exists';
  end if;
  if to_regprocedure('public.concept2_claim_push(uuid, bigint, integer)') is not null then
    raise exception '035 rollback: concept2_claim_push still exists';
  end if;
end $$;

commit;

notify pgrst, 'reload schema';
