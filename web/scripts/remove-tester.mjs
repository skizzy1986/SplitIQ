// Remove one tester account from SplitIQ dev (#795). Scott runs this; agents
// never run it or read its output (Gate 2, decision 3: the purge counts
// include sessions and strava_* tables).
//
// Runbook: docs/DEV_DATABASE.md, "Removing a tester". Steps, in order:
//
//   inspect <user_id>                    account, invite record and a dry-run
//                                        count per table (the REMOVAL RECORD)
//   ban <user_id>                        PUT /auth/v1/admin/users/{id} with
//                                        {"ban_duration":"876000h"}, then reads
//                                        banned_until back
//   purge <user_id> [--commit]           prints the REMOVAL RECORD, then, with
//                                        --commit only, deletes every row
//   purge <user_id> --orphan [--commit]  for an id already deleted in the
//                                        dashboard: removes rows left behind
//   verify <user_id>                     after the dashboard delete: the auth
//                                        user is gone and no per-user table
//                                        holds a row for the id
//   rehearse                             on a throwaway account it makes and
//                                        removes itself: measures the JWT window
//                                        (exp - iat), proves a real purge is
//                                        refused before the ban (PU003) and that
//                                        sign-in is refused after it
//                                        (user_banned)
//
// inspect, ban and purge refuse an account whose app_metadata.tester is not
// true, unless --non-tester is passed.
//
// Environment (never printed):
//   SPLITIQ_SUPABASE_URL       must be https://niytwgtsclzuhyggvbhd.supabase.co
//                              (#796's assertSafeTarget; production and
//                              lookalike hosts are refused before any request)
//   SPLITIQ_SERVICE_ROLE_KEY   secret key (sb_secret_...) or legacy service_role JWT
//   SPLITIQ_CONFIRM_EMAIL      the account's email; inspect, ban and purge
//                              (not --orphan) compare it with the account's
//   SPLITIQ_SUPABASE_ANON_KEY  rehearse only: signs in to the throwaway account
//
// Exit codes: 0 done; 1 refused, failed check or a non-2xx response (the
// status and error code are printed); 2 usage or environment error.
//
// The REMOVAL RECORD holds an email. Keep it privately (SplitIQ-ops or your own
// notes); never commit it or paste it into an issue or PR on this repo.
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  DEV_PROJECT_REF,
  assertSafeTarget,
  headers,
} from './isolation-two-accounts.mjs';

export const STEPS = ['inspect', 'ban', 'purge', 'verify', 'rehearse'];
export const BAN_DURATION = '876000h';
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FLAGS = {
  inspect: ['--non-tester'],
  ban: ['--non-tester'],
  purge: ['--commit', '--orphan', '--non-tester'],
  verify: [],
  rehearse: [],
};

export const USAGE = [
  'usage: node web/scripts/remove-tester.mjs <step> [user_id] [flags]',
  '  inspect <user_id> [--non-tester]',
  '  ban <user_id> [--non-tester]',
  '  purge <user_id> [--commit] [--orphan] [--non-tester]',
  '  verify <user_id>',
  '  rehearse',
].join('\n');

export class StepError extends Error {
  constructor(message, exitCode = 1) {
    super(message);
    this.exitCode = exitCode;
  }
}

export function parseArgs(argv) {
  const [step, ...rest] = argv;
  if (!STEPS.includes(step)) {
    throw new StepError(`remove-tester: unknown step\n${USAGE}`, 2);
  }
  const flags = rest.filter((a) => a.startsWith('--'));
  const positional = rest.filter((a) => !a.startsWith('--'));
  const unknown = flags.filter((f) => !FLAGS[step].includes(f));
  if (unknown.length) {
    throw new StepError(
      `remove-tester: ${step} does not take ${unknown.join(', ')}\n${USAGE}`,
      2
    );
  }
  const wantsId = step !== 'rehearse';
  if (positional.length !== (wantsId ? 1 : 0)) {
    throw new StepError(`remove-tester: wrong arguments\n${USAGE}`, 2);
  }
  const userId = wantsId ? positional[0].toLowerCase() : null;
  if (wantsId && !UUID_RE.test(userId)) {
    throw new StepError('remove-tester: user_id is not a uuid', 2);
  }
  return {
    step,
    userId,
    commit: flags.includes('--commit'),
    orphan: flags.includes('--orphan'),
    nonTester: flags.includes('--non-tester'),
  };
}

