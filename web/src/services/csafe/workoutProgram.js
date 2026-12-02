// Turns the app's workout into the PM5's command list and packs it into
// frames that fit one 20-byte Bluetooth write. Command order follows the
// worked examples in "PM CSAFE Communication Definition" rev 0.34: Just Row
// p.87, fixed distance and time pp.88-89, variable intervals pp.93-96. Each
// function reads only the chosen type's fields, so a single piece that still
// carries an interval list, a zone, a name or a CP sends the same bytes.
import {
  BLE_MAX_WRITE,
  CSAFE_WRAPPER,
  DURATION_TYPE,
  INTERVAL_TYPE,
  PM5_LIMITS as L,
  PM_CMD,
  WORKOUT_TYPE,
} from '../../constants/csafe.js';
import {
  cmdConfigureWorkout,
  cmdIntervalIndex,
  cmdIntervalType,
  cmdRestDuration,
  cmdScreenState,
  cmdSplitDuration,
  cmdTargetPace,
  cmdWorkoutDuration,
  cmdWorkoutType,
  paceCentiseconds,
  wrapSet,
} from './commands.js';
import { buildFrame } from './frame.js';

const TYPES = ['int', 'justrow', 'dist', 'time'];

function inRange(value, min, max) {
  return value >= min && value <= max;
}

function validateInterval(iv, interval, errors) {
  if (!iv || (iv.unit !== 'm' && iv.unit !== 's')) {
    errors.push({ code: 'bad-unit', interval });
    return;
  }
  const whole = (v) => Number.isInteger(v);
  if (
    !whole(iv.work) ||
    !whole(iv.rest) ||
    (iv.watts != null && !whole(iv.watts))
  ) {
    errors.push({ code: 'not-integer', interval });
  }
  const work =
    iv.unit === 's'
      ? inRange(iv.work, L.WORK_TIME_MIN_S, L.WORK_TIME_MAX_S)
      : inRange(iv.work, L.WORK_DIST_MIN_M, L.WORK_DIST_MAX_M);
  if (whole(iv.work) && !work) {
    errors.push({ code: 'work-out-of-range', interval });
  }
  if (whole(iv.rest) && !inRange(iv.rest, L.REST_MIN_S, L.REST_MAX_S)) {
    errors.push({ code: 'rest-out-of-range', interval });
  }
  if (
    iv.watts != null &&
    whole(iv.watts) &&
    !inRange(iv.watts, L.WATTS_MIN, L.WATTS_MAX)
  ) {
    errors.push({ code: 'watts-out-of-range', interval });
  }
}

function validatePiece(workout, limits, errors) {
  const { total, split } = workout;
  if (!Number.isInteger(total) || !Number.isInteger(split)) {
    errors.push({ code: 'not-integer' });
    return;
  }
  if (!inRange(total, limits.totalMin, limits.totalMax)) {
    errors.push({ code: 'total-out-of-range' });
  }
  if (!inRange(split, limits.splitMin, limits.splitMax)) {
    errors.push({ code: 'split-out-of-range' });
  }
  if (split > total) errors.push({ code: 'split-longer-than-piece' });
  // Matches planCount in live-erg/intervalModel.js (p.51 notes 2-3).
  if (split > 0 && Math.ceil(total / split) > L.MAX_SPLITS) {
    errors.push({ code: 'too-many-splits' });
  }
}

// Everything the PM5 would refuse, before a byte is written. [] means valid.
export function validateForPM5(workout) {
  if (!workout || !TYPES.includes(workout.type)) {
    return [{ code: 'unsupported-type' }];
  }
  const errors = [];
  if (workout.type === 'int') {
    const list = Array.isArray(workout.ints) ? workout.ints : [];
    if (!list.length) errors.push({ code: 'no-intervals' });
    if (list.length > L.MAX_INTERVALS) {
      errors.push({ code: 'too-many-intervals' });
    }
    list.forEach((iv, i) => validateInterval(iv, i + 1, errors));
  } else if (workout.type === 'time') {
    validatePiece(
      workout,
      {
        totalMin: L.TIME_TOTAL_MIN_S,
        totalMax: L.TIME_TOTAL_MAX_S,
        splitMin: L.TIME_SPLIT_MIN_S,
        splitMax: L.TIME_SPLIT_MAX_S,
      },
      errors
    );
  } else if (workout.type === 'dist') {
    validatePiece(
      workout,
      {
        totalMin: L.DIST_TOTAL_MIN_M,
        totalMax: L.DIST_TOTAL_MAX_M,
        splitMin: L.DIST_SPLIT_MIN_M,
        splitMax: L.DIST_SPLIT_MAX_M,
      },
      errors
    );
  }
  return errors;
}

