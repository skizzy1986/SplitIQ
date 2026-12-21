import { CONCEPT2_LEASE_MS } from '../constants/concept2.js';

// The browser's mirror of the push rules in
// supabase/functions/_shared/concept2/mapper.ts. The server decides; these
// only say in advance why a send would be refused, so the button can be
// disabled with the reason (#1002 AC10).

// pm5Bluetooth's formatElapsed writes MM:SS (minutes may pass 99), and older
// rows may carry H:MM:SS. Whole seconds only.
const MMSS = /^(\d+):([0-5]\d)$/;
const HHMMSS = /^(\d+):([0-5]\d):([0-5]\d)$/;

export function parseDurationTenths(text) {
  if (typeof text !== 'string') return null;
  let seconds;
  const ms = MMSS.exec(text);
  const hms = ms ? null : HHMMSS.exec(text);
  if (ms) seconds = Number(ms[1]) * 60 + Number(ms[2]);
  else if (hms)
    seconds = Number(hms[1]) * 3600 + Number(hms[2]) * 60 + Number(hms[3]);
  else return null;
  const tenths = seconds * 10;
  return Number.isSafeInteger(tenths) && tenths > 0 ? tenths : null;
}

// Only a live PM5 session saved by SplitIQ goes to the Logbook: imported
// history already came from somewhere.
export function concept2Eligibility({
  isErg,
  source,
  status,
  distance_m,
  duration,
} = {}) {
  if (!isErg || source !== 'bluetooth' || status !== 'logged')
    return { eligible: false, reason: 'not_eligible' };
  if (!Number.isInteger(distance_m) || distance_m <= 0)
    return { eligible: false, reason: 'no_distance' };
  if (parseDurationTenths(duration) == null)
    return { eligible: false, reason: 'duration_unparseable' };
  return { eligible: true, reason: null };
}

// No row is "not sent". A 'sending' row whose lease has run out was abandoned
// mid-send (the tab closed, the function died); the server lets it be
// claimed again, so it reads as failed and offers Retry.
export function concept2PushState(push, nowMs = Date.now()) {
  if (!push) return 'not_sent';
  if (push.status === 'sent') return 'sent';
  if (push.status === 'failed') return 'failed';
  if (push.status === 'sending') {
    const started = Date.parse(push.attempt_started_at ?? '');
    if (Number.isFinite(started) && nowMs - started > CONCEPT2_LEASE_MS)
      return 'failed';
    return 'sending';
  }
  return 'not_sent';
}
