import { describe, expect, it } from 'vitest';
import {
  check1Reply,
  check2Reply,
  check3Reply,
  classifyBand,
  createCheckState,
  isCheckReserved,
  isValidRate,
  resolveStoryChecks,
  stepStoryChecks,
  verdictOf,
} from '../storyChecks.js';
import {
  createSplitTracker,
  tickRest,
  trackSample,
} from '../../live-erg/pm5Splits.js';
import { PM5WorkoutState } from '../../services/pm5Bluetooth.js';
import { EP01_CHECKS, buildEp01Workout } from '../../stories/ep01Dry.js';

const CHECK1 = [
  {
    id: 'c1',
    interval: 1,
    introAtS: 353,
    atS: 360,
    windowS: 20,
    slots: 20,
    replyBeatId: 'ep01_reply1',
  },
];
const tracker1 = {
  phase: 'work',
  intervalNo: 1,
  base: { t: 40, d: 0 },
  source: 'pm5',
};

function feed20(rates, { baseT = 40, atS = 360, step = 1 } = {}) {
  let st = createCheckState(CHECK1);
  let last = { state: st, checks: resolveStoryChecks() };
  rates.forEach((r, i) => {
    const t = baseT + atS + i * step + 0.2;
    last = stepStoryChecks(st, CHECK1, {
      sample: {
        elapsedTime: t,
        rowingState: 1,
        strokeRate: r,
        strokeRateElapsedTime: t,
      },
      tracker: { ...tracker1, base: { t: baseT, d: 0 } },
    });
    st = last.state;
  });
  // Seal at end of window
  const sealT = baseT + atS + 20.1;
  return stepStoryChecks(st, CHECK1, {
    sample: {
      elapsedTime: sealT,
      rowingState: 1,
      strokeRate: 19,
      strokeRateElapsedTime: sealT,
    },
    tracker: { ...tracker1, base: { t: baseT, d: 0 } },
  });
}

