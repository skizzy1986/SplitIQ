// Rate-check sampler and branch rules for Story Sessions (#987, #1000).
// Pure logic: no audio, no DOM, no storage.
//
// Each rate check samples 20 one-second slots over distinct PM5 0032 source
// readings (strokeRateElapsedTime). Held readings are never reused; missing,
// invalid, paused, skipped or unverified readings produce 'neutral'.
import {
  intervalsOf,
  isWorkSegment,
  segmentMeta,
} from '../live-erg/intervalModel.js';

export const MIN_VALID_RATE = 8;
export const MAX_VALID_RATE = 60;
export const BAND_LOW = 18;
export const BAND_HIGH = 20;
const MEASURED = new Set(['high', 'ok', 'low']);

export function isValidRate(rate) {
  return (
    typeof rate === 'number' &&
    Number.isFinite(rate) &&
    rate >= MIN_VALID_RATE &&
    rate <= MAX_VALID_RATE
  );
}

export function classifyBand(mean) {
  if (typeof mean !== 'number' || !Number.isFinite(mean)) return 'neutral';
  if (mean < BAND_LOW) return 'low';
  if (mean > BAND_HIGH) return 'high';
  return 'ok';
}

export function check1Reply(r1) {
  return MEASURED.has(r1) ? r1 : 'neutral';
}

export function check2Reply(r1, r2) {
  if (r2 === 'ok' && (r1 === 'high' || r1 === 'low')) return 'back';
  return MEASURED.has(r2) ? r2 : 'neutral';
}

export function check3Reply(r3) {
  return MEASURED.has(r3) ? r3 : 'neutral';
}

export function verdictOf(r1, r2, r3) {
  if (!MEASURED.has(r1) || !MEASURED.has(r2) || !MEASURED.has(r3)) {
    return 'neutral';
  }
  if (r1 === 'ok' && r2 === 'ok' && r3 === 'ok') return 'clean';
  if (r3 === 'ok') return 'back';
  return 'mixed';
}

export function resolveStoryChecks(results = {}) {
  const { c1 = 'neutral', c2 = 'neutral', c3 = 'neutral' } = results;
  return {
    reply1: check1Reply(c1),
    reply2: check2Reply(c1, c2),
    reply3: check3Reply(c3),
    verdict: verdictOf(c1, c2, c3),
  };
}

function makeCheckEntry(check) {
  return {
    slots: Array(check.slots ?? 20).fill(null),
    seenTimes: [],
    invalid: false,
    sealed: false,
    result: null,
  };
}

export function createCheckState(checks = []) {
  const entries = {};
  for (const c of checks) entries[c.id] = makeCheckEntry(c);
  return { entries, results: {} };
}

// Resolve tracker.intervalNo into 1-based work-interval position so warm-up
// and cool-down segments never shift or seal Story rate checks (#1000 AC 7).
function resolveWorkInfo(workout, tracker) {
  if (!tracker) return null;
  if (
    workout?.type === 'int' &&
    Array.isArray(workout.ints) &&
    workout.ints.length
  ) {
    const list = intervalsOf(workout);
    const idx = (tracker.intervalNo || 1) - 1;
    if (tracker.phase === 'rest') {
      const closedIdx = idx - 1;
      const closed =
        closedIdx >= 0 && closedIdx < list.length
          ? segmentMeta(list, closedIdx)
          : { role: 'work', workNo: closedIdx + 1 };
      return {
        role: 'rest',
        closedRole: closed.role,
        closedWorkNo: closed.workNo,
        workNo: null,
      };
    }
    if (idx >= 0 && idx < list.length) return segmentMeta(list, idx);
    const workTotal = list.filter(isWorkSegment).length;
    return {
      role: 'work',
      workNo: workTotal + (idx - list.length + 1),
      workTotal,
    };
  }
  return { role: 'work', workNo: tracker.intervalNo };
}

function consumeReading(entry, check, sample, startElapsedS) {
  if (entry.invalid || !sample) return;
  const srcTime = sample.strokeRateElapsedTime;
  if (typeof srcTime !== 'number' || !Number.isFinite(srcTime)) {
    entry.invalid = true;
    return;
  }
  if (entry.seenTimes.includes(srcTime)) return;
  const relS = srcTime - startElapsedS;
  const windowS = check.windowS ?? 20;
  if (relS < 0 || relS >= windowS) return;
  const slotCount = check.slots ?? 20;
  // +1e-6 absorbs IEEE 754 drift (e.g. (48.8 - 48) * 2.5 = 1.999999999999993)
  // so a reading on a slot boundary lands in its own slot (#987 Gate 3).
  const idx = Math.min(
    slotCount - 1,
    Math.floor((relS * slotCount) / windowS + 1e-6)
  );
  entry.seenTimes.push(srcTime);
  if (entry.slots[idx] != null) return;
  if (!isValidRate(sample.strokeRate)) {
    entry.invalid = true;
    return;
  }
  entry.slots[idx] = sample.strokeRate;
}

