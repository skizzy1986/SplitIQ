import { describe, expect, it } from 'vitest';
import { classifyZone } from '../../utils/pace.js';
import {
  BAND_W,
  MAX_INTERVALS,
  MAX_REST_S,
  MIN_DIST_M,
  MIN_SPLIT_S,
  PLACEHOLDER_CP_W,
  TERMS,
  addInterval,
  bandForInterval,
  classifyBand,
  createWorkout,
  currentInterval,
  currentSplitFrom,
  formatDeltaW,
  RAMP_BAND_W,
  effortWattsForCp,
  formatDuration,
  rampBandForSegment,
  formatMetres,
  intervalBand,
  intervalsOf,
  midZoneWatts,
  moveInterval,
  pace500ToWatts,
  planCount,
  planLength,
  removeInterval,
  resolvedCp,
  setIntervalUnit,
  shapeSplitTable,
  stepIntervalField,
  term,
  totalsFrom,
  validateWorkout,
  wattsToPace500,
  cooldownDurationOf,
  isWorkSegment,
  segmentMeta,
  segmentRole,
  setCooldown,
  setWarmup,
  warmupDurationOf,
  workoutTitle,
  zoneTimeFromSamples,
} from '../intervalModel.js';

const fourHorsemen = () =>
  createWorkout({
    type: 'int',
    name: 'The Four Horsemen',
    ints: [
      { work: 1000, unit: 'm', rest: 120, watts: 210, rate: 24 },
      { work: 1000, unit: 'm', rest: 120, watts: 200, rate: 22 },
      { work: 1000, unit: 'm', rest: 120, watts: 200, rate: 22 },
      { work: 1000, unit: 'm', rest: 0, watts: 210, rate: 24 },
    ],
  });

describe('terminology', () => {
  it('uses erg words by default and never calls a work block a rep', () => {
    expect(term('interval')).toBe('Interval');
    expect(term('spm')).toBe('spm');
    expect(term('interval', 'plain')).toBe('Interval');
    expect(term('piece', 'plain')).toBe('Workout');
    expect(JSON.stringify(TERMS)).not.toMatch(/paddle/i);
    expect(term('easy')).toBe('Easy row');
  });
});

describe('watts and pace', () => {
  it('uses Concept2 2.80 / (s/m)^3 both ways', () => {
    const pace = wattsToPace500(200);
    expect(pace500ToWatts(pace)).toBeCloseTo(200, 8);
    expect(pace500ToWatts(500 * (2.8 / 200) ** (1 / 3))).toBeCloseTo(200, 8);
  });
});

describe('critical power and zones', () => {
  it('takes mid-zone watts from derivePaceZones, not a local table', () => {
    const mid = midZoneWatts(200, 'UT2');
    expect(mid).toBe(
      Math.round((Math.round(200 * 0.55) + Math.round(200 * 0.7)) / 2)
    );
    expect(classifyZone(mid, 200)).toBe('UT2');
  });

  it('does not invent a CP when none is provided', () => {
    expect(resolvedCp(null)).toEqual({
      cp: PLACEHOLDER_CP_W,
      placeholder: true,
    });
    expect(resolvedCp(240)).toEqual({ cp: 240, placeholder: false });
    expect(midZoneWatts(null)).toBeNull();
  });

  it('feeds timeInZones from samples', () => {
    const mid = midZoneWatts(200, 'UT2');
    const result = zoneTimeFromSamples(
      Array.from({ length: 10 }, () => ({ watts: mid, dt: 1 })),
      200
    );
    const ut2 = result.bands.find((b) => b.zone === 'UT2');
    expect(ut2.seconds).toBe(10);
    expect(result.zonedS).toBe(10);
  });
});

