import {
  COMPLETED_STATUSES,
  PLANNED_STATUS,
} from '../constants/sessionStatus.js';
import { toISODate, toLogDate } from './dateFormat.js';

// Train's plan (#869): pure, rows in and rows out. Nothing here imports
// sessionLog.js (its own comment keeps it out of the shell chunk) or
// MobileToday.jsx. Dates are compared as ISO YYYY-MM-DD text.

// A planned row's sport, following the app's own taxonomy (normType in
// utils/formatting.js, the cycling list in utils/sessionLog.js). `strength`
// for any type containing "strength", and for `Combined`, which is how the
// app names a strength day with no upper or lower in its label. `rest` for
// `rest` and `mobility`. `test` by name. `other` for `cycling`, `bike` and
// `ride`. Anything else is `erg`: the types the app already rows (`erg`,
// `row`, `Z2 Aerobic`, `Threshold`, `VO₂ Intervals`, `Sharpener`) and the
// default for a type nobody has seen yet. The owner's decision of 7 Dec 2026
// changes spec §1 on `Combined`, `bike`, `ride` and `mobility` (#869).
export function modalityOf(type) {
  const t = String(type ?? '')
    .trim()
    .toLowerCase();
  if (t.includes('strength') || t === 'combined') return 'strength';
  if (t === 'rest' || t === 'mobility') return 'rest';
  if (t === 'test') return 'test';
  if (t === 'cycling' || t === 'bike' || t === 'ride') return 'other';
  return 'erg';
}

// sessions.date is text M/D/YY; date_iso wins when present (as useSessions).
export const isoOf = (row) => row?.date_iso || toISODate(row?.date);

// The local calendar day, as Today computes it (per render, red flag 7).
export const todayIso = (now = new Date()) => toISODate(toLogDate(now));

function addDays(iso, n) {
  const d = new Date(`${iso}T00:00:00`);
  d.setDate(d.getDate() + n);
  return toISODate(toLogDate(d));
}

const byDay = (a, b) =>
  a.iso < b.iso ? -1 : a.iso > b.iso ? 1 : (a.id ?? 0) - (b.id ?? 0);

function planned(sessions, from) {
  return (sessions ?? [])
    .filter((s) => s?.status === PLANNED_STATUS)
    .map((s) => ({ ...s, iso: isoOf(s) }))
    .filter((s) => s.iso && s.iso >= from)
    .sort(byDay);
}

// The next n planned sessions from today (today included), any sport.
export function upNext(sessions, today, n = 3) {
  return planned(sessions, today).slice(0, n);
}

// Today's first planned session of one sport, or null.
export function plannedToday(sessions, today, modality) {
  return (
    planned(sessions, today).find(
      (s) => s.iso === today && modalityOf(s.type) === modality
    ) ?? null
  );
}

// Seven days from today. mark: 'done' when a session happened that day,
// else 'planned' when one is planned, else 'none'.
export function weekDays(sessions, today) {
  const rows = (sessions ?? []).map((s) => ({ s, iso: isoOf(s) }));
  return Array.from({ length: 7 }, (_, i) => {
    const iso = addDays(today, i);
    const day = rows.filter((r) => r.iso === iso).map((r) => r.s.status);
    const mark = day.some((st) => COMPLETED_STATUSES.includes(st))
      ? 'done'
      : day.includes(PLANNED_STATUS)
        ? 'planned'
        : 'none';
    return { iso, mark };
  });
}

// The chip Train opens on: Strength when today's first planned session is
// strength, Erg otherwise.
export function defaultChip(sessions, today) {
  const first = planned(sessions, today).find((s) => s.iso === today);
  return first && modalityOf(first.type) === 'strength' ? 'strength' : 'erg';
}