describe('storyChecks — 20-slot sampler over distinct 0032 readings', () => {
  it('validates stroke rate range 8..60 finite', () => {
    expect(isValidRate(8)).toBe(true);
    expect(isValidRate(60)).toBe(true);
    expect(isValidRate(7.9)).toBe(false);
    expect(isValidRate(60.1)).toBe(false);
    expect(isValidRate(NaN)).toBe(false);
    expect(isValidRate(null)).toBe(false);
  });

  it('classifies unrounded mean with inclusive 18..20 ok band', () => {
    expect(classifyBand(17.99)).toBe('low');
    expect(classifyBand(18)).toBe('ok');
    expect(classifyBand(19.5)).toBe('ok');
    expect(classifyBand(20)).toBe('ok');
    expect(classifyBand(20.01)).toBe('high');
    expect(classifyBand(NaN)).toBe('neutral');
  });

  it('computes unrounded mean across 20 distinct 1-second slots', () => {
    // 19 readings of 18 + 1 reading of 17 -> mean 17.95 (low, not rounded to 18)
    const low = feed20([...Array(19).fill(18), 17]);
    expect(low.state.results.c1).toBe('low');
    // 20 readings of 18 -> 18.0 (ok)
    expect(feed20(Array(20).fill(18)).state.results.c1).toBe('ok');
    // 20 readings of 20 -> 20.0 (ok)
    expect(feed20(Array(20).fill(20)).state.results.c1).toBe('ok');
    // 19 readings of 20 + 1 reading of 21 -> mean 20.05 (high)
    expect(feed20([...Array(19).fill(20), 21]).state.results.c1).toBe('high');
  });

  it('never reuses a held 0032 reading across slots (produces neutral)', () => {
    let st = createCheckState(CHECK1);
    for (let i = 0; i < 20; i++) {
      // elapsedTime advances every second, but 0032 timestamp stays stuck on slot 10 for slot 11
      const t = 40 + 360 + i + 0.2;
      const srcTime = i === 11 ? 40 + 360 + 10 + 0.2 : t;
      st = stepStoryChecks(st, CHECK1, {
        sample: {
          elapsedTime: t,
          rowingState: 1,
          strokeRate: 19,
          strokeRateElapsedTime: srcTime,
        },
        tracker: tracker1,
      }).state;
    }
    const sealed = stepStoryChecks(st, CHECK1, {
      sample: {
        elapsedTime: 420.5,
        rowingState: 1,
        strokeRate: 19,
        strokeRateElapsedTime: 420.5,
      },
      tracker: tracker1,
    });
    expect(sealed.state.entries.c1.slots[11]).toBeNull();
    expect(sealed.state.results.c1).toBe('neutral');
  });

  it('uses only the first valid reading per slot and ignores readings before check start', () => {
    let st = createCheckState(CHECK1);
    // Reading from before check start (399.8 < 400.0) merged into 400.1 packet
    st = stepStoryChecks(st, CHECK1, {
      sample: {
        elapsedTime: 400.1,
        rowingState: 1,
        strokeRate: 30,
        strokeRateElapsedTime: 399.8,
      },
      tracker: tracker1,
    }).state;
    for (let i = 0; i < 20; i++) {
      const t1 = 400 + i + 0.1;
      const t2 = 400 + i + 0.6;
      st = stepStoryChecks(st, CHECK1, {
        sample: {
          elapsedTime: t1,
          rowingState: 1,
          strokeRate: 19,
          strokeRateElapsedTime: t1,
        },
        tracker: tracker1,
      }).state;
      // Second reading in same slot with 28 spm must be ignored
      st = stepStoryChecks(st, CHECK1, {
        sample: {
          elapsedTime: t2,
          rowingState: 1,
          strokeRate: 28,
          strokeRateElapsedTime: t2,
        },
        tracker: tracker1,
      }).state;
    }
    const sealed = stepStoryChecks(st, CHECK1, {
      sample: {
        elapsedTime: 420.2,
        rowingState: 1,
        strokeRate: 19,
        strokeRateElapsedTime: 420.2,
      },
      tracker: tracker1,
    });
    expect(sealed.state.results.c1).toBe('ok');
  });

  it('produces neutral on missing 0032 timestamp, pause, invalid rate, or disconnect', () => {
    // Missing timestamp
    let st = createCheckState(CHECK1);
    st = stepStoryChecks(st, CHECK1, {
      sample: {
        elapsedTime: 400.5,
        rowingState: 1,
        strokeRate: 19,
        strokeRateElapsedTime: null,
      },
      tracker: tracker1,
    }).state;
    expect(st.entries.c1.invalid).toBe(true);

    // Pause during check
    let st2 = createCheckState(CHECK1);
    st2 = stepStoryChecks(st2, CHECK1, {
      sample: {
        elapsedTime: 405.0,
        rowingState: 0,
        strokeRate: 19,
        strokeRateElapsedTime: 405.0,
      },
      tracker: tracker1,
    }).state;
    expect(st2.entries.c1.invalid).toBe(true);

    // Disconnect
    let st3 = createCheckState(CHECK1);
    st3 = stepStoryChecks(st3, CHECK1, { disconnected: true }).state;
    expect(st3.entries.c1.invalid).toBe(true);
  });

  it('implements branch rules and check-sequence reservation', () => {
    expect(check1Reply('high')).toBe('high');
    expect(check1Reply(null)).toBe('neutral');
    expect(check2Reply('high', 'ok')).toBe('back');
    expect(check2Reply('low', 'ok')).toBe('back');
    expect(check2Reply('ok', 'ok')).toBe('ok');
    expect(check2Reply('neutral', 'ok')).toBe('ok');
    expect(check3Reply('low')).toBe('low');
    expect(verdictOf('ok', 'ok', 'ok')).toBe('clean');
    expect(verdictOf('high', 'low', 'ok')).toBe('back');
    expect(verdictOf('ok', 'ok', 'high')).toBe('mixed');
    expect(verdictOf('ok', 'neutral', 'ok')).toBe('neutral');

    // Reserved from intro (353 s) through reply completion
    expect(
      isCheckReserved(
        CHECK1,
        tracker1,
        { elapsedTime: 40 + 352 },
        { played: [], missed: [] },
        false
      )
    ).toBe(false);
    expect(
      isCheckReserved(
        CHECK1,
        tracker1,
        { elapsedTime: 40 + 353 },
        { played: [], missed: [] },
        false
      )
    ).toBe(true);
    expect(
      isCheckReserved(
        CHECK1,
        tracker1,
        { elapsedTime: 40 + 382 },
        { played: ['ep01_reply1'], missed: [] },
        true
      )
    ).toBe(true);
    expect(
      isCheckReserved(
        CHECK1,
        tracker1,
        { elapsedTime: 40 + 382 },
        { played: ['ep01_reply1'], missed: [] },
        false
      )
    ).toBe(false);
  });
});

