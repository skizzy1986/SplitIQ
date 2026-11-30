import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  ACT_BANDS,
  HEAT_STOPS,
} from '../../squat/constants/activationBands.js';
import { DIRECTION_NAMES } from '../../squat/constants/phases.js';
import { HEAT_POSITIONS } from '../../anatomy/utils/sceneColours.js';
import {
  activationAt,
  activationOf,
  bandOf,
  peakBandOf,
} from '../utils/activation.js';

const manifest = JSON.parse(
  readFileSync(
    join(process.cwd(), 'src/squat/assets/squat-manifest.json'),
    'utf8'
  )
);
const MUSCLES = manifest.meta.muscles;
const GLUTE = MUSCLES[0];
const ITB = MUSCLES[7];

// Two stored samples per series (0 lowering, 1 drive), so the arithmetic is
// checkable by hand.
const NAMES = ['lowering', 'drive'];
const toy = [
  {
    name: 'a',
    act: [
      [0, 255],
      [51, 204],
    ],
  },
  { name: 'b', act: null, tendon: true },
];

describe('activationAt', () => {
  it('reads the series it is given and scales 0-255 to 0-1', () => {
    expect([...activationAt(toy, 0, 0)]).toEqual([0, 0]);
    expect(activationAt(toy, 1, 0)[0]).toBeCloseTo(1, 6);
    expect(activationAt(toy, 0, 1)[0]).toBeCloseTo(51 / 255, 6);
    expect(activationAt(toy, 1, 1)[0]).toBeCloseTo(204 / 255, 6);
  });

  it('interpolates between stored samples', () => {
    expect(activationAt(toy, 0.5, 0)[0]).toBeCloseTo(0.5, 6);
  });

  it('clamps depth outside 0-1 instead of running off the array', () => {
    expect(activationAt(toy, -3, 0)[0]).toBe(0);
    expect(activationAt(toy, 9, 0)[0]).toBeCloseTo(1, 6);
  });

  it('leaves a tendon, and a series the data lacks, at a defined value', () => {
    expect(activationAt(toy, 0.5, 0)[1]).toBe(0);
    // No series named: the first one, which is all a cycle has.
    expect(activationAt(toy, 1)[0]).toBeCloseTo(1, 6);
    expect(activationOf(toy[0], 1)).toBeCloseTo(1, 6);
    // A series past the end is no estimate, not a crash.
    expect(activationAt(toy, 1, 2)[0]).toBe(0);
    expect(activationOf(toy[0], 1, 2)).toBeNull();
  });

  it('reads the one series of a cycle', () => {
    const cycle = [{ name: 'c', act: [[0, 255, 0]] }];
    expect(activationAt(cycle, 0.5)[0]).toBeCloseTo(1, 6);
    expect(activationAt(cycle, 0.25, 0)[0]).toBeCloseTo(0.5, 6);
    expect(peakBandOf(cycle[0], ['stroke'], ACT_BANDS)).toEqual({
      id: 'high',
      name: 'High',
      where: 'stroke',
    });
  });

  it('returns one weight per muscle over the real 118', () => {
    const w = activationAt(MUSCLES, 0.9, 1);
    expect(w).toBeInstanceOf(Float32Array);
    expect(w).toHaveLength(118);
    expect(w[7]).toBe(0);
    expect(w[25]).toBe(0);
    for (const v of w) expect(v).toBeGreaterThanOrEqual(0);
    for (const v of w) expect(v).toBeLessThanOrEqual(1);
  });
});

describe('activationOf', () => {
  it('agrees with the bulk pass for one muscle', () => {
    const bulk = activationAt(MUSCLES, 0.75, 1);
    expect(activationOf(GLUTE, 0.75, 1)).toBeCloseTo(bulk[0], 6);
  });

  it('is null where there is no estimate at all', () => {
    expect(activationOf(ITB, 0.5, 1)).toBeNull();
    expect(activationOf(undefined, 0.5, 1)).toBeNull();
    expect(activationOf({ act: [[7], [7]] }, 0.5, 1)).toBeNull();
  });
});

