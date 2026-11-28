// The max_hr and resting_hr anchors (#819 S5), saved through
// save_my_hr_anchor() from migration 028. The database retires the live row
// and inserts the new one in one step, as the signed-in user. A failed save
// reports the call and the key, never the number (H 42).
import { supabase } from '../supabaseClient.js';
import {
  MAX_HR_MAX,
  MAX_HR_MIN,
  RESTING_HR_MAX,
  RESTING_HR_MIN,
} from '../constants/hrZones.js';
import { captureError } from './sentry.js';
import { localIsoDate } from './trainingSettings.js';

const LIMITS = {
  max_hr: [MAX_HR_MIN, MAX_HR_MAX],
  resting_hr: [RESTING_HR_MIN, RESTING_HR_MAX],
};

// A whole number of bpm within the key's limits, or null.
export function parseHrAnchor(key, raw) {
  const s = String(raw ?? '').trim();
  const limits = LIMITS[key];
  if (!limits || !/^\d{2,3}$/.test(s)) return null;
  const n = Number(s);
  return n >= limits[0] && n <= limits[1] ? n : null;
}

// expectedLiveId is the live row the person was looking at; if another device
// saved since, the database answers 'stale' and writes nothing.
async function save(key, raw, { source, status, reason, provenance }, id) {
  const bpm = parseHrAnchor(key, raw);
  if (bpm == null) return { ok: false, cause: 'invalid' };
  const context = { where: 'saveHrAnchor', rpc: 'save_my_hr_anchor', key };
  const { data, error } = await supabase.rpc('save_my_hr_anchor', {
    p_key: key,
    p_bpm: bpm,
    p_source: source,
    p_status: status,
    p_reason: reason,
    p_valid_from: localIsoDate(),
    p_rule_id: null,
    p_rule_version: null,
    p_provenance: provenance,
    p_expected_live_id: id ?? null,
    p_locked: null,
  });
  if (error) {
    captureError(error, context);
    return { ok: false, cause: 'error' };
  }
  const answer = data?.status;
  if (answer === 'saved' || answer === 'unchanged') return { ok: true, bpm };
  if (answer === 'stale' || answer === 'locked') {
    return { ok: false, cause: answer };
  }
  captureError(new Error('save_my_hr_anchor did not report saved'), context);
  return { ok: false, cause: 'error' };
}

const TYPED = {
  source: 'manual',
  status: 'unvalidated',
  reason: 'manual',
  provenance: null,
};

// A maximum or resting heart rate the person typed.
export const saveTypedHr = (key, raw, expectedLiveId) =>
  save(key, raw, TYPED, expectedLiveId);

// The first resting anchor, from the median of three readings, on one tap.
export const saveRestingMedian = (bpm, expectedLiveId) =>
  save(
    'resting_hr',
    bpm,
    {
      source: 'onboarding',
      status: 'provisional',
      reason: 'onboarding',
      provenance: { method: 'median_of_3' },
    },
    expectedLiveId
  );