const EP_WORKOUT = buildEp01Workout(200);
const smp = (t, ws, { rowing = 1, rate = 19 } = {}) => ({
  elapsedTime: t,
  distance: Math.round(t * 3.2 * 10) / 10,
  workoutState: ws,
  rowingState: rowing,
  strokeRate: rate,
  strokeRateElapsedTime: t,
  pace500: 12000,
  watts: 200,
});

function drive() {
  const d = { tr: createSplitTracker(), st: createCheckState(EP01_CHECKS) };
  d.feed = (sample, now) => {
    d.sample = sample;
    d.tr = trackSample(d.tr, sample, EP_WORKOUT, now);
    d.st = stepStoryChecks(d.st, EP01_CHECKS, {
      sample,
      tracker: d.tr,
    }).state;
    return d;
  };
  d.tick = (now) => {
    d.tr = tickRest(d.tr, now);
    d.st = stepStoryChecks(d.st, EP01_CHECKS, {
      sample: d.sample,
      tracker: d.tr,
    }).state;
    return d;
  };
  d.entry = (id) => d.st.entries[id];
  return d;
}

// Rows one PM5-programmed interval from clock t0 for `secs` seconds, filling
// the check window with `rate` unless band is 'none'.
function pm5Work(d, t0, secs, rate) {
  for (let s = 1; s < secs; s++) {
    d.feed(smp(t0 + s + 0.25, PM5WorkoutState.intervalWorktime, { rate }));
  }
}

const idleReady = (d) => {
  for (let i = 0; i < 4; i++) {
    d.feed(
      smp(0, PM5WorkoutState.waitToBegin, {
        rowing: 0,
        rate: 0,
      })
    );
  }
  return d;
};