describe('variable intervals', () => {
  it('keeps a set target on each interval and looks up the current one', () => {
    const w = fourHorsemen();
    expect(intervalsOf(w)).toHaveLength(4);
    expect(currentInterval(w, 1).watts).toBe(210);
    expect(currentInterval(w, 1).rate).toBe(24);
    expect(currentInterval(w, 2).watts).toBe(200);
    expect(currentInterval(w, 2).rate).toBe(22);
    expect(currentInterval(w, 9).watts).toBe(210);
  });

  it('adds, removes and reorders without mutating the original', () => {
    const w = fourHorsemen();
    const added = addInterval(w);
    expect(added.ints).toHaveLength(5);
    expect(w.ints).toHaveLength(4);
    expect(added.ints[3].rest).toBe(120);
    expect(added.ints[4].rest).toBe(0);
    expect(added.ints[4].watts).toBe(210);

    const moved = moveInterval(w, 0, 1);
    expect(moved.ints[0].watts).toBe(200);
    expect(moved.ints[1].watts).toBe(210);
    expect(w.ints[0].watts).toBe(210);

    const removed = removeInterval(w, 1);
    expect(removed.ints).toHaveLength(3);
    expect(removed.ints[1].watts).toBe(200);
    expect(
      removeInterval(createWorkout({ type: 'int', ints: [w.ints[0]] }), 0).ints
    ).toHaveLength(1);
  });

  it('caps the list at 50 and switches unit to the v10 defaults', () => {
    let w = createWorkout({
      type: 'int',
      ints: [{ work: 1000, unit: 'm', rest: 0, watts: 200, rate: 22 }],
    });
    for (let i = 0; i < 60; i += 1) w = addInterval(w);
    expect(w.ints).toHaveLength(MAX_INTERVALS);
    const timed = setIntervalUnit(w, 0, 's');
    expect(timed.ints[0]).toMatchObject({ unit: 's', work: 480 });
    const dist = setIntervalUnit(timed, 0, 'm');
    expect(dist.ints[0]).toMatchObject({ unit: 'm', work: 1000 });
  });

  it('clamps stepper fields to the PM5 limits', () => {
    const w = createWorkout({
      type: 'int',
      ints: [{ work: 1000, unit: 'm', rest: 120, watts: 200, rate: 22 }],
    });
    expect(stepIntervalField(w, 0, 'work', -250 * 20).ints[0].work).toBe(
      MIN_DIST_M
    );
    expect(stepIntervalField(w, 0, 'rest', 15 * 100).ints[0].rest).toBe(
      MAX_REST_S
    );
    expect(stepIntervalField(w, 0, 'rate', -1).ints[0].rate).toBe(21);
    const timed = setIntervalUnit(w, 0, 's');
    expect(stepIntervalField(timed, 0, 'work', -30 * 100).ints[0].work).toBe(
      MIN_SPLIT_S
    );
  });
});

describe('validateWorkout', () => {
  it('enforces CSAFE split, distance, count and rest limits', () => {
    expect(
      validateWorkout({ type: 'time', total: 1800, split: 15 })[0]
    ).toMatch(/0:20/);
    expect(
      validateWorkout({ type: 'time', total: 1800, split: 5401 })[0]
    ).toMatch(/1:30:00/);
    expect(
      validateWorkout({ type: 'time', total: 300, split: 600 })[0]
    ).toMatch(/longer than the piece/);
    expect(
      validateWorkout({ type: 'time', total: 1800, split: 20 })[0]
    ).toMatch(/50 at most/);
    expect(
      validateWorkout({ type: 'dist', total: 2000, split: 50 })[0]
    ).toMatch(/100 m/);
    expect(
      validateWorkout({
        type: 'int',
        ints: [{ work: 10, unit: 's', rest: 0, watts: 200, rate: 22 }],
      })[0]
    ).toMatch(/0:20 to 59:59/);
    expect(
      validateWorkout({
        type: 'int',
        ints: [{ work: 50, unit: 'm', rest: 600, watts: 200, rate: 22 }],
      })
    ).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/100 m/),
        expect.stringMatching(/9:55/),
      ])
    );
    expect(validateWorkout(fourHorsemen())).toEqual([]);
  });
});

describe('band classification', () => {
  it('judges against the interval’s set target, with a word and arrow, not colour alone', () => {
    const w = fourHorsemen();
    const band = bandForInterval(w, 1);
    expect(band).toEqual({ lo: 205, hi: 215, target: 210, rate: 24 });
    expect(intervalBand(currentInterval(w, 2)).target).toBe(200);

    const under = classifyBand(191, band);
    expect(under).toMatchObject({
      dir: 'under',
      x: 14,
      arrow: '▼',
      word: 'under',
      label: '▼ 14 W under 210 W',
    });

    const over = classifyBand(229, band);
    expect(over).toMatchObject({
      dir: 'over',
      x: 14,
      arrow: '▲',
      word: 'over',
      label: '▲ 14 W over 210 W',
    });

    const inside = classifyBand(210, band);
    expect(inside).toMatchObject({ dir: 'in', x: 0, word: 'In band' });
    expect(inside.label).toBe('In band · 210 W');

    // Still in band at the ±5 edge plus the 2 W latch.
    expect(classifyBand(203, band).dir).toBe('in');
    expect(classifyBand(217, band).dir).toBe('in');
    expect(classifyBand(202, band).dir).toBe('under');
    expect(BAND_W).toBe(5);
  });
});

