import { describe, expect, it } from 'vitest';
import {
  CHATTINESS,
  GO_DEBOUNCE_MS,
  HIT_TOLERANCE_W,
  VOICE_SPACING_MS,
  createCueState,
  detectCues,
} from '../cueTriggers.js';
import {
  bandForInterval,
  createWorkout,
} from '../../live-erg/intervalModel.js';
import { createSplitTracker, trackSample } from '../../live-erg/pm5Splits.js';
import { wattsToPace500 } from '../pace.js';

const WORK = 5; // intervalWorkDistance
const REST = 3; // intervalRest
const END = 10;

// One PM5 sample at wall-clock `t` ms. `m` metres and `e` elapsed seconds are
// the PM5's own segment clock.
function s(t, e, m, ws, extra = {}) {
  return {
    t,
    elapsedTime: e,
    distance: m,
    workoutState: ws,
    rowingState: 1,
    strokeRate: 24,
    pace500: Math.round(wattsToPace500(210) * 100),
    watts: 210,
    ...extra,
  };
}

function drive(workout, steps, chatter = 'standard') {
  let tracker = createSplitTracker();
  let state = createCueState();
  const out = [];
  for (const { t, ...sample } of steps) {
    tracker = trackSample(tracker, sample, workout);
    const r = detectCues(state, {
      sample,
      tracker,
      workout,
      nowMs: t,
      chatter,
    });
    state = r.state;
    out.push(...r.intents.map((i) => ({ t, ...i })));
  }
  return out;
}

const iv = (watts, rest, extra = {}) => ({
  work: 1000,
  unit: 'm',
  rest,
  watts,
  rate: 24,
  ...extra,
});
const twoByK = createWorkout({
  type: 'int',
  ints: [iv(210, 120), iv(210, 0)],
});

// 1000 m at `watts`, ending in rest, from wall time t0.
function interval(t0, watts, endState = REST) {
  const secs = (1000 / 500) * wattsToPace500(watts);
  const pace = Math.round(wattsToPace500(watts) * 100);
  return [
    s(t0, 0, 0, WORK, { watts, pace500: pace }),
    s(t0 + 1000, secs / 2, 500, WORK, { watts, pace500: pace }),
    s(t0 + 2000, secs, 1000, endState, { watts, pace500: pace }),
  ];
}

const named = (list, event) => list.filter((i) => i.event === event);

describe('cueTriggers: go (E1)', () => {
  it('says start on the first work edge and nothing while ready', () => {
    const out = drive(twoByK, [
      s(0, 0, 0, 0),
      s(500, 0, 0, 0),
      s(1000, 0, 0, WORK),
    ]);
    expect(out.map((i) => [i.event, i.line, i.t])).toEqual([
      ['go', 'start', 1000],
    ]);
    expect(out[0]).toMatchObject({
      priority: 0,
      firstEdge: true,
      voiced: true,
    });
  });

  it('names the interval after rest and calls the last one', () => {
    const three = createWorkout({
      type: 'int',
      ints: [iv(210, 60), iv(210, 60), iv(210, 0)],
    });
    const out = drive(three, [
      ...interval(0, 210),
      ...interval(70000, 210),
      ...interval(140000, 210).slice(0, 1),
    ]).filter((i) => i.event === 'go');
    expect(out).toHaveLength(3);
    expect(out[1]).toMatchObject({ line: 'go', firstEdge: false });
    expect(out[1].lead).toEqual({ kind: 'of_n', n: 2, of: 3 });
    expect(out[2]).toMatchObject({ line: 'last' });
    expect(out[2].lead).toEqual({ kind: 'of_n', n: 3, of: 3 });
  });

  it('ignores a flicker back into work inside the debounce', () => {
    const out = drive(
      createWorkout({ type: 'time', total: 1800, split: 180 }),
      [
        s(0, 0, 0, WORK),
        s(500, 1, 3, REST),
        s(1000, 1.5, 4, WORK),
        s(GO_DEBOUNCE_MS + 2000, 9, 40, REST),
        s(GO_DEBOUNCE_MS + 2500, 9.5, 41, WORK),
      ]
    ).filter((i) => i.event === 'go');
    expect(out.map((i) => i.t)).toEqual([0, GO_DEBOUNCE_MS + 2500]);
    expect(out[1].line).toBe('go');
  });
});