describe('storyChecks — Ready, rest, awaitingBase and done transitions (#987)', () => {
  it('Ready (intervalNo 1, idle rowingState 0, workoutState 0) does not seal or invalidate c1, c2 or c3', () => {
    const d = idleReady(drive());
    expect(d.tr.phase).toBe('ready');
    expect(d.tr.intervalNo).toBe(1);
    for (const id of ['c1', 'c2', 'c3']) {
      expect(d.entry(id).sealed, `${id} sealed in Ready`).toBe(false);
      expect(d.entry(id).invalid, `${id} invalid in Ready`).toBe(false);
    }
    expect(d.st.results).toEqual({});
  });

  it('Rest 1 and Rest 2 leave c2 / c3 unsealed, and seal an unsealed earlier check as neutral', () => {
    const d = idleReady(drive());
    // Interval 1 ends early (200 s), before c1's 360 s window: c1 is unsealed
    pm5Work(d, 0, 200, 19);
    d.feed(smp(200.1, PM5WorkoutState.intervalWorktimeToRest));
    expect(d.tr.phase).toBe('rest');
    expect(d.tr.intervalNo).toBe(2);
    expect(d.st.results.c1).toBe('neutral');
    for (let s = 1; s < 60; s++) {
      d.feed(smp(200 + s + 0.1, PM5WorkoutState.intervalRest));
      expect(d.entry('c2').sealed, `c2 sealed in Rest 1 at ${s}`).toBe(false);
      expect(d.entry('c3').sealed, `c3 sealed in Rest 1 at ${s}`).toBe(false);
    }

    // Interval 2 runs its full 720 s at 19 spm: c2 seals 'ok'
    pm5Work(d, 260, 720, 19);
    expect(d.st.results.c2).toBe('ok');
    // Rest 2: interval 2 ends early? It ran full, so c2 stays 'ok'
    d.feed(smp(980.1, PM5WorkoutState.intervalWorktimeToRest));
    expect(d.tr.phase).toBe('rest');
    expect(d.tr.intervalNo).toBe(3);
    for (let s = 1; s < 60; s++) {
      d.feed(smp(980 + s + 0.1, PM5WorkoutState.intervalRest));
      expect(d.entry('c3').sealed, `c3 sealed in Rest 2 at ${s}`).toBe(false);
    }
    expect(d.st.results.c2).toBe('ok');
  });

  it('Rest 2 seals an unsealed interval-2 check as neutral while c3 stays open', () => {
    const d = idleReady(drive());
    pm5Work(d, 0, 720, 22);
    expect(d.st.results.c1).toBe('high');
    d.feed(smp(720.1, PM5WorkoutState.intervalWorktimeToRest));
    for (let s = 1; s < 60; s++) {
      d.feed(smp(720 + s + 0.1, PM5WorkoutState.intervalRest));
    }
    // Interval 2 ends early at 300 s, before c2's window
    pm5Work(d, 780, 300, 19);
    expect(d.entry('c2').sealed).toBe(false);
    d.feed(smp(1080.1, PM5WorkoutState.intervalWorktimeToRest));
    expect(d.tr.phase).toBe('rest');
    expect(d.tr.intervalNo).toBe(3);
    expect(d.st.results.c2).toBe('neutral');
    expect(d.entry('c3').sealed).toBe(false);
    expect(d.st.results.c1).toBe('high');
  });

  it('completed results survive rest, next work, later rest and done', () => {
    const d = idleReady(drive());
    pm5Work(d, 0, 720, 22);
    expect(d.st.results.c1).toBe('high');
    d.feed(smp(720.1, PM5WorkoutState.intervalWorktimeToRest));
    for (let s = 1; s < 60; s++) {
      d.feed(smp(720 + s + 0.1, PM5WorkoutState.intervalRest));
      expect(d.st.results.c1).toBe('high');
    }
    pm5Work(d, 780, 720, 16);
    expect(d.st.results.c1).toBe('high');
    expect(d.st.results.c2).toBe('low');
    d.feed(smp(1500.1, PM5WorkoutState.intervalWorktimeToRest));
    for (let s = 1; s < 60; s++) {
      d.feed(smp(1500 + s + 0.1, PM5WorkoutState.intervalRest));
      expect(d.st.results.c1).toBe('high');
      expect(d.st.results.c2).toBe('low');
    }
    pm5Work(d, 1560, 720, 19);
    expect(d.st.results.c3).toBe('ok');
    d.feed(smp(2280.1, PM5WorkoutState.workoutEnd, { rowing: 0 }));
    expect(d.tr.phase).toBe('done');
    expect(d.st.results).toEqual({ c1: 'high', c2: 'low', c3: 'ok' });
  });

  it('done seals any still-open check on the current or earlier interval as neutral without overwriting sealed checks', () => {
    // Direct done state with intervalNo 3 (equality case)
    const st0 = createCheckState(EP01_CHECKS);
    st0.entries.c1 = {
      ...st0.entries.c1,
      sealed: true,
      result: 'high',
    };
    st0.results.c1 = 'high';
    const out = stepStoryChecks(st0, EP01_CHECKS, {
      sample: smp(1500, PM5WorkoutState.workoutEnd, { rowing: 0 }),
      tracker: {
        phase: 'done',
        intervalNo: 3,
        base: { t: 780, d: 0 },
        source: 'pm5',
      },
    });
    expect(out.state.results).toEqual({
      c1: 'high',
      c2: 'neutral',
      c3: 'neutral',
    });

    // Real PM5 end after interval 3 cut short at 300 s
    const d = idleReady(drive());
    pm5Work(d, 0, 720, 19);
    d.feed(smp(720.1, PM5WorkoutState.intervalWorktimeToRest));
    for (let s = 1; s < 60; s++) {
      d.feed(smp(720 + s + 0.1, PM5WorkoutState.intervalRest));
    }
    pm5Work(d, 780, 720, 20);
    d.feed(smp(1500.1, PM5WorkoutState.intervalWorktimeToRest));
    for (let s = 1; s < 60; s++) {
      d.feed(smp(1500 + s + 0.1, PM5WorkoutState.intervalRest));
    }
    pm5Work(d, 1560, 300, 19);
    expect(d.entry('c3').sealed).toBe(false);
    d.feed(smp(1860.1, PM5WorkoutState.workoutEnd, { rowing: 0 }));
    expect(d.tr.phase).toBe('done');
    expect(d.st.results).toEqual({ c1: 'ok', c2: 'ok', c3: 'neutral' });
  });

  it('awaitingBase work with retained paddling metrics does not sample, seal or reserve until the first fresh work sample', () => {
    const d = idleReady(drive());
    const ws = PM5WorkoutState.workoutRow;
    for (let s = 1; s < 720; s++) d.feed(smp(s + 0.25, ws), s * 1000);
    expect(d.st.results.c1).toBe('ok');
    d.feed(smp(720.3, ws), 721000);
    expect(d.tr.phase).toBe('rest');
    expect(d.tr.intervalNo).toBe(2);
    const restEndsAt = d.tr.restEndsAt;
    // Paddling through a rest that the phone clock lets run long
    let now = 722000;
    for (let s = 2; s <= 366; s++) {
      now += 1000;
      d.feed(smp(720 + s + 0.3, ws, { rate: 17 }), now);
    }
    expect(d.tr.phase).toBe('rest');
    d.tick(Math.max(now + 1000, restEndsAt + 100));
    expect(d.tr.phase).toBe('work');
    expect(d.tr.awaitingBase).toBe(true);
    const staleDS = d.sample.elapsedTime - d.tr.base.t;
    expect(staleDS).toBeGreaterThan(360);
    const c2 = d.entry('c2');
    console.log(
      `[awaitingBase] stale dS ${staleDS}, c2 filled ${c2.slots.filter((v) => v != null).length}, sealed ${c2.sealed}, result ${c2.result}`
    );
    expect(c2.slots.filter((v) => v != null)).toHaveLength(0);
    expect(c2.sealed).toBe(false);
    expect(d.st.results.c2).toBeUndefined();
    expect(
      isCheckReserved(
        EP01_CHECKS,
        d.tr,
        d.sample,
        { played: [], missed: [] },
        false
      )
    ).toBe(false);

    // First fresh work sample anchors interval 2
    d.feed(smp(d.sample.elapsedTime + 1, ws), now + 3000);
    expect(d.tr.awaitingBase).toBe(false);
    expect(d.entry('c2').sealed).toBe(false);
  });
});

