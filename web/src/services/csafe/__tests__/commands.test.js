import { describe, expect, it } from 'vitest';
import { DURATION_TYPE, SCREEN } from '../../../constants/csafe.js';
import {
  cmdConfigureWorkout,
  cmdIntervalIndex,
  cmdIntervalType,
  cmdRestDuration,
  cmdScreenState,
  cmdSplitDuration,
  cmdTargetPace,
  cmdTargetWatts,
  cmdWorkoutDuration,
  cmdWorkoutType,
  paceCentiseconds,
  workoutStateQuery,
  wrapSet,
} from '../commands.js';
import { buildFrame } from '../frame.js';

const h = (s) =>
  s
    .trim()
    .split(/\s+/)
    .map((x) => parseInt(x, 16));

describe('command encoders (§4.1)', () => {
  it('TC-13: each encoder gives the PDF bytes, MSB first', () => {
    expect(cmdWorkoutType(1)).toEqual(h('01 01 01'));
    expect(cmdWorkoutType(8)).toEqual(h('01 01 08'));
    // 2,000 m and 20:00 (pp.88-89).
    expect(cmdWorkoutDuration(DURATION_TYPE.DIST, 2000)).toEqual(
      h('03 05 80 00 00 07 D0')
    );
    expect(cmdWorkoutDuration(DURATION_TYPE.TIME, 120000)).toEqual(
      h('03 05 00 00 01 D4 C0')
    );
    expect(cmdRestDuration(60)).toEqual(h('04 02 00 3C'));
    expect(cmdRestDuration(0)).toEqual(h('04 02 00 00'));
    expect(cmdSplitDuration(DURATION_TYPE.DIST, 400)).toEqual(
      h('05 05 80 00 00 01 90')
    );
    expect(cmdSplitDuration(DURATION_TYPE.TIME, 24000)).toEqual(
      h('05 05 00 00 00 5D C0')
    );
    // 1:40 per 500 m (p.94).
    expect(cmdTargetPace(10000)).toEqual(h('06 04 00 00 27 10'));
    expect(cmdTargetWatts(250)).toEqual(h('15 02 00 FA'));
    expect(cmdIntervalType(0)).toEqual(h('17 01 00'));
    expect(cmdIntervalType(1)).toEqual(h('17 01 01'));
    expect(cmdIntervalIndex(3)).toEqual(h('18 01 03'));
    expect(cmdConfigureWorkout()).toEqual(h('14 01 01'));
    expect(cmdScreenState()).toEqual(h('13 02 01 01'));
    expect(cmdScreenState(SCREEN.TERMINATE)).toEqual(h('13 02 01 02'));
  });

  it('wraps commands in 0x76 with their byte count', () => {
    expect(wrapSet([cmdWorkoutType(1), cmdScreenState()])).toEqual(
      h('76 07 01 01 01 13 02 01 01')
    );
  });

  it('builds the state query in 0x1A, and the 0x7E fallback (P8)', () => {
    const q = workoutStateQuery();
    expect(Array.from(buildFrame(q.contents))).toEqual(h('F1 1A 01 8D 96 F2'));
    expect(q.expect).toEqual({ wrapper: 0x1a, ids: [0x8d], dataLengths: [1] });
    expect(Array.from(buildFrame(workoutStateQuery(0x7e).contents))).toEqual(
      h('F1 7E 01 8D F3 02 F2')
    );
  });

  it('documents the fallback encodings: 0x15 watts, a zero pace, terminate', () => {
    const frame = (cmds) => Array.from(buildFrame(wrapSet(cmds)));
    expect(frame([cmdTargetWatts(250)])).toEqual(
      h('F1 76 04 15 02 00 FA 9F F2')
    );
    expect(frame([cmdTargetWatts(240)])).toEqual(
      h('F1 76 04 15 02 00 F3 00 95 F2')
    );
    expect(frame([cmdTargetPace(0)])).toEqual(
      h('F1 76 06 06 04 00 00 00 00 72 F2')
    );
    expect(frame([cmdScreenState(SCREEN.TERMINATE)])).toEqual(
      h('F1 76 04 13 02 01 02 60 F2')
    );
  });

  it('TC-14: a negative, fractional or too-large value is a RangeError', () => {
    const bad = [
      () => cmdWorkoutType(-1),
      () => cmdWorkoutType(1.5),
      () => cmdWorkoutType(256),
      () => cmdRestDuration(-1),
      () => cmdRestDuration(0.5),
      () => cmdRestDuration(65536),
      () => cmdWorkoutDuration(DURATION_TYPE.DIST, -1),
      () => cmdWorkoutDuration(DURATION_TYPE.DIST, 2000.5),
      () => cmdWorkoutDuration(DURATION_TYPE.DIST, 2 ** 32),
      () => cmdWorkoutDuration(0x40, 100),
      () => cmdSplitDuration(DURATION_TYPE.TIME, -1),
      () => cmdSplitDuration(0x7f, 100),
      () => cmdTargetPace(-1),
      () => cmdTargetPace(2 ** 32),
      () => cmdTargetWatts(65536),
      () => cmdIntervalType(256),
      () => cmdIntervalIndex(-1),
      () => cmdIntervalIndex(256),
      () => cmdConfigureWorkout(1.5),
      () => cmdScreenState(256),
      () => cmdScreenState(1, -1),
      () => cmdWorkoutType(Number.NaN),
      () => cmdWorkoutType(undefined),
      () => wrapSet([new Array(256).fill(0)]),
    ];
    for (const fn of bad) expect(fn).toThrow(RangeError);
    expect(cmdWorkoutDuration(DURATION_TYPE.DIST, 2 ** 32 - 1)).toEqual(
      h('03 05 80 FF FF FF FF')
    );
  });

  it('TC-15: paceCentiseconds rounds wattsToPace500 to 0.01 s', () => {
    expect(paceCentiseconds(250)).toBe(11187);
    expect(paceCentiseconds(300)).toBe(10527);
    expect(paceCentiseconds(350)).toBe(10000);
    expect(() => paceCentiseconds(0)).toThrow(RangeError);
    expect(() => paceCentiseconds(Number.NaN)).toThrow(RangeError);
  });

  it('every builder wattage whose pace needs stuffing is one of the ten in §3.1', () => {
    const stuffing = [];
    for (let w = 50; w <= 800; w += 1) {
      const pace = cmdTargetPace(paceCentiseconds(w)).slice(2);
      if (pace.some((b) => b >= 0xf0 && b <= 0xf3)) stuffing.push(w);
    }
    expect(stuffing).toEqual([
      113, 178, 304, 382, 414, 449, 489, 640, 704, 777,
    ]);
  });
});