/** Seconds between a JWT's iat and exp. Reads the payload only; never logs it. */
export function jwtWindowSeconds(token) {
  try {
    const payload = JSON.parse(
      Buffer.from(String(token).split('.')[1], 'base64url').toString('utf8')
    );
    const window = payload.exp - payload.iat;
    if (Number.isFinite(window) && window > 0) return window;
  } catch {
    // Falls through to the error below: an unreadable token is a failed step.
  }
  throw new StepError(
    'remove-tester: the access token has no readable exp/iat'
  );
}

function errorCode(data) {
  if (!data || typeof data !== 'object') return '';
  const code = data.code ?? data.error_code;
  const message = data.message ?? data.msg;
  const parts = [code != null ? `code ${code}` : null, message ?? null];
  return parts.some(Boolean) ? ` (${parts.filter(Boolean).join(': ')})` : '';
}

function expectOk(what, res) {
  if (!res.ok) {
    throw new StepError(
      `remove-tester: ${what} failed: HTTP ${res.status}${errorCode(res.data)}`
    );
  }
  return res.data;
}

function makeClient({ base, serviceKey, anonKey, fetch }) {
  return async (path, { method = 'GET', body, anon = false, jwt } = {}) => {
    const res = await fetch(`${base}${path}`, {
      method,
      headers: headers(anon ? anonKey : serviceKey, jwt),
      body: body == null ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let data = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = text;
      }
    }
    return { ok: res.ok, status: res.status, data };
  };
}

async function getUser(api, userId) {
  const res = await api(`/auth/v1/admin/users/${userId}`);
  if (res.status === 404) return null;
  return expectOk('reading the auth user', res);
}

function isBanned(user, now) {
  const until = user?.banned_until ? Date.parse(user.banned_until) : NaN;
  return Number.isFinite(until) && until > now.getTime();
}

function checkAccount(user, { confirmEmail, nonTester }) {
  const email = String(user.email ?? '').toLowerCase();
  if (!email || email !== String(confirmEmail).trim().toLowerCase()) {
    throw new StepError(
      'remove-tester: SPLITIQ_CONFIRM_EMAIL does not match this account'
    );
  }
  if (user.app_metadata?.tester !== true && !nonTester) {
    throw new StepError(
      'remove-tester: refused: not a tester account (app_metadata.tester is not true); pass --non-tester to override'
    );
  }
}

async function purgeRpc(api, { userId, email, dryRun, orphan }) {
  const res = await api('/rest/v1/rpc/purge_account', {
    method: 'POST',
    body: {
      p_user_id: userId,
      p_confirm_email: orphan ? null : email,
      p_dry_run: dryRun,
      p_allow_orphan: orphan,
    },
  });
  return { res, data: res.ok ? res.data : null };
}

async function purge(api, opts) {
  const { res, data } = await purgeRpc(api, opts);
  expectOk(opts.dryRun ? 'purge_account (dry run)' : 'purge_account', res);
  return data;
}

function countLines(result) {
  const counts = result?.counts ?? {};
  return Object.keys(counts).map((t) => `    ${t.padEnd(24)} ${counts[t]}`);
}

function printRecord(log, { userId, user, result, now }) {
  const invite = result?.invite ?? null;
  log(
    [
      'REMOVAL RECORD (private: keep it in SplitIQ-ops or your own notes; never commit it or paste it into this repo)',
      `  project       ${DEV_PROJECT_REF}`,
      `  recorded_at   ${now.toISOString()}`,
      `  user_id       ${userId}`,
      `  email         ${user ? user.email : '(account already deleted)'}`,
      `  created_at    ${user?.created_at ?? ''}`,
      `  last_sign_in  ${user?.last_sign_in_at ?? ''}`,
      `  banned_until  ${user?.banned_until ?? ''}`,
      `  tester        ${user ? user.app_metadata?.tester === true : ''}`,
      `  invite_id     ${invite?.invite_id ?? ''}`,
      `  bound_email   ${invite?.bound_email ?? ''}`,
      `  invite uses   ${invite?.found ? `${invite.uses} of ${invite.max_uses} (stays spent; a re-invite needs a new code)` : ''}`,
      `  dry-run rows  total ${result?.total ?? '?'} (${result?.status ?? '?'})`,
      ...countLines(result),
    ].join('\n')
  );
}