describe('storyChecks — warm-up & cool-down isolation (#1000 AC 7)', () => {
  const workoutWithWarmup = {
    type: 'int',
    ints: [
      { role: 'warmup', work: 300, unit: 's', rest: 60, watts: 120, rate: 18 },
      { work: 720, unit: 's', rest: 60, watts: 126, rate: 19 },
      { work: 720, unit: 's', rest: 60, watts: 126, rate: 19 },
      { work: 720, unit: 's', rest: 0, watts: 126, rate: 19 },
      { role: 'cooldown', work: 300, unit: 's', rest: 0, watts: 100, rate: 18 },
    ],
  };

  it('never samples or seals checks during warm-up and samples Check 1 during Work Interval 1 (tracker.intervalNo=2)', () => {
    let st = createCheckState(EP01_CHECKS);
    // Warm-up sample at intervalNo 1
    let stepped = stepStoryChecks(st, EP01_CHECKS, {
      sample: {
        elapsedTime: 365,
        strokeRate: 25,
        strokeRateElapsedTime: 365,
        rowingState: 1,
      },
      tracker: {
        phase: 'work',
        intervalNo: 1,
        base: { t: 0, d: 0 },
        source: 'phone',
      },
      workout: workoutWithWarmup,
    });
    st = stepped.state;
    expect(st.entries.c1.sealed).toBe(false);
    expect(st.entries.c1.slots.filter((v) => v != null)).toHaveLength(0);
    expect(
      isCheckReserved(
        EP01_CHECKS,
        { phase: 'work', intervalNo: 1, base: { t: 0, d: 0 } },
        { elapsedTime: 365 },
        null,
        false,
        workoutWithWarmup
      )
    ).toBe(false);

    // Work Interval 1 (tracker.intervalNo === 2): 20 distinct readings at 19 spm
    const baseT = 360;
    for (let i = 0; i < 20; i += 1) {
      stepped = stepStoryChecks(st, EP01_CHECKS, {
        sample: {
          elapsedTime: baseT + 360 + i,
          strokeRate: 19,
          strokeRateElapsedTime: baseT + 360 + i,
          rowingState: 1,
        },
        tracker: {
          phase: 'work',
          intervalNo: 2,
          base: { t: baseT, d: 1000 },
          source: 'phone',
        },
        workout: workoutWithWarmup,
      });
      st = stepped.state;
    }
    stepped = stepStoryChecks(st, EP01_CHECKS, {
      sample: {
        elapsedTime: baseT + 380,
        strokeRate: 19,
        strokeRateElapsedTime: baseT + 380,
        rowingState: 1,
      },
      tracker: {
        phase: 'work',
        intervalNo: 2,
        base: { t: baseT, d: 1000 },
        source: 'phone',
      },
      workout: workoutWithWarmup,
    });
    expect(stepped.state.results.c1).toBe('ok');
    expect(stepped.checks.reply1).toBe('ok');
  });
});