describe('cueTriggers: target announce (E2)', () => {
  // Each interval reaches 8 s of work so the announce has its chance.
  const reached = (t0, watts) => [
    s(t0, 0, 0, WORK),
    s(t0 + 9000, 40, 200, WORK),
    s(t0 + 10000, 2 * wattsToPace500(watts), 1000, REST),
  ];

  it('says the target once, then again only when it changes', () => {
    const three = createWorkout({
      type: 'int',
      ints: [iv(210, 60), iv(210, 60), iv(230, 0)],
    });
    const out = named(
      drive(three, [
        ...reached(0, 210),
        ...reached(70000, 210),
        ...reached(140000, 230),
      ]),
      'target'
    );
    expect(out.map((i) => [i.t, i.lead])).toEqual([
      [9000, { kind: 'target_w', value: bandForInterval(three, 1).target }],
      [149000, { kind: 'target_w', value: bandForInterval(three, 3).target }],
    ]);
    expect(bandForInterval(three, 3).target).not.toBe(
      bandForInterval(three, 1).target
    );
  });

  it('holds the target and the half through a Just Row pause, then says them', () => {
    const hold = drive(twoByK, [
      s(0, 0, 0, WORK),
      s(3000, 10, 30, WORK, { rowingState: 0 }),
      s(9000, 10, 30, WORK, { rowingState: 0 }),
      s(12000, 12, 40, WORK),
    ]);
    expect(named(hold, 'target').map((i) => [i.t, i.voiced])).toEqual([
      [12000, true],
    ]);
    const timed = createWorkout({
      type: 'time',
      total: 600,
      split: 600,
      zone: null,
      cp: 200,
    });
    const out = drive(timed, [
      s(0, 0, 0, WORK),
      s(1000, 300, 1000, WORK, { rowingState: 0 }),
      s(2000, 310, 1030, WORK),
      s(3000, 541, 1800, WORK, { rowingState: 0 }),
      s(4000, 545, 1810, WORK),
    ]);
    expect(named(out, 'half').map((i) => i.t)).toEqual([2000]);
    expect(named(out, 'lastmin').map((i) => i.t)).toEqual([4000]);
  });
});

describe('cueTriggers: rest and the verdict (E5, E10)', () => {
  it('opens rest with the rest length and a hit tone when the split is in the band', () => {
    const out = named(drive(twoByK, interval(0, 210)), 'rest');
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      priority: 0,
      line: 'rest',
      tone: 'hit',
      restS: 120,
      voiced: true,
    });
    expect(out[0].lead).toEqual({ kind: 'rest_t', value: 120 });
  });

  it('uses the miss tone when the split is outside the band', () => {
    const out = named(drive(twoByK, interval(0, 180)), 'rest');
    expect(out[0].tone).toBe('miss');
  });

  it('judges hit within +/-5 W of the target, plus the 2 W latch', () => {
    expect(HIT_TOLERANCE_W).toBe(5);
    const tone = (w) => named(drive(twoByK, interval(0, w)), 'rest')[0].tone;
    // 1000 m at 216 W averages 217 W by the split row (pace rounding).
    expect(tone(214)).toBe('hit');
    expect(tone(204)).toBe('hit');
    expect(tone(225)).toBe('miss');
    expect(tone(195)).toBe('miss');
  });

  it('opens rest on PM5 rest states 8 and 9 too, not on a Just Row pause', () => {
    for (const ws of [8, 9]) {
      const out = named(drive(twoByK, interval(0, 210, ws)), 'rest');
      expect(out.map((i) => [i.t, i.voiced])).toEqual([[2000, true]]);
    }
    const paused = drive(twoByK, [
      s(0, 0, 0, WORK),
      s(1000, 100, 500, WORK, { rowingState: 0 }),
      s(2000, 101, 500, WORK, { rowingState: 0 }),
    ]);
    expect(named(paused, 'rest')).toHaveLength(0);
  });

  it('opens rest once per switch into rest, not on every rest sample', () => {
    const three = createWorkout({
      type: 'int',
      ints: [iv(210, 60), iv(210, 60), iv(210, 0)],
    });
    const resting = (t0) =>
      [1, 2, 3, 4, 5].map((k) => s(t0 + k * 1000, k, 0, REST));
    const out = drive(three, [
      ...interval(0, 210),
      ...resting(2000),
      ...interval(70000, 210),
      ...resting(72000),
    ]);
    expect(named(out, 'rest').map((i) => i.t)).toEqual([2000, 72000]);
  });

  it('keeps a short rest to its tone', () => {
    const short = createWorkout({
      type: 'int',
      ints: [iv(210, 5), iv(210, 0)],
    });
    const out = named(drive(short, interval(0, 210)), 'rest');
    expect(out[0].voiced).toBe(false);
  });

  it('says nothing about the last interval closing: finish owns it', () => {
    const one = createWorkout({ type: 'int', ints: [iv(210, 0)] });
    const out = drive(one, interval(0, 210, END));
    expect(named(out, 'rest')).toHaveLength(0);
    expect(named(out, 'hit').concat(named(out, 'miss'))).toHaveLength(0);
  });
});

