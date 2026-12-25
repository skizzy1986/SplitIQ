import { describe, expect, it } from 'vitest';
import {
  createSplitTracker,
  assessSample,
  currentSplitOf,
  trackSample,
} from '../pm5Splits.js';
import { createWorkout } from '../intervalModel.js';

const WORK = 5; // intervalWorkDistance
const REST = 3; // intervalRest
const ROW = 1; // workoutRow
const END = 10; // workoutEnd

function s(elapsedTime, distance, workoutState, extra = {}) {
  return {
    elapsedTime,
    distance,
    workoutState,
    rowingState: 1,
    strokeRate: 24,
    pace500: 12000,
    watts: 203,
    ...extra,
  };
}

function run(samples, workout) {
  return samples.reduce(
    (st, x) => trackSample(st, x, workout),
    createSplitTracker()
  );
}

const twoByK = createWorkout({
  type: 'int',
  ints: [
    { work: 1000, unit: 'm', rest: 120, watts: 210, rate: 24 },
    { work: 1000, unit: 'm', rest: 0, watts: 185, rate: 22 },
  ],
});

describe('pm5Splits', () => {
  it('assesses candidates before committing regressions or workout changes', () => {
    const work = run([s(10, 40, WORK)], twoByK);
    expect(assessSample(work, s(9, 39, WORK), twoByK, 0, 1, 1).reason).toBe(
      'counters-regressed'
    );
    expect(assessSample(work, s(11, 42, WORK), twoByK, 0, 2, 1).reason).toBe(
      'workout-changed'
    );
    expect(work.sample.elapsedTime).toBe(10);
    const rest = trackSample(work, s(11, 40, REST), twoByK);
    const resumed = assessSample(rest, s(1, 4, WORK), twoByK, 0, 1, 1);
    expect(resumed.accepted).toBe(true);
    expect(resumed.tracker.intervalNo).toBe(2);
  });
  it('stays ready until the PM5 reports work', () => {
    const st = run([s(0, 0, 0)], twoByK);
    expect(st.phase).toBe('ready');
    expect(currentSplitOf(st, twoByK)).toBeNull();
  });

  it('closes an interval split on rest and starts the next interval', () => {
    const st = run(
      [
        s(0, 0, WORK),
        s(100, 480, WORK),
        s(210, 1000, WORK),
        s(211, 1000, REST),
      ],
      twoByK
    );
    expect(st.phase).toBe('rest');
    expect(st.intervalNo).toBe(2);
    expect(st.splits).toHaveLength(1);
    const [row] = st.splits;
    expect(row.n).toBe(1);
    expect(row.time).toBe(210);
    expect(row.m).toBe(1000);
    expect(row.pace).toBeCloseTo(105, 5);
    expect(row.rest).toBe(120);
    expect(row.hr).toBeNull();
  });

  it('restarts from zero when the PM5 resets its clock for the next interval', () => {
    const st = run(
      [
        s(0, 0, WORK),
        s(210, 1000, WORK),
        s(211, 1000, REST),
        s(0, 0, WORK),
        s(100, 450, WORK),
      ],
      twoByK
    );
    expect(st.phase).toBe('work');
    const now = currentSplitOf(st, twoByK);
    expect(now.n).toBe(2);
    expect(now.time).toBe(100);
    expect(now.m).toBe(450);
  });

  it('carries on from the last clock when the PM5 keeps counting', () => {
    const st = run(
      [
        s(0, 0, WORK),
        s(210, 1000, WORK),
        s(211, 1000, REST),
        s(340, 1000, WORK),
        s(440, 1450, WORK),
      ],
      twoByK
    );
    const now = currentSplitOf(st, twoByK);
    expect(now.time).toBe(230);
    expect(now.m).toBe(450);
  });

  it('closes the last split when the piece ends', () => {
    const st = run([s(0, 0, ROW), s(200, 900, ROW), s(201, 900, END)], twoByK);
    expect(st.phase).toBe('done');
    expect(st.splits).toHaveLength(1);
  });

  it('splits a fixed distance piece every planned split', () => {
    const dist = createWorkout({ type: 'dist', total: 2000, split: 500 });
    const st = run(
      [s(0, 0, ROW), s(60, 300, ROW), s(105, 500, ROW), s(150, 700, ROW)],
      dist
    );
    expect(st.splits).toHaveLength(1);
    expect(st.splits[0].m).toBe(500);
    expect(currentSplitOf(st, dist).m).toBe(200);
  });

  it('averages stroke rate over the split', () => {
    const st = run(
      [
        s(0, 0, WORK, { strokeRate: 20 }),
        s(2, 8, WORK, { strokeRate: 20 }),
        s(4, 16, WORK, { strokeRate: 30 }),
      ],
      twoByK
    );
    expect(currentSplitOf(st, twoByK).spm).toBe(25);
  });

  it('ignores missing samples', () => {
    const st = createSplitTracker();
    expect(trackSample(st, null, twoByK)).toBe(st);
  });
});

