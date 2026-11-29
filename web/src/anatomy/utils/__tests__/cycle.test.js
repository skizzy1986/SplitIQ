// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cycleInfo, frameAt, frameNear, timeAt, wrapFrame } from '../cycle.js';

// A stroke that starts at the catch. The finish is 40% of the way round the
// cycle; how much of the period the drive takes depends on the rate.
const DRIVE_SHARE = {
  16: 0.3,
  18: 0.32,
  20: 0.35,
  24: 0.4,
  28: 0.44,
  32: 0.47,
};
const stroke = () => ({
  events: {
    catch: 0,
    legs: 0.12,
    body: 0.24,
    finish: 0.4,
    hands: 0.55,
    slide: 0.75,
  },
  rates: [
    ...Object.entries(DRIVE_SHARE).map(([spm, f]) => ({
      spm: Number(spm),
      at: { finish: f },
    })),
    // No timed event: time runs evenly round the cycle.
    { spm: 36, at: {} },
  ],
});
const SIX = [
  { id: 'legs', from: 'catch', to: 'legs' },
  { id: 'body', from: 'legs', to: 'body' },
  { id: 'arms', from: 'body', to: 'finish' },
  { id: 'hands', from: 'finish', to: 'hands' },
  { id: 'rock', from: 'hands', to: 'slide' },
  { id: 'slide', from: 'slide', to: 'catch' },
];
const TWO = [
  { id: 'drive', from: 'catch', to: 'finish' },
  { id: 'recovery', from: 'finish', to: 'catch' },
];
const cyclicGap = (a, b) => Math.min(Math.abs(a - b), 1 - Math.abs(a - b));

