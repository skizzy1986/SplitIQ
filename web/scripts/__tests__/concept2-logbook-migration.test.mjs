// @vitest-environment node
//
// Static contract for #1002, migration 035: the Concept2 Logbook tables, the
// claim function and the backup exclusion. CI has no database, so this reads
// the SQL from disk. 035's own self-test (SF035) runs on apply, after Scott's
// yes; 036 (the purge_account extension) is covered by purge-account.test.mjs.
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const migrationsDir = resolve(here, '../../../supabase/migrations');
const read = (name) => readFileSync(resolve(migrationsDir, name), 'utf8');
const squash = (text) =>
  text.replace(/--.*$/gm, '').toLowerCase().replace(/\s+/g, ' ').trim();

const raw = read('035_concept2_logbook.sql');
const sql = squash(raw);
const rbRaw = read('035_concept2_logbook_rollback.sql');
const rb = squash(rbRaw);
const sql020 = squash(read('020_strava_activity_cache.sql'));
const manifest = JSON.parse(read('manifest.json'));

const PRIVATE = ['concept2_tokens', 'concept2_oauth_state'];
const ALL = [...PRIVATE, 'concept2_connections', 'concept2_pushes'];

/** The backup_snapshot() definition through its grant, as squashed text. */
function backupBlock(text) {
  const start = text.indexOf(
    'create or replace function public.backup_snapshot()'
  );
  const endMarker =
    'grant execute on function public.backup_snapshot() to service_role;';
  return text.slice(start, text.indexOf(endMarker, start) + endMarker.length);
}

/** The CREATE TABLE statement for one table. */
function tableDdl(name) {
  const start = sql.indexOf(`create table public.${name} (`);
  return start === -1 ? '' : sql.slice(start, sql.indexOf(');', start) + 2);
}

const policies = [
  ...sql.matchAll(
    /create policy ([a-z0-9_]+) on public\.([a-z0-9_]+) ([^;]*);/g
  ),
].map((m) => ({ name: m[1], table: m[2], rest: m[3] }));

const grants = [...sql.matchAll(/\bgrant [^;]*;/g)].map((m) => m[0]);

describe('035 concept2 logbook: migration shape', () => {
  it('is one transaction that reloads the PostgREST schema cache', () => {
    expect(sql.startsWith('begin;')).toBe(true);
    expect(sql.endsWith("notify pgrst, 'reload schema';")).toBe(true);
    expect(sql.indexOf('commit;')).toBeLessThan(
      sql.indexOf("notify pgrst, 'reload schema';")
    );
  });

  it('header: NOT auto-applied, #1002, dev first, 036 next', () => {
    const header = raw.split('\nbegin;')[0];
    expect(header).toMatch(/NOT auto-applied/);
    expect(header).toMatch(/#1002/);
    expect(header).toMatch(/Dev first/);
    expect(header).toMatch(/apply 036 straight after/);
    expect(header).toMatch(/Rollback: 035_concept2_logbook_rollback\.sql/);
  });

  it('pre-checks sessions, auth.users and the 020 snapshot body before writing anything', () => {
    const guard = sql.slice(
      sql.indexOf('do $$ begin'),
      sql.indexOf('end $$;') + 7
    );
    expect(guard).toContain("to_regclass('public.sessions') is null");
    expect(guard).toContain("to_regclass('auth.users') is null");
    expect(guard).toContain("current_user <> 'postgres'");
    expect(guard).toContain(
      "array[''backup_snapshots'', ''strava_activity_cache''"
    );
    expect(sql.indexOf(guard)).toBeLessThan(sql.indexOf('create table'));
  });

  it('never forces RLS and never reads sessions or a strava_* table', () => {
    expect(sql).not.toMatch(/force row level security/);
    expect(sql).not.toMatch(/bypassrls/);
    expect(sql).not.toMatch(
      /(?<!delete )\b(from|join)\s+public\.(sessions\b(?!_no_strava)|strava_)/
    );
  });
});

describe('035: backup_snapshot() excludes the credential tables (AC11)', () => {
  const b035 = backupBlock(sql);
  const b020 = backupBlock(sql020);

  it("is 020's body word for word except the v_excluded line", () => {
    expect(b035).not.toBe('');
    expect(b035).toBe(
      b020.replace(
        "array['backup_snapshots', 'strava_activity_cache'",
        "array['backup_snapshots', 'concept2_oauth_state', 'concept2_tokens', 'strava_activity_cache'"
      )
    );
  });

  it('keeps the six earlier names and adds the two concept2 private tables, not the browser-visible two', () => {
    const list = b035
      .match(/v_excluded constant text\[\] := array\[([^\]]*)\]/)[1]
      .split(',')
      .map((x) => x.trim().replace(/^'|'$/g, ''));
    expect(list).toEqual([
      'backup_snapshots',
      'concept2_oauth_state',
      'concept2_tokens',
      'strava_activity_cache',
      'strava_oauth_state',
      'strava_session_links',
      'strava_sync_state',
      'strava_tokens',
    ]);
  });

  it('re-creates the snapshot before any concept2 table exists', () => {
    expect(sql.indexOf(b035)).toBeLessThan(
      sql.indexOf('create table public.concept2_tokens')
    );
  });
});

