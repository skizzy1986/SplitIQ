import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { hashCode } from '../mint-invite-code.mjs';
import {
  DEV_HOST,
  DEV_PROJECT_REF,
  LIFT_HISTORY_SELECT,
  PRODUCTION_PROJECT_REF,
  assertSafeTarget,
  headers,
  projectRefFromUrl,
  runIsolation,
  sourceHasForbiddenRead,
} from '../isolation-two-accounts.mjs';

const SOURCE = readFileSync(
  join(
    dirname(fileURLToPath(import.meta.url)),
    '../isolation-two-accounts.mjs'
  ),
  'utf8'
);
const LIFT_HISTORY_HOOK = readFileSync(
  join(
    dirname(fileURLToPath(import.meta.url)),
    '../../src/hooks/useLiftHistory.js'
  ),
  'utf8'
);

const DEV_URL = `https://${DEV_HOST}`;
const ANON = 'sb_publishable_test';
const SERVICE = 'sb_secret_test';
const NOW = new Date('2026-12-02T10:15:00.000Z');
const OWNED = [
  'sessions',
  'strength_workouts',
  'strength_sets',
  'user_training_settings',
];

function reply(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => (body === undefined ? '' : JSON.stringify(body)),
  };
}

function matches(row, params) {
  for (const [k, v] of params) {
    if (k === 'select') continue;
    if (v.startsWith('eq.') && String(row[k]) !== v.slice(3)) return false;
    if (v.startsWith('in.(')) {
      const list = v.slice(4, -1).split(',');
      if (!list.includes(String(row[k]))) return false;
    }
  }
  return true;
}