describe('cycleInfo', () => {
  it.each([
    [16, 188],
    [18, 167],
    [20, 150],
    [24, 125],
    [28, 107],
    [32, 94],
    [36, 83],
  ])('at %i spm the frames fill the period exactly', (spm, frames) => {
    const info = cycleInfo(stroke(), SIX, spm);
    expect(info.spm).toBe(spm);
    expect(info.period).toBe(60 / spm);
    expect(info.frames).toBe(frames);
    expect(info.last).toBe(frames - 1);
    expect(info.dt).toBe(info.period / frames);
    expect(info.frames * info.dt).toBeCloseTo(info.period, 12);
    expect(Math.abs(info.dt - 0.02)).toBeLessThan(0.0002);
    expect(info.u).toHaveLength(frames);
    expect(info.ph).toHaveLength(frames);
  });

  // The whole shape, so a field cannot be added or dropped unseen. `knots`
  // is beyond the timeline a view needs: frameNear inverts the time mapping
  // through it.
  it('returns exactly these fields', () => {
    const info = cycleInfo(stroke(), TWO, 20);
    expect(Object.keys(info)).toEqual([
      'spm',
      'period',
      'dt',
      'frames',
      'last',
      'u',
      'ph',
      'starts',
      'knots',
    ]);
    expect(info.knots).toEqual([
      [0, 0],
      [0.35, 0.4],
      [1, 1],
    ]);
  });

  it('the cycle position rises from 0 and never reaches 1', () => {
    for (const { spm } of stroke().rates) {
      const { u } = cycleInfo(stroke(), SIX, spm);
      expect(u[0]).toBe(0);
      for (let k = 1; k < u.length; k++) expect(u[k]).toBeGreaterThan(u[k - 1]);
      expect(u[u.length - 1]).toBeLessThan(1);
    }
  });

  it('the drive lasts its share of the period, to within one frame', () => {
    for (const [spm, share] of Object.entries(DRIVE_SHARE)) {
      const info = cycleInfo(stroke(), TWO, Number(spm));
      const drive = info.ph.filter((code) => code === 0).length * info.dt;
      expect(Math.abs(drive - share * info.period)).toBeLessThanOrEqual(
        info.dt
      );
      // The finish is where the data puts it, whatever the rate.
      expect(info.u[info.starts[1]]).toBeGreaterThanOrEqual(0.4);
      expect(info.u[info.starts[1] - 1]).toBeLessThan(0.4);
    }
  });

  it('with no timed event, time is uniform round the cycle', () => {
    const info = cycleInfo(stroke(), TWO, 36);
    info.u.forEach((u, k) => expect(u).toBeCloseTo(k / info.frames, 12));
  });

  it('gives each of six phases its frames, in order, and its start', () => {
    const info = cycleInfo(stroke(), SIX, 20);
    // 150 frames; the finish (u = 0.4) is timed at 0.35 of the period.
    // The start times are frames 0, 15.75, 31.5, 52.5, 76.875 and 109.375.
    expect(info.starts).toEqual([0, 16, 32, 53, 77, 110]);
    expect(Object.is(info.starts[0], 0)).toBe(true);
    info.starts.forEach((k, code) => {
      expect(info.ph[k]).toBe(code);
      if (k > 0) expect(info.ph[k - 1]).toBe(code - 1);
    });
    for (let k = 1; k < info.frames; k++) {
      expect(info.ph[k]).toBeGreaterThanOrEqual(info.ph[k - 1]);
    }
    expect(info.ph[info.last]).toBe(5);
    const events = Object.values(stroke().events);
    info.ph.forEach((code, k) => {
      expect(info.u[k]).toBeGreaterThanOrEqual(events[code] - 1e-9);
      expect(info.u[k]).toBeLessThan(events[code + 1] ?? 1);
    });
  });

  it('one phase alone is the whole cycle', () => {
    const info = cycleInfo(
      stroke(),
      [{ id: 'stroke', from: 'catch', to: 'catch' }],
      20
    );
    expect(info.starts).toEqual([0]);
    expect(new Set(info.ph)).toEqual(new Set([0]));
  });

  it('a phase may wrap the origin', () => {
    const wrapping = {
      events: { a: 0.9, b: 0.3, c: 0.6 },
      rates: [{ spm: 30, at: { b: 0.35, c: 0.6, a: 0.92 } }],
    };
    const phases = [
      { from: 'a', to: 'b' },
      { from: 'b', to: 'c' },
      { from: 'c', to: 'a' },
    ];
    const info = cycleInfo(wrapping, phases, 30);
    expect(info.frames).toBe(100);
    expect(info.starts).toEqual([92, 35, 60]);
    // Phase 0 holds the end of the cycle and its beginning.
    expect(info.ph[0]).toBe(0);
    expect(info.ph[34]).toBe(0);
    expect(info.ph[35]).toBe(1);
    expect(info.ph[59]).toBe(1);
    expect(info.ph[60]).toBe(2);
    expect(info.ph[91]).toBe(2);
    expect(info.ph[92]).toBe(0);
    expect(info.ph[99]).toBe(0);
  });

  it('a cycle may start at the finish', () => {
    const finishFirst = {
      events: { finish: 0, catch: 0.55 },
      rates: [{ spm: 24, at: { catch: 0.62 } }],
    };
    const phases = [
      { id: 'recovery', from: 'finish', to: 'catch' },
      { id: 'drive', from: 'catch', to: 'finish' },
    ];
    const info = cycleInfo(finishFirst, phases, 24);
    expect(info.frames).toBe(125);
    expect(info.starts).toEqual([0, 78]);
    const drive = info.ph.filter((code) => code === 1).length * info.dt;
    expect(Math.abs(drive - 0.38 * info.period)).toBeLessThanOrEqual(info.dt);
  });

  it.each([
    ['phases that are not a list', (s) => [s, { 0: TWO[0] }, 20]],
    ['no phases', (s) => [s, [], 20]],
    ['no stroke', () => [null, TWO, 20]],
    ['a stroke that is a list', () => [[], TWO, 20]],
    ['no events', (s) => [{ rates: s.rates }, TWO, 20]],
    ['no rates', (s) => [{ events: s.events }, TWO, 20]],
    ['an unlisted rate', (s) => [s, TWO, 22]],
    ['a rate that is not a number', (s) => [s, TWO, '20']],
    ['a rate that is not finite', (s) => [s, TWO, NaN]],
    [
      'a listed rate of zero',
      (s) => [{ ...s, rates: [{ spm: 0, at: {} }] }, TWO, 0],
    ],
    ['rate entries that are null', (s) => [{ ...s, rates: [null] }, TWO, 20]],
    [
      'a rate with no event times',
      (s) => [{ ...s, rates: [{ spm: 20 }] }, TWO, 20],
    ],
    [
      'event times that run backwards',
      (s) => [
        { ...s, rates: [{ spm: 20, at: { finish: 0.6, slide: 0.5 } }] },
        TWO,
        20,
      ],
    ],
    [
      'two events timed together',
      (s) => [
        { ...s, rates: [{ spm: 20, at: { finish: 0.5, slide: 0.5 } }] },
        TWO,
        20,
      ],
    ],
    [
      'a timed event at the origin',
      (s) => [{ ...s, rates: [{ spm: 20, at: { catch: 0.1 } }] }, TWO, 20],
    ],
    [
      'a timed event the stroke does not have',
      (s) => [{ ...s, rates: [{ spm: 20, at: { release: 0.5 } }] }, TWO, 20],
    ],
    [
      'a phase that names an event the data lacks',
      (s) => [s, [TWO[0], { from: 'finish', to: 'release' }], 20],
    ],
    ['a phase that is null', (s) => [s, [TWO[0], null], 20]],
    ['a first phase that is null', (s) => [s, [null, TWO[1]], 20]],
    [
      'phases that do not join',
      (s) => [
        s,
        [
          { from: 'catch', to: 'finish' },
          { from: 'hands', to: 'catch' },
        ],
        20,
      ],
    ],
    [
      'phases that do not close',
      (s) => [
        s,
        [
          { from: 'catch', to: 'finish' },
          { from: 'finish', to: 'hands' },
        ],
        20,
      ],
    ],
    [
      'phases that go round twice',
      (s) => [
        s,
        [
          { from: 'catch', to: 'hands' },
          { from: 'hands', to: 'finish' },
          { from: 'finish', to: 'catch' },
        ],
        20,
      ],
    ],
    [
      'a phase with no length',
      (s) => [
        s,
        [
          { from: 'catch', to: 'catch' },
          { from: 'catch', to: 'catch' },
        ],
        20,
      ],
    ],
    [
      'a phase too short to own a frame',
      (s) => [
        { ...s, events: { ...s.events, early: 0.4001 } },
        [
          { from: 'catch', to: 'finish' },
          { from: 'finish', to: 'early' },
          { from: 'early', to: 'catch' },
        ],
        20,
      ],
    ],
    [
      'a phase that starts after the last frame',
      (s) => [
        { ...s, events: { ...s.events, late: 0.9999 } },
        [
          { from: 'catch', to: 'late' },
          { from: 'late', to: 'catch' },
        ],
        20,
      ],
    ],
    [
      'an event that is not a number',
      (s) => [{ ...s, events: { ...s.events, finish: NaN } }, TWO, 36],
    ],
  ])('is null for %s', (_, args) => {
    expect(cycleInfo(...args(stroke()))).toBeNull();
  });
});