describe('035: tables, RLS and grants (AC11, AC12, AC14)', () => {
  it('creates the four tables, each keyed on auth.users with on delete cascade', () => {
    for (const t of ALL) {
      const ddl = tableDdl(t);
      expect(ddl, t).not.toBe('');
      expect(ddl, t).toMatch(
        /user_id uuid (primary key|not null) references auth\.users \(id\) on delete cascade/
      );
      expect(sql).toContain(
        `alter table public.${t} enable row level security;`
      );
      expect(sql).toContain(
        `revoke all on table public.${t} from public, anon, authenticated;`
      );
      expect(sql).toContain(
        `grant select, insert, update, delete on table public.${t} to service_role;`
      );
    }
  });

  it('tokens and OAuth state: no policy and no browser grant of any kind', () => {
    for (const t of PRIVATE) {
      expect(policies.filter((p) => p.table === t)).toEqual([]);
      expect(
        grants.filter(
          (g) =>
            g.includes(`public.${t} `) && /\b(anon|authenticated)\b/.test(g)
        )
      ).toEqual([]);
    }
    expect(tableDdl('concept2_oauth_state')).toContain(
      "weight_class text not null check (weight_class in ('h', 'l'))"
    );
    expect(sql).toContain(
      'create index concept2_oauth_state_created_at_idx on public.concept2_oauth_state (created_at);'
    );
  });

  it('connections: owner select and update keyed on auth.uid(), column-level update of weight_class only', () => {
    const own = policies.filter((p) => p.table === 'concept2_connections');
    expect(own.map((p) => p.rest)).toEqual([
      'for select to authenticated using (user_id = (select auth.uid()))',
      'for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()))',
    ]);
    const browser = grants.filter(
      (g) =>
        g.includes('public.concept2_connections') &&
        /\b(anon|authenticated)\b/.test(g)
    );
    expect(browser).toEqual([
      'grant select on table public.concept2_connections to authenticated;',
      'grant update (weight_class, updated_at) on table public.concept2_connections to authenticated;',
    ]);
    expect(tableDdl('concept2_connections')).toContain(
      'needs_reconnect boolean not null default false'
    );
  });

  it('pushes: owner select only, cascades from sessions, sent needs sent_at', () => {
    const own = policies.filter((p) => p.table === 'concept2_pushes');
    expect(own.map((p) => p.rest)).toEqual([
      'for select to authenticated using (user_id = (select auth.uid()))',
    ]);
    const browser = grants.filter(
      (g) =>
        g.includes('public.concept2_pushes') &&
        /\b(anon|authenticated)\b/.test(g)
    );
    expect(browser).toEqual([
      'grant select on table public.concept2_pushes to authenticated;',
    ]);
    const ddl = tableDdl('concept2_pushes');
    expect(ddl).toContain(
      'session_id bigint primary key references public.sessions (id) on delete cascade'
    );
    expect(ddl).toContain(
      "status text not null check (status in ('sending', 'sent', 'failed'))"
    );
    expect(ddl).toContain('claim_id uuid not null');
    expect(ddl).toContain("check (status <> 'sent' or sent_at is not null)");
    expect(sql).toContain(
      'create index concept2_pushes_user_id_idx on public.concept2_pushes (user_id);'
    );
  });

  it('every policy is for authenticated and keyed on (select auth.uid())', () => {
    expect(policies).toHaveLength(3);
    for (const p of policies) {
      expect(p.rest).toMatch(
        /^for (select|update) to authenticated using \(user_id = \(select auth\.uid\(\)\)\)/
      );
    }
  });

  it('grants select on sessions_no_strava to service_role (push reads through it)', () => {
    expect(sql).toContain(
      'grant select on public.sessions_no_strava to service_role;'
    );
  });
});