describe('cueTriggers: hit and miss while working (E5)', () => {
  const dist = createWorkout({
    type: 'dist',
    total: 5000,
    split: 1000,
    zone: 'UT2',
    cp: 200,
  });
  function splits(watts, n) {
    const pace = Math.round(wattsToPace500(watts) * 100);
    const secs = 2 * wattsToPace500(watts);
    // A sample past 8 s lets the target announce go first, as it does live.
    const steps = [
      s(0, 0, 0, WORK, { pace500: pace, watts }),
      s(9000, 20, 90, WORK, { pace500: pace, watts }),
    ];
    for (let k = 1; k <= n; k++) {
      steps.push(
        s(k * 30000, secs * k, 1000 * k, WORK, { pace500: pace, watts })
      );
    }
    return steps;
  }

  it('voices one hit in three, starting with the first', () => {
    const { target } = bandForInterval(dist, 1);
    // Twelve splits planned, so no last-split or half call lands on the fourth.
    const eight = createWorkout({ ...dist, total: 12000 });
    const out = drive(eight, splits(target, 4));
    const hits = named(out, 'hit');
    expect(hits.map((i) => i.voiced)).toEqual([true, false, false, true]);
    expect(hits[0]).toMatchObject({ priority: 3, tone: 'hit', line: 'hit' });
    expect(
      named(drive(eight, splits(target, 4), 'quiet'), 'hit').some(
        (i) => i.voiced
      )
    ).toBe(false);
  });

  it('judges a zone piece split against the full zone band, as the badge does', () => {
    // UT2 at CP 200 is 110 to 140 W, midpoint 125 W. 136 W is inside the
    // band but more than 5 W (plus the 2 W latch) off the midpoint.
    expect(bandForInterval(dist, 1)).toMatchObject({ lo: 110, hi: 140 });
    const twelve = createWorkout({ ...dist, total: 12000 });
    const verdicts = (w) =>
      drive(twelve, splits(w, 2))
        .filter((i) => i.event === 'hit' || i.event === 'miss')
        .map((i) => i.event);
    expect(verdicts(136)).toEqual(['hit', 'hit']);
    expect(verdicts(112)).toEqual(['hit', 'hit']);
    expect(verdicts(145)).toEqual(['miss', 'miss']);
  });

  it('gives no verdict for a split row under 20 s', () => {
    // The first 1000 m row lasts 19 s on the PM5 clock, the second 21 s.
    const twelve = createWorkout({ ...dist, total: 12000 });
    const out = drive(twelve, [
      s(0, 0, 0, WORK),
      s(9000, 5, 90, WORK),
      s(30000, 19, 1000, WORK),
      s(60000, 40, 2000, WORK),
      s(90000, 60, 3000, WORK),
    ]).filter((i) => i.event === 'hit' || i.event === 'miss');
    // The third row is exactly 20.0 s, so it counts.
    expect(out.map((i) => i.t)).toEqual([60000, 90000]);
  });

  it('voices misses, then tone only after two in a row, until a hit', () => {
    // Twelve 1000 m splits planned and each closes 30 s apart on the wall
    // clock, so no half, last-split, spacing or budget rule touches these.
    const twelve = createWorkout({ ...dist, total: 12000 });
    const { target } = bandForInterval(twelve, 1);
    const watts = [target + 30, target + 30, target + 30, target, target + 30];
    const steps = [s(0, 0, 0, WORK), s(9000, 20, 90, WORK)];
    let secs = 0;
    watts.forEach((w, i) => {
      const k = i + 1;
      secs += 2 * wattsToPace500(w);
      steps.push(
        s(k * 30000, secs, 1000 * k, WORK, {
          pace500: Math.round(wattsToPace500(w) * 100),
          watts: w,
        })
      );
    });
    const out = drive(twelve, steps).filter(
      (i) => i.event === 'miss' || i.event === 'hit'
    );
    expect(out.map((i) => [i.event, i.t, i.voiced])).toEqual([
      ['miss', 30000, true],
      ['miss', 60000, true],
      ['miss', 90000, false],
      ['hit', 120000, true],
      ['miss', 150000, true],
    ]);
    expect(out[0]).toMatchObject({ dir: 'over', tone: 'miss' });
  });

  it('announces a split number when there is no band', () => {
    const noBand = createWorkout({
      type: 'dist',
      total: 5000,
      split: 1000,
      zone: null,
      cp: 200,
    });
    const out = named(drive(noBand, splits(150, 2)), 'split');
    expect(out).toHaveLength(2);
    expect(out[0].lead).toEqual({ kind: 'split_n', value: 2 });
    expect(out[0].tone).toBe('split_change');
  });

  it('keeps 500 m splits to a tone unless chatty', () => {
    const noBand = createWorkout({
      type: 'dist',
      total: 5000,
      split: 500,
      zone: null,
      cp: 200,
    });
    const steps = [s(0, 0, 0, WORK)];
    for (let k = 1; k <= 2; k++)
      steps.push(s(k * 30000, 110 * k, 500 * k, WORK));
    expect(named(drive(noBand, steps), 'split').map((i) => i.voiced)).toEqual([
      false,
      false,
    ]);
    expect(
      named(drive(noBand, steps, 'chatty'), 'split').map((i) => i.voiced)
    ).toEqual([true, true]);
  });

  it('calls the last split of a fixed piece, once', () => {
    const noBand = createWorkout({
      type: 'dist',
      total: 3000,
      split: 1000,
      zone: null,
      cp: 200,
    });
    const out = named(drive(noBand, splits(150, 2)), 'last');
    expect(out).toHaveLength(1);
    expect(out[0].priority).toBe(1);
    // Technical has no clip for it, so it falls back to this tone (item 4).
    expect(out[0].toneIfSilent).toBe('split_change');
  });
});