function sealEntry(entry, unverified) {
  entry.sealed = true;
  if (entry.invalid || unverified || entry.slots.some((v) => v == null)) {
    entry.result = 'neutral';
    return;
  }
  const sum = entry.slots.reduce((a, b) => a + b, 0);
  entry.result = classifyBand(sum / entry.slots.length);
}

export function stepStoryChecks(
  prev,
  checks = [],
  {
    sample = null,
    tracker = null,
    workout = null,
    unverified = false,
    disconnected = false,
  } = {}
) {
  const base = prev ?? createCheckState(checks);
  const entries = {};
  const results = { ...base.results };
  const workInfo = resolveWorkInfo(workout, tracker);

  for (const c of checks) {
    const old = base.entries[c.id] ?? makeCheckEntry(c);
    const entry = {
      slots: old.slots.slice(),
      seenTimes: old.seenTimes.slice(),
      invalid: old.invalid,
      sealed: old.sealed,
      result: old.result,
    };
    entries[c.id] = entry;
    if (entry.sealed) continue;

    if (disconnected || unverified) {
      entry.invalid = true;
    }

    if (!tracker || !workInfo) continue;

    if (workInfo.role === 'warmup') continue;
    if (workInfo.role === 'rest') {
      if (
        workInfo.closedRole === 'work' &&
        workInfo.closedWorkNo >= c.interval
      ) {
        sealEntry(entry, true);
        results[c.id] = entry.result;
      }
      continue;
    }
    if (workInfo.role === 'cooldown') {
      sealEntry(entry, true);
      results[c.id] = entry.result;
      continue;
    }

    const workNo = workInfo.workNo;
    const pastInterval =
      workNo > c.interval ||
      (workNo === c.interval && tracker.phase === 'done');
    if (pastInterval) {
      sealEntry(entry, true);
      results[c.id] = entry.result;
      continue;
    }

    if (
      tracker.awaitingBase ||
      tracker.phase !== 'work' ||
      workNo !== c.interval ||
      !tracker.base ||
      !sample
    ) {
      continue;
    }

    const dS = Math.max(0, (sample.elapsedTime ?? 0) - tracker.base.t);
    const startElapsedS = tracker.base.t + c.atS;
    const endAtS = c.atS + (c.windowS ?? 20);

    if (dS >= c.atS && dS < endAtS) {
      if (sample.rowingState === 0) entry.invalid = true;
      else consumeReading(entry, c, sample, startElapsedS);
    } else if (dS >= endAtS) {
      if (sample.rowingState !== 0) {
        consumeReading(entry, c, sample, startElapsedS);
      }
      sealEntry(entry, unverified);
      results[c.id] = entry.result;
    }
  }

  return {
    state: { entries, results },
    checks: resolveStoryChecks(results),
  };
}

export function isCheckReserved(
  checks = [],
  tracker,
  sample,
  engineState,
  scriptActive,
  workout = null
) {
  if (
    !checks.length ||
    !tracker ||
    tracker.awaitingBase ||
    tracker.phase !== 'work' ||
    !tracker.base ||
    !sample
  ) {
    return false;
  }
  const workInfo = resolveWorkInfo(workout, tracker);
  if (!workInfo || workInfo.role !== 'work') return false;
  const dS = Math.max(0, (sample.elapsedTime ?? 0) - tracker.base.t);
  const done = new Set([
    ...(engineState?.played ?? []),
    ...(engineState?.missed ?? []),
  ]);
  for (const c of checks) {
    if (workInfo.workNo !== c.interval) continue;
    const introAt = c.introAtS ?? c.atS;
    if (dS < introAt) continue;
    const replyDone = c.replyBeatId ? done.has(c.replyBeatId) : false;
    if (!replyDone) return true;
    const sealEnd = c.atS + (c.windowS ?? 20);
    if (scriptActive && dS <= sealEnd + 15) return true;
  }
  return false;
}
