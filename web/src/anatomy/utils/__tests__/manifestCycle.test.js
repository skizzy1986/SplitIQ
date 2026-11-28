// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkCycle, checkCycleManifest } from '../manifestCycle.js';

// A five-sample cycle that starts at the catch: the finish is 40% of the way
// round, reached after 35% of the period at 20 spm and 42% at 28.
const meta = () => ({
  timeline: 'cycle',
  S: [0, 0.25, 0.5, 0.75, 1],
  readout: [{}, {}, {}, {}, {}],
  stroke: {
    events: { catch: 0, finish: 0.4 },
    rates: [
      { spm: 20, at: { finish: 0.35 }, drive: 1.05, recovery: 1.95 },
      { spm: 28, at: { finish: 0.42 } },
    ],
    reference: 'not read by the runtime',
  },
  muscles: [
    { name: 'lat', tendon: false, act: [[10, 200, 90, 20, 10]] },
    { name: 'a tendon', tendon: true },
  ],
});
const oneBin = () => ({
  a: { o: 0, n: 2, t: '<f4' },
  b: { o: 8, n: 4, t: '|u1' },
  meta: meta(),
});
const twoBins = () => ({
  pos: { o: 0, n: 4, t: '<f4', b: 'body' },
  curve: { o: 0, n: 6, t: '<f4', b: 'motion' },
  meta: meta(),
  bins: [
    { id: 'body', rawBytes: 16, rawSha256: 'a'.repeat(64) },
    { id: 'motion', rawBytes: 24, rawSha256: 'b'.repeat(64) },
  ],
});
// One spoiled copy of the valid cycle, and the message it must fail with.
const failing = (spoil) => () => {
  const m = oneBin();
  spoil(m.meta);
  checkCycle(m);
};

describe('checkCycle', () => {
  it('passes the valid cycle', () => {
    expect(() => checkCycle(oneBin())).not.toThrow();
  });

  it('C1: requires meta.stroke', () => {
    const message = 'The manifest has no stroke timeline (meta.stroke).';
    expect(failing((m) => delete m.stroke)).toThrow(message);
    expect(failing((m) => (m.stroke = []))).toThrow(message);
    expect(failing((m) => (m.stroke = null))).toThrow(message);
  });

  it('C2: needs at least three samples', () => {
    expect(failing((m) => (m.S = [0, 1]))).toThrow(
      'The cycle needs at least three samples, the last repeating the first (meta.S has 2).'
    );
  });

  it('C3: the samples are an even grid from 0 to 1', () => {
    expect(failing((m) => (m.S = [0, 0.25, 0.5, 0.8, 1]))).toThrow(
      'Cycle sample 3 is 0.8, not 3/4.'
    );
    expect(failing((m) => (m.S = [0, 0.25, 0.5, 0.75, '1']))).toThrow(
      'Cycle sample 4 is 1, not 4/4.'
    );
    expect(failing((m) => (m.S[2] = null))).toThrow(
      'Cycle sample 2 is null, not 2/4.'
    );
    // Within the tolerance: a grid written as i / (ns - 1) in float32.
    expect(failing((m) => (m.S[1] = 0.25 + 5e-10))).not.toThrow();
  });

  it('C4: the stroke has events', () => {
    const message = 'The stroke has no events (meta.stroke.events).';
    expect(failing((m) => delete m.stroke.events)).toThrow(message);
    expect(failing((m) => (m.stroke.events = {}))).toThrow(message);
    expect(failing((m) => (m.stroke.events = ['catch']))).toThrow(message);
  });

  it.each([[1], [-0.1], [1.5], ['0.4'], [null], [NaN]])(
    'C5: an event is a cycle position in [0, 1): %j',
    (u) => {
      expect(failing((m) => (m.stroke.events.finish = u))).toThrow(
        'Stroke event "finish" is not a cycle position in [0, 1).'
      );
    }
  );

  it('C6: the stroke lists rates', () => {
    const message = 'The stroke lists no rates (meta.stroke.rates).';
    expect(failing((m) => delete m.stroke.rates)).toThrow(message);
    expect(failing((m) => (m.stroke.rates = []))).toThrow(message);
    expect(failing((m) => (m.stroke.rates = { 20: {} }))).toThrow(message);
  });

  it.each([
    ['not an object', (r) => (r[1] = 28)],
    ['no spm', (r) => delete r[1].spm],
    ['a zero spm', (r) => (r[1].spm = 0)],
    ['a negative spm', (r) => (r[1].spm = -20)],
    ['a spm that is not a number', (r) => (r[1].spm = '28')],
    ['an infinite spm', (r) => (r[1].spm = Infinity)],
  ])('C7: a rate has a usable spm: %s', (_, spoil) => {
    expect(failing((m) => spoil(m.stroke.rates))).toThrow(
      'Stroke rate 1 has no usable spm.'
    );
  });

  it('C8: rates ascend', () => {
    expect(failing((m) => (m.stroke.rates[1].spm = 18))).toThrow(
      'Stroke rates must ascend: 18 follows 20.'
    );
    expect(failing((m) => (m.stroke.rates[1].spm = 20))).toThrow(
      'Stroke rates must ascend: 20 follows 20.'
    );
  });

  it('C9: a rate has event times, which may be empty', () => {
    expect(failing((m) => delete m.stroke.rates[0].at)).toThrow(
      'Stroke rate 20 has no event times (at).'
    );
    expect(failing((m) => (m.stroke.rates[1].at = [0.4]))).toThrow(
      'Stroke rate 28 has no event times (at).'
    );
    // No timed event: time runs evenly round the cycle.
    expect(failing((m) => (m.stroke.rates[0].at = {}))).not.toThrow();
  });

  it('C10: a rate times only stroke events', () => {
    expect(failing((m) => (m.stroke.rates[0].at.release = 0.5))).toThrow(
      'Stroke rate 20 times "release", which is not a stroke event.'
    );
    expect(failing((m) => (m.stroke.rates[0].at.toString = 0.5))).toThrow(
      'Stroke rate 20 times "toString", which is not a stroke event.'
    );
  });

  it.each([[0], [1], [-0.2], [1.2], ['0.35'], [null]])(
    'C11: an event time is strictly inside the period: %j',
    (f) => {
      expect(failing((m) => (m.stroke.rates[1].at.finish = f))).toThrow(
        `Stroke rate 28 times "finish" at ${f}, outside (0, 1).`
      );
    }
  );

  it('C12: the cycle moves forward through every timed event', () => {
    // An event at the origin is the first knot already, so it is never timed.
    expect(failing((m) => (m.stroke.rates[0].at.catch = 0.1))).toThrow(
      'Stroke rate 20 does not move forward through "catch".'
    );
    // Later in time, earlier in the cycle.
    expect(
      failing((m) => {
        m.stroke.events.release = 0.3;
        m.stroke.rates[0].at.release = 0.5;
      })
    ).toThrow('Stroke rate 20 does not move forward through "release".');
    // Two events at one time.
    expect(
      failing((m) => {
        m.stroke.events.release = 0.6;
        m.stroke.rates[1].at.release = 0.42;
      })
    ).toThrow('Stroke rate 28 does not move forward through "release".');
    // In order whatever order `at` lists them in.
    expect(
      failing((m) => {
        m.stroke.events.release = 0.6;
        m.stroke.rates[0].at = { release: 0.5, finish: 0.35 };
      })
    ).not.toThrow();
  });

  it('C13: the manifest has muscles', () => {
    const message = 'The manifest has no muscles (meta.muscles).';
    expect(failing((m) => delete m.muscles)).toThrow(message);
    expect(failing((m) => (m.muscles = {}))).toThrow(message);
  });

  it.each([
    [
      'two series, as a rep has',
      [
        [1, 2, 3, 4, 1],
        [1, 2, 3, 4, 1],
      ],
    ],
    ['no series', []],
    ['a flat list', [1, 2, 3, 4, 1]],
    ['not a list', 'act'],
    ['null', null],
  ])('C14: an activation is one series: %s', (_, act) => {
    expect(failing((m) => (m.muscles[0].act = act))).toThrow(
      'Muscle 0 does not have one activation series.'
    );
  });

  it('C14: a muscle with no activation has no estimate, which is allowed', () => {
    expect(failing((m) => delete m.muscles[0].act)).not.toThrow();
    expect(failing((m) => (m.muscles[1] = null))).not.toThrow();
  });

  it('C15: the series has one value per sample', () => {
    expect(failing((m) => (m.muscles[0].act = [[10, 200, 90, 10]]))).toThrow(
      'Muscle 0 has 4 activation samples, the cycle has 5.'
    );
  });

  it('C16: the series closes', () => {
    expect(failing((m) => (m.muscles[0].act[0][4] = 11))).toThrow(
      "Muscle 0's activation does not close."
    );
  });
});