describe('cueTriggers: zone (E4)', () => {
  // Interval 1 target 210 W, so the band is 205 to 215 W.
  const steps = (watts, from, to, step = 1000) => {
    const out = [];
    for (let t = from; t <= to; t += step) {
      out.push(s(t, t / 1000, t / 100, WORK, { watts }));
    }
    return out;
  };
  const longInt = createWorkout({
    type: 'int',
    ints: [iv(210, 60, { work: 3000 }), iv(210, 0, { work: 3000 })],
  });

  it('stays quiet through the first 10 s of the segment', () => {
    const out = drive(longInt, steps(180, 0, 9000));
    expect(out.filter((i) => i.event.startsWith('zone'))).toHaveLength(0);
  });

  it('flags a leave low after 6 s, then waits out the 30 s cooldown', () => {
    const out = drive(longInt, steps(190, 0, 60000)).filter(
      (i) => i.event === 'zone_low'
    );
    expect(out.map((i) => i.t)).toEqual([16000, 46000]);
    expect(out[0]).toMatchObject({
      priority: 3,
      tone: 'zone_leave_low',
      dir: 'under',
    });
    expect(out[0].lead).toEqual({ kind: 'delta', value: 15 });
  });

  it('flags a leave high', () => {
    const out = drive(longInt, steps(230, 0, 20000)).filter(
      (i) => i.event === 'zone_high'
    );
    expect(out).toHaveLength(1);
    expect(out[0].tone).toBe('zone_leave_high');
  });

  it('welcomes you back into the band after 5 s, once per leave', () => {
    const out = drive(longInt, [
      ...steps(190, 0, 12000),
      ...steps(210, 13000, 40000),
    ]).filter((i) => i.event === 'zone_enter');
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      line: 'in_band',
      tone: 'zone_enter',
      priority: 2,
    });
  });

  it('speaks at most two leaves per split, then tone only', () => {
    const alt = [];
    // Over, in, under, in, over: leave cues 30 s apart, three in one interval.
    alt.push(...steps(230, 0, 20000));
    alt.push(...steps(210, 21000, 26000));
    alt.push(...steps(190, 27000, 60000));
    alt.push(...steps(210, 61000, 66000));
    alt.push(...steps(230, 67000, 100000));
    const leaves = drive(longInt, alt, 'chatty').filter((i) =>
      /zone_(high|low)/.test(i.event)
    );
    expect(leaves.length).toBeGreaterThanOrEqual(3);
    expect(leaves.map((i) => i.voiced).slice(0, 3)).toEqual([
      true,
      true,
      false,
    ]);
  });

  it('freezes while the PM5 reports a rowing pause', () => {
    const paused = steps(190, 0, 40000).map((x) => ({ ...x, rowingState: 0 }));
    expect(
      drive(longInt, paused).filter((i) => i.event.startsWith('zone'))
    ).toHaveLength(0);
  });

  it('waits 5 s back in the band before the welcome', () => {
    // Below the band, then 4 s back in it, then below again: no welcome.
    const out = drive(longInt, [
      ...steps(190, 0, 12000),
      ...steps(210, 13000, 16000),
      ...steps(190, 17000, 21000),
    ]);
    expect(named(out, 'zone_enter')).toHaveLength(0);
  });

  it('leaves 20 s between two welcomes', () => {
    const out = drive(longInt, [
      ...steps(190, 0, 12000),
      ...steps(210, 13000, 20000),
      ...steps(190, 21000, 23000),
      ...steps(210, 24000, 50000),
    ]);
    expect(named(out, 'zone_enter').map((i) => i.t)).toEqual([18000, 38000]);
  });
});