// Added for #881 below the original tests, so they stay byte for byte.
import { progressOf, restLeftOf, tickRest } from '../pm5Splits.js';

// #881: an interval plan with the PM5 in Just Row (working state 1 all
// piece, never a rest). The phone measures each interval itself.
describe('pm5Splits, phone advancing in Just Row (#881)', () => {
  // Scott's evening row: 5:00 by time with no rest, then 1,000 m pieces.
  const scotts = createWorkout({
    type: 'int',
    ints: [
      { work: 300, unit: 's', rest: 0, watts: 115, rate: 17 },
      { work: 1000, unit: 'm', rest: 0, watts: 130, rate: 20 },
      { work: 1000, unit: 'm', rest: 0, watts: 130, rate: 20 },
      { work: 1000, unit: 'm', rest: 0, watts: 130, rate: 20 },
      { work: 1000, unit: 'm', rest: 0, watts: 130, rate: 20 },
    ],
  });
  // 2:25 /500 m is 3.45 m a second.
  const justRow = (seconds) =>
    Array.from({ length: seconds + 1 }, (_, t) => s(t, t * 3.45, ROW));

  it('closes a time interval at its planned seconds, not a sample early', () => {
    const at299 = run(justRow(299), scotts);
    expect(at299.intervalNo).toBe(1);
    expect(at299.splits).toHaveLength(0);
    const at300 = run(justRow(300), scotts);
    expect(at300.intervalNo).toBe(2);
    expect(at300.phase).toBe('work');
    expect(at300.source).toBe('phone');
    expect(at300.splits).toHaveLength(1);
    expect(at300.splits[0].time).toBe(300);
    expect(at300.splits[0].m).toBeCloseTo(1035, 5);
  });

  it('no longer sticks on interval 1 at 10:07 and 2,089 m (the #881 repro)', () => {
    const st = run(justRow(607), scotts);
    expect(st.phase).toBe('work');
    // 5:00 closed at 1,035 m, then 1,000 m closed at 2,035 m.
    expect(st.intervalNo).toBe(3);
    expect(st.splits.map((x) => Math.round(x.m))).toEqual([1035, 1000]);
  });

  it('closes a metre interval on the first sample at or past its length', () => {
    const twoK = createWorkout({
      type: 'int',
      ints: [
        { work: 1000, unit: 'm', rest: 0, watts: 200, rate: 22 },
        { work: 1000, unit: 'm', rest: 0, watts: 200, rate: 22 },
      ],
    });
    const short = run([s(0, 0, ROW), s(230, 999.9, ROW)], twoK);
    expect(short.intervalNo).toBe(1);
    const exact = run([s(0, 0, ROW), s(230, 1000, ROW)], twoK);
    expect(exact.intervalNo).toBe(2);
    expect(exact.splits[0].m).toBe(1000);
    expect(exact.splits[0].time).toBe(230);
  });

  it('stops the split exactly at the boundary and gives the overshoot to the next interval', () => {
    const st = run(
      [s(0, 0, ROW), s(298, 1000, ROW), s(302, 1020, ROW)],
      scotts
    );
    const [row] = st.splits;
    // 300 s lands halfway between the samples, so the metres do too.
    expect(row.time).toBe(300);
    expect(row.m).toBeCloseTo(1010, 5);
    expect(st.base).toEqual({ t: 300, d: 1010 });
    const now = currentSplitOf(st, scotts);
    expect(now.n).toBe(2);
    expect(now.time).toBeCloseTo(2, 5);
    expect(now.m).toBeCloseTo(10, 5);
  });

  it('goes straight to the next interval on a 0:00 rest, from the boundary', () => {
    const phases = [];
    justRow(400).reduce((st, x) => {
      const next = trackSample(st, x, scotts, 1000);
      phases.push(next.phase);
      return next;
    }, createSplitTracker());
    expect(phases).not.toContain('rest');
    const st = run(justRow(300), scotts);
    expect(st.base.t).toBe(300);
    expect(st.restEndsAt).toBeNull();
  });

  const restPlan = createWorkout({
    type: 'int',
    ints: [
      { work: 500, unit: 'm', rest: 60, watts: 150, rate: 20 },
      { work: 500, unit: 'm', rest: 0, watts: 160, rate: 22 },
    ],
  });

  it('starts a phone rest on the injected clock and ignores strokes in it', () => {
    let st = createSplitTracker();
    st = trackSample(st, s(0, 0, ROW), restPlan, 0);
    st = trackSample(st, s(120, 480, ROW), restPlan, 120_000);
    st = trackSample(st, s(125, 520, ROW), restPlan, 125_000);
    expect(st.phase).toBe('rest');
    expect(st.intervalNo).toBe(2);
    expect(st.restS).toBe(60);
    expect(st.restEndsAt).toBe(185_000);
    expect(st.splits).toHaveLength(1);
    expect(st.splits[0].m).toBe(500);
    expect(st.splits[0].rest).toBe(60);
    // Still rowing in the rest: no phase change, no split, nothing counted.
    st = trackSample(st, s(150, 600, ROW), restPlan, 150_000);
    st = trackSample(st, s(180, 700, ROW), restPlan, 180_000);
    expect(st.phase).toBe('rest');
    expect(st.splits).toHaveLength(1);
    expect(restLeftOf(st, 125_000)).toBe(60);
    expect(restLeftOf(st, 184_000)).toBe(1);
    expect(tickRest(st, 184_999)).toBe(st);
    const back = tickRest(st, 185_000);
    expect(back.phase).toBe('work');
    expect(back.intervalNo).toBe(2);
    expect(back.restEndsAt).toBeNull();
    // The next interval starts from the first sample after the rest, not
    // from the last one in it.
    expect(back.awaitingBase).toBe(true);
    expect(currentSplitOf(back, restPlan)).toBeNull();
    const first = trackSample(back, s(190, 740, ROW), restPlan, 190_000);
    expect(first.base).toEqual({ t: 190, d: 740 });
    expect(first.awaitingBase).toBe(false);
    expect(currentSplitOf(first, restPlan).m).toBe(0);
    const after = trackSample(first, s(200, 780, ROW), restPlan, 200_000);
    expect(currentSplitOf(after, restPlan).m).toBe(40);
  });

  it('waits for tickRest to start the rest clock when no clock was given', () => {
    const st = run([s(0, 0, ROW), s(130, 505, ROW)], restPlan);
    expect(st.phase).toBe('rest');
    expect(st.restEndsAt).toBeNull();
    expect(restLeftOf(st, 5_000)).toBe(60);
    const started = tickRest(st, 5_000);
    expect(started.restEndsAt).toBe(65_000);
    expect(started.phase).toBe('rest');
    expect(tickRest(started, 65_000).phase).toBe('work');
  });

  it('ends the piece on the phone after the last interval, and the cool-down adds no split', () => {
    let st = run([s(0, 0, ROW), s(130, 505, ROW)], restPlan);
    st = tickRest(tickRest(st, 0), 60_000);
    st = [s(140, 520, ROW), s(260, 1030, ROW)].reduce(
      (acc, x) => trackSample(acc, x, restPlan, 0),
      st
    );
    expect(st.phase).toBe('done');
    expect(st.splits).toHaveLength(2);
    expect(st.splits[1].m).toBe(500);
    st = trackSample(st, s(400, 1400, ROW), restPlan, 0);
    expect(st.phase).toBe('done');
    expect(st.splits).toHaveLength(2);
    expect(currentSplitOf(st, restPlan)).toBeNull();
  });

  it('leaves a programmed PM5 in charge: states 4 then 3 then 4 never advance from the phone', () => {
    const st1 = run([s(0, 0, WORK), s(260, 1100, WORK)], twoByK);
    // Past 1,000 m, but the PM5 is running the intervals.
    expect(st1.source).toBe('pm5');
    expect(st1.intervalNo).toBe(1);
    expect(st1.splits).toHaveLength(0);
    const st2 = run(
      [
        s(0, 0, WORK),
        s(260, 1100, WORK),
        s(261, 1100, REST),
        s(0, 0, WORK),
        s(300, 1200, WORK),
      ],
      twoByK
    );
    expect(st2.intervalNo).toBe(2);
    expect(st2.splits).toHaveLength(1);
    expect(st2.splits[0].m).toBe(1100);
    expect(st2.phase).toBe('work');
  });

  it('latches to the PM5 for the rest of the piece on the first rest state', () => {
    const st = run(
      [
        s(0, 0, ROW),
        s(100, 400, ROW),
        s(101, 400, REST),
        s(200, 400, ROW),
        s(500, 1700, ROW),
      ],
      twoByK
    );
    expect(st.source).toBe('pm5');
    expect(st.intervalNo).toBe(2);
    expect(st.splits).toHaveLength(1);
    expect(currentSplitOf(st, twoByK).m).toBe(1300);
  });

  it('splits a fixed time piece every planned split, as before', () => {
    const time = createWorkout({ type: 'time', total: 600, split: 180 });
    const st = run(
      [s(0, 0, ROW), s(90, 400, ROW), s(180, 800, ROW), s(240, 1050, ROW)],
      time
    );
    expect(st.splits).toHaveLength(1);
    expect(st.splits[0].time).toBe(180);
    expect(st.intervalNo).toBe(1);
    expect(currentSplitOf(st, time).time).toBe(60);
  });

  it('reports progress through the interval, and resets it at the boundary', () => {
    const twenty = createWorkout({
      type: 'int',
      ints: [
        { work: 1200, unit: 's', rest: 0, watts: 150, rate: 18 },
        { work: 1000, unit: 'm', rest: 0, watts: 150, rate: 18 },
      ],
    });
    const at28 = run([s(0, 0, ROW), s(28, 100, ROW)], twenty);
    expect(progressOf(at28, twenty)).toEqual({
      kind: 'work',
      unit: 's',
      done: 28,
      length: 1200,
    });
    const before = run([s(0, 0, ROW), s(1199, 4000, ROW)], twenty);
    expect(progressOf(before, twenty).done).toBeLessThanOrEqual(1200);
    const after = run(
      [s(0, 0, ROW), s(1199, 4000, ROW), s(1201, 4010, ROW)],
      twenty
    );
    expect(progressOf(after, twenty)).toMatchObject({
      unit: 'm',
      length: 1000,
    });
    expect(progressOf(after, twenty).done).toBeCloseTo(5, 5);
  });

  it('reports a phone rest as a countdown, and only the done figure with no plan', () => {
    const rest = run([s(0, 0, ROW), s(130, 505, ROW)], restPlan);
    expect(progressOf(rest, restPlan, null)).toEqual({
      kind: 'rest',
      unit: 's',
      done: 0,
      length: 60,
    });
    const ticking = tickRest(rest, 0);
    expect(progressOf(ticking, restPlan, 45_000)).toMatchObject({ done: 45 });
    const free = run([s(0, 0, ROW), s(75, 300, ROW)], null);
    expect(progressOf(free, null)).toEqual({
      kind: 'work',
      unit: 's',
      done: 75,
      length: null,
    });
    expect(progressOf(createSplitTracker(), restPlan)).toBeNull();
  });
});