describe('titles', () => {
  it('names a mixed-target list as variable intervals', () => {
    expect(workoutTitle(fourHorsemen())).toBe('4 × 1,000 m · 2:00 rest');
    const mixed = createWorkout({
      type: 'int',
      ints: [
        { work: 1000, unit: 'm', rest: 120, watts: 210, rate: 24 },
        { work: 480, unit: 's', rest: 0, watts: 155, rate: 22 },
      ],
    });
    expect(workoutTitle(mixed)).toBe('2 variable intervals');
    const even = createWorkout({
      type: 'int',
      ints: [
        { work: 1000, unit: 'm', rest: 120, watts: 200, rate: 22 },
        { work: 1000, unit: 'm', rest: 0, watts: 200, rate: 22 },
      ],
    });
    expect(workoutTitle(even)).toBe('2 × 1,000 m · 2:00 rest');
    expect(formatMetres(1000)).toBe('1,000');
    expect(formatDuration(125)).toBe('2:05');
  });
});

describe('split table shaping', () => {
  const splits = [
    { n: 1, time: 120, m: 500, pace: 120, w: 200, spm: 22, hr: 150, rest: 60 },
    { n: 2, time: 122, m: 500, pace: 122, w: 190, spm: 21, hr: 155, rest: 60 },
  ];

  it('puts planned distance in the metres column, not the time column', () => {
    const workout = createWorkout({ type: 'dist', total: 2000, split: 500 });
    const table = shapeSplitTable({
      workout,
      splits,
      current: currentSplitFrom({
        splits,
        splitTime: 30,
        metres: 100,
        pace: 150,
        watts: 180,
        spm: 20,
        hr: 140,
      }),
      phase: 'work',
    });
    const plan = table.rows.filter((r) => r.kind === 'plan');
    expect(plan).toHaveLength(1);
    expect(plan[0].cells.Metres).toBe('500');
    expect(plan[0].cells.Time).toBe('·');
    const now = table.rows.find((r) => r.kind === 'now');
    expect(now.cells['#']).toBe('▸3');
  });

  it('puts planned time in the time column for timed intervals', () => {
    const workout = createWorkout({
      type: 'int',
      ints: [
        { work: 480, unit: 's', rest: 120, watts: 155, rate: 22 },
        { work: 480, unit: 's', rest: 0, watts: 155, rate: 22 },
      ],
    });
    const table = shapeSplitTable({ workout, splits: [], phase: 'ready' });
    expect(table.rows[0]).toMatchObject({
      kind: 'plan',
      cells: { Time: '8:00', Metres: '·' },
    });
    expect(planLength(workout, 0).text).toBe('8:00');
    expect(planCount(workout)).toBe(2);
  });

  it('builds a sum row, ΔW from the previous split, and rest on a summary', () => {
    const workout = fourHorsemen();
    const table = shapeSplitTable({
      workout,
      splits,
      phase: 'rest',
      summary: true,
    });
    const sum = table.rows.find((r) => r.kind === 'sum');
    expect(sum.cells['#']).toBe('All');
    expect(sum.cells['ΔW']).toBe('');
    expect(sum.rest).toBe('2:00');
    const second = table.rows.find(
      (r) => r.kind === 'split' && r.cells['#'] === 2
    );
    expect(second.cells['ΔW']).toBe(formatDeltaW(-10));
    expect(table.rows.some((r) => r.kind === 'plan')).toBe(false);
    const tot = totalsFrom(splits);
    expect(tot.m).toBe(1000);
    expect(tot.rest).toBe(120);
  });
});