// In-memory stand-in for the dev project: owner-only RLS on OWNED tables,
// service key bypasses it, and 034's same-owner keys on workout -> session and
// set -> workout (23503, returned as 409), the strength sync triggers (007 as
// scoped by 034) and the lift-history embed. `opts` breaks one behaviour per
// test.
function fakeSupabase(opts = {}) {
  const tables = {
    sessions: [],
    strength_workouts: [],
    strength_sets: [],
    user_training_settings: [],
    invite_codes: [],
    anchors: [],
    sample_data_rows: [],
    templates: [],
    workout_assignments: [],
    exercise_prefs: [],
  };
  const users = [];
  const calls = [];
  let nextId = 1;

  const fetch = vi.fn(async (input, init = {}) => {
    const url = new globalThis.URL(input);
    const method = init.method || 'GET';
    const body = init.body ? JSON.parse(init.body) : null;
    const h = init.headers || {};
    calls.push({ url, method, body, headers: h });
    const forced = opts.override?.({ url, method, body });
    if (forced) return reply(forced.status, forced.body);

    const path = url.pathname;
    const params = [...url.searchParams];
    const bearer = (h.Authorization || '').replace(/^Bearer /, '');
    const isService = h.apikey === SERVICE && !bearer.startsWith('jwt.');
    const caller = bearer.startsWith('jwt.') ? bearer.slice(4) : null;

    if (path === '/functions/v1/invite-signup') {
      if (!tables.invite_codes.some((r) => r.code_hash === hashCode(body.code)))
        return reply(403, { ok: false, error: 'invalid_code' });
      const id = `user-${users.length + 1}`;
      users.push({ id, email: body.email, password: body.password });
      // Dev seeds sample rows at sign-up (024, INVITE_SAMPLE_DATA on).
      if (!opts.noSampleData) {
        for (let i = 0; i < 3; i++) {
          tables.sessions.push({
            id: nextId++,
            user_id: id,
            date: `11/${i + 1}/26`,
            label: `Sample ${i}`,
          });
          tables.strength_workouts.push({
            id: nextId++,
            user_id: id,
            label: `Sample ${i}`,
          });
          tables.sample_data_rows.push({ id: nextId++, user_id: id });
        }
      }
      return reply(200, { ok: true });
    }
    if (path === '/auth/v1/token') {
      if (opts.failSignIn) return reply(400, { error: 'invalid_grant' });
      const u = users.find(
        (x) => x.email === body.email && x.password === body.password
      );
      return u
        ? reply(200, { access_token: `jwt.${u.id}`, user: { id: u.id } })
        : reply(400, { error: 'invalid_grant' });
    }
    if (path === '/auth/v1/admin/users') {
      if (!isService) return reply(401, {});
      const f = url.searchParams.get('filter') || '';
      return reply(200, { users: users.filter((u) => u.email.includes(f)) });
    }
    const userPath = path.match(/^\/auth\/v1\/admin\/users\/(.+)$/);
    if (userPath) {
      if (!isService) return reply(401, {});
      const i = users.findIndex((u) => u.id === userPath[1]);
      if (i < 0) return reply(404, { error_code: 'user_not_found' });
      if (method === 'DELETE' && !opts.keepUsers) users.splice(i, 1);
      return reply(200, {});
    }
    if (path === '/rest/v1/rpc/clear_my_sample_data') return reply(200, {});
    if (path === '/rest/v1/rpc/sample_data_clear') {
      // PostgREST resolves a function by its argument names (024: p_user_id).
      if (!body || !('p_user_id' in body)) {
        return reply(404, { code: 'PGRST202' });
      }
      return isService
        ? reply(200, {})
        : reply(403, { code: '42501', message: 'permission denied' });
    }

    const rest = path.match(/^\/rest\/v1\/(.+)$/);
    if (!rest) return reply(404, {});
    let table = rest[1];
    if (table === 'sessions_no_strava') {
      if (!isService) return reply(401, { code: '42501' });
      table = 'sessions';
    }
    const rows = tables[table];
    if (!rows) return reply(404, { code: 'PGRST205' });
    const owned = OWNED.includes(table) && !isService;
    const visible = (r, leak) => !owned || leak || r.user_id === caller;
    // 034: a link must point at a row with the same owner (RLS is not checked).
    const crossOwner = (row) => {
      if (opts.leakLink) return false;
      const target =
        table === 'strength_workouts' && row.session_id != null
          ? tables.sessions.find((s) => s.id === row.session_id)
          : table === 'strength_sets' && row.workout_id != null
            ? tables.strength_workouts.find((w) => w.id === row.workout_id)
            : undefined;
      return target !== undefined && target.user_id !== row.user_id;
    };
    // fn_sync_strength_session: a completed workout upserts its own session on
    // (user_id, date, label) and links it; any other status drops and unlinks.
    const syncWorkout = (w) => {
      if (opts.noSync) return;
      if (w.status !== 'completed') {
        if (w.session_id != null) {
          if (!opts.keepSessionOnReopen) {
            tables.sessions = tables.sessions.filter(
              (s) => !(s.id === w.session_id && s.user_id === w.user_id)
            );
          }
          w.session_id = null;
        }
        return;
      }
      let s = tables.sessions.find(
        (x) =>
          x.user_id === w.user_id && x.date === 'today' && x.label === w.label
      );
      if (!s) {
        s = { id: nextId++, user_id: w.user_id, date: 'today', label: w.label };
        tables.sessions.push(s);
      }
      Object.assign(s, { status: 'actual', source: 'strength_logger' });
      w.session_id = s.id;
    };
    const fkRefused = () =>
      reply(409, {
        code: '23503',
        message: `insert or update on table "${table}" violates foreign key constraint`,
      });

    if (method === 'GET') {
      const found = rows.filter(
        (r) => visible(r, opts.leakReads) && matches(r, params)
      );
      const select = url.searchParams.get('select') || '';
      if (table === 'strength_workouts' && select.includes('strength_sets(')) {
        return reply(
          200,
          found.map((w) => ({
            workout_date: w.workout_date ?? null,
            strength_sets: opts.emptyEmbed
              ? []
              : tables.strength_sets.filter(
                  (s) => s.workout_id === w.id && s.user_id === caller
                ),
          }))
        );
      }
      return reply(200, found);
    }
    if (method === 'POST') {
      const row = { user_id: caller, ...body };
      if (owned && row.user_id !== caller && !opts.leakInsert) {
        return reply(403, {
          code: '42501',
          message: `new row violates row-level security policy for table "${table}"`,
        });
      }
      if (crossOwner(row)) return fkRefused();
      rows.push({ id: nextId++, ...row });
      return reply(201);
    }
    if (method === 'PATCH') {
      const hit = rows.filter(
        (r) => visible(r, opts.leakUpdate) && matches(r, params)
      );
      // RLS WITH CHECK on the new row: 42501, as on insert.
      if (
        owned &&
        'user_id' in body &&
        body.user_id !== caller &&
        !opts.leakOwnerChange
      ) {
        return reply(403, {
          code: '42501',
          message: `new row violates row-level security policy for table "${table}"`,
        });
      }
      if (hit.some((r) => crossOwner({ ...r, ...body }))) return fkRefused();
      for (const r of hit) {
        const before = r.status;
        Object.assign(r, body);
        if (table === 'strength_workouts' && r.status !== before) {
          syncWorkout(r);
        }
      }
      return reply(204);
    }
    if (method === 'DELETE') {
      const gone = rows.filter((r) => visible(r, false) && matches(r, params));
      if (table === 'sessions') {
        const linked = tables.strength_workouts.filter((w) =>
          gone.some((s) => s.id === w.session_id && s.user_id === w.user_id)
        );
        // 034 nulls only session_id; a whole-key SET NULL hits NOT NULL.
        if (opts.setNullWholeKey && linked.length) {
          return reply(400, { code: '23502' });
        }
        for (const w of linked) w.session_id = null;
      }
      if (table === 'strength_workouts') {
        for (const w of gone) {
          if (w.session_id != null && !opts.keepSessionOnDelete) {
            tables.sessions = tables.sessions.filter(
              (s) => !(s.id === w.session_id && s.user_id === w.user_id)
            );
          }
          tables.strength_sets = tables.strength_sets.filter(
            (s) => s.workout_id !== w.id
          );
        }
      }
      tables[table] = tables[table].filter((r) => !gone.includes(r));
      return reply(204);
    }
    return reply(405, {});
  });

  return { fetch, tables, users, calls };
}