describe('cueTriggers: half, last 500 m, last minute (E6 to E8)', () => {
  const long = createWorkout({
    type: 'int',
    ints: [iv(210, 60, { work: 4000 }), iv(210, 0, { work: 4000 })],
  });
  const run = (workout, pairs) =>
    drive(workout, [
      s(0, 0, 0, WORK),
      ...pairs.map(([t, e, m]) => s(t, e, m, WORK)),
    ]);

  it('fires each once as the segment passes its marks', () => {
    const out = run(long, [
      [10000, 100, 1000],
      [20000, 480, 2000],
      [21000, 490, 2050],
      [30000, 880, 3500],
      [31000, 890, 3600],
    ]);
    expect(named(out, 'half')).toHaveLength(1);
    expect(named(out, 'last500')).toHaveLength(1);
    expect(named(out, 'last500')[0].priority).toBe(1);
  });

  it('skips the half on a short segment', () => {
    // 1800 m is under HALF_MIN_M, and 950 m leaves 850 m, clear of the near-end
    // rule, so only the length rule keeps the half quiet here.
    const short = createWorkout({
      type: 'int',
      ints: [iv(210, 0, { work: 1800 })],
    });
    expect(named(run(short, [[10000, 260, 950]]), 'half')).toHaveLength(0);
    // The same mark on a 2000 m segment does fire, so the sample reaches the rule.
    const twoK = createWorkout({
      type: 'int',
      ints: [iv(210, 0, { work: 2000 })],
    });
    expect(named(run(twoK, [[10000, 290, 1050]]), 'half')).toHaveLength(1);
  });

  it('fires the last minute for a timed piece', () => {
    const timed = createWorkout({
      type: 'time',
      total: 600,
      split: 600,
      zone: null,
      cp: 200,
    });
    const out = drive(timed, [
      s(0, 0, 0, WORK),
      s(1000, 300, 1000, WORK),
      s(2000, 541, 1800, WORK),
      s(3000, 560, 1900, WORK),
    ]);
    expect(named(out, 'half')).toHaveLength(1);
    expect(named(out, 'lastmin')).toHaveLength(1);
  });

  it('goes quiet when the rowed piece runs past the plan', () => {
    const out = run(long, [
      [10000, 960, 4100],
      [11000, 970, 4200],
      [12000, 980, 3500],
    ]);
    expect(named(out, 'last500')).toHaveLength(0);
  });
});

