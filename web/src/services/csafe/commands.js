// Encoders for the C2 proprietary commands a workout send uses ("PM CSAFE
// Communication Definition" rev 0.34, pp.77-78). Each returns the command's
// bytes, id and data byte count first, multi-byte values MSB first (p.117).
import {
  CSAFE_WRAPPER,
  DURATION_TYPE,
  PM_CMD,
  SCREEN,
} from '../../constants/csafe.js';
import { wattsToPace500 } from '../../utils/pace.js';

function uint(value, bytes, name) {
  const max = 2 ** (8 * bytes) - 1;
  if (!Number.isInteger(value) || value < 0 || value > max) {
    throw new RangeError(
      `${name} must be a whole number from 0 to ${max}, not ${value}`
    );
  }
  const out = [];
  for (let k = bytes - 1; k >= 0; k -= 1) {
    out.push(Math.floor(value / 2 ** (8 * k)) % 256);
  }
  return out;
}

function durationType(type) {
  if (type !== DURATION_TYPE.TIME && type !== DURATION_TYPE.DIST) {
    throw new RangeError(`unknown duration type ${type}`);
  }
  return type;
}

export function cmdWorkoutType(type) {
  return [PM_CMD.SET_WORKOUTTYPE, 1, ...uint(type, 1, 'workout type')];
}

// value: 0.01 s for DURATION_TYPE.TIME, whole metres for DURATION_TYPE.DIST.
export function cmdWorkoutDuration(type, value) {
  return [
    PM_CMD.SET_WORKOUTDURATION,
    5,
    durationType(type),
    ...uint(value, 4, 'workout duration'),
  ];
}

export function cmdRestDuration(seconds) {
  return [PM_CMD.SET_RESTDURATION, 2, ...uint(seconds, 2, 'rest')];
}

export function cmdSplitDuration(type, value) {
  return [
    PM_CMD.SET_SPLITDURATION,
    5,
    durationType(type),
    ...uint(value, 4, 'split duration'),
  ];
}

// Pace in 0.01 s per 500 m (p.94: 1:40 is 00 00 27 10).
export function cmdTargetPace(centiseconds) {
  return [PM_CMD.SET_TARGETPACETIME, 4, ...uint(centiseconds, 4, 'pace')];
}

export function cmdTargetWatts(watts) {
  return [PM_CMD.SET_TARGETAVGWATTS, 2, ...uint(watts, 2, 'watts')];
}

export function cmdIntervalType(type) {
  return [PM_CMD.SET_INTERVALTYPE, 1, ...uint(type, 1, 'interval type')];
}

// 0-based interval index (p.93).
export function cmdIntervalIndex(index) {
  return [
    PM_CMD.SET_WORKOUTINTERVALCOUNT,
    1,
    ...uint(index, 1, 'interval index'),
  ];
}

export function cmdConfigureWorkout(on = 1) {
  return [PM_CMD.CONFIGURE_WORKOUT, 1, ...uint(on, 1, 'programming mode')];
}

export function cmdScreenState(
  value = SCREEN.PREPARE_TO_ROW,
  type = SCREEN.TYPE_WORKOUT
) {
  return [
    PM_CMD.SET_SCREENSTATE,
    2,
    ...uint(type, 1, 'screen type'),
    ...uint(value, 1, 'screen value'),
  ];
}

// Contents of one set frame: the 0x76 wrapper, its byte count, the commands.
export function wrapSet(commands) {
  const flat = commands.flat();
  return [
    CSAFE_WRAPPER.SETPMCFG,
    ...uint(flat.length, 1, 'wrapper count'),
    ...flat,
  ];
}

// GET_WORKOUTSTATE is a short command (no count byte) inside the wrapper; its
// reply carries one data byte (p.55, p.66).
export function workoutStateQuery(wrapper = CSAFE_WRAPPER.SETUSERCFG1) {
  return {
    contents: [wrapper, 1, PM_CMD.GET_WORKOUTSTATE],
    expect: { wrapper, ids: [PM_CMD.GET_WORKOUTSTATE], dataLengths: [1] },
  };
}

export function paceCentiseconds(watts) {
  if (!Number.isFinite(watts) || watts <= 0) {
    throw new RangeError(`watts must be above 0, not ${watts}`);
  }
  return Math.round(wattsToPace500(watts) * 100);
}
