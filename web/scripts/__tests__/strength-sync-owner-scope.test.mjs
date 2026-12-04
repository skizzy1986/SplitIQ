// @vitest-environment node
//
// Static contract for #935: the strength session sync scopes every session
// write to the workout owner, and the schema keeps each workout -> session and
// set -> workout link inside one owner (migration 034). CI has no database, so
// this reads the SQL from disk. 034's own self-tests (SF034A before the keys,
// SF034B after) run on apply, after Scott's yes; they were rehearsed on a
// local PostgreSQL 16 stub built from dev's catalogue (record in the PR body).
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const migrationsDir = resolve(here, '../../../supabase/migrations');
const read = (name) => readFileSync(resolve(migrationsDir, name), 'utf8');
const stripComments = (text) => text.replace(/--.*$/gm, '');
const squash = (text) =>
  stripComments(text).toLowerCase().replace(/\s+/g, ' ').trim();
const fold = (text) => text.replace(/\s+/g, ' ').trim();
const md5 = (text) => createHash('md5').update(text, 'utf8').digest('hex');

const FORWARD = '034_strength_sync_owner_scope.sql';
const ROLLBACK = '034_strength_sync_owner_scope_rollback.sql';

const FUNCTIONS = {
  fn_sync_strength_session: {
    signature: 'public.fn_sync_strength_session(',
    owner: 'user_id = w.user_id',
    before: '022_sessions_unique_per_user.sql',
    beforeMd5: '610f36f6b796e136052d2f416ffee23c',
  },
  trg_strength_workout_sync: {
    signature: 'public.trg_strength_workout_sync(',
    owner: 'user_id = old.user_id',
    before: '007_strength_subsystem.sql',
    beforeMd5: '5052f3366d5327e36ca5243c91e1fa84',
  },
};
// The predicates 034 adds; nothing else in the bodies may change.
const ADDED = [
  ' and user_id = w.user_id',
  ' and s.user_id = w.user_id',
  ' and user_id = old.user_id',
];

/**
 * The raw text between the dollar quotes of `create ... function <name>(` in
 * `text`, i.e. what PostgreSQL stores as prosrc. Null when not defined there.
 */
function rawBody(text, name) {
  const header = new RegExp(
    `create\\s+(?:or\\s+replace\\s+)?function\\s+public\\.${name}\\s*\\(`,
    'i'
  );
  const found = header.exec(text);
  if (!found) return null;
  const open = /\bas\s+\$([a-z_]*)\$/gi;
  open.lastIndex = found.index;
  const tag = open.exec(text);
  const start = tag.index + tag[0].length;
  const end = text.indexOf(`$${tag[1]}$`, start);
  return text.slice(start, end);
}

/** The text of the CREATE statement's header, up to the body's opening quote. */
function header(text, name) {
  const found = new RegExp(
    `create\\s+(?:or\\s+replace\\s+)?function\\s+public\\.${name}\\s*\\(`,
    'i'
  ).exec(text);
  return text.slice(found.index, text.indexOf('$function$', found.index));
}

const forwardFiles = readdirSync(migrationsDir)
  .filter(
    (f) => /^\d{3}_[a-z0-9_]+\.sql$/.test(f) && !f.endsWith('_rollback.sql')
  )
  .sort();

const raw = read(FORWARD);
const sql = squash(raw);
const rollbackRaw = read(ROLLBACK);
const rollback = squash(rollbackRaw);
const manifest = JSON.parse(read('manifest.json'));

const block = (tag) =>
  sql.slice(sql.indexOf(`do $${tag}$`), sql.indexOf(`end $${tag}$;`));
const sf034a = block('sf034a');
const sf034b = block('sf034b');