describe('pm5Splits, the PM5 taking over a phone-run piece (#881)', () => {
  const restPlan = createWorkout({
    type: 'int',
    ints: [
      { work: 500, unit: 'm', rest: 60, watts: 150, rate: 20 },
      { work: 500, unit: 'm', rest: 0, watts: 160, rate: 22 },
    ],
  });
  const TIME_WORK = 4; // intervalWorktime

  it('leaves a programmed PM5 in charge on timed intervals: states 4 then 3 then 4', () => {
    const st = run(
      [
        s(0, 0, TIME_WORK),
        s(260, 1100, TIME_WORK),
        s(261, 1100, REST),
        s(0, 0, TIME_WORK),
        s(300, 1200, TIME_WORK),
      ],
      twoByK
    );
    expect(st.source).toBe('pm5');
    expect(st.intervalNo).toBe(2);
    expect(st.splits).toHaveLength(1);
    expect(st.splits[0].m).toBe(1100);
    expect(st.phase).toBe('work');
    expect(currentSplitOf(st, twoByK).m).toBe(1200);
  });

  it('hands a phone rest to the PM5 on a rest state, with no extra split', () => {
    let st = createSplitTracker();
    st = trackSample(st, s(0, 0, ROW), restPlan, 0);
    st = trackSample(st, s(125, 520, ROW), restPlan, 125_000);
    expect(st.phase).toBe('rest');
    expect(st.restEndsAt).toBe(185_000);
    st = trackSample(st, s(126, 520, REST), restPlan, 126_000);
    expect(st.source).toBe('pm5');
    expect(st.phase).toBe('rest');
    expect(st.restS).toBeNull();
    expect(st.restEndsAt).toBeNull();
    expect(st.intervalNo).toBe(2);
    expect(st.splits).toHaveLength(1);
    // The phone's clock no longer ends it, and it shows no phone countdown.
    expect(tickRest(st, 999_000)).toBe(st);
    expect(progressOf(st, restPlan, 130_000)).toBeNull();
    // The PM5's work state starts interval 2; its next rest closes one split.
    st = trackSample(st, s(190, 520, WORK), restPlan, 190_000);
    expect(st.phase).toBe('work');
    expect(st.intervalNo).toBe(2);
    st = trackSample(st, s(300, 1050, WORK), restPlan, 300_000);
    expect(st.phase).toBe('work');
    st = trackSample(st, s(301, 1050, REST), restPlan, 301_000);
    expect(st.splits).toHaveLength(2);
    expect(st.splits[1].m).toBe(530);
    expect(st.intervalNo).toBe(3);
  });

  it('hands a phone rest to the PM5 on an interval-work state too', () => {
    let st = run([s(0, 0, ROW), s(125, 520, ROW)], restPlan);
    st = trackSample(st, s(130, 520, WORK), restPlan, 0);
    expect(st.source).toBe('pm5');
    expect(st.phase).toBe('work');
    expect(st.restS).toBeNull();
    expect(st.splits).toHaveLength(1);
    expect(st.intervalNo).toBe(2);
  });

  it('adds no split when the PM5 reports a rest after the phone ended the piece', () => {
    let st = run([s(0, 0, ROW), s(125, 520, ROW)], restPlan);
    st = tickRest(tickRest(st, 0), 60_000);
    st = trackSample(st, s(130, 520, ROW), restPlan, 0);
    st = trackSample(st, s(250, 1030, ROW), restPlan, 0);
    expect(st.phase).toBe('done');
    expect(st.splits).toHaveLength(2);
    const after = trackSample(st, s(251, 1030, REST), restPlan, 0);
    expect(after.source).toBe('pm5');
    expect(after.phase).toBe('done');
    expect(after.splits).toHaveLength(2);
    expect(after.restEndsAt).toBeNull();
  });

  it('leaves the state alone when tickRest has nothing to do', () => {
    const work = run([s(0, 0, ROW), s(60, 250, ROW)], restPlan);
    expect(tickRest(work, 1e9)).toBe(work);
    const resting = tickRest(
      run([s(0, 0, ROW), s(125, 520, ROW)], restPlan),
      0
    );
    expect(resting.restEndsAt).toBe(60_000);
    const pm5 = { ...resting, source: 'pm5' };
    expect(tickRest(pm5, 1e9)).toBe(pm5);
    expect(tickRest(resting, Number.NaN)).toBe(resting);
    const pending = run([s(0, 0, ROW), s(125, 520, ROW)], restPlan);
    expect(tickRest(pending, Number.NaN)).toBe(pending);
  });
});