function install(opts) {
  const fake = fakeSupabase(opts);
  vi.stubGlobal('fetch', fake.fetch);
  return fake;
}

const run = (extra = {}) =>
  runIsolation({
    url: DEV_URL,
    anonKey: ANON,
    serviceKey: SERVICE,
    now: NOW,
    ...extra,
  });

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('assertSafeTarget', () => {
  it('refuses the production project', () => {
    expect(() =>
      assertSafeTarget(`https://${PRODUCTION_PROJECT_REF}.supabase.co`)
    ).toThrow(/refused/);
  });

  it('refuses anything that is not SplitIQ dev', () => {
    expect(() => assertSafeTarget('https://example.supabase.co')).toThrow(
      /not the SplitIQ dev project/
    );
    expect(() => assertSafeTarget('')).toThrow(/missing or invalid/);
    expect(() => assertSafeTarget('not a url')).toThrow(/missing or invalid/);
  });

  it('refuses a lookalike host, plain http, a port or credentials', () => {
    for (const url of [
      `https://${DEV_PROJECT_REF}.evil.com`,
      `https://${DEV_PROJECT_REF}.supabase.co.evil.com`,
      `http://${DEV_HOST}`,
      `https://${DEV_HOST}:8443`,
      `https://user:pw@${DEV_HOST}`,
    ]) {
      expect(() => assertSafeTarget(url), url).toThrow(/refused/);
    }
  });

  it('accepts only the dev project', () => {
    expect(assertSafeTarget(`https://${DEV_PROJECT_REF}.supabase.co`)).toBe(
      DEV_PROJECT_REF
    );
  });

  it('never sends a key to a lookalike host', async () => {
    const fake = install();
    await expect(
      run({ url: `https://${DEV_PROJECT_REF}.evil.com` })
    ).rejects.toThrow(/refused/);
    expect(fake.fetch).not.toHaveBeenCalled();
  });
});

describe('projectRefFromUrl', () => {
  it('reads the project ref from a supabase host', () => {
    expect(
      projectRefFromUrl(`https://${PRODUCTION_PROJECT_REF}.supabase.co`)
    ).toBe(PRODUCTION_PROJECT_REF);
  });
});

describe('headers', () => {
  it('sends an sb_ key in apikey only', () => {
    expect(headers('sb_secret_x')).toEqual({
      apikey: 'sb_secret_x',
      'Content-Type': 'application/json',
    });
  });

  it('sends a legacy JWT key as the bearer too', () => {
    expect(headers('eyJlegacy').Authorization).toBe('Bearer eyJlegacy');
  });

  it('sends the user JWT as the bearer', () => {
    const h = headers('sb_publishable_x', 'user.jwt');
    expect(h.apikey).toBe('sb_publishable_x');
    expect(h.Authorization).toBe('Bearer user.jwt');
  });
});