async function stepInspect(ctx) {
  const user = await getUser(ctx.api, ctx.userId);
  if (!user) {
    throw new StepError(
      'remove-tester: no account has this id (already deleted? run verify, or purge --orphan)'
    );
  }
  checkAccount(user, ctx);
  const result = await purge(ctx.api, {
    userId: ctx.userId,
    email: ctx.confirmEmail,
    dryRun: true,
    orphan: false,
  });
  printRecord(ctx.log, { userId: ctx.userId, user, result, now: ctx.now });
}

async function ban(api, userId, now) {
  expectOk(
    'ban',
    await api(`/auth/v1/admin/users/${userId}`, {
      method: 'PUT',
      body: { ban_duration: BAN_DURATION },
    })
  );
  const after = await getUser(api, userId);
  if (!after || !isBanned(after, now)) {
    throw new StepError(
      `remove-tester: the ban did not take: banned_until is ${after?.banned_until ?? 'empty'}`
    );
  }
  return after.banned_until;
}

async function stepBan(ctx) {
  const user = await getUser(ctx.api, ctx.userId);
  if (!user) throw new StepError('remove-tester: no account has this id');
  checkAccount(user, ctx);
  const until = await ban(ctx.api, ctx.userId, ctx.now);
  ctx.log(
    `banned until ${until} (read back). Next sign-in is refused with user_banned.`
  );
  ctx.log(
    'A token issued before the ban stays valid until it expires: wait out the JWT window (rehearse measures it) before the purge.'
  );
}

async function stepPurge(ctx) {
  const user = await getUser(ctx.api, ctx.userId);
  if (ctx.orphan) {
    if (user) {
      throw new StepError(
        'remove-tester: the account still exists; --orphan is only for an id already deleted in the dashboard'
      );
    }
  } else {
    if (!user) {
      throw new StepError(
        'remove-tester: no account has this id; if it was deleted in the dashboard, use purge --orphan'
      );
    }
    checkAccount(user, ctx);
    if (ctx.commit && !isBanned(user, ctx.now)) {
      throw new StepError('remove-tester: ban the account first (step ban)');
    }
  }
  const args = {
    userId: ctx.userId,
    email: ctx.confirmEmail,
    orphan: ctx.orphan,
  };
  const dry = await purge(ctx.api, { ...args, dryRun: true });
  printRecord(ctx.log, { userId: ctx.userId, user, result: dry, now: ctx.now });
  if (!ctx.commit) {
    ctx.log('Dry run only: nothing was deleted. Add --commit to purge.');
    return;
  }
  const done = await purge(ctx.api, { ...args, dryRun: false });
  ctx.log(
    [
      `purge_account: ${done.status}, ${done.total} row(s) deleted`,
      ...countLines(done),
    ].join('\n')
  );
  ctx.log('Next: delete the user in the dashboard, then run verify.');
}

async function stepVerify(ctx) {
  const user = await getUser(ctx.api, ctx.userId);
  if (user) {
    throw new StepError(
      'remove-tester: the auth user still exists; delete it in the dashboard first, then run verify'
    );
  }
  const result = await purge(ctx.api, {
    userId: ctx.userId,
    email: null,
    dryRun: true,
    orphan: true,
  });
  if (result.status !== 'nothing_found') {
    ctx.log([`rows remain: ${result.total}`, ...countLines(result)].join('\n'));
    throw new StepError(
      `remove-tester: rows remain for ${ctx.userId}; run purge ${ctx.userId} --orphan --commit`
    );
  }
  ctx.log(
    `verified: the auth user is gone and no per-user table holds a row for ${ctx.userId}`
  );
}

async function signIn(api, email, password) {
  return api('/auth/v1/token?grant_type=password', {
    method: 'POST',
    anon: true,
    body: { email, password },
  });
}