describe('All row heart rate', () => {
  const unread = [
    { n: 1, time: 120, m: 500, pace: 120, w: 200, spm: 22, hr: null },
    { n: 2, time: 122, m: 500, pace: 122, w: 190, spm: 21, hr: null },
  ];

  it('shows a dash, not 0, when no split carries heart rate', () => {
    const workout = createWorkout({ type: 'dist', total: 1000, split: 500 });
    const table = shapeSplitTable({
      workout,
      splits: unread,
      summary: true,
    });
    const sum = table.rows.find((r) => r.kind === 'sum');
    expect(sum.cells.HR).toBe('—');
    expect(totalsFrom(unread).hr).toBeNull();
  });

  it('averages only the splits that carry a reading', () => {
    const mixed = [
      { n: 1, time: 100, m: 400, pace: 125, w: 180, spm: 22, hr: 150 },
      { n: 2, time: 100, m: 400, pace: 125, w: 180, spm: 22, hr: null },
      { n: 3, time: 300, m: 1200, pace: 125, w: 180, spm: 22, hr: 160 },
    ];
    expect(totalsFrom(mixed).hr).toBeCloseTo(157.5);
  });
});

describe('warm-up and cool-down role-tagged segments (#784 Slice 1)', () => {
  it('defaults missing or unknown roles to work for backward compatibility', () => {
    expect(segmentRole(null)).toBe('work');
    expect(segmentRole({})).toBe('work');
    expect(segmentRole({ role: 'other' })).toBe('work');
    expect(segmentRole({ role: 'warmup' })).toBe('warmup');
    expect(segmentRole({ role: 'cooldown' })).toBe('cooldown');
    expect(isWorkSegment({})).toBe(true);
    expect(isWorkSegment({ role: 'warmup' })).toBe(false);
    expect(isWorkSegment({ role: 'cooldown' })).toBe(false);
  });

  it('prepends, replaces and removes warm-up without disturbing work intervals', () => {
    const w0 = fourHorsemen();
    expect(warmupDurationOf(w0)).toBe(0);

    const w5 = setWarmup(w0, 300);
    expect(warmupDurationOf(w5)).toBe(300);
    expect(w5.ints).toHaveLength(5);
    expect(w5.ints[0]).toMatchObject({ role: 'warmup', work: 300, unit: 's' });
    expect(w5.ints[1].watts).toBe(210);
    expect(validateWorkout(w5)).toEqual([]);

    // Switching 5 min -> 10 min replaces rather than stacking.
    const w10 = setWarmup(w5, 600);
    expect(warmupDurationOf(w10)).toBe(600);
    expect(w10.ints).toHaveLength(5);
    expect(w10.ints[0]).toMatchObject({ role: 'warmup', work: 600, unit: 's' });

    // Setting 0 removes warm-up cleanly.
    const wNone = setWarmup(w10, 0);
    expect(warmupDurationOf(wNone)).toBe(0);
    expect(wNone.ints).toHaveLength(4);
    expect(wNone.ints[0].watts).toBe(210);
  });

  it('appends, replaces and removes cool-down and honours MAX_INTERVALS', () => {
    const w0 = fourHorsemen();
    expect(cooldownDurationOf(w0)).toBe(0);

    const c5 = setCooldown(w0, 300);
    expect(cooldownDurationOf(c5)).toBe(300);
    expect(c5.ints).toHaveLength(5);
    expect(c5.ints[4]).toMatchObject({
      role: 'cooldown',
      work: 300,
      unit: 's',
      rest: 0,
    });

    const c10 = setCooldown(c5, 600);
    expect(cooldownDurationOf(c10)).toBe(600);
    expect(c10.ints).toHaveLength(5);
    expect(c10.ints[4].work).toBe(600);

    const cNone = setCooldown(c10, 0);
    expect(cooldownDurationOf(cNone)).toBe(0);
    expect(cNone.ints).toHaveLength(4);

    // At MAX_INTERVALS (50) work intervals, adding warm-up or cool-down is a no-op.
    const full = createWorkout({
      type: 'int',
      ints: Array.from({ length: MAX_INTERVALS }, () => ({
        work: 500,
        unit: 'm',
        rest: 60,
        watts: 200,
        rate: 22,
      })),
    });
    expect(setWarmup(full, 300).ints).toHaveLength(MAX_INTERVALS);
    expect(setCooldown(full, 300).ints).toHaveLength(MAX_INTERVALS);
  });

  it('keeps add/remove/move anchored to work segments when warm-up and cool-down exist', () => {
    const mixed = createWorkout({
      type: 'int',
      ints: [
        { work: 1000, unit: 'm', rest: 120, watts: 210, rate: 24 },
        { work: 1000, unit: 'm', rest: 0, watts: 185, rate: 22 },
      ],
    });
    let w = setCooldown(setWarmup(mixed, 300), 300);
    // [WU, W1(210), W2(185), CD]
    w = addInterval(w);
    expect(w.ints).toHaveLength(5);
    expect(w.ints[0].role).toBe('warmup');
    expect(w.ints[3].watts).toBe(185);
    expect(segmentRole(w.ints[3])).toBe('work');
    expect(w.ints[4].role).toBe('cooldown');

    // Cannot move warm-up down, cool-down up, or work past warm-up/cool-down.
    expect(moveInterval(w, 0, 1).ints[0].role).toBe('warmup');
    expect(moveInterval(w, 1, -1).ints[0].role).toBe('warmup');
    expect(moveInterval(w, 3, 1).ints[4].role).toBe('cooldown');
    expect(moveInterval(w, 4, -1).ints[4].role).toBe('cooldown');
    // Work intervals still reorder among themselves.
    expect(moveInterval(w, 1, 1).ints[1].watts).toBe(185);

    // Cannot remove the last remaining work interval even with WU + CD present.
    const oneWork = setCooldown(
      setWarmup(
        createWorkout({
          type: 'int',
          ints: [{ work: 1000, unit: 'm', rest: 0, watts: 200, rate: 22 }],
        }),
        300
      ),
      300
    );
    expect(removeInterval(oneWork, 1).ints).toHaveLength(3);
    // Removing warm-up or cool-down is allowed.
    expect(removeInterval(oneWork, 0).ints).toHaveLength(2);
    expect(removeInterval(oneWork, 2).ints).toHaveLength(2);
  });

  it('numbers work intervals cleanly via segmentMeta', () => {
    const w = setCooldown(setWarmup(fourHorsemen(), 300), 300);
    expect(segmentMeta(w.ints, 0)).toEqual({
      role: 'warmup',
      workNo: null,
      workTotal: 4,
    });
    expect(segmentMeta(w.ints, 1)).toEqual({
      role: 'work',
      workNo: 1,
      workTotal: 4,
    });
    expect(segmentMeta(w.ints, 4)).toEqual({
      role: 'work',
      workNo: 4,
      workTotal: 4,
    });
    expect(segmentMeta(w.ints, 5)).toEqual({
      role: 'cooldown',
      workNo: null,
      workTotal: 4,
    });
  });

  it('excludes warmup and cooldown splits from totalsFrom and All row while displaying WU/CD rows', () => {
    const workout = setCooldown(
      setWarmup(
        createWorkout({
          type: 'int',
          ints: [
            { work: 1000, unit: 'm', rest: 120, watts: 200, rate: 24 },
            { work: 1000, unit: 'm', rest: 0, watts: 210, rate: 24 },
          ],
        }),
        300
      ),
      300
    );
    const splits = [
      {
        n: 1,
        role: 'warmup',
        time: 300,
        m: 1100,
        pace: 136.4,
        w: 110,
        spm: 18,
        hr: 120,
        rest: 60,
      },
      {
        n: 2,
        role: 'work',
        time: 240,
        m: 1000,
        pace: 120,
        w: 202.5,
        spm: 24,
        hr: 165,
        rest: 120,
      },
      {
        n: 3,
        role: 'work',
        time: 240,
        m: 1000,
        pace: 120,
        w: 202.5,
        spm: 26,
        hr: 175,
        rest: 0,
      },
      {
        n: 4,
        role: 'cooldown',
        time: 300,
        m: 1050,
        pace: 142.9,
        w: 96,
        spm: 17,
        hr: 115,
        rest: 0,
      },
    ];

    const tot = totalsFrom(splits);
    expect(tot.time).toBe(480);
    expect(tot.m).toBe(2000);
    expect(Math.round(tot.w)).toBe(203);
    expect(tot.spm).toBeCloseTo(25);
    expect(tot.hr).toBeCloseTo(170);
    expect(tot.rest).toBe(120);

    // Active warm-up only: totalsFrom yields 0 time (no All row yet).
    const activeWu = {
      n: 1,
      role: 'warmup',
      time: 90,
      m: 350,
      pace: 128.6,
      w: 132,
      spm: 18,
      hr: 118,
    };
    expect(totalsFrom([], activeWu, 'work').time).toBe(0);
    const liveWuTable = shapeSplitTable({
      workout,
      splits: [],
      current: activeWu,
      phase: 'work',
    });
    expect(liveWuTable.rows.find((r) => r.kind === 'sum')).toBeUndefined();
    expect(liveWuTable.rows[0].cells['#']).toBe('▸WU');
    expect(liveWuTable.rows[1].cells['#']).toBe(1);
    expect(liveWuTable.rows[3].cells['#']).toBe('CD');

    // Summary table shows All (work only) plus WU, 1, 2, CD rows, and custom labels.
    const table = shapeSplitTable({
      workout,
      splits,
      summary: true,
      labels: { wu: 'CAL', cd: 'ENF' },
    });
    expect(table.rows.map((r) => r.cells['#'])).toEqual([
      'All',
      'CAL',
      1,
      2,
      'ENF',
    ]);
    expect(table.rows[0].cells.Time).toBe('8:00');
    expect(table.rows[0].cells.Metres).toBe('2,000');
    // ΔW for Work 1 does not compare against Warm-up.
    const liveDone = shapeSplitTable({ workout, splits, phase: 'done' });
    const splitRows = liveDone.rows.filter((r) => r.kind === 'split');
    expect(splitRows[0].cells['ΔW']).toBe('—');
    expect(splitRows[1].cells['ΔW']).toBe('—');
    expect(splitRows[2].cells['ΔW']).toBe('0');
    expect(splitRows[3].cells['ΔW']).toBe('—');
  });
});

