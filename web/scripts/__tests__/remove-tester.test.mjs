// @vitest-environment node
//
// #795: the ops script around purge_account. No network: fetch is a stub that
// stands in for GoTrue's admin API and PostgREST's rpc endpoint on dev.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { vi } from 'vitest';
import {
  BAN_DURATION,
  jwtWindowSeconds,
  parseArgs,
  run,
} from '../remove-tester.mjs';
import {
  DEV_HOST,
  sourceHasForbiddenRead,
} from '../isolation-two-accounts.mjs';

const SOURCE = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), '../remove-tester.mjs'),
  'utf8'
);

const DEV_URL = `https://${DEV_HOST}`;
const SERVICE = 'sb_secret_unit_test_key';
const ANON = 'sb_publishable_unit_test_key';
const ID = 'f0330000-0000-4000-8000-00000000000a';
const EMAIL = 'tester-a@example.invalid';
const NOW = new Date('2026-12-03T02:00:00.000Z');
const COUNTS = { sessions: 2, strava_tokens: 1, coach_log: 2, vitals: 1 };
const INVITE = {
  invite_id: '11111111-2222-4333-8444-555555555555',
  bound_email: EMAIL,
  uses: 1,
  max_uses: 1,
  found: true,
};

const reply = (status, body) => ({
  ok: status >= 200 && status < 300,
  status,
  text: async () => (body === undefined ? '' : JSON.stringify(body)),
});

function jwt(payload) {
  const part = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  return `${part({ alg: 'HS256' })}.${part(payload)}.sig`;
}

// A stand-in for dev: one auth user, the rpc, and an event log shared with the
// console so tests can check what happened in which order.
function fakeDev(opts = {}) {
  const events = [];
  let user =
    opts.user === null
      ? null
      : {
          id: ID,
          email: EMAIL,
          created_at: '2026-11-25T10:00:00Z',
          last_sign_in_at: '2026-11-30T10:00:00Z',
          banned_until: null,
          app_metadata: { tester: true, invite_id: INVITE.invite_id },
          ...opts.user,
        };
  let banned = false;
  const rehearsal = {
    id: 'f0330000-0000-4000-8000-0000000000ee',
    deleted: false,
  };

  const fetch = vi.fn(async (input, init = {}) => {
    const url = new globalThis.URL(input);
    const method = init.method || 'GET';
    const body = init.body ? JSON.parse(init.body) : null;
    events.push({
      kind: 'fetch',
      method,
      path: url.pathname,
      body,
      headers: init.headers,
    });
    const forced = opts.override?.({ method, path: url.pathname, body });
    if (forced) return reply(forced.status, forced.body);

    const adminUser = url.pathname.match(
      /^\/auth\/v1\/admin\/users\/([0-9a-f-]+)$/
    );
    if (adminUser && adminUser[1] === rehearsal.id) {
      if (method === 'PUT') {
        banned = true;
        return reply(200, {});
      }
      if (method === 'DELETE') {
        rehearsal.deleted = true;
        return reply(200, {});
      }
      return rehearsal.deleted
        ? reply(404, { code: 404, error_code: 'user_not_found' })
        : reply(200, {
            id: rehearsal.id,
            banned_until: banned ? '2126-11-09T02:00:00Z' : null,
          });
    }
    if (adminUser) {
      if (method === 'GET') {
        return user
          ? reply(200, user)
          : reply(404, { error_code: 'user_not_found' });
      }
      if (method === 'PUT') {
        if (opts.banIgnored) return reply(200, user);
        user = { ...user, banned_until: '2126-11-09T02:00:00Z' };
        return reply(200, user);
      }
    }
    if (url.pathname === '/auth/v1/admin/users' && method === 'POST') {
      return reply(200, { id: rehearsal.id, email: body.email });
    }
    if (url.pathname === '/auth/v1/token') {
      return banned
        ? reply(400, {
            code: 400,
            error_code: 'user_banned',
            msg: 'User is banned',
          })
        : reply(200, {
            access_token: jwt({
              iat: 1764727200,
              exp: 1764730800,
              sub: rehearsal.id,
            }),
          });
    }
    if (url.pathname === '/rest/v1/rpc/purge_account') {
      if (!body.p_dry_run && body.p_user_id === rehearsal.id && !banned) {
        return reply(400, {
          code: 'PU003',
          message: 'purge_account: ban the account before a real purge',
        });
      }
      const orphan = body.p_allow_orphan;
      const counts = opts.counts ?? (orphan ? { vitals: 0 } : COUNTS);
      const total = Object.values(counts).reduce((a, b) => a + b, 0);
      return reply(200, {
        status:
          total === 0 ? 'nothing_found' : body.p_dry_run ? 'dry_run' : 'purged',
        dry_run: body.p_dry_run,
        orphan,
        user_id: body.p_user_id,
        counts,
        total,
        invite: orphan ? null : INVITE,
      });
    }
    return reply(500, { message: `unexpected ${method} ${url.pathname}` });
  });
  return { fetch, events };
}