describe('035: concept2_claim_push (AC5, AC9)', () => {
  const start = sql.indexOf('create function public.concept2_claim_push(');
  const fn = sql.slice(start, sql.indexOf('$fn$;', start));

  it('is SECURITY DEFINER with an empty search_path', () => {
    expect(start).toBeGreaterThan(-1);
    expect(fn).toContain('security definer');
    expect(fn).toContain("set search_path = ''");
  });

  it('claims in one INSERT ... ON CONFLICT DO UPDATE ... WHERE, owner-only, failed or stale sending', () => {
    expect([...fn.matchAll(/\binsert into\b/g)]).toHaveLength(1);
    expect(fn).toContain(
      "insert into public.concept2_pushes as p (session_id, user_id, status, claim_id) values (p_session_id, p_user_id, 'sending', v_claim) on conflict (session_id) do update"
    );
    expect(fn).toContain(
      "where p.user_id = p_user_id and (p.status = 'failed' or (p.status = 'sending' and p.attempt_started_at < pg_catalog.now() - pg_catalog.make_interval(secs => p_lease_seconds)))"
    );
    expect(fn).toContain('claim_id = excluded.claim_id');
    expect(fn).toContain('attempts = p.attempts + 1');
    expect(fn).toContain('last_error_code = null');
    expect(fn).not.toMatch(/\bupdate public\.|\bdelete from\b/);
  });

  it('answers claimed, sent or in_flight, and a row owned by another account is in_flight', () => {
    expect(fn).toContain("'outcome', 'claimed', 'claim_id', v_won");
    expect(fn).toContain(
      "if found and v_row.user_id = p_user_id and v_row.status = 'sent' then"
    );
    expect(fn).toContain("'outcome', 'in_flight'");
  });

  it('EXECUTE for service_role only (014)', () => {
    expect(sql).toContain(
      'revoke all on function public.concept2_claim_push(uuid, bigint, integer) from public, anon, authenticated;'
    );
    const fnGrants = grants.filter((g) => g.includes('concept2_claim_push'));
    expect(fnGrants).toEqual([
      'grant execute on function public.concept2_claim_push(uuid, bigint, integer) to service_role;',
    ]);
  });
});

