// Pure, deterministic scripted-beat engine (#983, shared with #987, #1000).
// No audio, no DOM, no storage, no clock of its own, and no content.
import {
  intervalsOf,
  isWorkSegment,
  segmentMeta,
} from '../live-erg/intervalModel.js';

const DEF_EXP_MS = 20000;
const DEF_MIN_REM_S = 10;
const DEF_REST_DUR_S = 6;
const DEF_REST_CUE_S = 3;
const DEF_EXP_M = 100;
const UNREL = { reliable: false, elapsedS: 0, remainingS: null, totalS: null };

export const createBeatState = () => ({
  played: [],
  missed: [],
  memory: {},
  readyAt: null,
  stroked: false,
  unverified: false,
  planMismatch: false,
  restAt: null,
  restIv: null,
  restCueAt: null,
  finished: false,
  endReason: null,
});

const ivAt = (w, no) =>
  w?.type === 'int' && Array.isArray(w.ints)
    ? (w.ints[(no || 1) - 1] ?? null)
    : null;

// Resolve a 1-based tracker.intervalNo against workout.ints so warm-up and
// cool-down segments sit cleanly outside 1..N work intervals (#1000 AC 7).
function segmentInfo(workout, intervalNo) {
  const no = intervalNo || 1;
  if (
    workout?.type === 'int' &&
    Array.isArray(workout.ints) &&
    workout.ints.length
  ) {
    const list = intervalsOf(workout);
    const idx = no - 1;
    if (idx >= 0 && idx < list.length) return segmentMeta(list, idx);
    const workTotal = list.filter(isWorkSegment).length;
    return {
      role: 'work',
      workNo: workTotal + (idx - list.length + 1),
      workTotal,
    };
  }
  return { role: 'work', workNo: no, workTotal: null };
}

function workIntervalOf(workout, workNo) {
  if (workout?.type === 'int' && Array.isArray(workout.ints)) {
    const works = workout.ints.filter(isWorkSegment);
    if (works.length) return works[(workNo || 1) - 1] ?? null;
  }
  return ivAt(workout, workNo);
}

function workRemS(iv, doneS, doneM, sample) {
  if (!iv) return null;
  if (iv.unit === 's') return Math.max(0, iv.work - doneS);
  if (iv.unit === 'm') {
    const remM = Math.max(0, iv.work - doneM);
    if (!remM) return 0;
    if (sample?.pace500 > 0) return (remM / 500) * sample.pace500;
    if (sample?.watts > 0) {
      const sp = Math.cbrt(sample.watts / 2.8);
      if (sp > 0) return remM / sp;
    }
  }
  return null;
}

export function restTimingOf(st, tracker, workout, nowMs, wallMs) {
  if (tracker?.phase !== 'rest' || st.unverified || st.planMismatch)
    return UNREL;
  if (tracker.source === 'phone') {
    const totalS = tracker.restS;
    if (!(totalS > 0)) return UNREL;
    const elapsedS =
      tracker.restStart != null && Number.isFinite(wallMs)
        ? Math.max(0, (wallMs - tracker.restStart) / 1000)
        : st.restAt != null && Number.isFinite(nowMs)
          ? Math.max(0, (nowMs - st.restAt) / 1000)
          : null;
    return elapsedS == null
      ? { ...UNREL, totalS }
      : { reliable: true, elapsedS, remainingS: totalS - elapsedS, totalS };
  }
  const closedNo = (tracker.intervalNo || 1) - 1;
  const totalS = closedNo >= 1 ? (ivAt(workout, closedNo)?.rest ?? null) : null;
  if (
    !(totalS > 0) ||
    st.restAt == null ||
    st.restIv !== tracker.intervalNo ||
    !Number.isFinite(nowMs)
  ) {
    return { ...UNREL, totalS };
  }
  const elapsedS = Math.max(0, (nowMs - st.restAt) / 1000);
  return { reliable: true, elapsedS, remainingS: totalS - elapsedS, totalS };
}

function resolveBeat(beat, st, checks, usable) {
  if (!beat.choice) {
    return {
      clips: beat.clips ?? [],
      caption: beat.caption ?? null,
      mem: null,
    };
  }
  const {
    on,
    options = {},
    fallback = 'neutral',
    useMemory = false,
  } = beat.choice;
  const has = (k) =>
    k != null && Object.prototype.hasOwnProperty.call(options, k);
  let k = null;
  if (usable) {
    if (checks && on in checks && has(checks[on])) k = checks[on];
    else if (useMemory && has(st.memory[on])) k = st.memory[on];
  }
  k ??= has(fallback) ? fallback : (Object.keys(options)[0] ?? null);
  const opt = k != null ? options[k] : null;
  return {
    clips: opt?.clips ?? [],
    caption: opt?.caption ?? beat.caption ?? null,
    mem: on && k != null ? [on, k] : null,
  };
}