async function stepRehearse(ctx) {
  const stamp = ctx.now.toISOString().replace(/[-:.]/g, '').toLowerCase();
  const email = `rehearse-795-${stamp}@example.invalid`;
  const password = randomBytes(24).toString('base64url');
  const created = expectOk(
    'creating the rehearsal account',
    await ctx.api('/auth/v1/admin/users', {
      method: 'POST',
      body: {
        email,
        password,
        email_confirm: true,
        app_metadata: { tester: true, rehearsal: '795' },
      },
    })
  );
  const userId = created?.id;
  if (!userId)
    throw new StepError('remove-tester: the rehearsal account has no id');
  ctx.log(`rehearsal account ${userId} created`);

  let failure;
  try {
    const first = expectOk(
      'sign-in before the ban',
      await signIn(ctx.api, email, password)
    );
    const seconds = jwtWindowSeconds(first?.access_token);
    ctx.log(
      `JWT window: ${seconds} s (${Math.round(seconds / 60)} min): a token issued just before a ban stays valid this long`
    );

    const early = await purgeRpc(ctx.api, {
      userId,
      email,
      dryRun: false,
      orphan: false,
    });
    if (early.res.ok || early.res.data?.code !== 'PU003') {
      throw new StepError(
        `remove-tester: a real purge before the ban was not refused with PU003 (HTTP ${early.res.status}${errorCode(early.res.data)})`
      );
    }
    ctx.log('ok  a real purge before the ban is refused (PU003)');

    const until = await ban(ctx.api, userId, ctx.now);
    ctx.log(`ok  banned until ${until} (read back)`);

    const after = await signIn(ctx.api, email, password);
    const code = after.data?.error_code ?? after.data?.code;
    if (after.ok || code !== 'user_banned') {
      throw new StepError(
        `remove-tester: sign-in after the ban was not refused with user_banned (HTTP ${after.status}${errorCode(after.data)})`
      );
    }
    ctx.log(
      `ok  sign-in after the ban is refused (HTTP ${after.status}, user_banned)`
    );

    const done = await purge(ctx.api, {
      userId,
      email,
      dryRun: false,
      orphan: false,
    });
    ctx.log(`ok  purge after the ban: ${done.status}, ${done.total} row(s)`);
  } catch (err) {
    failure = err;
  }

  // Cleanup runs whatever happened above.
  const del = await ctx.api(`/auth/v1/admin/users/${userId}`, {
    method: 'DELETE',
  });
  if (!del.ok) {
    failure ??= new StepError(
      `remove-tester: deleting the rehearsal account failed: HTTP ${del.status}${errorCode(del.data)}; delete ${userId} in the dashboard`
    );
  } else {
    const left = await purge(ctx.api, {
      userId,
      email: null,
      dryRun: true,
      orphan: true,
    });
    if (left.status !== 'nothing_found') {
      failure ??= new StepError(
        `remove-tester: the rehearsal account left ${left.total} row(s)`
      );
    } else {
      ctx.log('ok  rehearsal account deleted; no row left');
    }
  }
  if (failure) throw failure;
}

const HANDLERS = {
  inspect: stepInspect,
  ban: stepBan,
  purge: stepPurge,
  verify: stepVerify,
  rehearse: stepRehearse,
};

export async function run({
  argv,
  env,
  fetch = globalThis.fetch,
  log = (line) => console.log(line),
  err = (line) => console.error(line),
  now = new Date(),
}) {
  try {
    const args = parseArgs(argv);
    try {
      assertSafeTarget(env.SPLITIQ_SUPABASE_URL);
    } catch (e) {
      throw new StepError(
        `remove-tester: ${e.message.replace(/^isolation: /, '')}`,
        2
      );
    }
    if (!env.SPLITIQ_SERVICE_ROLE_KEY) {
      throw new StepError('remove-tester: missing SPLITIQ_SERVICE_ROLE_KEY', 2);
    }
    const needsEmail =
      ['inspect', 'ban'].includes(args.step) ||
      (args.step === 'purge' && !args.orphan);
    if (needsEmail && !env.SPLITIQ_CONFIRM_EMAIL) {
      throw new StepError('remove-tester: missing SPLITIQ_CONFIRM_EMAIL', 2);
    }
    if (args.step === 'rehearse' && !env.SPLITIQ_SUPABASE_ANON_KEY) {
      throw new StepError(
        'remove-tester: missing SPLITIQ_SUPABASE_ANON_KEY',
        2
      );
    }
    const api = makeClient({
      base: new globalThis.URL(env.SPLITIQ_SUPABASE_URL).origin,
      serviceKey: env.SPLITIQ_SERVICE_ROLE_KEY,
      anonKey: env.SPLITIQ_SUPABASE_ANON_KEY,
      fetch,
    });
    await HANDLERS[args.step]({
      ...args,
      api,
      log,
      now,
      confirmEmail: env.SPLITIQ_CONFIRM_EMAIL,
    });
    return 0;
  } catch (e) {
    err(
      e instanceof StepError ? e.message : `remove-tester: ${e?.message || e}`
    );
    return e instanceof StepError ? e.exitCode : 1;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  run({ argv: process.argv.slice(2), env: process.env }).then((code) =>
    process.exit(code)
  );
}
