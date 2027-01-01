import {
  PM5WorkoutState,
  isEndState,
  isRestState,
  isWorkingState,
} from '../services/pm5Bluetooth.js';
import {
  currentInterval,
  currentSplitFrom,
  intervalsOf,
  segmentRole,
} from './intervalModel.js';

// Turns usePM5's live samples (one per 0031 packet: elapsedTime s, distance
// m, workoutState, strokeRate, pace500 in 0.01 s, watts) into the split rows
// the v10 table shows. Pure: one sample in, a new state out.
//
// Interval workouts close a split when the PM5 goes from work to rest (or
// ends the piece). Fixed time and distance pieces close one every planned
// split. The PM5 may restart its clocks for each interval, so a work sample
// whose clock is behind the last one starts from zero.
//
// In Just Row the PM5 reports working state 1 for the whole piece and never a
// rest (#881), so with an interval plan the phone measures each interval
// itself (`source: 'phone'`). The first rest or interval-work state (3-9)
// means the PM5 is running a programmed workout: the piece latches to it
// (`source: 'pm5'`) and the PM5 drives it as above. A phone rest is timed on
// the phone's clock (`now`, injected), because an idle PM5 may stop sending.

export function createSplitTracker() {
  return {
    phase: 'ready',
    splits: [],
    intervalNo: 1,
    base: { t: 0, d: 0 },
    last: null,
    spmSum: 0,
    spmTime: 0,
    sample: null,
    source: 'phone',
    restS: null,
    restEndsAt: null,
    awaitingBase: false,
  };
}

// Assess a candidate before it reaches either the tracker or the accumulator.
// The workout type comes from 0031; mergeStatus deliberately does not carry it.
export function assessSample(
  state,
  sample,
  workout,
  now,
  workoutType,
  previousType
) {
  if (
    !sample ||
    !Number.isFinite(sample.elapsedTime) ||
    !Number.isFinite(sample.distance) ||
    sample.elapsedTime < 0 ||
    sample.distance < 0
  )
    return { accepted: false, reason: 'malformed' };
  // Until work actually starts, idle and old end states do not belong to
  // the piece being prepared and must not set a baseline or freeze its plan.
  if (previousType == null && !isWorkingState(sample.workoutState)) {
    return { accepted: true, tracker: state };
  }
  const last = state.sample;
  if (last && previousType != null && workoutType !== previousType) {
    return { accepted: false, reason: 'workout-changed' };
  }
  if (last) {
    const timeBack = sample.elapsedTime < last.elapsedTime;
    const distanceBack = sample.distance < last.distance;
    const resetAfterRest =
      state.phase === 'rest' &&
      isWorkingState(sample.workoutState) &&
      timeBack &&
      distanceBack;
    if ((timeBack || distanceBack) && !resetAfterRest) {
      return { accepted: false, reason: 'counters-regressed' };
    }
  }
  const advanced = tickRest(state, now);
  const next = trackSample(advanced, sample, workout, now);
  const current = currentSplitOf(next, workout);
  if (current && (current.time < 0 || current.m < 0)) {
    return { accepted: false, reason: 'negative-split' };
  }
  return { accepted: true, tracker: next };
}

function runsIntervals(ws) {
  return (
    isRestState(ws) ||
    ws === PM5WorkoutState.intervalWorktime ||
    ws === PM5WorkoutState.intervalWorkDistance
  );
}

function splitRow(state, sample, workout) {
  const time = sample.elapsedTime - state.base.t;
  const m = sample.distance - state.base.d;
  const spm = state.spmTime > 0 ? state.spmSum / state.spmTime : null;
  const row = currentSplitFrom({
    n: state.splits.length + 1,
    splitTime: time,
    metres: m,
    pace: sample.pace500 > 0 ? sample.pace500 / 100 : null,
    watts: sample.watts,
    spm: spm ?? sample.strokeRate,
    hr: null,
  });
  if (workout && workout.type === 'int') {
    const iv = currentInterval(workout, state.intervalNo);
    row.rest = iv ? iv.rest : null;
    row.role = segmentRole(iv);
  }
  return row;
}

function closeSplit(state, sample, workout) {
  const row = splitRow(state, sample, workout);
  if (!(row.time >= 1)) return state.splits;
  return state.splits.concat([row]);
}