async function go(argv, { env = {}, dev = fakeDev() } = {}) {
  const out = [];
  const errs = [];
  const code = await run({
    argv,
    env: {
      SPLITIQ_SUPABASE_URL: DEV_URL,
      SPLITIQ_SERVICE_ROLE_KEY: SERVICE,
      SPLITIQ_CONFIRM_EMAIL: EMAIL,
      SPLITIQ_SUPABASE_ANON_KEY: ANON,
      ...env,
    },
    fetch: dev.fetch,
    log: (l) => {
      out.push(l);
      dev.events.push({ kind: 'log', line: l });
    },
    err: (l) => errs.push(l),
    now: NOW,
  });
  return { code, out: out.join('\n'), err: errs.join('\n'), dev };
}

const rpcCalls = (dev) =>
  dev.events.filter(
    (e) => e.kind === 'fetch' && e.path === '/rest/v1/rpc/purge_account'
  );

describe('remove-tester: guards', () => {
  it('refuses production, lookalike hosts and plain http before any request (exit 2)', async () => {
    for (const url of [
      'https://swdrueaserjzhuxnzmeu.supabase.co',
      `https://${DEV_HOST}.evil.example`,
      `http://${DEV_HOST}`,
      '',
    ]) {
      const dev = fakeDev();
      const r = await go(['inspect', ID], {
        env: { SPLITIQ_SUPABASE_URL: url },
        dev,
      });
      expect(r.code, url).toBe(2);
      expect(dev.fetch).not.toHaveBeenCalled();
    }
  });

  it('refuses bad usage and missing environment with exit 2, before any request', async () => {
    const cases = [
      [['nuke', ID], {}],
      [['purge', 'not-a-uuid'], {}],
      [['purge'], {}],
      [['verify', ID, '--commit'], {}],
      [['ban', ID], { SPLITIQ_SERVICE_ROLE_KEY: '' }],
      [['ban', ID], { SPLITIQ_CONFIRM_EMAIL: '' }],
      [['rehearse'], { SPLITIQ_SUPABASE_ANON_KEY: '' }],
    ];
    for (const [argv, env] of cases) {
      const dev = fakeDev();
      const r = await go(argv, { env, dev });
      expect(r.code, argv.join(' ')).toBe(2);
      expect(dev.fetch).not.toHaveBeenCalled();
    }
    expect(() =>
      parseArgs(['purge', ID, '--commit', '--orphan'])
    ).not.toThrow();
  });

  it('refuses a non-tester account unless --non-tester, and never calls the purge', async () => {
    const dev = fakeDev({ user: { app_metadata: { tester: false } } });
    const r = await go(['purge', ID, '--commit'], { dev });
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/not a tester account/);
    expect(rpcCalls(dev)).toHaveLength(0);

    const dev2 = fakeDev({ user: { app_metadata: {} } });
    expect(
      (await go(['inspect', ID, '--non-tester'], { dev: dev2 })).code
    ).toBe(0);
  });

  it('refuses when the confirmation email does not match, without echoing either email', async () => {
    const dev = fakeDev();
    const r = await go(['ban', ID], {
      env: { SPLITIQ_CONFIRM_EMAIL: 'someone@else.invalid' },
      dev,
    });
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/does not match/);
    expect(r.err).not.toMatch(/@/);
    expect(dev.events.some((e) => e.method === 'PUT')).toBe(false);
  });
});