describe('bandOf', () => {
  it("cuts at 0.30 and 0.60, the model's own ramp stops", () => {
    expect(bandOf(0, ACT_BANDS).name).toBe('Low');
    expect(bandOf(0.299, ACT_BANDS).name).toBe('Low');
    expect(bandOf(0.3, ACT_BANDS).name).toBe('Moderate');
    expect(bandOf(0.599, ACT_BANDS).name).toBe('Moderate');
    expect(bandOf(0.6, ACT_BANDS).name).toBe('High');
    expect(bandOf(1, ACT_BANDS).name).toBe('High');
  });

  it('clamps out-of-range numbers rather than returning undefined', () => {
    expect(bandOf(-1, ACT_BANDS).name).toBe('Low');
    expect(bandOf(42, ACT_BANDS).name).toBe('High');
  });

  it('is null for anything that is not a finite number', () => {
    for (const v of [null, undefined, NaN, Infinity, '0.5']) {
      expect(bandOf(v, ACT_BANDS)).toBeNull();
    }
  });

  it('only ever returns one of the three published bands', () => {
    for (let v = 0; v <= 1.0001; v += 0.01) {
      expect(ACT_BANDS).toContain(bandOf(v, ACT_BANDS));
    }
  });
});

describe('peakBandOf', () => {
  it('reports the hardest point in the rep and which side of the turn', () => {
    // toy's drive series tops out at 204 (0.8), its lowering at 255 (1).
    expect(peakBandOf(toy[0], NAMES, ACT_BANDS)).toEqual({
      id: 'high',
      name: 'High',
      where: 'lowering',
    });
    expect(
      peakBandOf(
        {
          act: [
            [10, 10],
            [250, 250],
          ],
        },
        NAMES,
        ACT_BANDS
      )
    ).toMatchObject({ name: 'High', where: 'drive' });
  });

  it('names the earlier series on a tie, and scans every series', () => {
    const tie = { act: [[9, 200], [200, 9], [200]] };
    expect(peakBandOf(tie, ['a', 'b', 'c'], ACT_BANDS).where).toBe('a');
    const third = { act: [[1], [2], [3]] };
    expect(peakBandOf(third, ['a', 'b', 'c'], ACT_BANDS).where).toBe('c');
    expect(peakBandOf({ act: [null, [200]] }, NAMES, ACT_BANDS).where).toBe(
      'drive'
    );
  });

  it("names the series in the movement config's words when given none", () => {
    expect(peakBandOf(toy[0], DIRECTION_NAMES, ACT_BANDS)).toEqual(
      peakBandOf(toy[0], NAMES, ACT_BANDS)
    );
    expect(peakBandOf(GLUTE, DIRECTION_NAMES, ACT_BANDS).where).toBe('drive');
  });

  it('is null for a tendon and for junk', () => {
    expect(peakBandOf(ITB, NAMES, ACT_BANDS)).toBeNull();
    expect(peakBandOf(null, NAMES, ACT_BANDS)).toBeNull();
    expect(peakBandOf({ act: [[], []] }, NAMES, ACT_BANDS)).toBeNull();
    expect(peakBandOf({ act: 'junk' }, NAMES, ACT_BANDS)).toBeNull();
  });

  it('shows a glute at the bottom as the point of the peak line', () => {
    // At 10% depth the glute reads Low, but it peaks High in the drive — the
    // reason the peak line is on the card at all.
    expect(bandOf(activationOf(GLUTE, 0.1, 0), ACT_BANDS).name).toBe('Low');
    expect(peakBandOf(GLUTE, NAMES, ACT_BANDS)).toMatchObject({
      name: 'High',
      where: 'drive',
    });
  });

  it('populates all three bands across the real data', () => {
    const counts = {};
    for (const m of MUSCLES) {
      const p = peakBandOf(m, NAMES, ACT_BANDS);
      counts[p ? p.id : 'none'] = (counts[p ? p.id : 'none'] ?? 0) + 1;
    }
    expect(counts).toEqual({ low: 83, mod: 21, high: 12, none: 2 });
  });
});

// One token, two readers: the legend prints band names against HEAT_STOPS and
// the scene paints the ramp against HEAT_POSITIONS. Let them drift and the
// model says High where the legend says Moderate. Asserted on the squat side
// because anatomy/ must not import from squat/.
describe('the ramp and the bands are the same cuts', () => {
  it('puts a ramp stop at 0, at every band cut, and at 1', () => {
    expect(HEAT_STOPS).toEqual([0, ...ACT_BANDS.map((b) => b.max)]);
    expect(HEAT_POSITIONS).toEqual(HEAT_STOPS);
  });

  it('gives each band exactly one swatch segment', () => {
    expect(HEAT_STOPS).toHaveLength(ACT_BANDS.length + 1);
  });
});