describe('034: every session write in the latest sync functions is the owner’s', () => {
  for (const [name, fn] of Object.entries(FUNCTIONS)) {
    // A later migration that redefines the function is what this checks.
    const latest = forwardFiles
      .filter((f) => rawBody(read(f), name) !== null)
      .pop();
    const body = squash(rawBody(read(latest), name));
    const statements = body.split(';').map((s) => s.trim());

    it(`${name}: defined last by 034 or a later migration`, () => {
      expect(Number(latest.slice(0, 3))).toBeGreaterThanOrEqual(34);
    });

    it(`${name}: each delete or update of public.sessions has the owner check`, () => {
      const writes = statements
        .map((s) => s.match(/\b(delete from|update) public\.sessions\b.*$/))
        .filter(Boolean)
        .map((m) => m[0]);
      // At least one, so the test cannot pass on an empty match.
      expect(writes.length).toBeGreaterThan(0);
      for (const w of writes) {
        expect(w, w).toMatch(/ where .+/);
        expect(w.slice(w.indexOf(' where ')), w).toContain(fn.owner);
      }
    });

    it(`${name}: each insert into public.sessions is keyed on the owner`, () => {
      const inserts = statements
        .map((s) => s.match(/\binsert into public\.sessions\b.*$/))
        .filter(Boolean)
        .map((m) => m[0]);
      for (const i of inserts) {
        expect(i).toContain('on conflict (user_id, date, label)');
        expect(i.slice(i.indexOf(' values '))).toContain('w.user_id');
      }
    });
  }

  it('fn_sync_strength_session: the Log row aggregates only the owner’s sets', () => {
    const latest = forwardFiles
      .filter((f) => rawBody(read(f), 'fn_sync_strength_session') !== null)
      .pop();
    const body = squash(rawBody(read(latest), 'fn_sync_strength_session'));
    const reads = [
      ...body.matchAll(/from public\.strength_sets s where [^)]*/g),
    ];
    expect(reads).toHaveLength(1);
    expect(reads[0][0]).toContain('s.user_id = w.user_id');
  });
});

describe('034: only the owner checks changed', () => {
  for (const [name, fn] of Object.entries(FUNCTIONS)) {
    const mine = rawBody(raw, name);
    const before = rawBody(read(fn.before), name);

    it(`${name}: 034's body minus the added predicates is ${fn.before}'s`, () => {
      let stripped = mine;
      for (const p of ADDED) stripped = stripped.replaceAll(p, '');
      expect(fold(stripped)).toBe(fold(before));
      expect(mine).not.toBe(before);
    });

    it(`${name}: the guard pins the pre-034 body, and k6 pins 034's own`, () => {
      expect(md5(before)).toBe(fn.beforeMd5);
      expect(sql).toContain(`is distinct from '${fn.beforeMd5}'`);
      expect(sql).toContain(`pg_catalog.md5(p.prosrc) = '${md5(mine)}'`);
    });

    it(`${name}: still SECURITY DEFINER with search_path public`, () => {
      const h = squash(header(raw, name));
      expect(h).toContain('security definer');
      expect(h).toContain("set search_path to 'public'");
    });
  }

  it('changes no grant: CREATE OR REPLACE keeps the ACL', () => {
    expect(sql).not.toMatch(/\b(grant|revoke)\s/);
    expect(sql).toContain("pg_catalog.current_setting('s034.acl_sync')");
    expect(sql).toContain("pg_catalog.current_setting('s034.acl_trg')");
  });
});