describe('pm5Splits, after a phone rest and at a boundary (#881 review)', () => {
  const restPlan = createWorkout({
    type: 'int',
    ints: [
      { work: 500, unit: 'm', rest: 60, watts: 150, rate: 20 },
      { work: 300, unit: 's', rest: 0, watts: 160, rate: 22 },
    ],
  });
  // Rows interval 1 to 500 m, then a 60 s phone rest that has run out.
  function afterRest() {
    let st = run([s(0, 0, ROW), s(125, 520, ROW)], restPlan);
    st = tickRest(st, 0);
    return tickRest(st, 60_000);
  }

  it('starts the next interval from the first sample after a quiet rest', () => {
    // No samples in the rest; the PM5 clock ran on to 400 s and 900 m.
    const back = afterRest();
    expect(back.phase).toBe('work');
    expect(progressOf(back, restPlan)).toEqual({
      kind: 'work',
      unit: 's',
      done: 0,
      length: 300,
    });
    const first = trackSample(back, s(400, 900, ROW), restPlan, 61_000);
    // 400 s since the old base would close a 300 s interval at once.
    expect(first.intervalNo).toBe(2);
    expect(first.splits).toHaveLength(1);
    expect(first.base).toEqual({ t: 400, d: 900 });
    expect(progressOf(first, restPlan).done).toBe(0);
    const later = trackSample(first, s(430, 1000, ROW), restPlan, 91_000);
    expect(progressOf(later, restPlan).done).toBe(30);
    expect(later.phase).toBe('work');
    const end = trackSample(later, s(700, 2000, ROW), restPlan, 400_000);
    expect(end.phase).toBe('done');
    expect(end.splits[1].time).toBe(300);
  });

  it('closes no split when the PM5 reports a rest before the first sample', () => {
    const back = afterRest();
    const st = trackSample(back, s(401, 900, REST), restPlan, 61_000);
    expect(st.splits).toHaveLength(1);
    expect(st.intervalNo).toBe(2);
    expect(st.phase).toBe('rest');
    expect(st.awaitingBase).toBe(false);
  });

  it('keeps the interpolated boundary between the two samples', () => {
    const quick = createWorkout({
      type: 'int',
      ints: [
        { work: 500, unit: 'm', rest: 0, watts: 150, rate: 20 },
        { work: 100, unit: 'm', rest: 0, watts: 150, rate: 20 },
        { work: 500, unit: 'm', rest: 0, watts: 150, rate: 20 },
      ],
    });
    // One sample runs past both the 500 m and the 600 m boundary; the next
    // closes the 100 m interval from a last sample already beyond it.
    const st = run(
      [s(0, 0, ROW), s(100, 400, ROW), s(130, 700, ROW), s(131, 705, ROW)],
      quick
    );
    expect(st.splits).toHaveLength(2);
    expect(st.splits[1].m).toBe(100);
    expect(st.splits[1].time).toBeGreaterThanOrEqual(1);
    expect(st.splits[1].time).toBeLessThanOrEqual(21);
    expect(st.base.t).toBeGreaterThanOrEqual(130);
    expect(st.base.t).toBeLessThanOrEqual(131);
  });
});

