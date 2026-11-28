import { RESTING_HR_MAX, RESTING_HR_MIN } from '../constants/hrZones.js';
import { isHrReading } from './hrZones.js';
import { localIsoDate } from './trainingSettings.js';

// The median used for the first resting-heart-rate anchor (#819 S5, H 12):
// three morning readings on three different days within the last 14 days.
// This function only works out the number; it does not save it.

export const READING_WINDOW_DAYS = 14;
export const READINGS_NEEDED = 3;

// A resting heart rate someone types: a whole number from 30 to 100. Returns
// the number, or null.
export function parseRestingHr(raw) {
  const s = String(raw ?? '').trim();
  if (!/^\d{2,3}$/.test(s)) return null;
  const n = Number(s);
  return n >= RESTING_HR_MIN && n <= RESTING_HR_MAX ? n : null;
}

const DAY_MS = 86_400_000;
const dayNumber = (iso) => {
  const t = Date.parse(`${iso}T00:00:00Z`);
  return Number.isFinite(t) ? Math.floor(t / DAY_MS) : null;
};

// readings: [{ date: 'YYYY-MM-DD', bpm }], any order. Uses the first valid
// reading seen for each of the newest three days inside the window. Returns
// { count, median }: median is null until three days are there, and null if
// the median falls outside 30–100.
export function medianOfLastThree(readings, today = localIsoDate()) {
  const todayN = dayNumber(today);
  const byDay = new Map();
  for (const r of readings ?? []) {
    const n = dayNumber(r?.date);
    if (n == null || todayN == null) continue;
    if (n > todayN || todayN - n >= READING_WINDOW_DAYS) continue;
    if (!isHrReading(r.bpm) || byDay.has(n)) continue;
    byDay.set(n, r.bpm);
  }
  const latest = [...byDay.entries()]
    .sort((a, b) => b[0] - a[0])
    .slice(0, READINGS_NEEDED)
    .map(([, bpm]) => bpm);
  if (latest.length < READINGS_NEEDED) {
    return { count: latest.length, median: null };
  }
  const median = Math.round([...latest].sort((a, b) => a - b)[1]);
  const usable = median >= RESTING_HR_MIN && median <= RESTING_HR_MAX;
  return { count: latest.length, median: usable ? median : null };
}