describe('034: guards and keys', () => {
  const firstFn = sql.indexOf('create or replace function');
  const at = (needle) => {
    const i = sql.indexOf(needle);
    expect(i, needle).toBeGreaterThan(-1);
    return i;
  };

  it('is one transaction that reloads the PostgREST schema cache', () => {
    expect(sql.startsWith('begin;')).toBe(true);
    expect(sql.endsWith("notify pgrst, 'reload schema';")).toBe(true);
    expect(sql.indexOf('commit;')).toBeLessThan(
      sql.indexOf("notify pgrst, 'reload schema';")
    );
  });

  it('guards run first: PostgreSQL 15+, 022 applied, the view, both md5s', () => {
    for (const needle of [
      "current_setting('server_version_num')::integer < 150000",
      "conname = 'sessions_user_date_label_key'",
      "to_regclass('public.sessions_no_strava') is null",
      "is distinct from '610f36f6b796e136052d2f416ffee23c'",
      "is distinct from '5052f3366d5327e36ca5243c91e1fa84'",
    ]) {
      expect(at(needle)).toBeLessThan(firstFn);
    }
  });

  it('md5 guards test the live body directly, with nothing short-circuiting them', () => {
    for (const [fn, sig] of [
      ['610f36f6b796e136052d2f416ffee23c', 'fn_sync_strength_session(uuid)'],
      ['5052f3366d5327e36ca5243c91e1fa84', 'trg_strength_workout_sync()'],
    ]) {
      expect(sql).toContain(
        `end if; if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = to_regprocedure('public.${sig}')) is distinct from '${fn}' then raise exception '034: `
      );
    }
  });

  it('locks the tables, then pre-checks with booleans only, before any change', () => {
    // All three in one statement: a later upgrade from a weaker lock could
    // deadlock with a reader of strength_set_metrics and fail the apply.
    const lock = at(
      'lock table public.sessions, public.strength_workouts, public.strength_sets in access exclusive mode;'
    );
    expect(sql).not.toMatch(/share row exclusive/);
    expect([...sql.matchAll(/\block table /g)]).toHaveLength(1);
    const pre = sql.slice(
      sql.indexOf('do $$', lock),
      sql.indexOf('end $$;', lock)
    );
    expect(lock).toBeLessThan(firstFn);
    expect(sql.indexOf('end $$;', lock)).toBeLessThan(firstFn);
    expect(pre).toContain('from public.sessions_no_strava s');
    expect(pre).toContain('s.user_id <> w.user_id');
    // A failure names no row: no format arguments, no count.
    expect(pre).not.toMatch(/count\(|%/);
    expect([...pre.matchAll(/\bif exists \(/g)]).toHaveLength(2);
  });

  it('adds each unique key before the foreign key that needs it, and drops the old key after', () => {
    const uSessions = at(
      'alter table public.sessions add constraint sessions_id_user_id_key unique (id, user_id);'
    );
    const uWorkouts = at(
      'alter table public.strength_workouts add constraint strength_workouts_id_user_id_key unique (id, user_id);'
    );
    const fkSession = at(
      'add constraint strength_workouts_session_owner_fkey foreign key (session_id, user_id) references public.sessions (id, user_id) on delete set null (session_id);'
    );
    const dropSession = at(
      'drop constraint strength_workouts_session_id_fkey;'
    );
    const fkSet = at(
      'add constraint strength_sets_workout_owner_fkey foreign key (workout_id, user_id) references public.strength_workouts (id, user_id) on delete cascade;'
    );
    const dropSet = at('drop constraint strength_sets_workout_id_fkey;');
    expect(uSessions).toBeLessThan(fkSession);
    expect(uWorkouts).toBeLessThan(fkSet);
    expect(fkSession).toBeLessThan(dropSession);
    expect(fkSet).toBeLessThan(dropSet);
    expect(sql).not.toMatch(/drop constraint [a-z_]+ cascade/);
  });

  it('the catalogue self-test checks the SET NULL column list and one key per pair', () => {
    expect(sql).toContain(
      "c.confdeltype = 'n' and c.confdelsetcols = array[sw_sid]"
    );
    expect(sql).toContain("c.confdeltype = 'c'");
    expect(sql).toContain('034 self-test k4');
    expect(sql).toContain("p.proconfig = array['search_path=public']");
  });
});

describe('034: self-tests', () => {
  it('SF034A runs before the keys exist; SF034B after the catalogue self-test', () => {
    const fk = sql.indexOf(
      'add constraint strength_workouts_session_owner_fkey'
    );
    expect(sql.indexOf('do $sf034a$')).toBeGreaterThan(
      sql.indexOf(
        'create or replace function public.trg_strength_workout_sync('
      )
    );
    expect(sql.indexOf('end $sf034a$;')).toBeLessThan(fk);
    expect(sql.indexOf('do $sf034b$')).toBeGreaterThan(
      sql.indexOf('034 self-test k6')
    );
  });

  it('use synthetic f034 ids and roll back by the SF034 sentinel', () => {
    for (const b of [sf034a, sf034b]) {
      expect(b).toContain("'f0340000-0000-4000-8000-00000000000a'");
      expect(b).toContain("'f0340000-0000-4000-8000-00000000000b'");
      expect(b).toContain("raise exception using errcode = 'sf034'");
    }
    expect([
      ...sql.matchAll(
        /exception when sqlstate 'sf034' then null; end; end \$sf034[ab]\$;/g
      ),
    ]).toHaveLength(2);
  });

  it('SF034A covers the three trigger paths and the aggregate', () => {
    for (const t of ['a1', 'a2', 'a3', 'a4'])
      expect(raw).toMatch(new RegExp(`-- ${t}\\. `));
    expect(sf034a).toContain("set status = 'abandoned'");
    expect(sf034a).toContain('insert into public.strength_sets');
    expect(sf034a).toContain(
      'delete from public.strength_workouts where id = wa;'
    );
    expect(sf034a).toContain('v_after is distinct from v_before');
  });

  it('SF034B signs in through role and claims, and expects the links refused', () => {
    for (let i = 1; i <= 6; i++)
      expect(raw).toMatch(new RegExp(`-- b${i}\\. `));
    expect(sf034b).toContain("set_config('request.jwt.claims'");
    expect(sf034b).toContain('set local role authenticated;');
    expect(sf034b).toContain('reset role;');
    expect([
      ...sf034b.matchAll(/exception when foreign_key_violation then null;/g),
    ]).toHaveLength(3);
    expect(sf034b).toContain('w.session_id is null and w.user_id = ua');
  });

  it('never reads the sessions base table: session reads go through sessions_no_strava', () => {
    for (const b of [sf034a, sf034b]) {
      expect(b).not.toMatch(/\breturning\b/);
      // A delete is a write, not a read.
      expect(b).not.toMatch(
        /(?<!delete )\b(from|join)\s+public\.sessions\b(?!_no_strava)/
      );
    }
  });
});

describe('034: each self-test case raises', () => {
  // Every raise is pinned, not just one per case: a case with several asserts
  // whose one raise was deleted would pass on a broken apply. Adding or
  // removing an assert means updating this count on purpose.
  const raises = {
    a0: 1,
    a1: 2,
    a2: 1,
    a3: 1,
    a4: 2,
    k1: 1,
    k2: 1,
    k3: 1,
    k4: 1,
    k5: 2,
    k6: 2,
    b1: 2,
    b2: 1,
    b3: 4,
    b4: 2,
    b5: 1,
    b6: 1,
  };
  for (const [id, n] of Object.entries(raises)) {
    it(`case ${id} has its ${n} raise${n > 1 ? 's' : ''}`, () => {
      const found =
        sql.split(`raise exception '034 self-test ${id}:`).length - 1;
      expect(found).toBe(n);
    });
  }
  it('has no case this test does not know', () => {
    const ids = new Set(
      [...sql.matchAll(/raise exception '034 self-test ([a-z]\d+):/g)].map(
        (m) => m[1]
      )
    );
    expect([...ids].sort()).toEqual(Object.keys(raises).sort());
  });
  it('never downgrades a failure to a notice', () => {
    expect(sql).not.toMatch(/raise (notice|warning|info|log)\b/);
  });
});

describe('034 rollback', () => {
  it('header: NOT auto-applied, re-opens #935', () => {
    const head = rollbackRaw.split('\nbegin;')[0];
    expect(head).toMatch(/NOT auto-applied/);
    expect(head).toMatch(/RE-OPENS the #935 gap/);
    expect(rollback.startsWith('begin;')).toBe(true);
    expect(rollback.endsWith("notify pgrst, 'reload schema';")).toBe(true);
  });

  it('refuses unless 034 is live, by its keys and md5', () => {
    for (const fn of Object.keys(FUNCTIONS)) {
      expect(rollback).toContain(`is distinct from '${md5(rawBody(raw, fn))}'`);
    }
    expect(
      rollback.indexOf('strength_workouts_session_owner_fkey')
    ).toBeLessThan(rollback.indexOf('create or replace function'));
  });

  it('its guards abort, and it takes every lock at once', () => {
    const guard = rollback.slice(
      rollback.indexOf('do $$'),
      rollback.indexOf('end $$;')
    );
    expect(guard).toContain(
      "raise exception '034 rollback: 034''s same-owner keys are not on this project"
    );
    expect(guard).toContain(
      "raise exception '034 rollback: the sync functions are not 034''s bodies"
    );
    // The whole md5 condition is pinned, so a guard short-circuited to
    // always-false (`if false and ...`, `if 1=0 and ...`) fails here.
    expect(guard).toContain(
      "end if; if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = to_regprocedure('public.fn_sync_strength_session(uuid)')) is distinct from '152272324ee2b8f26330dcd2e52b509c' or (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = to_regprocedure('public.trg_strength_workout_sync()')) is distinct from '71f4531a2278d0fba0e0b0907a0365d9' then raise exception"
    );
    // The keys condition is pinned whole too, so "and false" or "and 1=0"
    // after either not exists (...) fails here.
    expect(
      guard.startsWith(
        "do $$ begin if to_regclass('public.strength_workouts') is null or not exists (select 1 from pg_catalog.pg_constraint where conrelid = 'public.strength_workouts'::regclass and conname = 'strength_workouts_session_owner_fkey') or not exists (select 1 from pg_catalog.pg_constraint where conrelid = 'public.strength_sets'::regclass and conname = 'strength_sets_workout_owner_fkey') then raise exception '034 rollback: 034''s same-owner keys are not on this project"
      )
    ).toBe(true);
    expect(rollback).not.toMatch(/raise (notice|warning|info|log)\b/);
    expect([...rollback.matchAll(/\block table /g)]).toHaveLength(1);
    expect(rollback).toContain(
      'lock table public.sessions, public.strength_workouts, public.strength_sets in access exclusive mode;'
    );
  });

  it('re-adds the old keys before dropping 034’s, foreign keys before unique keys', () => {
    const at = (needle) => {
      const i = rollback.indexOf(needle);
      expect(i, needle).toBeGreaterThan(-1);
      return i;
    };
    const steps = [
      at(
        'add constraint strength_workouts_session_id_fkey foreign key (session_id) references public.sessions (id) on delete set null;'
      ),
      at(
        'add constraint strength_sets_workout_id_fkey foreign key (workout_id) references public.strength_workouts (id) on delete cascade;'
      ),
      at('drop constraint strength_workouts_session_owner_fkey;'),
      at('drop constraint strength_sets_workout_owner_fkey;'),
      at('drop constraint strength_workouts_id_user_id_key;'),
      at('drop constraint sessions_id_user_id_key;'),
    ];
    expect([...steps].sort((a, b) => a - b)).toEqual(steps);
    // Outside the restored bodies: no row writes, no grants, no cascade.
    expect(
      rollback.replace(/\$function\$[\s\S]*?\$function\$/g, '')
    ).not.toMatch(
      /drop constraint [a-z_]+ cascade|insert into|update public\.|delete from|\bgrant\s|\brevoke\s/
    );
  });

  it('restores the pre-034 bodies verbatim and checks their md5', () => {
    for (const [name, fn] of Object.entries(FUNCTIONS)) {
      expect(rawBody(rollbackRaw, name)).toBe(rawBody(read(fn.before), name));
      expect(rollback).toContain(`<> '${fn.beforeMd5}'`);
    }
  });
});

describe('034 manifest', () => {
  it('records 034 as unapplied on production, #935, after 022', () => {
    const entry = manifest.files.find((f) => f.file === FORWARD);
    expect(entry?.status).toBe('unapplied');
    expect(entry?.issue).toBe(935);
    expect(entry?.reason).toMatch(/this manifest tracks production/i);
    expect(entry?.reason).toMatch(/after 022 \(#790\)/);
    expect(entry?.live).toBeUndefined();
  });
});