describe('storyChecks — cool-down seals an unsealed Interval 3 check (#1000 AC 7)', () => {
  const workoutWithWarmupCooldown = {
    type: 'int',
    ints: [
      { role: 'warmup', work: 300, unit: 's', rest: 60, watts: 120, rate: 18 },
      { work: 720, unit: 's', rest: 60, watts: 126, rate: 19 },
      { work: 720, unit: 's', rest: 60, watts: 126, rate: 19 },
      { work: 720, unit: 's', rest: 0, watts: 126, rate: 19 },
      { role: 'cooldown', work: 300, unit: 's', rest: 0, watts: 100, rate: 18 },
    ],
  };

  it('entering the cool-down (tracker.intervalNo=5) seals an unsealed Check 3 as neutral (B15)', () => {
    let st = createCheckState(EP01_CHECKS);
    // Work Interval 3 is tracker interval 4 with a warm-up. Only 5 samples,
    // so Check 3 cannot seal on its own 20-slot window.
    const baseT = 2200;
    for (let i = 0; i < 5; i += 1) {
      st = stepStoryChecks(st, EP01_CHECKS, {
        sample: {
          elapsedTime: baseT + 361 + i,
          strokeRate: 19,
          strokeRateElapsedTime: baseT + 361 + i,
          rowingState: 1,
        },
        tracker: {
          phase: 'work',
          intervalNo: 4,
          base: { t: baseT, d: 6000 },
          source: 'phone',
        },
        workout: workoutWithWarmupCooldown,
      }).state;
    }
    expect(st.entries.c3.sealed).toBe(false);

    const cd = stepStoryChecks(st, EP01_CHECKS, {
      sample: {
        elapsedTime: 2500,
        strokeRate: 18,
        strokeRateElapsedTime: 2500,
        rowingState: 1,
      },
      tracker: {
        phase: 'work',
        intervalNo: 5,
        base: { t: 2500, d: 6500 },
        source: 'phone',
      },
      workout: workoutWithWarmupCooldown,
    });
    expect(cd.state.entries.c3.sealed).toBe(true);
    expect(cd.state.results.c3).toBe('neutral');
  });
});