describe('wrapFrame, frameAt, timeAt', () => {
  const info = cycleInfo(stroke(), TWO, 20);

  it('wraps both ways', () => {
    expect(wrapFrame(info, 0)).toBe(0);
    expect(wrapFrame(info, 149)).toBe(149);
    expect(wrapFrame(info, 150)).toBe(0);
    expect(wrapFrame(info, 151)).toBe(1);
    expect(wrapFrame(info, -1)).toBe(149);
    expect(wrapFrame(info, -150)).toBe(0);
    expect(wrapFrame(info, -451)).toBe(149);
    expect(wrapFrame(info, 2.4)).toBe(2);
    expect(wrapFrame(info, NaN)).toBe(0);
    expect(wrapFrame(info, Infinity)).toBe(0);
    expect(Object.is(wrapFrame(info, -150), 0)).toBe(true);
  });

  it('a time and the same time a period later are one frame', () => {
    expect(frameAt(info, 0)).toBe(0);
    expect(frameAt(info, 1.05)).toBe(53);
    expect(frameAt(info, 1.05 + info.period)).toBe(53);
    expect(frameAt(info, 1.05 - info.period)).toBe(53);
    expect(frameAt(info, info.period)).toBe(0);
    expect(frameAt(info, 99 * info.period + 0.5)).toBe(25);
    expect(frameAt(info, NaN)).toBe(0);
    expect(timeAt(info, 53)).toBeCloseTo(1.06, 12);
  });

  it.each([20, 18, 28])(
    'round-trips every frame through a two-decimal time at %i spm',
    (spm) => {
      const at = cycleInfo(stroke(), TWO, spm);
      for (let k = 0; k <= at.last; k++) {
        expect(frameAt(at, Number(timeAt(at, k).toFixed(2)))).toBe(k);
      }
    }
  );
});