describe('cueTriggers: rate (E11)', () => {
  const steps = (spm) => {
    const out = [];
    for (let t = 0; t <= 100000; t += 1000) {
      out.push(s(t, t / 1000, t / 100, WORK, { strokeRate: spm }));
    }
    return out;
  };
  const long = createWorkout({
    type: 'int',
    ints: [iv(210, 60, { work: 5000 })],
  });

  it('speaks after 15 s of 3 spm off, at most 60 s apart', () => {
    const out = named(drive(long, steps(30)), 'rate');
    expect(out.map((i) => i.t)).toEqual([25000, 85000]);
    expect(out[0].lead).toEqual({ kind: 'rate_n', value: 30 });
  });

  it('speaks at most 3 rate cues in an interval', () => {
    // Off by 6 spm for 300 s: cues are due at 25, 85, 145 and 205 s (15 s
    // dwell, 60 s apart); the 4th is over the cap of 3.
    const longer = createWorkout({
      type: 'int',
      ints: [iv(210, 60, { work: 9000 })],
    });
    const off = [];
    for (let t = 0; t <= 300000; t += 1000) {
      off.push(s(t, t / 1000, t / 100, WORK, { strokeRate: 30 }));
    }
    expect(named(drive(longer, off), 'rate').map((i) => i.t)).toEqual([
      25000, 85000, 145000,
    ]);
  });

  it('starts the rate cap again in the next interval', () => {
    // 3 rate cues in interval 1 (25, 85 and 145 s), then rest, then off
    // rate again in interval 2.
    const two = createWorkout({
      type: 'int',
      ints: [iv(210, 60, { work: 2000 }), iv(210, 0, { work: 2000 })],
    });
    const samples = [];
    for (let t = 0; t < 200000; t += 1000) {
      samples.push(s(t, t / 1000, t / 100, WORK, { strokeRate: 30 }));
    }
    samples.push(s(200000, 200, 2000, REST, { strokeRate: 30 }));
    for (let t = 0; t <= 60000; t += 1000) {
      samples.push(s(261000 + t, t / 1000, t / 100, WORK, { strokeRate: 30 }));
    }
    const out = named(drive(two, samples), 'rate');
    expect(out.filter((i) => i.t < 200000).map((i) => i.t)).toEqual([
      25000, 85000, 145000,
    ]);
    const second = out.filter((i) => i.t > 261000);
    expect(second).toHaveLength(1);
    expect(second[0].voiced).toBe(true);
  });

  it('stays quiet in range, and when quiet chattiness is set', () => {
    expect(named(drive(long, steps(25)), 'rate')).toHaveLength(0);
    expect(named(drive(long, steps(30), 'quiet'), 'rate')).toHaveLength(0);
  });
});