function crossedPlannedSplit(state, sample, workout) {
  if (!workout || !(workout.split > 0)) return false;
  if (workout.type === 'dist') {
    return sample.distance - state.base.d >= workout.split;
  }
  if (workout.type === 'time') {
    return sample.elapsedTime - state.base.t >= workout.split;
  }
  return false;
}

// The point where the planned length was reached, between the last sample and
// this one: that unit lands exactly on the target, the other is interpolated.
// Clamped to the two samples, in case the last one was already past it.
function boundaryOf(prev, sample, key, target) {
  const other = key === 'distance' ? 'elapsedTime' : 'distance';
  const span = prev ? sample[key] - prev[key] : 0;
  if (!(span > 0)) return { ...sample, [key]: target };
  const f = Math.min(1, Math.max(0, (target - prev[key]) / span));
  return {
    ...sample,
    [key]: target,
    [other]: prev[other] + f * (sample[other] - prev[other]),
  };
}

// Phone advancing: has this sample reached the current interval's planned
// length? If so, the split closes at the boundary and the next interval starts
// there, so any overshoot counts toward it (or is lost to the rest).
function crossInterval(state, sample, workout, now) {
  const list = intervalsOf(workout);
  const iv = list[state.intervalNo - 1];
  if (!iv || !(iv.work > 0)) return null;
  const metres = iv.unit === 'm';
  const key = metres ? 'distance' : 'elapsedTime';
  const from = metres ? state.base.d : state.base.t;
  if (sample[key] - from < iv.work) return null;
  const at = boundaryOf(state.last, sample, key, from + iv.work);
  const finished = state.intervalNo >= list.length;
  const rest = !finished && iv.rest > 0 ? iv.rest : null;
  return {
    splits: closeSplit(state, at, workout),
    intervalNo: state.intervalNo + 1,
    base: { t: at.elapsedTime, d: at.distance },
    spmSum: 0,
    spmTime: 0,
    phase: finished ? 'done' : rest ? 'rest' : 'work',
    restS: rest,
    restEndsAt: rest && Number.isFinite(now) ? now + rest * 1000 : null,
  };
}

// `now` (ms, the phone's clock) is only read when a phone rest starts. Left
// out, the rest waits for tickRest to start its clock: a render cannot read it.
export function trackSample(state, sample, workout, now) {
  if (!sample || !Number.isFinite(sample.elapsedTime)) return state;
  const ws = sample.workoutState;
  const next = { ...state, sample };
  if (state.source !== 'pm5' && runsIntervals(ws)) {
    next.source = 'pm5';
    next.restS = null;
    next.restEndsAt = null;
  }
  const phone = next.source === 'phone' && workout?.type === 'int';

  // Strokes in a phone rest do not count toward the next interval, and once
  // the last interval closes the cool-down adds no split.
  if (
    phone &&
    isWorkingState(ws) &&
    (state.phase === 'rest' || state.phase === 'done')
  ) {
    next.last = sample;
    return next;
  }

  if (isWorkingState(ws) && state.phase === 'work' && state.awaitingBase) {
    // The first sample after a phone rest starts the next interval. The PM5
    // may have gone quiet in the rest with its clock running, so the last
    // sample before it is no base.
    next.base = { t: sample.elapsedTime, d: sample.distance };
    next.awaitingBase = false;
    next.spmSum = 0;
    next.spmTime = 0;
    next.last = sample;
    return next;
  }

  if (isWorkingState(ws)) {
    const crossing =
      phone && state.phase === 'work'
        ? crossInterval(state, sample, workout, now)
        : null;
    if (state.phase !== 'work') {
      const resumed =
        state.phase === 'rest' &&
        state.last &&
        sample.elapsedTime >= state.last.elapsedTime;
      // Defence in depth (#981): a fresh tracker joining an already-running
      // PM5 anchors to that sample instead of (0, 0), preventing interval 1
      // from absorbing prior metres or cascade-closing subsequent intervals.
      const midPiece =
        state.phase === 'ready' &&
        (sample.elapsedTime > 5 || sample.distance > 50);
      next.base = resumed
        ? { t: state.last.elapsedTime, d: state.last.distance }
        : midPiece
          ? { t: sample.elapsedTime, d: sample.distance }
          : { t: 0, d: 0 };
      next.phase = 'work';
      next.spmSum = 0;
      next.spmTime = 0;
      next.restS = null;
      next.restEndsAt = null;
    } else if (crossing) {
      Object.assign(next, crossing);
    } else if (crossedPlannedSplit(state, sample, workout)) {
      next.splits = closeSplit(state, sample, workout);
      next.base = { t: sample.elapsedTime, d: sample.distance };
      next.spmSum = 0;
      next.spmTime = 0;
    } else if (state.last && sample.strokeRate != null) {
      const dt = sample.elapsedTime - state.last.elapsedTime;
      if (dt > 0 && dt < 5) {
        next.spmSum = state.spmSum + sample.strokeRate * dt;
        next.spmTime = state.spmTime + dt;
      }
    }
    next.last = sample;
    return next;
  }

  if (state.awaitingBase && (isRestState(ws) || isEndState(ws))) {
    // Nothing was rowed since the phone rest, so there is no split to close.
    next.awaitingBase = false;
    next.phase = isEndState(ws) ? 'done' : 'rest';
    return next;
  }
  if (state.phase === 'work' && (isRestState(ws) || isEndState(ws))) {
    const from = state.last || sample;
    next.splits = closeSplit(state, from, workout);
    next.phase = isEndState(ws) ? 'done' : 'rest';
    next.intervalNo = state.intervalNo + 1;
    return next;
  }
  if (isEndState(ws)) next.phase = 'done';
  return next;
}