describe('035: self-test SF035 and catalogue assertions', () => {
  const selfTest = sql.slice(
    sql.indexOf('do $selftest$'),
    sql.indexOf('end $selftest$;')
  );

  it('runs t1-t12 on synthetic rows and rolls back by a sentinel', () => {
    expect(selfTest).toContain("'f0350000-0000-4000-8000-00000000000a'");
    for (let i = 1; i <= 12; i++)
      expect(raw).toMatch(new RegExp(`-- t${i}\\. `));
    expect(selfTest).toContain("raise exception using errcode = 'sf035'");
    expect(sql).toContain("exception when sqlstate 'sf035' then null; end;");
  });

  it('covers claim, in_flight, stale lease, claim fence, failed reclaim and sent (AC5, AC9)', () => {
    expect(selfTest).toContain('r <> \'{"outcome": "in_flight"}\'::jsonb');
    expect(selfTest).toContain("interval '10 minutes'");
    expect(selfTest).toContain('where session_id = v_sid and claim_id = v_c1;');
    expect(selfTest).toContain(
      `'{"outcome": "sent", "c2_result_id": 903500001, "duplicate": false}'::jsonb`
    );
  });

  it('checks RLS and grants as a signed-in owner (AC11, AC12, AC14)', () => {
    expect(selfTest).toContain('set local role authenticated;');
    expect(selfTest).toContain('reset role;');
    expect(selfTest).toContain(
      'update public.concept2_connections set needs_reconnect = true'
    );
    expect(selfTest).toContain('perform 1 from public.concept2_tokens;');
    expect(
      [...selfTest.matchAll(/when insufficient_privilege then null;/g)].length
    ).toBeGreaterThanOrEqual(7);
  });

  it('asserts grants and policies from the catalogue with has_*_privilege', () => {
    const cat = sql.slice(sql.lastIndexOf('do $$ declare v_rel text;'));
    expect(cat).toContain(
      "has_column_privilege('authenticated', 'public.concept2_connections', 'needs_reconnect', 'update')"
    );
    expect(cat).toContain(
      "has_function_privilege('authenticated', fn, 'execute')"
    );
    expect(cat).toContain(
      "not has_function_privilege('service_role', fn, 'execute')"
    );
    expect(cat).toContain('a.grantee = 0');
    expect(cat).toContain('not c.relforcerowsecurity');
  });
});

describe('035 rollback', () => {
  it('one transaction, NOT auto-applied, refuses while 036 is in place', () => {
    expect(rbRaw).toMatch(/NOT auto-applied/);
    expect(rb.startsWith('begin;')).toBe(true);
    expect(rb.endsWith("notify pgrst, 'reload schema';")).toBe(true);
    expect(rb).toContain(
      "position('concept2_' in pg_catalog.pg_get_functiondef("
    );
    expect(rbRaw).toMatch(/036_purge_account_concept2_rollback\.sql first/);
  });

  it('drops the function, then pushes, connections, state, tokens', () => {
    const drops = [
      ...rb.matchAll(/drop (function|table) if exists ([^;]+);/g),
    ].map((m) => m[2]);
    expect(drops).toEqual([
      'public.concept2_claim_push(uuid, bigint, integer)',
      'public.concept2_pushes',
      'public.concept2_connections',
      'public.concept2_oauth_state',
      'public.concept2_tokens',
    ]);
    expect(rb).not.toMatch(/\bcascade;/);
  });

  it("restores 020's backup_snapshot() byte for byte, after the tables are gone", () => {
    const restored = backupBlock(rb);
    expect(restored).toBe(backupBlock(sql020));
    expect(rb.indexOf(restored)).toBeGreaterThan(
      rb.indexOf('drop table if exists public.concept2_tokens;')
    );
  });
});

describe('035 manifest entry', () => {
  it('unapplied, #1002, dev first, production only after Concept2 approval', () => {
    const entry = manifest.files.find(
      (f) => f.file === '035_concept2_logbook.sql'
    );
    expect(entry?.status).toBe('unapplied');
    expect(entry?.issue).toBe(1002);
    expect(entry?.reason).toBe(
      "Not applied to either project yet; this manifest tracks production. Dev first on Scott's yes; production only on his separate yes after Concept2 approval."
    );
    expect(entry?.live).toBeUndefined();
  });
});