function preloadOf(beats, done) {
  const out = [];
  const seen = new Set();
  let n = 0;
  for (const b of beats) {
    if (done.has(b.id)) continue;
    const list = b.choice
      ? Object.values(b.choice.options ?? {}).flatMap((o) => o?.clips ?? [])
      : (b.clips ?? []);
    for (const c of list) {
      const k = `${c.pack}:${c.stem}`;
      if (!seen.has(k)) {
        seen.add(k);
        out.push({ pack: c.pack, stem: c.stem });
      }
    }
    if (++n >= 2) break;
  }
  return out;
}

export function stepBeats(prev, manifest, input = {}) {
  const b0 = prev ?? createBeatState();
  const s = {
    ...b0,
    played: b0.played.slice(),
    missed: b0.missed.slice(),
    memory: { ...b0.memory },
  };
  const beats = manifest?.beats ?? [];
  const {
    sample = null,
    tracker = null,
    workout = null,
    nowMs = 0,
    checks = null,
  } = input;
  const wallMs = input.wallMs ?? nowMs;
  const ev = input.events ?? {};
  const done = new Set([...s.played, ...s.missed]);
  const miss = (id) => {
    if (!done.has(id)) {
      done.add(id);
      s.missed.push(id);
    }
  };

  if (ev.disconnected) {
    s.unverified = true;
    s.restAt = s.restIv = s.restCueAt = null;
  }
  if (ev.end) {
    s.finished = true;
    s.endReason = ev.end;
    return { state: s, intents: [], preload: [], caption: null };
  }
  if (s.finished) return { state: s, intents: [], preload: [], caption: null };

  const curMeta = tracker ? segmentInfo(workout, tracker.intervalNo) : null;
  const closedMeta =
    tracker?.phase === 'rest' && (tracker.intervalNo || 1) > 1
      ? segmentInfo(workout, tracker.intervalNo - 1)
      : null;
  const inWarmup = curMeta?.role === 'warmup';
  const inWarmupRest =
    tracker?.phase === 'rest' && closedMeta?.role === 'warmup';

  if (
    (ev.firstStroke && !inWarmup && !inWarmupRest) ||
    (tracker && tracker.phase !== 'ready' && !inWarmup && !inWarmupRest)
  ) {
    s.stroked = true;
  }
  if (ev.connected && ev.ready && s.readyAt == null) {
    s.readyAt = wallMs;
  }

  if (tracker?.phase === 'rest') {
    if (s.restIv !== tracker.intervalNo) {
      s.restIv = tracker.intervalNo;
      s.restAt = s.unverified ? null : nowMs;
      s.restCueAt = null;
    }
    if (ev.restCueAt != null && s.restCueAt == null) {
      s.restCueAt = ev.restCueAt;
    }
  } else if (tracker?.phase) {
    s.restAt = s.restIv = s.restCueAt = null;
  }

  if (manifest?.intervalCount != null) {
    const wc =
      workout?.type === 'int' && Array.isArray(workout.ints)
        ? workout.ints.filter((iv) => !iv.role || iv.role === 'work').length
        : 0;
    if (
      (wc > 0 && wc !== manifest.intervalCount) ||
      (tracker?.phase === 'work' &&
        curMeta?.role === 'work' &&
        curMeta.workNo > manifest.intervalCount)
    ) {
      s.planMismatch = true;
    }
  }

  const paused = sample?.rowingState === 0;
  const blocked = Boolean(ev.hidden || ev.muted || paused);
  // Before the first stroke a real PM5 reports rowingState 0 (idle, flywheel
  // stopped), which is not a pause. Pre-stroke ready / readyConnected beats
  // are gated only on hidden or muted (#987 Gate 3 Round 1).
  const preStrokeBlocked = Boolean(ev.hidden || ev.muted);
  const usable = Boolean(
    !s.unverified && !paused && !ev.hidden && tracker && sample
  );
  const intents = [];
  let caption = null;

  const emit = (beat, a) => {
    const r = resolveBeat(beat, s, checks, usable);
    if (r.mem) s.memory[r.mem[0]] = r.mem[1];
    if (!done.has(beat.id)) {
      done.add(beat.id);
      s.played.push(beat.id);
    }
    if (r.clips.length) {
      intents.push({
        id: beat.id,
        kind: beat.kind ?? manifest?.kind ?? 'coached',
        clips: r.clips,
        caption: r.caption,
        anchor: a,
        priority: beat.priority ?? 1,
        protect: Boolean(beat.protect),
        reserve: Boolean(beat.reserve),
        expires: beat.expires ?? DEF_EXP_MS,
      });
      if (r.caption != null) caption = r.caption;
    }
  };

  const restInfo =
    tracker?.phase === 'rest'
      ? restTimingOf(s, tracker, workout, nowMs, wallMs)
      : null;
  const skipPos = (beat, pos) =>
    !beat.choice &&
    ((s.unverified && pos) || (s.planMismatch && (beat.namesInterval || pos)));

  for (const beat of beats) {
    const a = beat.anchor;
    if (done.has(beat.id) || !a) continue;
    const pos =
      beat.positional ?? Boolean(a.interval != null || a.event === 'ready');
    const expS = (beat.expires ?? DEF_EXP_MS) / 1000;

    if (a.event === 'ready') {
      if (s.stroked || s.unverified) miss(beat.id);
      else if (ev.connected && ev.ready)
        preStrokeBlocked ? miss(beat.id) : emit(beat, a);
      continue;
    }

    if (a.wall?.from === 'readyConnected') {
      if (beat.skipOnStroke && s.stroked) {
        miss(beat.id);
        continue;
      }
      if (a.onFirstStroke && ev.firstStroke && !inWarmup && !inWarmupRest) {
        preStrokeBlocked || s.unverified ? miss(beat.id) : emit(beat, a);
        continue;
      }
      if (s.readyAt == null) continue;
      const el = (wallMs - s.readyAt) / 1000;
      if (el < a.wall.atS) continue;
      if (el > a.wall.atS + expS || preStrokeBlocked || s.unverified)
        miss(beat.id);
      else emit(beat, a);
      continue;
    }

    if (!tracker) continue;

    if (a.phase === 'work' && a.interval != null) {
      if (inWarmup || inWarmupRest) continue;
      if (curMeta?.role === 'cooldown') {
        miss(beat.id);
        continue;
      }
      if (tracker.phase === 'rest') {
        if (closedMeta?.role === 'work' && closedMeta.workNo >= a.interval) {
          miss(beat.id);
        }
        continue;
      }
      const workNo = curMeta?.workNo ?? tracker.intervalNo;
      if (
        workNo > a.interval ||
        (workNo === a.interval && tracker.phase === 'done')
      ) {
        miss(beat.id);
        continue;
      }
      if (
        tracker.awaitingBase ||
        tracker.phase !== 'work' ||
        workNo !== a.interval ||
        !sample ||
        !tracker.base
      )
        continue;
      if (skipPos(beat, pos)) {
        miss(beat.id);
        continue;
      }
      const dS = Math.max(0, (sample.elapsedTime ?? 0) - tracker.base.t);
      const dM = Math.max(0, (sample.distance ?? 0) - tracker.base.d);
      const remS = workRemS(
        workIntervalOf(workout, a.interval),
        dS,
        dM,
        sample
      );
      let due = false;
      let exp = false;
      if (a.atS != null && dS >= a.atS) {
        due = true;
        exp = dS > a.atS + expS;
      } else if (a.atM != null && dM >= a.atM) {
        due = true;
        exp = dM > a.atM + (beat.expiresM ?? DEF_EXP_M);
      } else if (a.beforeEndS != null && remS != null && remS <= a.beforeEndS) {
        due = true;
        exp = remS < a.beforeEndS - expS;
      }
      if (!due) continue;
      if (
        exp ||
        blocked ||
        (remS != null && remS < (beat.minRemainingS ?? DEF_MIN_REM_S))
      )
        miss(beat.id);
      else emit(beat, a);
      continue;
    }

    if (a.phase === 'rest' && a.interval != null) {
      if (inWarmup || inWarmupRest) continue;
      if (tracker.phase === 'rest') {
        const closedWorkNo =
          closedMeta?.role === 'work' ? closedMeta.workNo : null;
        if (closedWorkNo != null && closedWorkNo > a.interval) {
          miss(beat.id);
          continue;
        }
        if (closedWorkNo !== a.interval) continue;
      } else {
        if (
          curMeta?.role === 'cooldown' ||
          (curMeta?.role === 'work' && curMeta.workNo > a.interval)
        ) {
          miss(beat.id);
        }
        continue;
      }
      if (skipPos(beat, pos) || !restInfo?.reliable) {
        miss(beat.id);
        continue;
      }
      let due = false;
      let exp = false;
      if (a.atS != null && restInfo.elapsedS >= a.atS) {
        due = true;
        exp = restInfo.elapsedS > a.atS + expS;
      } else if (a.afterRestCueS != null) {
        const at =
          s.restCueAt != null
            ? s.restCueAt + a.afterRestCueS * 1000
            : s.restAt != null
              ? s.restAt +
                ((beat.restCueEstimateS ?? DEF_REST_CUE_S) + a.afterRestCueS) *
                  1000
              : null;
        if (at != null && nowMs >= at) {
          due = true;
          exp = (nowMs - at) / 1000 > expS;
        }
      }
      if (!due) continue;
      const needS =
        (beat.durationS ?? DEF_REST_DUR_S) +
        (beat.minRemainingS ?? DEF_MIN_REM_S);
      if (exp || blocked || restInfo.remainingS < needS) miss(beat.id);
      else emit(beat, a);
    }
  }

  return { state: s, intents, preload: preloadOf(beats, done), caption };
}