// The split in progress, for the table's ▸ row. Null outside work, and until
// the first sample after a phone rest has started the interval.
export function currentSplitOf(state, workout) {
  if (state.phase !== 'work' || !state.last || state.awaitingBase) return null;
  return splitRow(state, state.last, workout);
}

// Runs a phone rest's clock. A rest that began without a clock reading
// starts counting from `now`; one whose countdown has reached zero ends, and
// the next interval starts from the first sample after it (awaitingBase).
// Returns the same state when nothing changes.
export function tickRest(state, now) {
  if (
    state.phase !== 'rest' ||
    state.source !== 'phone' ||
    state.restS == null ||
    !Number.isFinite(now)
  ) {
    return state;
  }
  if (state.restEndsAt == null) {
    return { ...state, restEndsAt: now + state.restS * 1000 };
  }
  if (now < state.restEndsAt) return state;
  return {
    ...state,
    phase: 'work',
    awaitingBase: true,
    spmSum: 0,
    spmTime: 0,
    restS: null,
    restEndsAt: null,
  };
}

// Whole seconds left in a phone rest: the full rest until its clock has
// started and ticked past the start. Null when no phone rest is running.
export function restLeftOf(state, now) {
  if (state.phase !== 'rest' || state.restS == null) return null;
  if (state.restEndsAt == null) return state.restS;
  const startedAt = state.restEndsAt - state.restS * 1000;
  if (!(now >= startedAt)) return state.restS;
  return Math.max(0, Math.ceil((state.restEndsAt - now) / 1000));
}

// Progress through the current interval (or phone rest) for IntervalProgress:
// { kind: 'work' | 'rest', unit: 's' | 'm', done, length }. `length` is null
// when there is no planned interval length; then only `done` is shown.
export function progressOf(state, workout, now) {
  if (state.phase === 'rest') {
    const left = restLeftOf(state, now);
    if (left == null) return null;
    return {
      kind: 'rest',
      unit: 's',
      done: state.restS - left,
      length: state.restS,
    };
  }
  if (state.phase !== 'work' || !state.last) return null;
  const iv =
    workout?.type === 'int' ? intervalsOf(workout)[state.intervalNo - 1] : null;
  const unit = iv ? iv.unit : workout?.type === 'dist' ? 'm' : 's';
  let done = 0;
  if (!state.awaitingBase) {
    done =
      unit === 'm'
        ? state.last.distance - state.base.d
        : state.last.elapsedTime - state.base.t;
  }
  // A piece the PM5 runs has its own lengths, which the phone cannot see:
  // show what is done, not progress against the phone's plan (D2).
  return {
    kind: 'work',
    unit,
    done: Math.max(0, done),
    length: iv && state.source !== 'pm5' ? iv.work : null,
  };
}
