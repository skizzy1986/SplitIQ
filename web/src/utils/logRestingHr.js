// One resting-heart-rate reading (#819 S5), saved through log_my_resting_hr()
// from migration 027, as the signed-in user. A failed save reports the call,
// never the number (H 42).
import { supabase } from '../supabaseClient.js';
import { parseRestingHr } from './restingHr.js';
import { captureError } from './sentry.js';
import { localIsoDate } from './trainingSettings.js';

const CONTEXT = { where: 'logRestingHr', rpc: 'log_my_resting_hr' };

export async function logRestingHr(raw, { date = localIsoDate() } = {}) {
  const bpm = parseRestingHr(raw);
  if (bpm == null) return { ok: false, cause: 'invalid' };
  const { data, error } = await supabase.rpc('log_my_resting_hr', {
    p_date: date,
    p_bpm: bpm,
  });
  if (error) {
    captureError(error, CONTEXT);
    return { ok: false, cause: 'error' };
  }
  if (data?.status === 'saved') return { ok: true, bpm };
  captureError(new Error('log_my_resting_hr did not report saved'), CONTEXT);
  return { ok: false, cause: 'error' };
}
