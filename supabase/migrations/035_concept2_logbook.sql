-- 035_concept2_logbook.sql
-- Additive + reversible (035_concept2_logbook_rollback.sql). #1002: a manual
-- push of one live erg session to the Concept2 Logbook.
--
-- NOT auto-applied. Not applied to either project yet. Dev first (SplitIQ
-- dev, niytwgtsclzuhyggvbhd) on Scott's yes; production only on his separate
-- yes, after Concept2 approves the app. On dev, apply 036 straight after this
-- one: 033's purge_account refuses (PU001) while these four per-user tables
-- exist and it does not cover them.
--
-- WHAT THIS DOES
--   1. Refuses to run unless as postgres (owner of backup_snapshot()), with
--      sessions, sessions_no_strava and auth.users present, and with
--      backup_snapshot() still carrying 020's exclusion list.
--   2. Re-creates backup_snapshot() with 020's body, changing ONE thing:
--      v_excluded gains concept2_oauth_state and concept2_tokens. Done BEFORE
--      the tables exist, so there is never a moment a credential table exists
--      and is exported (020's pattern).
--   3. Four tables, all keyed on the verified user id:
--        concept2_tokens       the OAuth credentials. RLS on, NO policy, no
--                              browser grant (strava_tokens' model, 012).
--        concept2_oauth_state  single-use state for the authorize round trip,
--                              sha256(state) plus the chosen weight class.
--                              Same lockdown as the tokens.
--        concept2_connections  what the browser may know: connected, the
--                              weight class, needs_reconnect. Owner SELECT and
--                              UPDATE; the browser may update weight_class and
--                              updated_at only, and can never insert a row or
--                              flip needs_reconnect.
--        concept2_pushes       one row per pushed session: sending, sent or
--                              failed. Owner SELECT only; every write is the
--                              concept2-push edge function's (service_role).
--                              No row means "Not sent".
--      Separate tables, not columns on sessions: the owner policy on sessions
--      covers every command, so a Sent column there could be forged from the
--      browser, and new columns would force a sessions_no_strava redefinition.
--   4. public.concept2_claim_push(p_user_id, p_session_id, p_lease_seconds):
--      the one atomic claim, a single INSERT ... ON CONFLICT DO UPDATE ...
--      WHERE. It takes a session that has no row, a failed one, or a sending
--      one whose lease has run out, and stamps a fresh claim_id; every final
--      write by the edge function is fenced on that claim_id. A sent row is
--      never claimed again (AC5); a live claim is never claimed twice (AC9).
--      SECURITY DEFINER, empty search_path, EXECUTE for service_role only
--      (014's rule). The caller (concept2-push) has already read the session
--      through sessions_no_strava filtered on the JWT's user id.
--   5. An explicit grant select on public.sessions_no_strava to service_role:
--      concept2-push reads the session row through the view, never sessions.
--   6. Self-test SF035 on synthetic rows, rolled back by a sentinel, then
--      catalogue assertions on grants, RLS, policies and the snapshot.
--
-- PRIVACY: concept2_tokens and concept2_oauth_state are never forced (012's
-- header explains why FORCE would protect nothing) and never exported (step
-- 2). concept2_connections and concept2_pushes hold no Concept2 data beyond a
-- Logbook result id, so they stay in the nightly snapshot like sessions.
--
-- Rollback: 035_concept2_logbook_rollback.sql drops the function and the four
-- tables and restores 020's backup_snapshot(). Roll 036 back first (dev).
--
-- APPLY THIS FILE INSIDE ONE TRANSACTION (it opens its own). A failed
-- self-test rolls the whole file back.

begin;

do $$
begin
  if current_user <> 'postgres' then
    raise exception '035 must run as postgres (owner of backup_snapshot()): current_user=%', current_user;
  end if;
  if to_regclass('public.sessions') is null or to_regclass('auth.users') is null then
    raise exception '035: public.sessions and auth.users must exist first';
  end if;
  if to_regclass('public.sessions_no_strava') is null then
    raise exception '035: public.sessions_no_strava is missing (018); concept2-push reads sessions through it';
  end if;
  if to_regprocedure('public.backup_snapshot()') is null
     or position('array[''backup_snapshots'', ''strava_activity_cache'', ''strava_oauth_state'', ''strava_session_links'', ''strava_sync_state'', ''strava_tokens''];'
                 in pg_catalog.pg_get_functiondef('public.backup_snapshot()'::regprocedure)) = 0 then
    raise exception '035: backup_snapshot() does not carry 020''s exclusion list; re-derive this file from the live body first';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 1. backup_snapshot() — 020's body, v_excluded + concept2_oauth_state and
--    concept2_tokens.
-- ---------------------------------------------------------------------------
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
  v_excluded constant text[] := array['backup_snapshots', 'concept2_oauth_state', 'concept2_tokens', 'strava_activity_cache', 'strava_oauth_state', 'strava_session_links', 'strava_sync_state', 'strava_tokens'];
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

-- ---------------------------------------------------------------------------
-- 2. concept2_tokens — the OAuth credential store. One row per connected user.
-- ---------------------------------------------------------------------------
create table public.concept2_tokens (
  user_id       uuid primary key references auth.users (id) on delete cascade,
  access_token  text not null,
  refresh_token text not null,
  expires_at    timestamptz not null,
  scope         text not null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

-- Enabled, no policies, no browser grants. Not FORCED: see the header.
alter table public.concept2_tokens enable row level security;
revoke all on table public.concept2_tokens from public, anon, authenticated;
grant select, insert, update, delete on table public.concept2_tokens to service_role;

comment on table public.concept2_tokens is
  'Concept2 Logbook OAuth credentials (#1002). DELIBERATELY POLICY-LESS: RLS '
  'is enabled, there is no policy of any kind and nothing is granted to anon '
  'or authenticated, so no browser role can reach a row by any path. '
  'service_role (the concept2-* edge functions) reads and writes it; the '
  'nightly backup_snapshot() excludes it by name (035). ADDING A POLICY HERE '
  'IS A SECURITY REGRESSION: it would hand a bearer token that can write to '
  'the athlete''s Logbook to anything holding a session JWT, including any XSS '
  'on the dashboard. The browser reads connection state from '
  'public.concept2_connections instead. A refresh is stored by compare-and-swap '
  'on refresh_token; see supabase/functions/_shared/concept2/tokens.ts.';

-- ---------------------------------------------------------------------------
-- 3. concept2_oauth_state — single-use state for the authorize round trip.
-- ---------------------------------------------------------------------------
create table public.concept2_oauth_state (
  state_hash   text primary key,
  user_id      uuid not null references auth.users (id) on delete cascade,
  weight_class text not null check (weight_class in ('H', 'L')),
  created_at   timestamptz not null default now(),
  redeemed_at  timestamptz
);

alter table public.concept2_oauth_state enable row level security;
revoke all on table public.concept2_oauth_state from public, anon, authenticated;
grant select, insert, update, delete on table public.concept2_oauth_state to service_role;

create index concept2_oauth_state_created_at_idx
  on public.concept2_oauth_state (created_at);

comment on table public.concept2_oauth_state is
  'Single-use state for the Concept2 authorize round trip (#1002), keyed by '
  'sha256(state) so a leaked row does not yield a usable state value, with the '
  'weight class chosen before connecting. DELIBERATELY POLICY-LESS (RLS '
  'enabled, no policies, no grants to anon or authenticated): a browser role '
  'that could read it could enumerate live states and complete another '
  'user''s connect. Excluded from the nightly backup by name (035). Redemption '
  'is one atomic UPDATE ... WHERE redeemed_at IS NULL RETURNING; never '
  'check-then-set. Rows older than an hour are pruned at the top of every '
  'connect.';

-- ---------------------------------------------------------------------------
-- 4. concept2_connections — what the browser may know about the connection.
-- ---------------------------------------------------------------------------
create table public.concept2_connections (
  user_id         uuid primary key references auth.users (id) on delete cascade,
  weight_class    text not null check (weight_class in ('H', 'L')),
  connected_at    timestamptz not null,
  needs_reconnect boolean not null default false,
  updated_at      timestamptz not null default now()
);

alter table public.concept2_connections enable row level security;

-- (select auth.uid()) is evaluated once per statement rather than once per row.
create policy concept2_connections_owner_select on public.concept2_connections
  for select to authenticated
  using (user_id = (select auth.uid()));

create policy concept2_connections_owner_update on public.concept2_connections
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- Revoke ALL once (this also clears Supabase's default grants on a new public
-- table), then give back only what is meant. The browser updates weight_class
-- (AC14) and updated_at, column-level, as 027 does; it can never insert a row,
-- delete one, or flip needs_reconnect. Never grant UPDATE at table level: a
-- table-level grant overrides the column list.
revoke all on table public.concept2_connections from public, anon, authenticated;
grant select on table public.concept2_connections to authenticated;
grant update (weight_class, updated_at) on table public.concept2_connections to authenticated;
grant select, insert, update, delete on table public.concept2_connections to service_role;

comment on table public.concept2_connections is
  'Concept2 Logbook connection state (#1002): the weight class sent with every '
  'push, when it connected, and needs_reconnect (set by concept2-push when the '
  'grant is refused). Owner SELECT and UPDATE under RLS; authenticated may '
  'update weight_class and updated_at only (column-level). Rows are written by '
  'the concept2-oauth-callback edge function and deleted by concept2-connect. '
  'No credential is stored here; those are in concept2_tokens.';

-- ---------------------------------------------------------------------------
-- 5. concept2_pushes — one row per session sent (or being sent) to the Logbook.
-- ---------------------------------------------------------------------------
create table public.concept2_pushes (
  session_id         bigint primary key references public.sessions (id) on delete cascade,
  user_id            uuid not null references auth.users (id) on delete cascade,
  status             text not null check (status in ('sending', 'sent', 'failed')),
  claim_id           uuid not null,
  attempts           integer not null default 1,
  attempt_started_at timestamptz not null default now(),
  sent_at            timestamptz,
  c2_result_id       bigint,
  duplicate          boolean not null default false,
  last_error_code    text,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  constraint concept2_pushes_sent_has_sent_at check (status <> 'sent' or sent_at is not null)
);

create index concept2_pushes_user_id_idx on public.concept2_pushes (user_id);

alter table public.concept2_pushes enable row level security;

create policy concept2_pushes_owner_select on public.concept2_pushes
  for select to authenticated
  using (user_id = (select auth.uid()));

-- Read-only for the browser: a forged "sent" row is impossible because no
-- browser role holds INSERT, UPDATE or DELETE.
revoke all on table public.concept2_pushes from public, anon, authenticated;
grant select on table public.concept2_pushes to authenticated;
grant select, insert, update, delete on table public.concept2_pushes to service_role;

comment on table public.concept2_pushes is
  'One row per session pushed to the Concept2 Logbook (#1002): sending, sent or '
  'failed, the Logbook result id when Concept2 returned one, and the last error '
  'code. No row means not sent. Owner SELECT only; every write is the '
  'concept2-push edge function''s (service_role), claimed through '
  'concept2_claim_push() and fenced on claim_id. Cascades from sessions.';

-- ---------------------------------------------------------------------------
-- 6. concept2_claim_push — the one atomic claim.
-- ---------------------------------------------------------------------------
-- One statement, so two concurrent pushes of one session cannot both win: the
-- second INSERT waits on the first's row lock, then ON CONFLICT re-checks the
-- WHERE against the committed row (a fresh 'sending' row) and updates nothing.
-- A row owned by another account is never claimed, and reads as in_flight so
-- nothing about it is disclosed.
create function public.concept2_claim_push(
  p_user_id       uuid,
  p_session_id    bigint,
  p_lease_seconds integer
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_claim uuid := pg_catalog.gen_random_uuid();
  v_won   uuid;
  v_row   record;
begin
  if p_user_id is null or p_session_id is null
     or p_lease_seconds is null or p_lease_seconds < 1 then
    raise exception 'concept2_claim_push: user id, session id and a positive lease are required'
      using errcode = '22023';
  end if;

  insert into public.concept2_pushes as p (session_id, user_id, status, claim_id)
  values (p_session_id, p_user_id, 'sending', v_claim)
  on conflict (session_id) do update
     set status             = 'sending',
         claim_id           = excluded.claim_id,
         attempts           = p.attempts + 1,
         attempt_started_at = pg_catalog.now(),
         last_error_code    = null,
         updated_at         = pg_catalog.now()
   where p.user_id = p_user_id
     and (p.status = 'failed'
          or (p.status = 'sending'
              and p.attempt_started_at < pg_catalog.now() - pg_catalog.make_interval(secs => p_lease_seconds)))
  returning p.claim_id into v_won;

  if v_won is not null then
    return pg_catalog.jsonb_build_object('outcome', 'claimed', 'claim_id', v_won);
  end if;

  select p.user_id, p.status, p.c2_result_id, p.duplicate
    into v_row
    from public.concept2_pushes p
   where p.session_id = p_session_id;

  if found and v_row.user_id = p_user_id and v_row.status = 'sent' then
    return pg_catalog.jsonb_build_object('outcome', 'sent',
      'c2_result_id', v_row.c2_result_id, 'duplicate', v_row.duplicate);
  end if;
  return pg_catalog.jsonb_build_object('outcome', 'in_flight');
end;
$fn$;

revoke all on function public.concept2_claim_push(uuid, bigint, integer)
  from public, anon, authenticated;
grant execute on function public.concept2_claim_push(uuid, bigint, integer) to service_role;

comment on function public.concept2_claim_push(uuid, bigint, integer) is
  'Claim one session for a Concept2 Logbook push (#1002): {outcome: claimed, '
  'claim_id} when the session has no push row, a failed one, or a sending one '
  'whose lease has expired; {outcome: sent, c2_result_id, duplicate} when it '
  'was already sent; {outcome: in_flight} otherwise, including a row owned by '
  'another account. service_role only; the caller has already checked the '
  'session belongs to p_user_id.';

-- ---------------------------------------------------------------------------
-- 7. concept2-push reads the session through sessions_no_strava, never
--    sessions. Explicit, so the read does not rest on default privileges.
--    The rollback leaves it in place: it may have been held before 035.
-- ---------------------------------------------------------------------------
grant select on public.sessions_no_strava to service_role;

-- ---------------------------------------------------------------------------
-- Self-test SF035 on synthetic users and sessions, in a subtransaction that
-- always rolls back (the 019/020/027/033 pattern). A failed assertion raises a
-- normal error and rolls the whole file back. Invented values only; session
-- labels carry a random tag (production still has a global UNIQUE (date,
-- label) until 022). No real row is read.
-- ---------------------------------------------------------------------------
do $selftest$
declare
  ua      constant uuid := 'f0350000-0000-4000-8000-00000000000a';
  ub      constant uuid := 'f0350000-0000-4000-8000-00000000000b';
  v_tag   text := pg_catalog.replace(pg_catalog.gen_random_uuid()::text, '-', '');
  v_sid   bigint;
  v_sid_b bigint;
  v_c1    uuid;
  v_c2    uuid;
  v_c3    uuid;
  v_n     integer;
  v_att   integer;
  v_err   text;
  v_cid   uuid;
  v_owner uuid;
  v_status text;
  v_raised boolean;
  r       jsonb;
begin
  begin
    insert into auth.users (id) values (ua), (ub);
    insert into public.sessions (user_id, date, type, label, status, source)
    values (ua, '11/20/26', 'erg', 'SF035 erg a ' || v_tag, 'logged', 'bluetooth'),
           (ub, '11/20/26', 'erg', 'SF035 erg b ' || v_tag, 'logged', 'bluetooth');
    select s.id into v_sid from public.sessions_no_strava s
     where s.user_id = ua and s.label = 'SF035 erg a ' || v_tag;
    select s.id into v_sid_b from public.sessions_no_strava s
     where s.user_id = ub and s.label = 'SF035 erg b ' || v_tag;
    if v_sid is null or v_sid_b is null then
      raise exception '035 self-test: fixture sessions were not created';
    end if;

    -- t1. A session with no row is claimed.
    r := public.concept2_claim_push(ua, v_sid, 90);
    if r ->> 'outcome' is distinct from 'claimed' or r ->> 'claim_id' is null then
      raise exception '035 self-test t1: first claim returned %', r;
    end if;
    v_c1 := (r ->> 'claim_id')::uuid;

    -- t2. A live claim is not claimed again (AC9).
    r := public.concept2_claim_push(ua, v_sid, 90);
    if r <> '{"outcome": "in_flight"}'::jsonb then
      raise exception '035 self-test t2: second claim returned %', r;
    end if;
    select p.attempts, p.claim_id into v_att, v_cid
      from public.concept2_pushes p where p.session_id = v_sid;
    if v_att <> 1 or v_cid <> v_c1 then
      raise exception '035 self-test t2: the in-flight row changed (attempts %, claim %)', v_att, v_cid;
    end if;

    -- t3. Another account never claims this account's row, even when stale.
    update public.concept2_pushes
       set attempt_started_at = pg_catalog.now() - interval '10 minutes'
     where session_id = v_sid;
    r := public.concept2_claim_push(ub, v_sid, 90);
    if r <> '{"outcome": "in_flight"}'::jsonb then
      raise exception '035 self-test t3: another account''s claim returned %', r;
    end if;
    select p.claim_id, p.user_id into v_cid, v_owner
      from public.concept2_pushes p where p.session_id = v_sid;
    if v_cid <> v_c1 or v_owner <> ua then
      raise exception '035 self-test t3: another account changed the row';
    end if;

    -- t4. A stale lease is claimed again, with a new claim id.
    r := public.concept2_claim_push(ua, v_sid, 90);
    if r ->> 'outcome' is distinct from 'claimed' or (r ->> 'claim_id')::uuid = v_c1 then
      raise exception '035 self-test t4: stale-lease claim returned %', r;
    end if;
    v_c2 := (r ->> 'claim_id')::uuid;
    select p.attempts into v_att from public.concept2_pushes p where p.session_id = v_sid;
    if v_att <> 2 then
      raise exception '035 self-test t4: attempts is %, want 2', v_att;
    end if;

    -- t5. The claim_id fences final writes: the old claim writes nothing.
    update public.concept2_pushes
       set status = 'failed', last_error_code = 'timeout'
     where session_id = v_sid and claim_id = v_c1;
    get diagnostics v_n = row_count;
    if v_n <> 0 then
      raise exception '035 self-test t5: a superseded claim wrote % rows', v_n;
    end if;
    update public.concept2_pushes
       set status = 'failed', last_error_code = 'timeout'
     where session_id = v_sid and claim_id = v_c2;
    get diagnostics v_n = row_count;
    if v_n <> 1 then
      raise exception '035 self-test t5: the live claim wrote % rows', v_n;
    end if;

    -- t6. A failed row is claimed again and its error is cleared.
    r := public.concept2_claim_push(ua, v_sid, 90);
    if r ->> 'outcome' is distinct from 'claimed' then
      raise exception '035 self-test t6: claim after failure returned %', r;
    end if;
    v_c3 := (r ->> 'claim_id')::uuid;
    select p.attempts, p.last_error_code, p.status into v_att, v_err, v_status
      from public.concept2_pushes p where p.session_id = v_sid;
    if v_att <> 3 or v_err is not null or v_status <> 'sending' then
      raise exception '035 self-test t6: reclaimed row is attempts %, error %, status %', v_att, v_err, v_status;
    end if;

    -- t7. Once sent, never claimed again (AC5), stale or not.
    update public.concept2_pushes
       set status = 'sent', sent_at = pg_catalog.now(), c2_result_id = 903500001
     where session_id = v_sid and claim_id = v_c3;
    r := public.concept2_claim_push(ua, v_sid, 90);
    if r <> '{"outcome": "sent", "c2_result_id": 903500001, "duplicate": false}'::jsonb then
      raise exception '035 self-test t7: claim of a sent row returned %', r;
    end if;
    update public.concept2_pushes
       set attempt_started_at = pg_catalog.now() - interval '1 day'
     where session_id = v_sid;
    r := public.concept2_claim_push(ua, v_sid, 90);
    if r ->> 'outcome' is distinct from 'sent' then
      raise exception '035 self-test t7: claim of a stale sent row returned %', r;
    end if;

    -- t8. Checks: sent needs sent_at; status is one of three; weight class H/L.
    v_raised := false;
    begin
      update public.concept2_pushes set sent_at = null where session_id = v_sid;
    exception when check_violation then
      v_raised := true;
    end;
    if not v_raised then
      raise exception '035 self-test t8: a sent row without sent_at was accepted';
    end if;
    v_raised := false;
    begin
      update public.concept2_pushes set status = 'queued' where session_id = v_sid;
    exception when check_violation then
      v_raised := true;
    end;
    if not v_raised then
      raise exception '035 self-test t8: status queued was accepted';
    end if;
    v_raised := false;
    begin
      insert into public.concept2_connections (user_id, weight_class, connected_at)
      values (ua, 'X', pg_catalog.now());
    exception when check_violation then
      v_raised := true;
    end;
    if not v_raised then
      raise exception '035 self-test t8: weight class X was accepted';
    end if;

    -- t9. Arguments are required.
    begin
      perform public.concept2_claim_push(null, v_sid, 90);
      raise exception '035 self-test t9: a null user id was accepted';
    exception when sqlstate '22023' then null;
    end;
    begin
      perform public.concept2_claim_push(ua, v_sid, 0);
      raise exception '035 self-test t9: a zero lease was accepted';
    exception when sqlstate '22023' then null;
    end;

    -- t10. RLS and grants as the signed-in owner (AC11, AC12, AC14).
    r := public.concept2_claim_push(ub, v_sid_b, 90);
    if r ->> 'outcome' is distinct from 'claimed' then
      raise exception '035 self-test t10: fixture claim for B returned %', r;
    end if;
    insert into public.concept2_connections (user_id, weight_class, connected_at)
    values (ua, 'H', pg_catalog.now()), (ub, 'L', pg_catalog.now());
    insert into public.concept2_tokens (user_id, access_token, refresh_token, expires_at, scope)
    values (ua, 'sf035-not-a-token', 'sf035-not-a-token', pg_catalog.now() + interval '1 hour', 'results:write');
    insert into public.concept2_oauth_state (state_hash, user_id, weight_class)
    values (pg_catalog.md5('sf035-state-' || v_tag), ua, 'H');

    perform pg_catalog.set_config('request.jwt.claim.sub', ua::text, true);
    perform pg_catalog.set_config('request.jwt.claims',
      pg_catalog.json_build_object('sub', ua, 'role', 'authenticated')::text, true);
    set local role authenticated;

    select count(*)::integer into v_n from public.concept2_pushes;
    if v_n <> 1 then
      raise exception '035 self-test t10: A sees % push rows, want only its own', v_n;
    end if;
    select count(*)::integer into v_n from public.concept2_connections;
    if v_n <> 1 then
      raise exception '035 self-test t10: A sees % connection rows, want only its own', v_n;
    end if;
    update public.concept2_connections set weight_class = 'L', updated_at = pg_catalog.now()
     where user_id = ua;
    get diagnostics v_n = row_count;
    if v_n <> 1 then
      raise exception '035 self-test t10: A could not change its own weight class';
    end if;
    update public.concept2_connections set weight_class = 'H' where user_id = ub;
    get diagnostics v_n = row_count;
    if v_n <> 0 then
      raise exception '035 self-test t10: A changed B''s weight class';
    end if;
    begin
      update public.concept2_connections set needs_reconnect = true where user_id = ua;
      raise exception '035 self-test t10: A flipped needs_reconnect';
    exception when insufficient_privilege then null;
    end;
    begin
      insert into public.concept2_connections (user_id, weight_class, connected_at)
      values (ua, 'H', pg_catalog.now());
      raise exception '035 self-test t10: A inserted a connection row';
    exception when insufficient_privilege then null;
    end;
    begin
      update public.concept2_pushes set status = 'sent', sent_at = pg_catalog.now() where session_id = v_sid;
      raise exception '035 self-test t10: A wrote a push row';
    exception when insufficient_privilege then null;
    end;
    begin
      insert into public.concept2_pushes (session_id, user_id, status, claim_id, sent_at)
      values (v_sid, ua, 'sent', pg_catalog.gen_random_uuid(), pg_catalog.now());
      raise exception '035 self-test t10: A inserted a push row';
    exception when insufficient_privilege then null;
    end;
    begin
      perform 1 from public.concept2_tokens;
      raise exception '035 self-test t10: A read concept2_tokens';
    exception when insufficient_privilege then null;
    end;
    begin
      perform 1 from public.concept2_oauth_state;
      raise exception '035 self-test t10: A read concept2_oauth_state';
    exception when insufficient_privilege then null;
    end;
    begin
      perform public.concept2_claim_push(ua, v_sid, 90);
      raise exception '035 self-test t10: A called concept2_claim_push';
    exception when insufficient_privilege then null;
    end;
    reset role;

    -- t11. Deleting the session removes its push row (cascade).
    delete from public.sessions where id = v_sid and user_id = ua;
    select count(*)::integer into v_n from public.concept2_pushes where session_id = v_sid;
    if v_n <> 0 then
      raise exception '035 self-test t11: the push row outlived its session';
    end if;

    raise exception using errcode = 'SF035', message = 'rollback synthetic rows';
  exception when sqlstate 'SF035' then
    null;
  end;

  -- t12. Nothing synthetic survives.
  if exists (select 1 from public.concept2_pushes where user_id in (ua, ub))
     or exists (select 1 from public.concept2_connections where user_id in (ua, ub))
     or exists (select 1 from public.concept2_tokens where user_id in (ua, ub))
     or exists (select 1 from public.concept2_oauth_state where user_id in (ua, ub))
     or exists (select 1 from public.sessions_no_strava where user_id in (ua, ub)) then
    raise exception '035 self-test t12: synthetic rows survived the rollback';
  end if;
end $selftest$;

-- ---------------------------------------------------------------------------
-- Catalogue assertions. The snapshot is checked from its definition only, so
-- no row is read.
-- ---------------------------------------------------------------------------
do $$
declare
  v_rel  text;
  v_priv text;
  fn constant regprocedure := 'public.concept2_claim_push(uuid, bigint, integer)'::regprocedure;
begin
  -- backup_snapshot(): the new exclusion list, definer, owner, grants.
  if position('array[''backup_snapshots'', ''concept2_oauth_state'', ''concept2_tokens'', ''strava_activity_cache'', ''strava_oauth_state'', ''strava_session_links'', ''strava_sync_state'', ''strava_tokens''];'
              in pg_catalog.pg_get_functiondef('public.backup_snapshot()'::regprocedure)) = 0 then
    raise exception '035: backup_snapshot() does not carry the 035 exclusion list';
  end if;
  if has_function_privilege('public', 'public.backup_snapshot()', 'execute')
     or has_function_privilege('anon', 'public.backup_snapshot()', 'execute')
     or has_function_privilege('authenticated', 'public.backup_snapshot()', 'execute')
     or not has_function_privilege('service_role', 'public.backup_snapshot()', 'execute') then
    raise exception '035: backup_snapshot() has wrong EXECUTE (want public/anon/authenticated false, service_role true)';
  end if;
  if not exists (select 1 from pg_catalog.pg_proc p
                  where p.oid = 'public.backup_snapshot()'::regprocedure
                    and p.prosecdef and p.provolatile = 's'
                    and p.proowner = 'postgres'::regrole
                    and p.proconfig @> array['search_path=""']) then
    raise exception '035: backup_snapshot() is not STABLE SECURITY DEFINER owned by postgres with search_path=""';
  end if;

  -- Every table: RLS on and unforced; service_role keeps full DML; anon none.
  foreach v_rel in array array['public.concept2_tokens', 'public.concept2_oauth_state',
                               'public.concept2_connections', 'public.concept2_pushes'] loop
    if not exists (select 1 from pg_catalog.pg_class c
                    where c.oid = v_rel::regclass and c.relrowsecurity and not c.relforcerowsecurity) then
      raise exception '035: % must have RLS enabled and not forced', v_rel;
    end if;
    foreach v_priv in array array['select', 'insert', 'update', 'delete'] loop
      if has_table_privilege('anon', v_rel, v_priv) then
        raise exception '035: anon has % on %', v_priv, v_rel;
      end if;
      if not has_table_privilege('service_role', v_rel, v_priv) then
        raise exception '035: service_role lacks % on % (the edge functions would fail)', v_priv, v_rel;
      end if;
    end loop;
  end loop;

  -- The credential and state tables: no browser privilege, no policy.
  foreach v_rel in array array['public.concept2_tokens', 'public.concept2_oauth_state'] loop
    foreach v_priv in array array['select', 'insert', 'update', 'delete'] loop
      if has_table_privilege('authenticated', v_rel, v_priv) then
        raise exception '035: authenticated has % on %', v_priv, v_rel;
      end if;
    end loop;
    if has_any_column_privilege('authenticated', v_rel, 'select')
       or has_any_column_privilege('authenticated', v_rel, 'update') then
      raise exception '035: authenticated has a column privilege on %', v_rel;
    end if;
  end loop;
  if exists (select 1 from pg_catalog.pg_policies p
              where p.schemaname = 'public'
                and p.tablename in ('concept2_tokens', 'concept2_oauth_state')) then
    raise exception '035: concept2_tokens or concept2_oauth_state has a policy; they must have none';
  end if;

  -- concept2_connections: owner select and update, column-level update only.
  if not has_table_privilege('authenticated', 'public.concept2_connections', 'select')
     or has_table_privilege('authenticated', 'public.concept2_connections', 'insert')
     or has_table_privilege('authenticated', 'public.concept2_connections', 'update')
     or has_table_privilege('authenticated', 'public.concept2_connections', 'delete')
     or not has_column_privilege('authenticated', 'public.concept2_connections', 'weight_class', 'update')
     or not has_column_privilege('authenticated', 'public.concept2_connections', 'updated_at', 'update')
     or has_column_privilege('authenticated', 'public.concept2_connections', 'needs_reconnect', 'update')
     or has_column_privilege('authenticated', 'public.concept2_connections', 'user_id', 'update')
     or has_column_privilege('authenticated', 'public.concept2_connections', 'connected_at', 'update') then
    raise exception '035: concept2_connections has the wrong browser privileges';
  end if;
  if (select count(*) from pg_catalog.pg_policies p
       where p.schemaname = 'public' and p.tablename = 'concept2_connections') <> 2 then
    raise exception '035: concept2_connections must have exactly two policies (owner select, owner update)';
  end if;

  -- concept2_pushes: owner select only.
  if not has_table_privilege('authenticated', 'public.concept2_pushes', 'select')
     or has_table_privilege('authenticated', 'public.concept2_pushes', 'insert')
     or has_table_privilege('authenticated', 'public.concept2_pushes', 'update')
     or has_table_privilege('authenticated', 'public.concept2_pushes', 'delete')
     or has_any_column_privilege('authenticated', 'public.concept2_pushes', 'update')
     or has_any_column_privilege('authenticated', 'public.concept2_pushes', 'insert') then
    raise exception '035: concept2_pushes has the wrong browser privileges';
  end if;
  if (select count(*) from pg_catalog.pg_policies p
       where p.schemaname = 'public' and p.tablename = 'concept2_pushes'
         and p.cmd = 'SELECT') <> 1
     or (select count(*) from pg_catalog.pg_policies p
          where p.schemaname = 'public' and p.tablename = 'concept2_pushes') <> 1 then
    raise exception '035: concept2_pushes must have exactly one policy, for SELECT';
  end if;

  -- concept2_claim_push: definer, empty search path, owner, service_role only.
  if not exists (select 1 from pg_catalog.pg_proc p
                  where p.oid = fn and p.prosecdef
                    and p.proconfig @> array['search_path=""']
                    and pg_catalog.pg_get_userbyid(p.proowner) = 'postgres') then
    raise exception '035: concept2_claim_push must be SECURITY DEFINER, owned by postgres, with an empty search_path';
  end if;
  if exists (select 1 from pg_catalog.pg_proc p, pg_catalog.aclexplode(p.proacl) a
              where p.oid = fn and a.grantee = 0) then
    raise exception '035: PUBLIC can execute concept2_claim_push';
  end if;
  if has_function_privilege('anon', fn, 'execute')
     or has_function_privilege('authenticated', fn, 'execute')
     or not has_function_privilege('service_role', fn, 'execute') then
    raise exception '035: concept2_claim_push has the wrong EXECUTE (want service_role only)';
  end if;

  if not has_table_privilege('service_role', 'public.sessions_no_strava', 'select') then
    raise exception '035: service_role cannot select from sessions_no_strava';
  end if;

  raise notice '035: concept2 tables private or owner-scoped as specified, claim function service_role only, snapshot excludes concept2_oauth_state and concept2_tokens';
end $$;

commit;

notify pgrst, 'reload schema';