describe('frameNear: what a rate change keeps', () => {
  it('finds the frame nearest in time to a cycle position', () => {
    const info = cycleInfo(stroke(), TWO, 20);
    expect(frameNear(info, 0)).toBe(0);
    // The finish, u = 0.4, falls at 0.35 × 150 = frame 52.5: the later frame.
    expect(frameNear(info, 0.4)).toBe(53);
    expect(frameNear(info, 0.2)).toBe(26);
    expect(frameNear(info, 0.7)).toBe(101);
    // A position is its own cycle's: 1.2 is 0.2, and -0.3 is 0.7.
    expect(frameNear(info, 1.2)).toBe(26);
    expect(frameNear(info, -0.3)).toBe(101);
    // So near the end that the nearest frame is the first of the next cycle.
    expect(frameNear(info, 0.9999)).toBe(0);
    for (let k = 0; k < info.frames; k++) {
      expect(frameNear(info, info.u[k])).toBe(k);
    }
  });

  it('keeps the cycle position, and so the phase, across a rate change', () => {
    const slow = cycleInfo(stroke(), SIX, 18);
    const fast = cycleInfo(stroke(), SIX, 32);
    for (const [a, b] of [
      [slow, fast],
      [fast, slow],
    ]) {
      const step = Math.max(...b.u.map((u, k) => (b.u[k + 1] ?? 1) - u));
      for (let k = 0; k < a.frames; k++) {
        const to = frameNear(b, a.u[k]);
        expect(cyclicGap(b.u[to], a.u[k])).toBeLessThanOrEqual(
          step / 2 + 1e-12
        );
      }
    }
    // Mid-phase, the phase is the same one.
    for (const code of [0, 1, 2, 3, 4, 5]) {
      const mid = Math.floor(
        (slow.starts[code] + (slow.starts[code + 1] ?? slow.frames)) / 2
      );
      expect(fast.ph[frameNear(fast, slow.u[mid])]).toBe(code);
    }
  });
});

describe('the stroke the pipeline writes', () => {
  const { stroke: written } = JSON.parse(
    readFileSync(
      join(
        process.cwd(),
        'src/anatomy/utils/__tests__/fixtures/cycle/cycle-manifest.json'
      ),
      'utf8'
    )
  ).meta;

  it.each([
    [20, 150, 53],
    [28, 107, 45],
  ])('plays at %i spm', (spm, frames, finish) => {
    const info = cycleInfo(written, TWO, spm);
    expect(info.frames).toBe(frames);
    expect(info.frames * info.dt).toBeCloseTo(60 / spm, 12);
    // The first frame at or after the finish's time, which is where the
    // recovery starts.
    expect(info.starts).toEqual([0, finish]);
    expect(info.u[finish]).toBeGreaterThanOrEqual(written.events.finish);
    expect(info.u[finish - 1]).toBeLessThan(written.events.finish);
  });

  it('is null at a rate the data does not list', () => {
    expect(cycleInfo(written, TWO, 24)).toBeNull();
  });
});