describe('remove-tester: ban', () => {
  it('sends ban_duration 876000h with the service key, then reads banned_until back', async () => {
    const dev = fakeDev();
    const r = await go(['ban', ID], { dev });
    expect(r.code).toBe(0);
    const put = dev.events.find((e) => e.method === 'PUT');
    expect(put.path).toBe(`/auth/v1/admin/users/${ID}`);
    expect(put.body).toEqual({ ban_duration: '876000h' });
    expect(BAN_DURATION).toBe('876000h');
    expect(put.headers.apikey).toBe(SERVICE);
    // sb_ keys are not JWTs, so no bearer.
    expect(put.headers.Authorization).toBeUndefined();
    const after = dev.events.filter(
      (e) => e.method === 'GET' && e.path === put.path
    );
    expect(after.length).toBe(2);
    expect(r.out).toMatch(/banned until 2126-11-09T02:00:00Z \(read back\)/);
    expect(r.out).toMatch(/user_banned/);
  });

  it('fails when the read-back shows no ban', async () => {
    const r = await go(['ban', ID], { dev: fakeDev({ banIgnored: true }) });
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/the ban did not take/);
  });
});

describe('remove-tester: purge', () => {
  it('prints the REMOVAL RECORD, with invite_id and bound_email, before the real purge call', async () => {
    const dev = fakeDev({ user: { banned_until: '2126-11-09T02:00:00Z' } });
    const r = await go(['purge', ID, '--commit'], { dev });
    expect(r.code).toBe(0);
    const recordAt = dev.events.findIndex(
      (e) => e.kind === 'log' && e.line.startsWith('REMOVAL RECORD')
    );
    const realAt = dev.events.findIndex(
      (e) =>
        e.kind === 'fetch' &&
        e.path === '/rest/v1/rpc/purge_account' &&
        e.body.p_dry_run === false
    );
    expect(recordAt).toBeGreaterThan(-1);
    expect(realAt).toBeGreaterThan(recordAt);
    const record = dev.events[recordAt].line;
    expect(record).toContain(`invite_id     ${INVITE.invite_id}`);
    expect(record).toContain(`bound_email   ${EMAIL}`);
    expect(record).toMatch(/never commit it/);
    expect(rpcCalls(dev).map((c) => c.body)).toEqual([
      {
        p_user_id: ID,
        p_confirm_email: EMAIL,
        p_dry_run: true,
        p_allow_orphan: false,
      },
      {
        p_user_id: ID,
        p_confirm_email: EMAIL,
        p_dry_run: false,
        p_allow_orphan: false,
      },
    ]);
    expect(r.out).toMatch(/purge_account: purged, 6 row\(s\) deleted/);
  });

  it('without --commit runs the dry run only', async () => {
    const dev = fakeDev();
    const r = await go(['purge', ID], { dev });
    expect(r.code).toBe(0);
    expect(rpcCalls(dev).map((c) => c.body.p_dry_run)).toEqual([true]);
    expect(r.out).toMatch(/Dry run only/);
  });

  it('refuses --commit on an unbanned account before any rpc', async () => {
    const dev = fakeDev();
    const r = await go(['purge', ID, '--commit'], { dev });
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/ban the account first/);
    expect(rpcCalls(dev)).toHaveLength(0);
  });

  it('a non-2xx rpc exits 1 and prints the status and the error code', async () => {
    const dev = fakeDev({
      user: { banned_until: '2126-11-09T02:00:00Z' },
      override: ({ path, body }) =>
        path === '/rest/v1/rpc/purge_account' && body.p_dry_run === false
          ? {
              status: 400,
              body: {
                code: 'PU006',
                message: 'purge_account: failed at vitals',
              },
            }
          : null,
    });
    const r = await go(['purge', ID, '--commit'], { dev });
    expect(r.code).toBe(1);
    expect(r.err).toMatch(
      /HTTP 400 \(code PU006: purge_account: failed at vitals\)/
    );
  });

  it('a non-2xx admin call exits 1 with its status', async () => {
    const dev = fakeDev({
      override: ({ method }) =>
        method === 'PUT'
          ? { status: 500, body: { error_code: 'unexpected_failure' } }
          : null,
    });
    const r = await go(['ban', ID], { dev });
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/ban failed: HTTP 500 \(code unexpected_failure\)/);
  });

  it('--orphan sends a null email and refuses while the account still exists', async () => {
    const live = fakeDev();
    expect((await go(['purge', ID, '--orphan'], { dev: live })).code).toBe(1);
    expect(rpcCalls(live)).toHaveLength(0);

    const gone = fakeDev({ user: null, counts: { vitals: 1 } });
    const r = await go(['purge', ID, '--orphan', '--commit'], {
      env: { SPLITIQ_CONFIRM_EMAIL: '' },
      dev: gone,
    });
    expect(r.code).toBe(0);
    expect(rpcCalls(gone).map((c) => c.body)).toEqual([
      {
        p_user_id: ID,
        p_confirm_email: null,
        p_dry_run: true,
        p_allow_orphan: true,
      },
      {
        p_user_id: ID,
        p_confirm_email: null,
        p_dry_run: false,
        p_allow_orphan: true,
      },
    ]);
    expect(r.out).toMatch(/\(account already deleted\)/);
  });
});

