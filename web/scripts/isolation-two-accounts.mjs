// Two-account isolation check on SplitIQ dev (#796, extends #717).
//
// Signs in as two throwaway accounts and proves each can read and write only
// its own rows, including the same date and label, and two sequential
// sign-ins. Refuses to run if the URL is the production project
// (swdrueaserjzhuxnzmeu).
//
// Session rows are checked only through public.sessions_no_strava. This
// script never selects the sessions table, any strava table, or
// backup_snapshots.
// There is no foreign key from sessions or strength_workouts to auth.users
// on dev, so cleanup calls clear_my_sample_data, then deletes leftover
// sessions / strength rows for the two ids, then deletes the auth users.
//
// Usage (dev only; never print the keys):
//   SPLITIQ_SUPABASE_URL=https://niytwgtsclzuhyggvbhd.supabase.co \
//   SPLITIQ_SUPABASE_ANON_KEY=... \
//   SPLITIQ_SERVICE_ROLE_KEY=... \
//   node web/scripts/isolation-two-accounts.mjs
//
// The service role is used only for setup and teardown (invite hashes,
// sessions_no_strava reads, leftover deletes, auth user delete). Every
// isolation assertion uses the anon key plus that user's JWT.
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { generateCode, hashCode } from './mint-invite-code.mjs';

export const PRODUCTION_PROJECT_REF = 'swdrueaserjzhuxnzmeu';
export const DEV_PROJECT_REF = 'niytwgtsclzuhyggvbhd';

