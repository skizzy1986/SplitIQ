// @vitest-environment node
//
// Static contract for #795: migration 033 adds public.purge_account, the
// dev-only purge of one tester account. CI has no database, so this reads the
// SQL from disk. The migration's own self-test (SF033) runs on apply, after
// Scott's yes; it was rehearsed on a local PostgreSQL 16 stub built from dev's
// catalogue (record in the PR body).
//
// The coverage guard (criterion 3) lives here too: every forward migration is
// parsed for public tables that hold per-user rows (a user_id column or a
// foreign key to auth.users). A new one fails this test until purge_account
// covers it, or until it is listed in EXEMPT with a reason.
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const migrationsDir = resolve(here, '../../../supabase/migrations');
const read = (name) => readFileSync(resolve(migrationsDir, name), 'utf8');
const stripComments = (text) => text.replace(/--.*$/gm, '');
const squash = (text) =>
  stripComments(text).toLowerCase().replace(/\s+/g, ' ').trim();

// Per-user tables purge_account deliberately does not cover, with the reason.
// Empty: every per-user table is purged.
const EXEMPT = {};

// The delete order the spec fixes (Gate 2 spec, "Delete order").
const ORDER = [
  'strava_activity_cache',
  'strava_session_links',
  'strava_sync_state',
  'strava_oauth_state',
  'strava_tokens',
  'sample_data_rows',
  'sessions',
  'strength_workouts',
  'strength_sets',
  'workout_assignments',
  'template_exercises',
  'templates',
  'vitals',
  'exercise_prefs',
  'bp_readings',
  'injuries',
  'lab_results',
  'user_training_settings',
  'anchors',
  'coach_log',
];

const raw = read('033_purge_account.sql');
const sql = squash(raw);
const rollbackRaw = read('033_purge_account_rollback.sql');
const rollback = squash(rollbackRaw);
const manifest = JSON.parse(read('manifest.json'));

// The function body comes from the latest migration that defines it, so a
// later migration that extends the purge (for example #650's captured_series)
// is what the coverage checks read. 033 itself still holds the self-test.
const definesPurge = /create (or replace )?function public\.purge_account\(/i;
const purgeFiles = readdirSync(migrationsDir)
  .filter((f) => /^\d{3}_.*\.sql$/.test(f) && !f.endsWith('_rollback.sql'))
  .sort()
  .filter((f) => definesPurge.test(squash(read(f))));
const latestPurge = purgeFiles[purgeFiles.length - 1];
const fnSql = squash(read(latestPurge));
const fnStart = fnSql.search(definesPurge);
const fn = fnSql.slice(fnStart, fnSql.indexOf('$fn$;', fnStart));
const body = fn.slice(fn.indexOf('as $fn$'));
const selfTest = sql.slice(
  sql.indexOf('do $selftest$'),
  sql.indexOf('end $selftest$;')
);

const covered = [
  ...body
    .match(/c_covered constant text\[\] := array\[([^\]]*)\]/)[1]
    .matchAll(/'([a-z_]+)'/g),
].map((m) => m[1]);

const DELETE_RE = /delete from public\.([a-z_]+) where user_id = p_user_id;/g;
const deletes = [...body.matchAll(DELETE_RE)].map((m) => m[1]);