describe('effortWattsForCp & rampBandForSegment (#1000 AC 8, AC 9)', () => {
  it('computes effort watts from CP with clamping to 50%–100% and 63% default', () => {
    expect(effortWattsForCp(200)).toBe(126);
    expect(effortWattsForCp(200, 75)).toBe(150);
    expect(effortWattsForCp(200, 30)).toBe(100);
    expect(effortWattsForCp(200, 120)).toBe(200);
    expect(effortWattsForCp(null, 63)).toBe(126);
  });

  it('ramps warm-up 70% -> 95% and cool-down 85% -> 55% with ±10 W guide band and returns null for work', () => {
    const wu0 = rampBandForSegment({ role: 'warmup' }, 0, 126, 200);
    const wu1 = rampBandForSegment({ role: 'warmup' }, 1, 126, 200);
    expect(wu0).toMatchObject({
      target: 88,
      lo: 78,
      hi: 98,
      isRamp: true,
      phase: 'warmup',
    });
    expect(wu1).toMatchObject({
      target: 120,
      lo: 110,
      hi: 130,
      isRamp: true,
      phase: 'warmup',
    });

    const cd0 = rampBandForSegment({ role: 'cooldown' }, 0, 126, 200);
    const cd1 = rampBandForSegment({ role: 'cooldown' }, 1, 126, 200);
    expect(cd0).toMatchObject({
      target: 107,
      lo: 97,
      hi: 117,
      isRamp: true,
      phase: 'cooldown',
    });
    expect(cd1).toMatchObject({
      target: 70,
      lo: 60,
      hi: 80,
      isRamp: true,
      phase: 'cooldown',
    });

    expect(rampBandForSegment({ role: 'work' }, 0.5, 126, 200)).toBeNull();
  });

  it('pins the ±10 W guide band as literal watts and keeps the 55% cool-down end above the 0.35 × CP floor', () => {
    expect(RAMP_BAND_W).toBe(10);

    // mainW 160 W at CP 200: 0.55 × 160 = 88 W, above the 0.35 × 200 = 70 W
    // floor, so the 55% cool-down end is what the band is built from.
    const cdHigh = rampBandForSegment({ role: 'cooldown' }, 1, 160, 200);
    expect(cdHigh).toMatchObject({
      startW: 136,
      endW: 88,
      target: 88,
      lo: 78,
      hi: 98,
      phase: 'cooldown',
    });
    const cdHighMid = rampBandForSegment({ role: 'cooldown' }, 0.5, 160, 200);
    expect(cdHighMid).toMatchObject({ target: 112, lo: 102, hi: 122 });

    // Warm-up guide band is ±10 W of the ramped target as well.
    const wuMid = rampBandForSegment({ role: 'warmup' }, 0.5, 126, 200);
    expect(wuMid).toMatchObject({ target: 104, lo: 94, hi: 114 });
  });
});