describe('cueTriggers: limits', () => {
  it('does not voice two P2/P3 cues inside the spacing, and never gates P0', () => {
    // Chatty voices every hit, and these 1000 m splits close 3 s apart on the
    // wall clock, so only the spacing rule keeps hits from talking over each other.
    const dist = createWorkout({
      type: 'dist',
      total: 12000,
      split: 1000,
      zone: 'UT2',
      cp: 200,
    });
    const { target } = bandForInterval(dist, 1);
    const pace = Math.round(wattsToPace500(target) * 100);
    const secs = 2 * wattsToPace500(target);
    const steps = [s(0, 0, 0, WORK, { pace500: pace, watts: target })];
    for (let k = 1; k <= 6; k++) {
      steps.push(
        s(9000 + k * 3000, secs * k, 1000 * k, WORK, {
          pace500: pace,
          watts: target,
        })
      );
    }
    const out = drive(dist, steps, 'chatty');
    const hits = named(out, 'hit');
    expect(hits).toHaveLength(6);
    const voiced = out.filter((i) => i.voiced && i.priority >= 2);
    // 12 s target, then the next hit at least 7 s on: 21 s.
    expect(voiced.map((i) => [i.event, i.t])).toEqual([
      ['target', 12000],
      ['hit', 21000],
    ]);
    for (let i = 1; i < voiced.length; i++) {
      expect(voiced[i].t - voiced[i - 1].t).toBeGreaterThanOrEqual(
        VOICE_SPACING_MS
      );
    }
    // Some hits fell inside the spacing and went to tone only.
    expect(hits.some((i) => !i.voiced)).toBe(true);

    // P0: rest opens 2 s after the voiced target announce and still speaks.
    const rest = drive(twoByK, [
      s(0, 0, 0, WORK),
      s(9000, 100, 400, WORK),
      s(11000, 2 * wattsToPace500(210), 1000, REST),
    ]);
    const announce = named(rest, 'target');
    expect(announce).toHaveLength(1);
    expect(announce[0]).toMatchObject({ t: 9000, voiced: true });
    expect(named(rest, 'rest')).toEqual([
      expect.objectContaining({ t: 11000, priority: 0, voiced: true }),
    ]);
  });

  it('counts P0 cues in the budget, but never holds back a P0', () => {
    // Four 1000 m intervals with 10 s rests: seven voiced P0 cues (go, rest)
    // by 45 s, the 7th past the budget and still voiced. The fourth target
    // changes, and its announce at 54 s (the 8th cue) is 9 s clear of the
    // last cue, so only the budget (6 a minute) keeps it quiet.
    const four = createWorkout({
      type: 'int',
      ints: [iv(210, 10), iv(210, 10), iv(210, 10), iv(230, 0)],
    });
    expect(CHATTINESS.standard.budget).toBe(6);
    const out = drive(four, [
      ...interval(0, 210),
      ...interval(15000, 210),
      ...interval(30000, 210),
      s(45000, 0, 0, WORK, { watts: 230 }),
      s(54000, 40, 200, WORK, { watts: 230 }),
    ]);
    const p0 = out.filter((i) => i.priority === 0);
    expect(p0.map((i) => [i.event, i.t, i.voiced])).toEqual([
      ['go', 0, true],
      ['rest', 2000, true],
      ['go', 15000, true],
      ['rest', 17000, true],
      ['go', 30000, true],
      ['rest', 32000, true],
      ['go', 45000, true],
    ]);
    expect(named(out, 'target').map((i) => [i.t, i.voiced])).toEqual([
      [54000, false],
    ]);
  });

  it('speaks the 6th voiced cue in 60 s and holds the 7th, counts a P1 in it, and never holds back a P1', () => {
    // Interval 1 is 2000 m, so its last 500 m (P1) speaks at 1 s. With go,
    // rest, go, rest and go that is six voiced cues by 30 s, one of them a P1.
    // Interval 3's target changes; its announce at 38 s is 8 s clear of the
    // last cue, so only the budget holds it, as the 7th. Interval 3's own
    // last 500 m at 39 s is a P1 and speaks with the budget spent.
    const three = createWorkout({
      type: 'int',
      ints: [
        iv(210, 10, { work: 2000 }),
        iv(210, 10),
        iv(230, 0, { work: 2000 }),
      ],
    });
    const p = (w) => ({
      watts: w,
      pace500: Math.round(wattsToPace500(w) * 100),
    });
    const head = [
      s(0, 0, 0, WORK, p(210)),
      s(1000, 240, 1600, WORK, p(210)),
      s(2000, 4 * wattsToPace500(210), 2000, REST, p(210)),
      ...interval(15000, 210),
      s(30000, 0, 0, WORK, p(230)),
    ];
    const show = (list) =>
      list
        .filter((i) => i.voiced !== undefined)
        .map((i) => [i.event, i.t, i.priority, i.voiced]);
    const spent = drive(three, [
      ...head,
      s(38000, 40, 200, WORK, p(230)),
      s(39000, 300, 1500, WORK, p(230)),
    ]);
    expect(show(spent)).toEqual([
      ['go', 0, 0, true],
      ['last500', 1000, 1, true],
      ['rest', 2000, 0, true],
      ['go', 15000, 0, true],
      ['rest', 17000, 0, true],
      ['go', 30000, 0, true],
      ['target', 38000, 2, false],
      ['last500', 39000, 1, true],
    ]);
    // Rolling: by 61 s the go at 0 s has left the window, so the same target
    // speaks; the last 500 m 1 s after it is a P1, clear of the spacing too.
    const rolled = drive(three, [
      ...head,
      s(61000, 40, 200, WORK, p(230)),
      s(62000, 300, 1500, WORK, p(230)),
    ]);
    expect(show(rolled).slice(-2)).toEqual([
      ['target', 61000, 2, true],
      ['last500', 62000, 1, true],
    ]);
    // The 6th still speaks: without the P1 at 1 s (interval 1 is at 400 m,
    // short of its last 500 m), five cues are voiced by 30 s, so the same
    // target at 38 s is the 6th in the minute and is voiced.
    const sixth = drive(three, [
      s(0, 0, 0, WORK, p(210)),
      s(1000, 60, 400, WORK, p(210)),
      ...head.slice(2),
      s(38000, 40, 200, WORK, p(230)),
    ]);
    expect(show(sixth)).toEqual([
      ['go', 0, 0, true],
      ['rest', 2000, 0, true],
      ['go', 15000, 0, true],
      ['rest', 17000, 0, true],
      ['go', 30000, 0, true],
      ['target', 38000, 2, true],
    ]);
  });

  it('gives the same intents for the same samples', () => {
    const steps = [...interval(0, 210), ...interval(130000, 190)];
    expect(drive(twoByK, steps)).toEqual(drive(twoByK, steps));
  });

  it('has the standard level as the default', () => {
    expect(CHATTINESS.standard).toMatchObject({
      hitEvery: 3,
      splits500: false,
      budget: 6,
    });
  });
});