describe('pm5Splits, progress on a piece the PM5 runs (#881 Gate 3)', () => {
  it('counts up from the PM5 interval base, with no length from the phone plan', () => {
    const work = run([s(0, 0, WORK), s(100, 450, WORK)], twoByK);
    expect(work.source).toBe('pm5');
    expect(progressOf(work, twoByK)).toEqual({
      kind: 'work',
      unit: 'm',
      done: 450,
      length: null,
    });
    // The PM5 rest shows no progress, and the next interval counts from the
    // PM5's restarted clock.
    const rest = run(
      [s(0, 0, WORK), s(210, 1000, WORK), s(211, 1000, REST)],
      twoByK
    );
    expect(progressOf(rest, twoByK, 0)).toBeNull();
    const next = run(
      [
        s(0, 0, WORK),
        s(210, 1000, WORK),
        s(211, 1000, REST),
        s(0, 0, WORK),
        s(50, 220, WORK),
      ],
      twoByK
    );
    expect(next.intervalNo).toBe(2);
    expect(progressOf(next, twoByK)).toEqual({
      kind: 'work',
      unit: 'm',
      done: 220,
      length: null,
    });
  });
});

describe('pm5Splits, defensive mid-piece baseline (#981)', () => {
  const threeByK = createWorkout({
    type: 'int',
    ints: [
      { work: 1000, unit: 'm', rest: 120, watts: 210, rate: 24 },
      { work: 1000, unit: 'm', rest: 120, watts: 210, rate: 24 },
      { work: 1000, unit: 'm', rest: 0, watts: 210, rate: 24 },
    ],
  });

  it('anchors base on a mid-piece first sample so subsequent packets cannot dump prior metres or cascade-close intervals', () => {
    const first = { ...s(900, 3228, ROW), strokeRate: 50 };
    const second = { ...s(901, 3231, ROW), strokeRate: 24 };
    const third = { ...s(902, 3233, ROW), strokeRate: 24 };

    const st = run([first, second, third], threeByK);

    expect(st.phase).toBe('work');
    expect(st.base).toEqual({ t: 900, d: 3228 });
    expect(st.splits).toHaveLength(0);
    expect(st.intervalNo).toBe(1);

    const cur = currentSplitOf(st, threeByK);
    expect(cur.m).toBe(5);
    expect(cur.time).toBe(2);
    expect(cur.spm).toBe(24);
  });

  it('keeps base at (0, 0) for normal starts up to 5 s and 50 m inclusive, and anchors when either threshold is exceeded', () => {
    // At the exact boundary (t === 5, d === 50): normal start keeps (0, 0).
    const atBoundary = run([s(5, 50, ROW)], threeByK);
    expect(atBoundary.phase).toBe('work');
    expect(atBoundary.base).toEqual({ t: 0, d: 0 });

    // Normal start at (0, 0): unchanged.
    const normal = run([s(0, 0, ROW), s(2, 8, ROW)], threeByK);
    expect(normal.base).toEqual({ t: 0, d: 0 });

    // Exceeds elapsedTime threshold (> 5 s) with small distance: anchors.
    const overTime = run([s(5.1, 10, ROW)], threeByK);
    expect(overTime.base).toEqual({ t: 5.1, d: 10 });

    // Exceeds distance threshold (> 50 m) with small elapsedTime: anchors.
    const overDist = run([s(2, 51, ROW)], threeByK);
    expect(overDist.base).toEqual({ t: 2, d: 51 });
  });
});