describe('runIsolation against a correct RLS fake', () => {
  it('also passes when dev seeds no sample data', async () => {
    install({ noSampleData: true });
    await expect(run()).resolves.toMatchObject({ ok: true });
  });

  it('passes every check and leaves nothing behind', async () => {
    const fake = install();
    const report = await run();
    expect(report.ok).toBe(true);
    const names = report.checks.map((c) => c.name);
    expect(names).toContain('A does not see B strength_workouts');
    expect(names).toContain('B does not see A strength_workouts');
    expect(names).toContain('A cannot insert a sessions row owned by B');
    expect(names).toContain('B sessions unchanged after A write attempts');
    expect(names).toContain('A cannot change B user_training_settings');
    expect(names).toContain('B cannot link a new workout to A session');
    expect(names).toContain('B cannot link its own workout to A session');
    expect(names).toContain('B cannot add a set to A workout');
    expect(names).toContain('A session unchanged after B link attempts');
    expect(names).toContain('lift-history embed resolves');
    for (const name of [
      'B cannot insert a strength_workouts row owned by A',
      'B cannot insert a strength_sets row owned by A',
      'B cannot hand its own workout to A',
      'no strength row changed owner after B forged writes',
      'A completes its own workout and gets a session row',
      "lift-history embed returns A's set",
      "B's lift-history embed holds none of A's sets",
      'A reopens its own workout and the session row goes',
      'A deletes its own linked session; the workout stays, unlinked',
      'A deletes its own completed workout; its session and sets go with it',
    ]) {
      expect(names).toContain(name);
    }
    for (const t of Object.values(fake.tables)) expect(t).toEqual([]);
    expect(fake.users).toEqual([]);
  });

  it('writes sessions.date as unpadded M/D/YY and never names date_iso', async () => {
    const fake = install();
    await run();
    const inserts = fake.calls.filter(
      (c) => c.method === 'POST' && c.url.pathname === '/rest/v1/sessions'
    );
    expect(inserts.length).toBeGreaterThan(0);
    for (const c of inserts) {
      expect(c.body.date).toBe('11/29/26');
      expect(c.body).not.toHaveProperty('date_iso');
    }
  });

  it('never reads sessions, strava_* or backup_snapshots at run time', async () => {
    const fake = install();
    await run();
    for (const c of fake.calls) {
      const p = c.url.pathname;
      expect(p).not.toMatch(/\/rest\/v1\/(strava_|backup_snapshots)/);
      if (p === '/rest/v1/sessions') expect(c.method).not.toBe('GET');
    }
  });

  it('keeps sb_ keys out of Authorization and uses user JWTs for assertions', async () => {
    const fake = install();
    await run();
    for (const c of fake.calls) {
      expect([ANON, SERVICE]).toContain(c.headers.apikey);
      const auth = c.headers.Authorization;
      if (auth) expect(auth).toMatch(/^Bearer jwt\./);
      if (auth) expect(c.headers.apikey).toBe(ANON);
    }
  });
});

