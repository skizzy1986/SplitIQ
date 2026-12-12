// Two-account isolation check on SplitIQ dev (#796, extends #717).
//
// Signs in as two throwaway accounts and proves each can read and write only
// its own rows, including the same date and label, and two sequential
// sign-ins. Refuses to run unless the URL is exactly
// https://niytwgtsclzuhyggvbhd.supabase.co (dev); production
// (swdrueaserjzhuxnzmeu) and lookalike hosts never receive a key.
//
// Session rows are checked only through public.sessions_no_strava. This
// script never selects the sessions table, any strava table, or
// backup_snapshots.
// There is no foreign key from sessions or strength_workouts to auth.users
// on dev, so cleanup calls clear_my_sample_data, then deletes leftover
// sessions / strength rows for the two ids, then deletes the auth users, then
// asserts nothing is left (exit non-zero otherwise).
//
// Same-owner links (#935): needs migration 034 on dev. One account cannot
// link a strength workout to the other's session, or add a set to the
// other's workout (the foreign key refuses it: 23503, which PostgREST returns
// as 409), and the lift-history embed (useLiftHistory) still resolves.
// A write carrying the other account's user_id is refused by RLS (42501),
// including the ones the same-owner keys would let through. The owner's own
// flow still works: complete, reopen, delete the linked session (the workout
// stays, unlinked) and delete the workout; the embed returns the owner's sets
// and none of the other account's.
//
// Cleanup scope: only the tables this script and sample_data_load write.
// Purging a whole account (coach_log, vitals, strava_* and the rest) is
// #795's job. This script must never delete strava_* rows.
//
// Usage (dev only; never print the keys):
//   SPLITIQ_SUPABASE_URL=https://niytwgtsclzuhyggvbhd.supabase.co \
//   SPLITIQ_SUPABASE_ANON_KEY=... \
//   SPLITIQ_SERVICE_ROLE_KEY=... \
//   node web/scripts/isolation-two-accounts.mjs
//
// Keys accepted: the publishable key (sb_publishable_...) or the legacy anon
// JWT for SPLITIQ_SUPABASE_ANON_KEY; the secret key (sb_secret_...) or the
// legacy service_role JWT for SPLITIQ_SERVICE_ROLE_KEY. The project key always
// goes in the apikey header. Authorization: Bearer carries a user JWT, or the
// key itself only when it is a legacy JWT: sb_ keys are not JWTs and are
// rejected there (Supabase docs, "Understanding API keys").
//
// The service role is used only for setup and teardown (invite hashes,
// sessions_no_strava and leftover reads, deletes, auth user lookup and
// delete). Every isolation assertion uses the anon key plus that user's JWT.
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { generateCode, hashCode } from './mint-invite-code.mjs';

export const PRODUCTION_PROJECT_REF = 'swdrueaserjzhuxnzmeu';
export const DEV_PROJECT_REF = 'niytwgtsclzuhyggvbhd';
export const DEV_HOST = `${DEV_PROJECT_REF}.supabase.co`;