describe('role-tagged warm-up and cool-down splits (#784 Slice 1)', () => {
  const withRoles = createWorkout({
    type: 'int',
    ints: [
      { role: 'warmup', work: 300, unit: 's', rest: 0, watts: 125, rate: 18 },
      { work: 500, unit: 'm', rest: 0, watts: 200, rate: 24 },
      { role: 'cooldown', work: 300, unit: 's', rest: 0, watts: 125, rate: 18 },
    ],
  });

  it('carries segment role onto current and closed splits in phone mode and suppresses post-plan strokes', () => {
    let st = createSplitTracker();
    st = trackSample(st, s(0, 0, ROW), withRoles);
    st = trackSample(st, s(120, 450, ROW), withRoles);
    expect(currentSplitOf(st, withRoles).role).toBe('warmup');

    // Cross warm-up (300 s) -> closes warmup split, enters work 1.
    st = trackSample(st, s(300, 1100, ROW), withRoles);
    expect(st.splits).toHaveLength(1);
    expect(st.splits[0].role).toBe('warmup');

    // Cross work 1 (+500 m -> 1600 m) -> closes work split, enters cooldown.
    st = trackSample(st, s(420, 1600, ROW), withRoles);
    expect(st.splits).toHaveLength(2);
    expect(st.splits[1].role).toBe('work');

    // Mid-cooldown currentSplitOf carries role 'cooldown'.
    st = trackSample(st, s(500, 1900, ROW), withRoles);
    expect(currentSplitOf(st, withRoles).role).toBe('cooldown');

    // Cross cooldown (+300 s -> 720 s) -> closes cooldown split, phase 'done'.
    st = trackSample(st, s(720, 2700, ROW), withRoles);
    expect(st.phase).toBe('done');
    expect(st.splits).toHaveLength(3);
    expect(st.splits[2].role).toBe('cooldown');

    // Extra strokes after the last planned segment stay suppressed (no 4th split).
    st = trackSample(st, s(800, 3000, ROW), withRoles);
    st = trackSample(st, s(900, 3400, ROW), withRoles);
    expect(st.phase).toBe('done');
    expect(st.splits).toHaveLength(3);
  });

  it('carries segment role in PM5-programmed interval mode and defaults legacy plans to work', () => {
    const pm5St = run(
      [
        s(0, 0, 4),
        s(300, 1100, 4),
        s(301, 1100, REST),
        s(0, 0, WORK),
        s(120, 500, WORK),
        s(121, 500, END),
      ],
      withRoles
    );
    expect(pm5St.splits).toHaveLength(2);
    expect(pm5St.splits[0].role).toBe('warmup');
    expect(pm5St.splits[1].role).toBe('work');

    const legacy = createWorkout({
      type: 'int',
      ints: [{ work: 500, unit: 'm', rest: 0, watts: 200, rate: 24 }],
    });
    const legSt = run([s(0, 0, ROW), s(110, 500, ROW)], legacy);
    expect(legSt.splits).toHaveLength(1);
    expect(legSt.splits[0].role).toBe('work');
  });
});