function intervalCommands(iv, index) {
  const interval = index + 1;
  const list = [cmdIntervalIndex(index)];
  if (index === 0) list.push(cmdWorkoutType(WORKOUT_TYPE.VARIABLE_INTERVAL));
  if (iv.unit === 's') {
    list.push(
      cmdIntervalType(INTERVAL_TYPE.TIME),
      cmdWorkoutDuration(DURATION_TYPE.TIME, iv.work * 100)
    );
  } else {
    list.push(
      cmdIntervalType(INTERVAL_TYPE.DIST),
      cmdWorkoutDuration(DURATION_TYPE.DIST, iv.work)
    );
  }
  list.push(cmdRestDuration(iv.rest));
  // No target is sent for an interval with watts off; rate never is (the PM5
  // has no command for it).
  if (iv.watts != null) list.push(cmdTargetPace(paceCentiseconds(iv.watts)));
  list.push(cmdConfigureWorkout());
  return list.map((bytes) => ({ bytes, interval }));
}

function pieceCommands(workout) {
  const single = (bytes) => ({ bytes, interval: null });
  if (workout.type === 'justrow') {
    // No split length: there is no documented Just Row split command (p.87).
    return [cmdWorkoutType(WORKOUT_TYPE.JUSTROW_SPLITS), cmdScreenState()].map(
      single
    );
  }
  const time = workout.type === 'time';
  const kind = time ? DURATION_TYPE.TIME : DURATION_TYPE.DIST;
  const scale = time ? 100 : 1;
  return [
    cmdWorkoutType(
      time ? WORKOUT_TYPE.FIXED_TIME_SPLITS : WORKOUT_TYPE.FIXED_DIST_SPLITS
    ),
    cmdWorkoutDuration(kind, workout.total * scale),
    cmdSplitDuration(kind, workout.split * scale),
    cmdConfigureWorkout(),
    cmdScreenState(),
  ].map(single);
}

// The ordered command list. `interval` is the 1-based interval a command
// belongs to (null for single pieces and the final screen command). For
// intervals the screen command is marked `alone`: it gets its own last frame,
// the start-workout frame, so a failure before it never starts a partial list.
export function workoutCommands(workout) {
  if (workout.type !== 'int') return pieceCommands(workout);
  return [
    ...workout.ints.flatMap((iv, i) => intervalCommands(iv, i)),
    { bytes: cmdScreenState(), interval: null, alone: true },
  ];
}

function frameOf(group) {
  const intervals = group.map((c) => c.interval).filter((n) => n != null);
  const ids = group.map((c) => c.bytes[0]);
  return {
    bytes: buildFrame(wrapSet(group.map((c) => c.bytes))),
    expect: { wrapper: CSAFE_WRAPPER.SETPMCFG, ids },
    intervals: intervals.length
      ? [Math.min(...intervals), Math.max(...intervals)]
      : null,
    // Single pieces pack greedily too, so a stuffed split (e.g. 1271 s, whose
    // centiseconds hold F0) can push the screen command into a frame alone.
    start: ids.length === 1 && ids[0] === PM_CMD.SET_SCREENSTATE,
  };
}

// Greedy: each frame takes commands in order while the whole stuffed frame,
// checksum included, still fits maxBytes. A command is never split (p.10), so
// stuffing alone can push a command into the next frame.
export function packFrames(commands, maxBytes = BLE_MAX_WRITE) {
  const groups = [];
  let current = [];
  const fits = (group) =>
    buildFrame(wrapSet(group.map((c) => c.bytes))).length <= maxBytes;
  for (const command of commands) {
    if (!fits([command])) {
      throw new RangeError(
        `command 0x${command.bytes[0].toString(16)} does not fit ${maxBytes} bytes`
      );
    }
    if (command.alone) {
      if (current.length) groups.push(current);
      groups.push([command]);
      current = [];
    } else if (current.length && !fits([...current, command])) {
      groups.push(current);
      current = [command];
    } else {
      current.push(command);
    }
  }
  if (current.length) groups.push(current);
  return groups.map(frameOf);
}

const hex = (bytes) =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

// Throws RangeError for a workout validateForPM5 rejects. `intervals` is the
// interval count for an interval plan and null for a single piece. `key` is
// every frame's bytes, so two plans share a key exactly when they write the
// same bytes.
export function buildSendPlan(workout) {
  const errors = validateForPM5(workout);
  if (errors.length) {
    throw new RangeError(
      `workout is outside what the PM5 accepts: ${errors.map((e) => e.code).join(', ')}`
    );
  }
  const frames = packFrames(workoutCommands(workout));
  return {
    frames,
    intervals: workout.type === 'int' ? workout.ints.length : null,
    key: frames.map((f) => hex(f.bytes)).join(' '),
  };
}

export function programKey(workout) {
  if (validateForPM5(workout).length) return null;
  return buildSendPlan(workout).key;
}