describe('remove-tester: verify', () => {
  it('passes when the user is gone and an orphan dry run finds nothing', async () => {
    const dev = fakeDev({ user: null });
    const r = await go(['verify', ID], {
      env: { SPLITIQ_CONFIRM_EMAIL: '' },
      dev,
    });
    expect(r.code).toBe(0);
    expect(rpcCalls(dev)[0].body).toEqual({
      p_user_id: ID,
      p_confirm_email: null,
      p_dry_run: true,
      p_allow_orphan: true,
    });
  });

  it('fails while the auth user exists, or while rows remain', async () => {
    expect((await go(['verify', ID])).code).toBe(1);
    const r = await go(['verify', ID], {
      dev: fakeDev({ user: null, counts: { vitals: 2 } }),
    });
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/--orphan --commit/);
  });
});

describe('remove-tester: rehearse', () => {
  it('measures the JWT window, proves PU003 before and user_banned after the ban, and cleans up', async () => {
    const dev = fakeDev();
    const r = await go(['rehearse'], { dev });
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/JWT window: 3600 s \(60 min\)/);
    expect(r.out).toMatch(/refused \(PU003\)/);
    expect(r.out).toMatch(/user_banned/);
    expect(r.out).toMatch(/rehearsal account deleted; no row left/);
    // The token itself is never printed.
    expect(r.out + r.err).not.toMatch(/eyJ/);
    const signIns = dev.events.filter((e) => e.path === '/auth/v1/token');
    expect(signIns.every((e) => e.headers.apikey === ANON)).toBe(true);
    expect(dev.events.some((e) => e.method === 'DELETE')).toBe(true);
  });

  it('still deletes the rehearsal account when a check fails', async () => {
    const dev = fakeDev({
      override: ({ path }) =>
        path === '/auth/v1/token'
          ? { status: 200, body: { access_token: 'not-a-jwt' } }
          : null,
    });
    const r = await go(['rehearse'], { dev });
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/no readable exp\/iat/);
    expect(dev.events.some((e) => e.method === 'DELETE')).toBe(true);
  });

  it('jwtWindowSeconds reads exp - iat', () => {
    expect(jwtWindowSeconds(jwt({ iat: 100, exp: 3700 }))).toBe(3600);
    expect(() => jwtWindowSeconds('x.y.z')).toThrow(/exp\/iat/);
  });
});

describe('remove-tester: never leaks', () => {
  it('prints no key in any step', async () => {
    const runs = [
      await go(['inspect', ID]),
      await go(['ban', ID]),
      await go(['purge', ID]),
      await go(['verify', ID], { dev: fakeDev({ user: null }) }),
      await go(['rehearse']),
      await go(['ban', ID], {
        dev: fakeDev({
          override: () => ({ status: 401, body: { message: 'no' } }),
        }),
      }),
    ];
    for (const r of runs) {
      expect(r.out + r.err).not.toContain(SERVICE);
      expect(r.out + r.err).not.toContain(ANON);
    }
  });

  it('the source reads no sessions, strava_* or backup_snapshots table', () => {
    expect(sourceHasForbiddenRead(SOURCE)).toBe(false);
    expect(SOURCE).not.toMatch(
      /\/rest\/v1\/(sessions|strava_|backup_snapshots)/
    );
    expect(SOURCE).toContain("from './isolation-two-accounts.mjs'");
    expect(SOURCE).toMatch(/assertSafeTarget/);
  });
});
