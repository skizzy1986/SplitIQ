// mapper.ts — a SplitIQ session row to a Concept2 Logbook result (#1002).
// No I/O and no clock: every input is passed in, so every rule here is
// testable on literals.
//
// What may be sent, and only that: a live PM5 erg session (type erg, source
// bluetooth, status logged) with a whole-metre distance and a duration that
// parses. Duration comes from the `duration` text, never `duration_min` (a
// rounded minute count). The date is never guessed: either the label carries
// the start time, or the row's created_at falls on the same local day as the
// session date; otherwise the push is refused.

export type SessionRow = {
  id?: unknown;
  user_id?: unknown;
  date?: unknown;
  label?: unknown;
  duration?: unknown;
  distance_m?: unknown;
  type?: unknown;
  source?: unknown;
  status?: unknown;
  created_at?: unknown;
};

export type Eligibility = "ok" | "not_eligible" | "no_distance" | "duration_unparseable";

export type WeightClass = "H" | "L";

export type ResultPayload = {
  type: "rower";
  date: string;
  timezone: string;
  distance: number;
  time: number;
  weight_class: WeightClass;
  workout_type: "unknown";
};

const MMSS = /^(\d+):([0-5]\d)$/;
const HHMMSS = /^(\d+):([0-5]\d):([0-5]\d)$/;

/**
 * Elapsed time in tenths of a second, or null. Accepts formatElapsed's output
 * (web/src/services/pm5Bluetooth.js: zero-padded minutes, which may exceed
 * 99, and whole seconds) and h:mm:ss. Zero, negative or unsafe values are null.
 */
export function parseDurationTenths(text: unknown): number | null {
  if (typeof text !== "string") return null;
  let seconds: number;
  const ms = MMSS.exec(text);
  const hms = ms ? null : HHMMSS.exec(text);
  if (ms) seconds = Number(ms[1]) * 60 + Number(ms[2]);
  else if (hms) seconds = Number(hms[1]) * 3600 + Number(hms[2]) * 60 + Number(hms[3]);
  else return null;
  const tenths = seconds * 10;
  return Number.isSafeInteger(tenths) && tenths > 0 ? tenths : null;
}

export function checkEligibility(row: SessionRow): Eligibility {
  if (row.type !== "erg" || row.source !== "bluetooth" || row.status !== "logged") return "not_eligible";
  if (!Number.isInteger(row.distance_m) || (row.distance_m as number) <= 0) return "no_distance";
  if (parseDurationTenths(row.duration) == null) return "duration_unparseable";
  return "ok";
}

const pad2 = (n: number) => String(n).padStart(2, "0");

/**
 * The session's M/D/YY text date as yyyy-mm-dd, or null. The year is 2000+yy.
 * Validated by a Date.UTC round trip, so 2/30 and 13/1 are null.
 */
export function parseLogDate(text: unknown): string | null {
  if (typeof text !== "string") return null;
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{2})$/.exec(text);
  if (!m) return null;
  const month = Number(m[1]);
  const day = Number(m[2]);
  const year = 2000 + Number(m[3]);
  const d = new Date(Date.UTC(year, month - 1, day));
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) return null;
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

/** A trailing " HH:MM" (00:00-23:59) on the label as "HH:MM:00", or null. */
export function parseLabelTime(label: unknown): string | null {
  if (typeof label !== "string") return null;
  const m = / ([01]\d|2[0-3]):([0-5]\d)$/.exec(label);
  return m ? `${m[1]}:${m[2]}:00` : null;
}

export function isValidTimeZone(tz: unknown): tz is string {
  if (typeof tz !== "string" || tz.length === 0 || tz.length > 64) return false;
  try {
    // ECMA-402: an unknown timeZone throws a RangeError.
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    // Expected non-event: an invalid zone is the caller's 400.
    return false;
  }
}

/** yyyy-mm-dd and HH:MM:SS of an instant in a time zone (24-hour clock). */
function localParts(ms: number, timeZone: string): { date: string; time: string } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(ms));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return {
    date: `${get("year")}-${get("month")}-${get("day")}`,
    time: `${get("hour")}:${get("minute")}:${get("second")}`,
  };
}

/**
 * The Logbook date "yyyy-mm-dd HH:MM:SS" for a session, or a refusal.
 *   1. The session date must parse.
 *   2. A start time on the label wins.
 *   3. Otherwise created_at, in the user's time zone, if it falls on the same
 *      local calendar day as the session date.
 *   4. Otherwise refused: never guessed.
 */
export function resolveWorkoutDate(
  row: { date: unknown; label: unknown; created_at: unknown },
  timeZone: string,
): { ok: true; date: string } | { ok: false; reason: "date_unparseable" } {
  const day = parseLogDate(row.date);
  if (!day) return { ok: false, reason: "date_unparseable" };
  const labelTime = parseLabelTime(row.label);
  if (labelTime) return { ok: true, date: `${day} ${labelTime}` };
  const created = typeof row.created_at === "string" ? Date.parse(row.created_at) : NaN;
  if (!Number.isFinite(created) || !isValidTimeZone(timeZone)) return { ok: false, reason: "date_unparseable" };
  const local = localParts(created, timeZone);
  if (local.date !== day) return { ok: false, reason: "date_unparseable" };
  return { ok: true, date: `${day} ${local.time}` };
}

export function buildResultPayload(input: {
  date: string;
  timezone: string;
  distance: number;
  timeTenths: number;
  weightClass: WeightClass;
}): ResultPayload {
  return {
    type: "rower",
    date: input.date,
    timezone: input.timezone,
    distance: input.distance,
    time: input.timeTenths,
    weight_class: input.weightClass,
    workout_type: "unknown",
  };
}