describe('cueTriggers — warm-up & cool-down miss/zone/target suppression (#1000 AC 10)', () => {
  const workoutWithWarmCool = {
    type: 'int',
    ints: [
      { role: 'warmup', work: 300, unit: 's', rest: 60, watts: 150, rate: 18 },
      { work: 720, unit: 's', rest: 0, watts: 180, rate: 20 },
      { role: 'cooldown', work: 300, unit: 's', rest: 0, watts: 150, rate: 18 },
    ],
  };

  it('never emits zone_low, zone_high, zone_enter, miss, hit, or target during warm-up or cool-down, while keeping structural go/rest cues', () => {
    for (const [label, intervalNo] of [
      ['warmup', 1],
      ['cooldown', 3],
    ]) {
      let state = createCueState();
      const events = [];
      // Transition into work + row well below target (80 W vs 150 W) for 30 s
      for (let t = 0; t <= 30; t += 1) {
        const res = detectCues(state, {
          sample: {
            elapsedTime: t,
            distance: t * 3,
            watts: 80,
            pace500: 15000,
            strokeRate: 18,
            rowingState: 1,
          },
          tracker: {
            phase: 'work',
            intervalNo,
            base: { t: 0, d: 0 },
            splits: t === 30 ? [{ n: intervalNo, time: 30, m: 90, w: 80 }] : [],
          },
          workout: workoutWithWarmCool,
          nowMs: t * 1000,
          chatter: 'chatty',
        });
        state = res.state;
        events.push(...res.intents.map((i) => i.event));
      }
      expect(events, label).toContain('go');
      for (const banned of [
        'zone_low',
        'zone_high',
        'zone_enter',
        'miss',
        'hit',
        'target',
      ]) {
        expect(events, `${label}:${banned}`).not.toContain(banned);
      }
      expect(state.missStreak, label).toBe(0);
    }
  });
});

it('does not voice the closing work verdict on entry to cool-down', () => {
  const workout = createWorkout({
    type: 'int',
    ints: [
      { work: 300, unit: 's', rest: 0, watts: 210, role: 'work' },
      { work: 300, unit: 's', rest: 0, watts: 210, role: 'cooldown' },
    ],
  });
  const out = drive(workout, [s(0, 0, 0, 1), s(300000, 300, 1200, 1)]);
  expect(
    out.filter((cue) => cue.t === 300000).map((cue) => cue.event)
  ).not.toContain('hit');
  expect(
    out.filter((cue) => cue.t === 300000).map((cue) => cue.event)
  ).not.toContain('miss');
});
