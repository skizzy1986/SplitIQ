// Rate one of the user's own completed sessions after the fact (#819 S6)
// through rate_my_session() from migration 027: a session RPE from 1 to 10 and,
// optionally, an average heart rate from 30 to 230. It runs as the signed-in
// user, so RLS limits it to their own rows; planned and cancelled rows answer
// 'not_completed'. Needs 027 on the project this build talks to (dev only), so
// callers gate on useTrainingSettings().available. A failed call reports the
// call, never a value (H 42).
import { supabase } from '../supabaseClient.js';
import { isHrReading } from './hrZones.js';
import { captureError } from './sentry.js';

const CONTEXT = { where: 'rateMySession', rpc: 'rate_my_session' };

export const isRpe = (n) => Number.isInteger(n) && n >= 1 && n <= 10;

// An optional average heart rate: blank is null, a whole number from 30 to 230
// is that number, anything else is undefined (refused).
export function parseAvgHr(raw) {
  const s = String(raw ?? '').trim();
  if (s === '') return null;
  if (!/^\d{2,3}$/.test(s)) return undefined;
  const n = Number(s);
  return isHrReading(n) ? n : undefined;
}

async function call(id, rpe, avgHr) {
  let result;
  try {
    result = await supabase.rpc('rate_my_session', {
      p_id: id,
      p_srpe: rpe,
      p_avg_hr: avgHr,
    });
  } catch (thrown) {
    // A rejected call (not a { error } answer) is still reported by the call
    // only, and still reaches the caller as an answer, never as a throw.
    captureError(thrown, CONTEXT);
    return 'error';
  }
  const { data, error } = result ?? {};
  if (error) {
    captureError(error, CONTEXT);
    return 'error';
  }
  return data?.status ?? 'unknown';
}

// Returns { ok: true, hrKept? } or { ok: false, cause: 'invalid' | 'gone' |
// 'error' }. The database answers 'linked', and writes nothing, when a heart
// rate is sent for a Strava-linked session; the rating is then sent again on
// its own, once, and the imported heart rate is kept.
export async function rateMySession(id, rpe, { avgHr = null } = {}) {
  const hr = parseAvgHr(avgHr);
  if (!Number.isSafeInteger(id) || id < 1 || !isRpe(rpe) || hr === undefined) {
    return { ok: false, cause: 'invalid' };
  }
  let status = await call(id, rpe, hr);
  let hrKept = false;
  if (status === 'linked' && hr != null) {
    status = await call(id, rpe, null);
    hrKept = true;
  }
  if (status === 'saved') return hrKept ? { ok: true, hrKept } : { ok: true };
  if (status === 'not_found' || status === 'not_completed') {
    return { ok: false, cause: 'gone' };
  }
  if (status !== 'error') {
    captureError(new Error('rate_my_session did not report saved'), CONTEXT);
  }
  return { ok: false, cause: 'error' };
}