describe('checkCycleManifest', () => {
  it('passes a cycle in one bin and in two', () => {
    expect(checkCycleManifest(oneBin())).toEqual(['a', 'b']);
    expect(checkCycleManifest(twoBins())).toEqual(['pos', 'curve']);
  });

  it('picks the form from the manifest', () => {
    const noBin = twoBins();
    delete noBin.curve.b;
    expect(() => checkCycleManifest(noBin)).toThrow(
      'Array "curve" has no bin.'
    );
    const binned = oneBin();
    binned.b.b = 'body';
    expect(() => checkCycleManifest(binned)).toThrow(
      'Array "b" names bin "body", but the manifest has no bins lock.'
    );
  });

  it('refuses a rep manifest, and what is not a manifest', () => {
    const rep = oneBin();
    delete rep.meta.timeline;
    expect(() => checkCycleManifest(rep)).toThrow(
      'The manifest is a rep timeline, not cycle.'
    );
    expect(() => checkCycleManifest(null)).toThrow(
      'The manifest is not an object.'
    );
    expect(() => checkCycleManifest('cycle')).toThrow(
      'The manifest is not an object.'
    );
  });

  it('runs the cycle rules after the shared ones', () => {
    const m = twoBins();
    delete m.meta.stroke;
    expect(() => checkCycleManifest(m)).toThrow(
      'The manifest has no stroke timeline (meta.stroke).'
    );
  });

  // JS reads what Python writes: the fixture's manifest is core.datafile's
  // own output (pipeline row/skinfixture.py), committed byte for byte.
  it('passes the manifest the pipeline writes', () => {
    const manifest = JSON.parse(
      readFileSync(
        join(
          process.cwd(),
          'src/anatomy/utils/__tests__/fixtures/cycle/cycle-manifest.json'
        ),
        'utf8'
      )
    );
    expect(Object.keys(manifest).at(-1)).toBe('bins');
    expect(manifest.bins.map((bin) => bin.id)).toEqual(['body', 'motion']);
    const names = checkCycleManifest(manifest);
    expect(names).toHaveLength(Object.keys(manifest).length - 2);
    expect(names).toContain('frames');
  });
});