const FORBIDDEN_READS = [
  /\/rest\/v1\/sessions\?[^\n]*select=/,
  /\.from\(\s*['"]sessions['"]\s*\)\s*\.select/,
  /from\s+public\.sessions(?!_no_strava)\s/i,
  /\/rest\/v1\/strava_/,
  /\/rest\/v1\/backup_snapshots/,
  /from\s+public\.(strava_[a-z_]+|backup_snapshots)/i,
];

export function projectRefFromUrl(url) {
  try {
    return new globalThis.URL(String(url ?? '')).hostname.split('.')[0] || '';
  } catch {
    return '';
  }
}

export function assertSafeTarget(url) {
  const ref = projectRefFromUrl(url);
  if (!ref) {
    throw new Error('isolation: missing or invalid SPLITIQ_SUPABASE_URL');
  }
  if (ref === PRODUCTION_PROJECT_REF) {
    throw new Error('isolation: refused — this URL is the production project');
  }
  if (ref !== DEV_PROJECT_REF) {
    throw new Error('isolation: refused — URL is not the SplitIQ dev project');
  }
  return ref;
}

/** Guard used by the source test: the script must not grow a forbidden read. */
export function sourceHasForbiddenRead(source) {
  return FORBIDDEN_READS.some((re) => re.test(source));
}

function randomSecret(bytes = 24) {
  return randomBytes(bytes).toString('base64url');
}

function headers(anonKey, jwt) {
  const h = {
    apikey: anonKey,
    Authorization: `Bearer ${jwt || anonKey}`,
    'Content-Type': 'application/json',
  };
  return h;
}

async function api(url, path, { anonKey, jwt, method = 'GET', body, prefer }) {
  const h = headers(anonKey, jwt);
  if (prefer) h.Prefer = prefer;
  const res = await globalThis.fetch(`${url}${path}`, {
    method,
    headers: h,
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
}

async function signIn(url, anonKey, email, password) {
  const res = await api(url, '/auth/v1/token?grant_type=password', {
    anonKey,
    method: 'POST',
    body: { email, password },
  });
  const token = res.data?.access_token;
  const userId = res.data?.user?.id;
  if (!res.ok || !token || !userId) {
    throw new Error('isolation: sign-in failed');
  }
  return { token, userId };
}

async function inviteSignup(url, anonKey, { email, password, code }) {
  const res = await api(url, '/functions/v1/invite-signup', {
    anonKey,
    method: 'POST',
    body: { email, password, code, consent: true },
  });
  if (!res.ok || !res.data || res.data.ok !== true) {
    throw new Error(
      `isolation: invite-signup failed (${res.status} ${res.data?.error || 'unknown'})`
    );
  }
}

export async function runIsolation({
  url,
  anonKey,
  serviceKey,
  now = new Date(),
  log = () => {},
}) {
  assertSafeTarget(url);
  if (!anonKey) throw new Error('isolation: missing SPLITIQ_SUPABASE_ANON_KEY');
  if (!serviceKey) {
    throw new Error(
      'isolation: missing SPLITIQ_SERVICE_ROLE_KEY (setup and teardown only)'
    );
  }

  const stamp = now
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d+Z$/, 'Z');
  const accounts = ['a', 'b'].map((tag) => ({
    tag,
    email: `isolation-${stamp}-${tag}@example.invalid`,
    password: randomSecret(),
    code: generateCode(),
  }));
  const date = '2026-11-29';
  const label = `Isolation ${stamp}`;
  const created = [];
  const report = {
    ok: false,
    checks: [],
    accounts: accounts.map((a) => a.email),
  };

  const admin = (path, opts = {}) =>
    api(url, path, { anonKey: serviceKey, jwt: serviceKey, ...opts });

  const check = (name, pass, detail) => {
    report.checks.push({ name, pass, detail: detail ?? null });
    if (!pass)
      throw new Error(
        `isolation: failed: ${name}${detail ? ` (${detail})` : ''}`
      );
    log(`ok  ${name}`);
  };

  try {
    for (const account of accounts) {
      const inserted = await admin('/rest/v1/invite_codes', {
        method: 'POST',
        prefer: 'return=minimal',
        body: {
          code_hash: hashCode(account.code),
          max_uses: 1,
          uses: 0,
          expires_at: new Date(
            now.getTime() + 14 * 24 * 60 * 60 * 1000
          ).toISOString(),
          note: `isolation #796 ${stamp} ${account.tag}`,
        },
      });
      check(
        `insert invite hash ${account.tag}`,
        inserted.ok,
        inserted.ok ? null : String(inserted.status)
      );
      await inviteSignup(url, anonKey, account);
      const session = await signIn(
        url,
        anonKey,
        account.email,
        account.password
      );
      account.token = session.token;
      account.userId = session.userId;
      created.push(account);
    }

    check('two accounts created', created.length === 2);

    // Sequential sign-ins on one "device": A first, then B, each with its own JWT.
    for (const account of created) {
      const own = await api(
        url,
        '/rest/v1/strength_workouts?select=id,user_id',
        {
          anonKey,
          jwt: account.token,
        }
      );
      check(
        `${account.tag} reads own strength_workouts`,
        own.ok &&
          Array.isArray(own.data) &&
          own.data.every((r) => r.user_id === account.userId),
        own.ok ? `count=${own.data.length}` : String(own.status)
      );
    }

    const a = created[0];
    const b = created[1];
    const bAsA = await api(
      url,
      `/rest/v1/strength_workouts?select=id,user_id&user_id=eq.${b.userId}`,
      { anonKey, jwt: a.token }
    );
    check(
      'A does not see B strength_workouts',
      bAsA.ok && Array.isArray(bAsA.data) && bAsA.data.length === 0,
      bAsA.ok ? `count=${bAsA.data.length}` : String(bAsA.status)
    );

    for (const account of created) {
      const ins = await api(url, '/rest/v1/sessions', {
        anonKey,
        jwt: account.token,
        method: 'POST',
        prefer: 'return=minimal',
        body: {
          // date_iso is a generated column on live dev and cannot be inserted.
          date,
          type: 'erg',
          label,
          status: 'completed',
          user_id: account.userId,
          source: 'isolation-796',
        },
      });
      check(
        `${account.tag} inserts the shared date and label`,
        ins.ok,
        ins.ok ? null : JSON.stringify(ins.data)
      );
    }

    const view = await admin(
      `/rest/v1/sessions_no_strava?select=id,user_id,date,label,source&user_id=in.(${a.userId},${b.userId})&label=eq.${encodeURIComponent(label)}`
    );
    const rows = Array.isArray(view.data) ? view.data : [];
    const ids = new Set(rows.map((r) => r.user_id));
    check(
      'sessions_no_strava shows one shared-label row per account',
      view.ok && rows.length === 2 && ids.has(a.userId) && ids.has(b.userId),
      view.ok ? `count=${rows.length}` : String(view.status)
    );

    const steal = await api(
      url,
      `/rest/v1/user_training_settings?user_id=eq.${b.userId}`,
      {
        anonKey,
        jwt: a.token,
        method: 'PATCH',
        // return=representation: return=minimal is 204 even when zero rows changed.
        prefer: 'return=representation',
        body: { depth: 'full' },
      }
    );
    // RLS should make this a no-op (200 with zero rows, or 204) or a 401/403.
    const stole =
      steal.status === 200 &&
      steal.data &&
      Array.isArray(steal.data) &&
      steal.data.length > 0;
    check(
      'A cannot update B user_training_settings',
      !stole && steal.status < 500,
      `status=${steal.status}`
    );

    const privileged = await api(url, '/rest/v1/rpc/sample_data_clear', {
      anonKey,
      jwt: a.token,
      method: 'POST',
      body: { p_user: b.userId },
    });
    check(
      'A cannot call sample_data_clear for B',
      !privileged.ok,
      `status=${privileged.status}`
    );

    report.ok = report.checks.every((c) => c.pass);
    return report;
  } finally {
    await cleanup({ url, anonKey, serviceKey, created, admin, log });
  }
}

async function cleanup({ url, anonKey, serviceKey, created, admin, log }) {
  for (const account of created) {
    if (!account.token) continue;
    const cleared = await api(url, '/rest/v1/rpc/clear_my_sample_data', {
      anonKey,
      jwt: account.token,
      method: 'POST',
      body: {},
    });
    log(`cleanup clear_my_sample_data ${account.tag}: ${cleared.status}`);
  }

  const ids = created.map((a) => a.userId).filter(Boolean);
  if (ids.length && serviceKey) {
    const inList = ids.join(',');
    // Deletes only, no row bodies. sessions and strength_workouts have no
    // foreign key to auth.users, so they would otherwise be left behind.
    await admin(`/rest/v1/strength_sets?user_id=in.(${inList})`, {
      method: 'DELETE',
    });
    await admin(`/rest/v1/strength_workouts?user_id=in.(${inList})`, {
      method: 'DELETE',
    });
    await admin(`/rest/v1/sessions?user_id=in.(${inList})`, {
      method: 'DELETE',
    });
    await admin(`/rest/v1/sample_data_rows?user_id=in.(${inList})`, {
      method: 'DELETE',
    });
    await admin(`/rest/v1/user_training_settings?user_id=in.(${inList})`, {
      method: 'DELETE',
    });
    await admin(`/rest/v1/anchors?user_id=in.(${inList})`, {
      method: 'DELETE',
    });
    await admin(`/rest/v1/templates?user_id=in.(${inList})`, {
      method: 'DELETE',
    });
    await admin(`/rest/v1/workout_assignments?user_id=in.(${inList})`, {
      method: 'DELETE',
    });
    await admin(`/rest/v1/exercise_prefs?user_id=in.(${inList})`, {
      method: 'DELETE',
    });
    await admin(`/rest/v1/invite_codes?note=like.isolation #796*`, {
      method: 'DELETE',
    });
    for (const account of created) {
      const del = await api(url, `/auth/v1/admin/users/${account.userId}`, {
        anonKey: serviceKey,
        jwt: serviceKey,
        method: 'DELETE',
      });
      log(`cleanup delete user ${account.tag}: ${del.status}`);
    }
    const leftover = await admin(
      `/rest/v1/sessions_no_strava?select=id&user_id=in.(${inList})`
    );
    const n = Array.isArray(leftover.data) ? leftover.data.length : -1;
    if (n !== 0) {
      throw new Error(`isolation: cleanup left ${n} sessions_no_strava rows`);
    }
  }
}

function readEnv() {
  return {
    url: process.env.SPLITIQ_SUPABASE_URL,
    anonKey: process.env.SPLITIQ_SUPABASE_ANON_KEY,
    serviceKey: process.env.SPLITIQ_SERVICE_ROLE_KEY,
  };
}

async function main() {
  const env = readEnv();
  assertSafeTarget(env.url);
  const report = await runIsolation({
    ...env,
    log: (line) => console.log(line),
  });
  console.log(
    JSON.stringify({ ok: report.ok, checks: report.checks }, null, 2)
  );
  if (!report.ok) process.exit(1);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err.message || err);
    process.exit(1);
  });
}
