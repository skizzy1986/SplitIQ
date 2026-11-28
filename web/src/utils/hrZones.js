import {
  HR_MIN_RESERVE,
  HR_READING_MAX,
  HR_READING_MIN,
  HR_ZONE_PCT,
  MAX_HR_MAX,
  MAX_HR_MIN,
  NES_INTERCEPT_X100,
  NES_SLOPE_X100,
} from '../constants/hrZones.js';

// Heart-rate zones (#819 S5). Pure functions: numbers in, numbers out, nothing
// read or written, and nothing invented when an input is missing.

// A real reading is a number from 30 to 230 bpm. Null, 0, 255 and NaN are a
// gap, not a reading (H 25).
export function isHrReading(bpm) {
  return (
    typeof bpm === 'number' &&
    Number.isFinite(bpm) &&
    bpm >= HR_READING_MIN &&
    bpm <= HR_READING_MAX
  );
}

const isWholeReading = (bpm) => Number.isInteger(bpm) && isHrReading(bpm);

// Nes: round(211 − 0.64 × age), with age = this year − year of birth. Worked
// out each time it is shown and never saved. Null without a usable year.
export function estimateMaxHr(birthYear, now = new Date()) {
  if (!Number.isInteger(birthYear)) return null;
  const age = now.getFullYear() - birthYear;
  if (age < 1 || age > 120) return null;
  return Math.round((NES_INTERCEPT_X100 - NES_SLOPE_X100 * age) / 100);
}

// Which maximum the zones use: a maximum the person typed replaces the
// estimate; a higher peak seen in a session raises either, never lowers it.
// basis says where the number came from: 'typed', 'estimate', 'observed' or
// 'missing' (with bpm null).
export function resolveMaxHr({
  typed = null,
  birthYear = null,
  observedPeak = null,
  now,
} = {}) {
  let bpm;
  let basis = 'missing';
  if (Number.isInteger(typed) && typed >= MAX_HR_MIN && typed <= MAX_HR_MAX) {
    bpm = typed;
    basis = 'typed';
  } else {
    bpm = estimateMaxHr(birthYear, now);
    if (bpm != null) basis = 'estimate';
  }
  if (isHrReading(observedPeak) && (bpm == null || observedPeak > bpm)) {
    bpm = Math.round(observedPeak);
    basis = 'observed';
  }
  return { bpm, basis };
}

// The zones for a maximum and a resting heart rate. A band starts at
// resting + ceil(pct × reserve / 100), in whole numbers, so the start is the
// first whole beat at or above the share. high is one beat below the next
// band's start, for display; TR has no high. UT3 has no low: it is everything
// below UT2.
//
// status: 'ok', 'needs_resting', 'needs_max' or 'invalid' (an input outside
// 30–230, or less than 20 beats between them).
export function deriveHrZones({ maxHr = null, restingHr = null } = {}) {
  if (restingHr == null) return { status: 'needs_resting', zones: null };
  if (maxHr == null) return { status: 'needs_max', zones: null };
  if (!isWholeReading(restingHr) || !isWholeReading(maxHr)) {
    return { status: 'invalid', zones: null };
  }
  const reserve = maxHr - restingHr;
  if (reserve < HR_MIN_RESERVE) return { status: 'invalid', zones: null };

  const lows = HR_ZONE_PCT.map(({ pctLow }) =>
    pctLow === 0 ? null : restingHr + Math.ceil((pctLow * reserve) / 100)
  );
  const zones = HR_ZONE_PCT.map(({ zone, convention }, i) => ({
    zone,
    low: lows[i],
    high: i + 1 < lows.length ? lows[i + 1] - 1 : null,
    convention,
  }));
  return { status: 'ok', zones };
}

// The band a reading falls in, or null for a gap or no zones.
export function classifyHr(bpm, zones) {
  if (!isHrReading(bpm) || !zones) return null;
  for (let i = zones.length - 1; i >= 0; i -= 1) {
    if (zones[i].low == null || bpm >= zones[i].low) return zones[i].zone;
  }
  return null;
}