const FORBIDDEN_READS = [
  /\/rest\/v1\/sessions\?[^\n]*select=/,
  /\.from\(\s*['"]sessions['"]\s*\)\s*\.select/,
  /from\s+public\.sessions(?!_no_strava)\s/i,
  /\/rest\/v1\/strava_/,
  /\/rest\/v1\/backup_snapshots/,
  /from\s+public\.(strava_[a-z_]+|backup_snapshots)/i,
];

// Tables the leftover check reads by user_id after cleanup.
const LEFTOVER_TABLES = [
  'sessions_no_strava',
  'strength_workouts',
  'strength_sets',
  'anchors',
  'sample_data_rows',
];

// Tables cleanup deletes by user_id, children first.
const CLEANUP_TABLES = [
  'strength_sets',
  'strength_workouts',
  'sessions',
  'sample_data_rows',
  'user_training_settings',
  'anchors',
  'templates',
  'workout_assignments',
  'exercise_prefs',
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
  const parsed = new globalThis.URL(String(url));
  if (
    ref === PRODUCTION_PROJECT_REF ||
    parsed.hostname.includes(PRODUCTION_PROJECT_REF)
  ) {
    throw new Error('isolation: refused — this URL is the production project');
  }
  if (
    parsed.protocol !== 'https:' ||
    parsed.hostname !== DEV_HOST ||
    parsed.port !== '' ||
    parsed.username !== '' ||
    parsed.password !== ''
  ) {
    throw new Error('isolation: refused — URL is not the SplitIQ dev project');
  }
  return ref;
}

/** Guard used by the source test: the script must not grow a forbidden read. */
export function sourceHasForbiddenRead(source) {
  return FORBIDDEN_READS.some((re) => re.test(source));
}

export function isLegacyJwtKey(key) {
  return typeof key === 'string' && key.startsWith('eyJ');
}

export function headers(key, jwt) {
  const h = { apikey: key, 'Content-Type': 'application/json' };
  const bearer = jwt || (isLegacyJwtKey(key) ? key : null);
  if (bearer) h.Authorization = `Bearer ${bearer}`;
  return h;
}

function randomSecret(bytes = 24) {
  return randomBytes(bytes).toString('base64url');
}

async function api(base, path, { key, jwt, method = 'GET', body, prefer }) {
  const h = headers(key, jwt);
  if (prefer) h.Prefer = prefer;
  const res = await globalThis.fetch(`${base}${path}`, {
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

async function signIn(base, anonKey, email, password) {
  const res = await api(base, '/auth/v1/token?grant_type=password', {
    key: anonKey,
    method: 'POST',
    body: { email, password },
  });
  const token = res.data?.access_token;
  const userId = res.data?.user?.id;
  if (!res.ok || !token || !userId) {
    throw new Error(`isolation: sign-in failed (${res.status})`);
  }
  return { token, userId };
}

async function inviteSignup(base, anonKey, { email, password, code }) {
  const res = await api(base, '/functions/v1/invite-signup', {
    key: anonKey,
    method: 'POST',
    body: { email, password, code, consent: true },
  });
  if (!res.ok || !res.data || res.data.ok !== true) {
    throw new Error(
      `isolation: invite-signup failed (${res.status} ${res.data?.error || 'unknown'})`
    );
  }
}

// The select web/src/hooks/useLiftHistory.js sends (the test pins the copy).
export const LIFT_HISTORY_SELECT =
  'workout_date, strength_sets(exercise_name, weight_kg, reps, is_warmup, completed, hold_seconds)';

const inList = (values) => `in.(${values.join(',')})`;
const query = (params) => new globalThis.URLSearchParams(params).toString();
const rejectedByRls = (res) => res.status === 403 && res.data?.code === '42501';
const refusedByForeignKey = (res) =>
  res.status === 409 && res.data?.code === '23503';
const outcome = (res) => `status=${res.status} code=${res.data?.code ?? ''}`;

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
  const base = new globalThis.URL(url).origin;

  // Lower case: the admin user lookup by email in cleanup is a case-sensitive
  // LIKE, and GoTrue stores emails lower case.
  const stamp = now
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d+Z$/, 'Z')
    .toLowerCase();
  const accounts = ['a', 'b'].map((tag) => ({
    tag,
    email: `isolation-${stamp}-${tag}@example.invalid`,
    password: randomSecret(),
    code: generateCode(),
  }));
  // sessions.date is text M/D/YY, unpadded; date_iso is generated from it.
  const date = '11/29/26';
  const label = `Isolation ${stamp}`;
  const hashes = [];
  const created = [];
  const report = {
    ok: false,
    checks: [],
    accounts: accounts.map((a) => a.email),
  };

  const admin = (path, opts = {}) =>
    api(base, path, { key: serviceKey, ...opts });
  const asUser = (account, path, opts = {}) =>
    api(base, path, { key: anonKey, jwt: account.token, ...opts });

  const check = (name, pass, detail) => {
    report.checks.push({ name, pass, detail: detail ?? null });
    if (!pass)
      throw new Error(
        `isolation: failed: ${name}${detail ? ` (${detail})` : ''}`
      );
    log(`ok  ${name}`);
  };

  const runChecks = async () => {
    for (const account of accounts) {
      const codeHash = hashCode(account.code);
      hashes.push(codeHash);
      const inserted = await admin('/rest/v1/invite_codes', {
        method: 'POST',
        prefer: 'return=minimal',
        body: {
          code_hash: codeHash,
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
      await inviteSignup(base, anonKey, account);
      // On the cleanup list before sign-in, so a failed sign-in cannot orphan it.
      created.push(account);
      const session = await signIn(
        base,
        anonKey,
        account.email,
        account.password
      );
      account.token = session.token;
      account.userId = session.userId;
    }

    check('two accounts created', created.length === 2);
    const [a, b] = created;

    for (const account of created) {
      const ins = await asUser(account, '/rest/v1/sessions', {
        method: 'POST',
        prefer: 'return=minimal',
        body: {
          // date_iso is a generated column and cannot be inserted.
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
      // One strength row each, so the cross-account reads below have
      // something to hide.
      const sw = await asUser(account, '/rest/v1/strength_workouts', {
        method: 'POST',
        prefer: 'return=minimal',
        body: { label, user_id: account.userId },
      });
      check(
        `${account.tag} inserts own strength_workouts row`,
        sw.ok,
        sw.ok ? null : JSON.stringify(sw.data)
      );
    }

    // Sequential sign-ins on one "device": A first, then B, each with its own JWT.
    // invite-signup seeds sample rows on dev (INVITE_SAMPLE_DATA), so an
    // account sees more than its one isolation row: every visible row must be
    // its own, and exactly one of them carries this run's label.
    for (const account of created) {
      const own = await asUser(
        account,
        '/rest/v1/strength_workouts?select=id,user_id,label'
      );
      const mine = Array.isArray(own.data) ? own.data : [];
      check(
        `${account.tag} reads only its own strength_workouts`,
        own.ok &&
          mine.every((r) => r.user_id === account.userId) &&
          mine.filter((r) => r.label === label).length === 1,
        own.ok ? `count=${mine.length}` : String(own.status)
      );
    }

    for (const [reader, owner] of [
      [a, b],
      [b, a],
    ]) {
      const cross = await asUser(
        reader,
        `/rest/v1/strength_workouts?select=id,user_id&user_id=eq.${owner.userId}`
      );
      check(
        `${reader.tag.toUpperCase()} does not see ${owner.tag.toUpperCase()} strength_workouts`,
        cross.ok && Array.isArray(cross.data) && cross.data.length === 0,
        cross.ok ? `count=${cross.data?.length}` : String(cross.status)
      );
    }

    const view = await admin(
      `/rest/v1/sessions_no_strava?select=id,user_id,date,label,source&user_id=${inList([a.userId, b.userId])}&label=eq.${encodeURIComponent(label)}`
    );
    const rows = Array.isArray(view.data) ? view.data : [];
    const owners = new Set(rows.map((r) => r.user_id));
    check(
      'sessions_no_strava shows one shared-label row per account',
      view.ok &&
        rows.length === 2 &&
        owners.has(a.userId) &&
        owners.has(b.userId),
      view.ok ? `count=${rows.length}` : String(view.status)
    );
    const bRow = rows.find((r) => r.user_id === b.userId);

    // RLS WITH CHECK refuses a row owned by someone else: Postgres 42501,
    // which PostgREST returns as 403 to an authenticated caller.
    const forged = await asUser(a, '/rest/v1/sessions', {
      method: 'POST',
      prefer: 'return=minimal',
      body: {
        date,
        type: 'erg',
        label: `${label} forged`,
        status: 'completed',
        user_id: b.userId,
        source: 'isolation-796',
      },
    });
    check(
      'A cannot insert a sessions row owned by B',
      rejectedByRls(forged),
      `status=${forged.status} code=${forged.data?.code ?? ''}`
    );

    // RLS USING hides B's row from A's UPDATE: 204, zero rows changed. The
    // admin read-back below is the proof; return=minimal reads nothing back.
    const patched = await asUser(a, `/rest/v1/sessions?id=eq.${bRow.id}`, {
      method: 'PATCH',
      prefer: 'return=minimal',
      body: { label: `${label} stolen` },
    });
    check(
      'A update of B session is a no-op',
      patched.status === 204,
      `status=${patched.status}`
    );
    // B also holds seeded sample sessions, so read back by id and by the
    // forged label rather than counting all of B's rows.
    const bAfter = await admin(
      `/rest/v1/sessions_no_strava?select=id,user_id,label&user_id=eq.${b.userId}&id=eq.${bRow.id}`
    );
    const bRows = Array.isArray(bAfter.data) ? bAfter.data : [];
    const bForged = await admin(
      `/rest/v1/sessions_no_strava?select=id&user_id=eq.${b.userId}&label=eq.${encodeURIComponent(`${label} forged`)}`
    );
    check(
      'B sessions unchanged after A write attempts',
      bAfter.ok &&
        bForged.ok &&
        bRows.length === 1 &&
        bRows[0].label === label &&
        Array.isArray(bForged.data) &&
        bForged.data.length === 0,
      bAfter.ok && bForged.ok
        ? `count=${bRows.length} label=${bRows[0]?.label ?? ''} forged=${bForged.data?.length}`
        : `${bAfter.status}/${bForged.status}`
    );

    const bSettings = await asUser(b, '/rest/v1/user_training_settings', {
      method: 'POST',
      prefer: 'return=minimal',
      body: { depth: 'expert' },
    });
    check(
      'B creates own user_training_settings',
      bSettings.ok,
      bSettings.ok ? null : JSON.stringify(bSettings.data)
    );
    const steal = await asUser(
      a,
      `/rest/v1/user_training_settings?user_id=eq.${b.userId}`,
      { method: 'PATCH', prefer: 'return=minimal', body: { depth: 'simple' } }
    );
    const settingsAfter = await admin(
      `/rest/v1/user_training_settings?select=user_id,depth&user_id=eq.${b.userId}`
    );
    check(
      'A cannot change B user_training_settings',
      steal.status === 204 &&
        settingsAfter.ok &&
        Array.isArray(settingsAfter.data) &&
        settingsAfter.data.length === 1 &&
        settingsAfter.data[0].depth === 'expert',
      `status=${steal.status} depth=${settingsAfter.data?.[0]?.depth ?? ''}`
    );

    const privileged = await asUser(a, '/rest/v1/rpc/sample_data_clear', {
      method: 'POST',
      // The argument name must match 024's signature: a wrong name gets a
      // 404 (no such function) that would look like a refusal.
      body: { p_user_id: b.userId },
    });
    check(
      'A cannot call sample_data_clear for B',
      rejectedByRls(privileged),
      `status=${privileged.status} code=${privileged.data?.code ?? ''}`
    );

    // Same-owner links (#935).
    const aRow = rows.find((r) => r.user_id === a.userId);
    const ownWorkout = async (account, wanted = label, what = 'isolation') => {
      const res = await asUser(
        account,
        `/rest/v1/strength_workouts?select=id&label=eq.${encodeURIComponent(wanted)}`
      );
      const found = Array.isArray(res.data) ? res.data : [];
      check(
        `${account.tag} finds its own ${what} workout`,
        res.ok && found.length === 1,
        res.ok ? `count=${found.length}` : String(res.status)
      );
      return found[0];
    };
    const aWorkout = await ownWorkout(a);
    const bWorkout = await ownWorkout(b);

    const linkNew = await asUser(b, '/rest/v1/strength_workouts', {
      method: 'POST',
      prefer: 'return=minimal',
      body: { label: `${label} link`, user_id: b.userId, session_id: aRow.id },
    });
    check(
      'B cannot link a new workout to A session',
      refusedByForeignKey(linkNew),
      outcome(linkNew)
    );
    const linkOwn = await asUser(
      b,
      `/rest/v1/strength_workouts?id=eq.${bWorkout.id}`,
      {
        method: 'PATCH',
        prefer: 'return=minimal',
        body: { session_id: aRow.id },
      }
    );
    check(
      'B cannot link its own workout to A session',
      refusedByForeignKey(linkOwn),
      outcome(linkOwn)
    );
    const setOnA = await asUser(b, '/rest/v1/strength_sets', {
      method: 'POST',
      prefer: 'return=minimal',
      body: {
        user_id: b.userId,
        workout_id: aWorkout.id,
        exercise_name: 'Isolation',
        set_index: 1,
      },
    });
    check(
      'B cannot add a set to A workout',
      refusedByForeignKey(setOnA),
      outcome(setOnA)
    );
    const aAfter = await admin(
      `/rest/v1/sessions_no_strava?select=id,user_id&id=eq.${aRow.id}`
    );
    check(
      'A session unchanged after B link attempts',
      aAfter.ok &&
        Array.isArray(aAfter.data) &&
        aAfter.data.length === 1 &&
        aAfter.data[0].user_id === a.userId,
      aAfter.ok ? `count=${aAfter.data?.length}` : String(aAfter.status)
    );

    // A row carrying A's user_id and pointing at A's rows satisfies the
    // same-owner keys, so only RLS WITH CHECK stands between B and A here.
    const forgedWorkoutLabel = `${label} forged workout`;
    const forgedSetName = `Isolation ${stamp} forged`;
    const forgedWorkout = await asUser(b, '/rest/v1/strength_workouts', {
      method: 'POST',
      prefer: 'return=minimal',
      body: {
        label: forgedWorkoutLabel,
        user_id: a.userId,
        session_id: aRow.id,
      },
    });
    check(
      'B cannot insert a strength_workouts row owned by A',
      rejectedByRls(forgedWorkout),
      outcome(forgedWorkout)
    );
    const forgedSet = await asUser(b, '/rest/v1/strength_sets', {
      method: 'POST',
      prefer: 'return=minimal',
      body: {
        user_id: a.userId,
        workout_id: aWorkout.id,
        exercise_name: forgedSetName,
        set_index: 1,
      },
    });
    check(
      'B cannot insert a strength_sets row owned by A',
      rejectedByRls(forgedSet),
      outcome(forgedSet)
    );
    const handOver = await asUser(
      b,
      `/rest/v1/strength_workouts?id=eq.${bWorkout.id}`,
      {
        method: 'PATCH',
        prefer: 'return=minimal',
        body: { user_id: a.userId },
      }
    );
    check(
      'B cannot hand its own workout to A',
      rejectedByRls(handOver),
      outcome(handOver)
    );
    const forgedRows = await admin(
      `/rest/v1/strength_workouts?select=id&label=eq.${encodeURIComponent(forgedWorkoutLabel)}`
    );
    const forgedSets = await admin(
      `/rest/v1/strength_sets?select=id&exercise_name=eq.${encodeURIComponent(forgedSetName)}`
    );
    const bOwner = await admin(
      `/rest/v1/strength_workouts?select=user_id&id=eq.${bWorkout.id}`
    );
    check(
      'no strength row changed owner after B forged writes',
      forgedRows.ok &&
        forgedSets.ok &&
        bOwner.ok &&
        forgedRows.data?.length === 0 &&
        forgedSets.data?.length === 0 &&
        bOwner.data?.length === 1 &&
        bOwner.data[0].user_id === b.userId,
      `workouts=${forgedRows.data?.length} sets=${forgedSets.data?.length} owner=${bOwner.data?.[0]?.user_id === b.userId ? 'B' : 'not B'}`
    );

    // A's own flow through the sync triggers, on a workout of its own so the
    // upsert cannot land on the isolation session row.
    const flowLabel = `${label} flow`;
    const setName = `Isolation ${stamp}`;
    const flowIns = await asUser(a, '/rest/v1/strength_workouts', {
      method: 'POST',
      prefer: 'return=minimal',
      body: { label: flowLabel, user_id: a.userId },
    });
    check(
      'A inserts its own flow workout',
      flowIns.ok,
      flowIns.ok ? null : outcome(flowIns)
    );
    const flow = await ownWorkout(a, flowLabel, 'flow');
    const flowSet = await asUser(a, '/rest/v1/strength_sets', {
      method: 'POST',
      prefer: 'return=minimal',
      body: {
        user_id: a.userId,
        workout_id: flow.id,
        exercise_name: setName,
        set_index: 1,
        weight_kg: 60,
        reps: 5,
      },
    });
    check(
      'A adds a set to its own workout',
      flowSet.ok,
      flowSet.ok ? null : outcome(flowSet)
    );

    const setStatus = (status) =>
      asUser(a, `/rest/v1/strength_workouts?id=eq.${flow.id}`, {
        method: 'PATCH',
        prefer: 'return=minimal',
        body: { status },
      });
    const readFlow = async () => {
      const res = await asUser(
        a,
        `/rest/v1/strength_workouts?select=id,user_id,status,session_id&id=eq.${flow.id}`
      );
      return {
        res,
        row: res.ok && Array.isArray(res.data) ? res.data[0] : undefined,
      };
    };
    const sessionById = (id) =>
      admin(
        `/rest/v1/sessions_no_strava?select=id,user_id,label,source&id=eq.${id}`
      );
    const complete = async (name) => {
      const patched = await setStatus('completed');
      const { res, row } = await readFlow();
      const linked =
        row?.session_id != null ? await sessionById(row.session_id) : null;
      const s = linked?.ok && linked.data?.length === 1 ? linked.data[0] : null;
      check(
        name,
        patched.status === 204 &&
          row?.status === 'completed' &&
          s?.user_id === a.userId &&
          s?.label === flowLabel &&
          s?.source === 'strength_logger',
        `patch=${patched.status} read=${res.status} session_id=${row?.session_id ?? ''} session=${s ? 'found' : 'none'}`
      );
      return row.session_id;
    };
    const goneAndUnlinked = async (name, sessionId, patched) => {
      const { res, row } = await readFlow();
      const left = await sessionById(sessionId);
      check(
        name,
        patched.status === 204 &&
          row?.user_id === a.userId &&
          row.session_id == null &&
          left.ok &&
          left.data?.length === 0,
        `call=${patched.status} read=${res.status} workout=${row ? 'kept' : 'gone'} session_id=${row?.session_id ?? ''} session_left=${left.data?.length}`
      );
    };

    const firstSession = await complete(
      'A completes its own workout and gets a session row'
    );

    // One key per pair, so PostgREST can still pick the relationship
    // (an ambiguous embed is PGRST201). supabase-js strips the spaces.
    const liftSelect = encodeURIComponent(
      LIFT_HISTORY_SELECT.replace(/\s+/g, '')
    );
    const liftHistory = (account) =>
      asUser(
        account,
        `/rest/v1/strength_workouts?select=${liftSelect}&order=workout_date.asc`
      );
    const holdsSet = (res) =>
      Array.isArray(res.data) &&
      res.data.some(
        (w) =>
          Array.isArray(w.strength_sets) &&
          w.strength_sets.some(
            (s) =>
              s.exercise_name === setName &&
              Number(s.weight_kg) === 60 &&
              s.reps === 5
          )
      );
    const embed = await liftHistory(a);
    check(
      'lift-history embed resolves',
      embed.status === 200 && Array.isArray(embed.data),
      outcome(embed)
    );
    check(
      "lift-history embed returns A's set",
      holdsSet(embed),
      `rows=${embed.data?.length} sets=${Array.isArray(embed.data) ? embed.data.reduce((n, w) => n + (w.strength_sets?.length ?? 0), 0) : ''}`
    );
    const bEmbed = await liftHistory(b);
    check(
      "B's lift-history embed holds none of A's sets",
      bEmbed.status === 200 && Array.isArray(bEmbed.data) && !holdsSet(bEmbed),
      outcome(bEmbed)
    );

    await goneAndUnlinked(
      'A reopens its own workout and the session row goes',
      firstSession,
      await setStatus('in_progress')
    );

    const secondSession = await complete('A completes its own workout again');
    // 034's key nulls only session_id (PG 15+ column list); nulling user_id
    // too would fail NOT NULL (23502) and refuse the delete.
    await goneAndUnlinked(
      'A deletes its own linked session; the workout stays, unlinked',
      secondSession,
      await asUser(a, `/rest/v1/sessions?id=eq.${secondSession}`, {
        method: 'DELETE',
        prefer: 'return=minimal',
      })
    );

    await setStatus('in_progress');
    const thirdSession = await complete(
      'A completes its own workout a third time'
    );
    const flowDel = await asUser(
      a,
      `/rest/v1/strength_workouts?id=eq.${flow.id}`,
      { method: 'DELETE', prefer: 'return=minimal' }
    );
    const flowLeft = await admin(
      `/rest/v1/strength_workouts?select=id&id=eq.${flow.id}`
    );
    const setsLeft = await admin(
      `/rest/v1/strength_sets?select=id&workout_id=eq.${flow.id}`
    );
    const sessionLeft = await sessionById(thirdSession);
    check(
      'A deletes its own completed workout; its session and sets go with it',
      flowDel.status === 204 &&
        flowLeft.ok &&
        setsLeft.ok &&
        sessionLeft.ok &&
        flowLeft.data?.length === 0 &&
        setsLeft.data?.length === 0 &&
        sessionLeft.data?.length === 0,
      `delete=${flowDel.status} workout=${flowLeft.data?.length} sets=${setsLeft.data?.length} session=${sessionLeft.data?.length}`
    );

    report.ok = report.checks.every((c) => c.pass);
    return report;
  };

  let result;
  let runError;
  try {
    result = await runChecks();
  } catch (err) {
    runError = err;
  }
  let cleanupError;
  try {
    await cleanup({ base, anonKey, created, hashes, admin, log });
  } catch (err) {
    cleanupError = err;
  }
  if (runError && cleanupError) {
    throw new AggregateError(
      [runError, cleanupError],
      `${runError.message}; then ${cleanupError.message}`
    );
  }
  if (runError) throw runError;
  if (cleanupError) throw cleanupError;
  return result;
}

async function findUserIdByEmail(admin, email) {
  // GoTrue's GET /admin/users takes a substring `filter` on email.
  const res = await admin(`/auth/v1/admin/users?${query({ filter: email })}`);
  if (!res.ok) throw new Error(`lookup ${email} (${res.status})`);
  const users = Array.isArray(res.data?.users) ? res.data.users : [];
  return (
    users.find((u) => String(u.email).toLowerCase() === email.toLowerCase())
      ?.id ?? null
  );
}

async function cleanup({ base, anonKey, created, hashes, admin, log }) {
  const failures = [];
  const expectOk = (what, res) => {
    log(`cleanup ${what}: ${res.status}`);
    if (!res.ok) failures.push(`${what} (${res.status})`);
  };

  for (const account of created) {
    if (!account.token) continue;
    const cleared = await api(base, '/rest/v1/rpc/clear_my_sample_data', {
      key: anonKey,
      jwt: account.token,
      method: 'POST',
      body: {},
    });
    expectOk(`clear_my_sample_data ${account.tag}`, cleared);
  }

  for (const account of created) {
    if (account.userId) continue;
    try {
      account.userId = await findUserIdByEmail(admin, account.email);
    } catch (err) {
      failures.push(`find user ${account.tag}: ${err.message}`);
    }
    if (!account.userId) {
      failures.push(`no user id for ${account.tag}; delete it by hand`);
    }
  }

  const ids = created.map((a) => a.userId).filter(Boolean);
  if (ids.length) {
    const byUser = query({ user_id: inList(ids) });
    // Deletes only, no row bodies. sessions and strength_workouts have no
    // foreign key to auth.users, so they would otherwise be left behind.
    for (const table of CLEANUP_TABLES) {
      const del = await admin(`/rest/v1/${table}?${byUser}`, {
        method: 'DELETE',
        prefer: 'return=minimal',
      });
      expectOk(`delete ${table}`, del);
    }
  }

  // Exact hashes from this run, even when no account was created.
  if (hashes.length) {
    const del = await admin(
      `/rest/v1/invite_codes?${query({ code_hash: inList(hashes) })}`,
      { method: 'DELETE', prefer: 'return=minimal' }
    );
    expectOk('delete invite_codes', del);
  }

  for (const account of created) {
    if (!account.userId) continue;
    const del = await admin(`/auth/v1/admin/users/${account.userId}`, {
      method: 'DELETE',
    });
    expectOk(`delete user ${account.tag}`, del);
  }

  if (ids.length) {
    const byUser = query({ select: 'user_id', user_id: inList(ids) });
    for (const table of LEFTOVER_TABLES) {
      const left = await admin(`/rest/v1/${table}?${byUser}`);
      const n = Array.isArray(left.data) ? left.data.length : -1;
      if (!left.ok || n !== 0) {
        failures.push(`leftover ${table}: ${left.ok ? n : left.status}`);
      }
    }
    for (const id of ids) {
      const user = await admin(`/auth/v1/admin/users/${id}`);
      if (user.status !== 404) {
        failures.push(`leftover auth user ${id}: ${user.status}`);
      }
    }
  }
  if (hashes.length) {
    const left = await admin(
      `/rest/v1/invite_codes?${query({ select: 'code_hash', code_hash: inList(hashes) })}`
    );
    const n = Array.isArray(left.data) ? left.data.length : -1;
    if (!left.ok || n !== 0) {
      failures.push(`leftover invite_codes: ${left.ok ? n : left.status}`);
    }
  }

  if (failures.length) {
    throw new Error(`isolation: cleanup failed: ${failures.join('; ')}`);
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
    for (const e of err instanceof AggregateError ? err.errors : [err]) {
      console.error(e?.message || e);
    }
    process.exit(1);
  });
}