/** Public tables holding per-user rows after replaying every forward file. */
function perUserTables(files) {
  const tables = new Set();
  for (const file of files) {
    // Function bodies and DO blocks are dollar-quoted: a table they create
    // (033's own rolled-back probe) is not part of the schema.
    const text = stripComments(read(file))
      .replace(/\$([a-z_]*)\$[\s\S]*?\$\1\$/gi, '')
      .toLowerCase();
    const events = [];
    for (const m of text.matchAll(
      /create table (?:if not exists )?(?:public\.)?([a-z_][a-z0-9_]*)\s*\(/g
    )) {
      let depth = 1;
      let i = m.index + m[0].length;
      for (; i < text.length && depth > 0; i++) {
        if (text[i] === '(') depth++;
        if (text[i] === ')') depth--;
      }
      const cols = text.slice(m.index + m[0].length, i);
      if (/\buser_id\b/.test(cols) || /references\s+auth\.users/.test(cols)) {
        events.push([m.index, 'add', m[1]]);
      }
    }
    for (const m of text.matchAll(
      /alter table (?:if exists )?(?:only )?(?:public\.)?([a-z_][a-z0-9_]*)\s+add column (?:if not exists )?user_id\b/g
    )) {
      events.push([m.index, 'add', m[1]]);
    }
    for (const m of text.matchAll(
      /drop table (?:if exists )?(?:public\.)?([a-z_][a-z0-9_]*)/g
    )) {
      events.push([m.index, 'drop', m[1]]);
    }
    for (const [, op, name] of events.sort((a, b) => a[0] - b[0])) {
      if (op === 'add') tables.add(name);
      else tables.delete(name);
    }
  }
  return [...tables].sort();
}

const forwardFiles = readdirSync(migrationsDir)
  .filter(
    (f) => /^\d{3}_[a-z0-9_]+\.sql$/.test(f) && !f.endsWith('_rollback.sql')
  )
  .sort();

describe('033 purge_account: coverage (criterion 3)', () => {
  it('every per-user table in the migrations is covered by purge_account', () => {
    const found = perUserTables(forwardFiles);
    // The parser must see the tables dev's catalogue lists (2026-12-03).
    expect(found).toContain('coach_log');
    expect(found).toContain('strava_activity_cache');
    expect(found).not.toContain('coach_messages'); // dropped by 013
    expect(found).not.toContain('sf033_probe'); // 033's self-test probe
    const uncovered = found.filter(
      (t) => !covered.includes(t) && !(t in EXEMPT)
    );
    expect(
      uncovered,
      'add a delete to purge_account (033) or an EXEMPT reason'
    ).toEqual([]);
    // And c_covered lists nothing the migrations do not create.
    expect(covered.filter((t) => !found.includes(t))).toEqual([]);
    expect(Object.keys(EXEMPT)).toEqual([]);
  });

  it('c_covered is exactly the delete targets: 20 tables, each deleted once', () => {
    expect(covered).toHaveLength(20);
    expect(new Set(covered).size).toBe(20);
    expect([...deletes].sort()).toEqual([...covered].sort());
    expect(new Set(deletes).size).toBe(deletes.length);
  });

  it('the runtime guard compares c_covered with the live catalogue (PU001)', () => {
    expect(body).toContain("a.attname = 'user_id'");
    expect(body).toContain("k.confrelid = 'auth.users'::pg_catalog.regclass");
    expect(body).toContain("c.relkind in ('r', 'p')");
    expect(body).toMatch(/where x <> all \(c_covered\)/);
    expect(body).toMatch(/where x <> all \(v_live\)/);
    expect(body).toContain("errcode = 'pu001'");
  });
});

describe('033 purge_account: function shape', () => {
  it('1. deletes from every table in the spec order, one static statement each', () => {
    expect(deletes).toEqual(ORDER);
    // Every delete is the plain form: no other delete in the body.
    expect([...body.matchAll(/\bdelete from\b/g)]).toHaveLength(20);
    expect(body).not.toMatch(/\bexecute\b|format\('delete/);
  });

  it('1. counts every delete with GET DIAGNOSTICS, and pre-counts the cascaded sets', () => {
    for (const t of ORDER) {
      expect(body, t).toContain(
        `delete from public.${t} where user_id = p_user_id; get diagnostics n = row_count;`
      );
    }
    const pre = body.indexOf(
      'select pg_catalog.count(*) into v_sets from public.strength_sets where user_id = p_user_id;'
    );
    expect(pre).toBeGreaterThan(0);
    expect(pre).toBeLessThan(
      body.indexOf('delete from public.strength_workouts')
    );
    expect(body).toContain('pg_catalog.jsonb_build_object(v_step, v_sets)');
  });

  it('3. never reads sessions or strava_*: no RETURNING, no select/from/using/join on them', () => {
    expect(body).not.toMatch(/\breturning\b/);
    const rest = body.replace(DELETE_RE, '');
    const target = String.raw`public\.(sessions(?!_no_strava)\b|strava_[a-z_]+)`;
    expect(rest).not.toMatch(
      new RegExp(String.raw`\b(from|using|join)\s+${target}`)
    );
    expect(rest).not.toMatch(new RegExp(String.raw`\bselect\b[^;]*${target}`));
    expect(rest).not.toMatch(new RegExp(String.raw`\bupdate\s+${target}`));
    // Session owners come from the sanctioned view only.
    expect(body).toContain('public.sessions_no_strava s');
    // No writes of any other kind.
    expect(body).not.toMatch(/\b(insert into|update public\.|truncate)\b/);
  });

  it('runs its checks in the spec order, before any delete', () => {
    const at = (needle) => {
      const i = body.indexOf(needle);
      expect(i, needle).toBeGreaterThan(-1);
      return i;
    };
    const steps = [
      at("errcode = '22023'"),
      at("pg_catalog.hashtextextended('sample_data:' || p_user_id::text, 0)"),
      at("errcode = 'pu004'"),
      at("errcode = 'pu003'"),
      at('from public.invite_codes c'),
      at("errcode = 'pu001'"),
      at("errcode = 'pu002'"),
      at('delete from public.strava_activity_cache'),
    ];
    expect([...steps].sort((a, b) => a - b)).toEqual(steps);
    // A real run needs a live ban; a dry run does not.
    expect(body).toContain(
      'if not p_dry_run and (v_banned_until is null or v_banned_until <= pg_catalog.now()) then'
    );
  });

  it('confirms the email, or requires orphan mode with a null email (PU004, PU005)', () => {
    expect(body).toContain(
      'pg_catalog.lower(pg_catalog.btrim(p_confirm_email)) <> pg_catalog.lower(v_email)'
    );
    expect([...body.matchAll(/errcode = 'pu005'/g)]).toHaveLength(3);
    expect(body).toContain('if p_confirm_email is not null then');
  });

  it('7. reads the invite record and never writes invite_codes', () => {
    expect(body).toContain("v_meta ->> 'invite_id'");
    for (const k of ['bound_email', 'uses', 'max_uses'])
      expect(body).toContain(`'${k}', c.${k}`);
    expect(body).not.toMatch(
      /(insert into|update|delete from) public\.invite_codes/
    );
  });

  it('refuses cross-owner references and names the table (PU002)', () => {
    for (const t of [
      'strength_sets',
      'strength_workouts',
      'workout_assignments',
      'template_exercises',
      'coach_log',
    ])
      expect(body).toContain(`then '${t}'`);
    expect(body).toContain('cross-owner reference at %');
  });

  it('11. a dry run traps PUDRY; any other error is re-raised as PU006 naming the table', () => {
    expect(body).toMatch(
      /if p_dry_run then raise exception using errcode = 'pudry'/
    );
    expect(body).toMatch(
      /exception when sqlstate 'pudry' then null; when others then raise exception using errcode = 'pu006', message = pg_catalog\.format\( 'purge_account: failed at %s/
    );
    expect(body).toContain("'nothing_found'");
  });

  it('10. SECURITY DEFINER, empty search_path; EXECUTE for service_role only, granted after the self-test', () => {
    expect(fn).toContain('security definer');
    expect(fn).toContain("set search_path = ''");
    expect(sql).toContain(
      'revoke all on function public.purge_account(uuid, text, boolean, boolean) from public, anon, authenticated, service_role;'
    );
    const grants = [
      ...sql.matchAll(/grant execute on function public\.purge_account[^;]*;/g),
    ].map((m) => m[0]);
    expect(grants).toEqual([
      'grant execute on function public.purge_account(uuid, text, boolean, boolean) to service_role;',
    ]);
    expect(sql.indexOf(grants[0])).toBeGreaterThan(
      sql.indexOf('end $selftest$;')
    );
    expect(sql).not.toMatch(/to (anon|authenticated)\b/);
  });
});

describe('033 purge_account: migration', () => {
  it('9. a dev-only guard aborts the apply unless invite_codes and sample_data_clear exist', () => {
    const guardStart = sql.indexOf('do $$ begin');
    const guard = sql.slice(guardStart, sql.indexOf('end $$;', guardStart));
    expect(guardStart).toBeLessThan(
      sql.indexOf('create function public.purge_account(')
    );
    expect(guard).toContain("to_regclass('public.invite_codes') is null");
    expect(guard).toContain(
      "to_regprocedure('public.sample_data_clear(uuid)') is null"
    );
    expect(guard).toContain('never production');
  });

  it('is one transaction that reloads the PostgREST schema cache', () => {
    expect(sql.startsWith('begin;')).toBe(true);
    expect(sql.endsWith("notify pgrst, 'reload schema';")).toBe(true);
    expect(sql.indexOf('commit;')).toBeLessThan(
      sql.indexOf("notify pgrst, 'reload schema';")
    );
  });

  it('self-test SF033: synthetic users, a row in every covered table, t1-t12, rolled back by a sentinel', () => {
    expect(selfTest).toContain("'f0330000-0000-4000-8000-00000000000a'");
    expect(selfTest).toContain("'sf033-a@invalid.example'");
    for (const t of covered)
      expect(selfTest, t).toMatch(new RegExp(`insert into public\\.${t} \\(`));
    expect(selfTest).toContain('insert into public.invite_codes');
    expect(selfTest).toContain("'completed'");
    for (let i = 1; i <= 12; i++)
      expect(raw).toMatch(new RegExp(`-- t${i}\\. `));
    expect(selfTest).toContain('create table public.sf033_probe');
    expect(selfTest).toContain("raise exception using errcode = 'sf033'");
    expect(sql).toContain(
      "exception when sqlstate 'sf033' then null; end; end $selftest$;"
    );
    // The cross-owner cases use pairs #935's same-owner keys will not close.
    expect(selfTest).toContain(
      "update public.strength_workouts set template_id = md5('sf033-template-a')::uuid"
    );
    expect(selfTest).toContain(
      "update public.workout_assignments set workout_id = md5('sf033-workout-a')::uuid"
    );
  });

  it('catalogue assertions check definer, search_path, owner and grants', () => {
    const cat = sql.slice(
      sql.lastIndexOf('do $$ declare fn constant regprocedure')
    );
    expect(cat).toContain('p.prosecdef');
    expect(cat).toContain(`p.proconfig @> array['search_path=""']`);
    expect(cat).toContain(
      "pg_catalog.pg_get_userbyid(p.proowner) = 'postgres'"
    );
    expect(cat).toContain("has_function_privilege('anon', fn, 'execute')");
    expect(cat).toContain(
      "has_function_privilege('authenticated', fn, 'execute')"
    );
    expect(cat).toContain(
      "not has_function_privilege('service_role', fn, 'execute')"
    );
    expect(cat).toContain('a.grantee = 0');
  });

  it('header: NOT auto-applied, dev only, never production, cites the PostgreSQL facts', () => {
    const header = raw.split('\nbegin;')[0];
    expect(header).toMatch(/NOT auto-applied/);
    expect(header).toMatch(/NEVER\s+(--\s+)?production/);
    expect(header).toMatch(/#795/);
    expect(header).toMatch(/checked immediately after\s+--\s+every command/);
    expect(header).toMatch(
      /local variables of\s+--\s+the PL\/pgSQL function remain/
    );
    expect(header).toMatch(/Rollback: 033_purge_account_rollback\.sql/);
  });

  it('rollback drops the function only, dev only, NOT auto-applied', () => {
    expect(rollbackRaw).toMatch(/NOT auto-applied/);
    expect(rollbackRaw).toMatch(/dev only/);
    expect(rollbackRaw).toMatch(/NEVER production/);
    expect(rollback.startsWith('begin;')).toBe(true);
    expect(rollback.endsWith("notify pgrst, 'reload schema';")).toBe(true);
    expect(
      [...rollback.matchAll(/drop function ([^;]+);/g)].map((m) => m[1])
    ).toEqual(['public.purge_account(uuid, text, boolean, boolean)']);
    expect(rollback).not.toMatch(
      /\bcascade\b|insert into|delete from|update public\./
    );
  });

  it('9. manifest: unapplied, dev only, never production, #795', () => {
    const entry = manifest.files.find(
      (f) => f.file === '033_purge_account.sql'
    );
    expect(entry?.status).toBe('unapplied');
    expect(entry?.issue).toBe(795);
    expect(entry?.reason).toMatch(/SplitIQ dev only, never production/);
    expect(entry?.reason).toMatch(/this manifest tracks production/i);
    expect(entry?.live).toBeUndefined();
  });
});