describe('runIsolation fails when isolation is broken', () => {
  it('fails if A can insert a row owned by B', async () => {
    install({ leakInsert: true });
    await expect(run()).rejects.toThrow(
      /A cannot insert a sessions row owned by B/
    );
  });

  it('fails if the forged insert is refused for a non-RLS reason', async () => {
    install({
      override: ({ url, method, body }) =>
        method === 'POST' &&
        url.pathname === '/rest/v1/sessions' &&
        body.label.endsWith('forged')
          ? { status: 400, body: { code: '23514' } }
          : null,
    });
    await expect(run()).rejects.toThrow(/status=400 code=23514/);
  });

  it('fails if A can update B session', async () => {
    install({ leakUpdate: true });
    await expect(run()).rejects.toThrow(
      /B sessions unchanged after A write attempts/
    );
  });

  it('fails if A calling sample_data_clear for B is a 404, not a refusal', async () => {
    install({
      override: ({ url }) =>
        url.pathname === '/rest/v1/rpc/sample_data_clear'
          ? { status: 404, body: { code: 'PGRST202' } }
          : null,
    });
    await expect(run()).rejects.toThrow(/status=404 code=PGRST202/);
  });

  it('fails if A can read B strength_workouts', async () => {
    install({ leakReads: true });
    await expect(run()).rejects.toThrow(/reads only its own strength_workouts/);
  });

  it('fails if B can link to A session or A workout (no same-owner key)', async () => {
    install({ leakLink: true });
    await expect(run()).rejects.toThrow(
      /B cannot link a new workout to A session \(status=201/
    );
  });

  it('fails if the link is refused for a reason other than the foreign key', async () => {
    install({
      override: ({ url, method }) =>
        method === 'PATCH' && url.pathname === '/rest/v1/strength_workouts'
          ? { status: 403, body: { code: '42501' } }
          : null,
    });
    await expect(run()).rejects.toThrow(
      /B cannot link its own workout to A session \(status=403 code=42501\)/
    );
  });

  it('fails if the set link is not refused', async () => {
    install({
      override: ({ url, method }) =>
        method === 'POST' && url.pathname === '/rest/v1/strength_sets'
          ? { status: 201 }
          : null,
    });
    await expect(run()).rejects.toThrow(/B cannot add a set to A workout/);
  });

  it('fails if the lift-history embed is ambiguous', async () => {
    install({
      override: ({ url, method }) =>
        method === 'GET' &&
        url.pathname === '/rest/v1/strength_workouts' &&
        (url.searchParams.get('select') || '').includes('strength_sets(')
          ? { status: 300, body: { code: 'PGRST201' } }
          : null,
    });
    await expect(run()).rejects.toThrow(
      /lift-history embed resolves \(status=300 code=PGRST201\)/
    );
  });

  it('fails if B can insert a strength_workouts row owned by A', async () => {
    install({
      override: ({ url, method, body }) =>
        method === 'POST' &&
        url.pathname === '/rest/v1/strength_workouts' &&
        body.label.endsWith('forged workout')
          ? { status: 201 }
          : null,
    });
    await expect(run()).rejects.toThrow(
      /B cannot insert a strength_workouts row owned by A \(status=201/
    );
  });

  it('fails if B can insert a strength_sets row owned by A', async () => {
    install({
      override: ({ url, method, body }) =>
        method === 'POST' &&
        url.pathname === '/rest/v1/strength_sets' &&
        body.exercise_name.endsWith('forged')
          ? { status: 201 }
          : null,
    });
    await expect(run()).rejects.toThrow(
      /B cannot insert a strength_sets row owned by A \(status=201/
    );
  });

  it('fails if B can hand its own workout to A', async () => {
    install({ leakOwnerChange: true });
    await expect(run()).rejects.toThrow(
      /B cannot hand its own workout to A \(status=204/
    );
  });

  it('fails if a forged strength row lands despite a refusal status', async () => {
    const fake = install({
      override: ({ url, method, body }) => {
        if (
          method === 'POST' &&
          url.pathname === '/rest/v1/strength_workouts' &&
          body.label.endsWith('forged workout')
        ) {
          fake.tables.strength_workouts.push({ id: 999, ...body });
          return { status: 403, body: { code: '42501' } };
        }
        return null;
      },
    });
    await expect(run()).rejects.toThrow(
      /no strength row changed owner after B forged writes \(workouts=1/
    );
  });

  it('fails if completing a workout does not create its session', async () => {
    install({ noSync: true });
    await expect(run()).rejects.toThrow(
      /A completes its own workout and gets a session row \(patch=204 read=200 session_id= session=none\)/
    );
  });

  it('fails if reopening leaves the session behind', async () => {
    install({ keepSessionOnReopen: true });
    await expect(run()).rejects.toThrow(
      /A reopens its own workout and the session row goes \(.*session_left=1\)/
    );
  });

  it('fails if the embed returns no sets', async () => {
    install({ emptyEmbed: true });
    await expect(run()).rejects.toThrow(
      /lift-history embed returns A's set \(rows=\d+ sets=0\)/
    );
  });

  it("fails if B's embed shows A's sets", async () => {
    const fake = install({
      override: ({ url, method }) => {
        if (
          method === 'GET' &&
          url.pathname === '/rest/v1/strength_workouts' &&
          (url.searchParams.get('select') || '').includes('strength_sets(')
        ) {
          return {
            status: 200,
            body: fake.tables.strength_workouts.map((w) => ({
              workout_date: null,
              strength_sets: fake.tables.strength_sets.filter(
                (s) => s.workout_id === w.id
              ),
            })),
          };
        }
        return null;
      },
    });
    await expect(run()).rejects.toThrow(
      /B's lift-history embed holds none of A's sets/
    );
  });

  it('fails if deleting a linked session is refused (whole-key SET NULL)', async () => {
    install({ setNullWholeKey: true });
    await expect(run()).rejects.toThrow(
      /A deletes its own linked session; the workout stays, unlinked \(call=400/
    );
  });

  it('fails if deleting a completed workout leaves its session', async () => {
    install({ keepSessionOnDelete: true });
    await expect(run()).rejects.toThrow(
      /A deletes its own completed workout; its session and sets go with it \(delete=204 workout=0 sets=0 session=1\)/
    );
  });

  it('fails if the settings PATCH is refused instead of filtered', async () => {
    install({
      override: ({ url, method }) =>
        method === 'PATCH' && url.pathname === '/rest/v1/user_training_settings'
          ? { status: 400, body: { code: '23514' } }
          : null,
    });
    await expect(run()).rejects.toThrow(
      /A cannot change B user_training_settings/
    );
  });
});

describe('cleanup', () => {
  it('deletes this run invite hashes by exact code_hash, URL-encoded', async () => {
    const fake = install();
    await run();
    const del = fake.calls.find(
      (c) => c.method === 'DELETE' && c.url.pathname === '/rest/v1/invite_codes'
    );
    expect(del.url.hash).toBe('');
    const value = del.url.searchParams.get('code_hash');
    expect(value).toMatch(/^in\.\([0-9a-f]{64},[0-9a-f]{64}\)$/);
    expect(fake.tables.invite_codes).toEqual([]);
  });

  it('deletes the invite hash even when no account was created', async () => {
    const fake = install({
      override: ({ url }) =>
        url.pathname === '/functions/v1/invite-signup'
          ? { status: 500, body: { ok: false, error: 'boom' } }
          : null,
    });
    await expect(run()).rejects.toThrow(/invite-signup failed/);
    expect(fake.tables.invite_codes).toEqual([]);
    expect(
      fake.calls.some(
        (c) =>
          c.method === 'DELETE' && c.url.pathname === '/rest/v1/invite_codes'
      )
    ).toBe(true);
  });

  it('finds and deletes an account whose sign-in failed', async () => {
    const fake = install({ failSignIn: true });
    await expect(run()).rejects.toThrow(/sign-in failed/);
    const lookup = fake.calls.find(
      (c) => c.url.pathname === '/auth/v1/admin/users'
    );
    expect(lookup.url.searchParams.get('filter')).toBe(
      'isolation-20261202t101500z-a@example.invalid'
    );
    expect(fake.users).toEqual([]);
  });

  it('fails when an admin DELETE fails, keeping the original error too', async () => {
    install({
      leakInsert: true,
      override: ({ url, method }) =>
        method === 'DELETE' && url.pathname === '/rest/v1/anchors'
          ? { status: 500, body: {} }
          : null,
    });
    const err = await run().catch((e) => e);
    expect(err).toBeInstanceOf(AggregateError);
    expect(err.errors[0].message).toMatch(/A cannot insert/);
    expect(err.errors[1].message).toMatch(/delete anchors \(500\)/);
  });

  it('fails when the clear_my_sample_data RPC fails', async () => {
    install({
      override: ({ url }) =>
        url.pathname === '/rest/v1/rpc/clear_my_sample_data'
          ? { status: 500, body: {} }
          : null,
    });
    await expect(run()).rejects.toThrow(
      /cleanup failed: clear_my_sample_data a \(500\)/
    );
  });

  it('fails when an auth user survives', async () => {
    install({ keepUsers: true });
    await expect(run()).rejects.toThrow(/leftover auth user user-1: 200/);
  });

  it('fails when rows are left behind', async () => {
    install({
      override: ({ url, method }) =>
        method === 'GET' && url.pathname === '/rest/v1/strength_sets'
          ? { status: 200, body: [{ user_id: 'user-1' }] }
          : null,
    });
    await expect(run()).rejects.toThrow(/leftover strength_sets: 1/);
  });
});

describe('source guard', () => {
  it('does not read sessions, strava_* or backup_snapshots', () => {
    expect(sourceHasForbiddenRead(SOURCE)).toBe(false);
    expect(SOURCE).toContain('sessions_no_strava');
    expect(SOURCE).toContain('clear_my_sample_data');
    expect(SOURCE).toMatch(
      /no foreign key from sessions or strength_workouts/i
    );
  });

  it('probes the same lift-history select the app sends', () => {
    expect(LIFT_HISTORY_HOOK).toContain(`'${LIFT_HISTORY_SELECT}'`);
  });

  it('does not insert into the generated date_iso column', () => {
    expect(SOURCE).not.toMatch(/date_iso:\s*date/);
  });

  it('scopes cleanup and never deletes strava_* rows', () => {
    expect(SOURCE).toMatch(/#795's job/);
    expect(SOURCE).toMatch(/must never delete strava_\* rows/);
    expect(SOURCE).not.toMatch(/['"`]strava_/);
  });
});
