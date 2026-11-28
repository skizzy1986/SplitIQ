import { describe, it, expect } from 'vitest';
import {
  classifyHr,
  deriveHrZones,
  estimateMaxHr,
  isHrReading,
  resolveMaxHr,
} from '../hrZones.js';

const NOW = new Date(2026, 10, 29);
const lows = (r) => r.zones.map((z) => [z.zone, z.low, z.high]);

describe('isHrReading (H 25)', () => {
  it('treats null, 0, 255, NaN and out-of-range numbers as gaps', () => {
    for (const v of [null, undefined, 0, 255, NaN, 29, 231, '150', Infinity]) {
      expect(isHrReading(v)).toBe(false);
    }
    for (const v of [30, 60, 150.5, 230]) expect(isHrReading(v)).toBe(true);
  });
});

describe('estimateMaxHr (Nes)', () => {
  it('is round(211 − 0.64 × age)', () => {
    expect(estimateMaxHr(1986, NOW)).toBe(185); // 211 − 25.6 = 185.4
    expect(estimateMaxHr(2000, NOW)).toBe(194); // 211 − 16.64 = 194.36
    expect(estimateMaxHr(1956, NOW)).toBe(166); // 211 − 44.8 = 166.2
    expect(estimateMaxHr(1960, NOW)).toBe(169); // 211 − 42.24 = 168.76
  });

  it('is null without a usable year', () => {
    for (const y of [null, undefined, '1986', 1986.5, 2027, 1900]) {
      expect(estimateMaxHr(y, NOW)).toBeNull();
    }
  });
});

describe('resolveMaxHr', () => {
  it('uses the estimate when nothing is typed, and labels it so', () => {
    expect(resolveMaxHr({ birthYear: 1986, now: NOW })).toEqual({
      bpm: 185,
      basis: 'estimate',
    });
  });

  it('lets a typed maximum replace the estimate, even when lower', () => {
    expect(resolveMaxHr({ typed: 178, birthYear: 1986, now: NOW })).toEqual({
      bpm: 178,
      basis: 'typed',
    });
  });

  it('ignores a typed maximum outside 120–220', () => {
    expect(resolveMaxHr({ typed: 240, birthYear: 1986, now: NOW }).basis).toBe(
      'estimate'
    );
  });

  it('lets a seen peak raise the maximum, never lower it', () => {
    expect(
      resolveMaxHr({ birthYear: 1986, observedPeak: 191, now: NOW })
    ).toEqual({ bpm: 191, basis: 'observed' });
    expect(resolveMaxHr({ typed: 190, observedPeak: 180, now: NOW })).toEqual({
      bpm: 190,
      basis: 'typed',
    });
    expect(
      resolveMaxHr({ birthYear: 1986, observedPeak: 255, now: NOW })
    ).toEqual({ bpm: 185, basis: 'estimate' });
  });

  it('says missing rather than inventing a number', () => {
    expect(resolveMaxHr({ now: NOW })).toEqual({ bpm: null, basis: 'missing' });
  });
});

describe('deriveHrZones (H 10)', () => {
  it('gives the worked values from the spec', () => {
    expect(lows(deriveHrZones({ maxHr: 185, restingHr: 60 }))).toEqual([
      ['UT3', null, 133],
      ['UT2', 134, 143],
      ['UT1', 144, 153],
      ['AT', 154, 166],
      ['TR', 167, null],
    ]);
    const starts = (max, rest) =>
      deriveHrZones({ maxHr: max, restingHr: rest })
        .zones.slice(1)
        .map((z) => z.low);
    expect(starts(190, 60)).toEqual([137, 148, 158, 171]);
    expect(starts(185, 55)).toEqual([132, 143, 153, 166]);
    expect(starts(200, 50)).toEqual([139, 151, 163, 178]);
  });

  it('starts each band at the first whole beat at or above its share', () => {
    // reserve 125: 59% = 73.75 → 74, so UT2 starts at 134, not 133.
    const z = deriveHrZones({ maxHr: 185, restingHr: 60 }).zones;
    expect(z[1].low).toBe(134);
    // reserve 100: 75% = 75 exactly → 75, the boundary belongs to AT.
    const even = deriveHrZones({ maxHr: 150, restingHr: 50 }).zones;
    expect(even[3].low).toBe(125);
    expect(classifyHr(125, even)).toBe('AT');
    expect(classifyHr(124, even)).toBe('UT1');
  });

  it('puts every bpm from 30 to 230 in exactly one band, for many pairs', () => {
    for (let rest = 30; rest <= 100; rest += 7) {
      for (let max = rest + 20; max <= 230; max += 9) {
        const { zones } = deriveHrZones({ maxHr: max, restingHr: rest });
        for (let bpm = 30; bpm <= 230; bpm += 1) {
          const inside = zones.filter(
            (z) =>
              (z.low == null || bpm >= z.low) &&
              (z.high == null || bpm <= z.high)
          );
          expect(inside.map((z) => z.zone)).toEqual([classifyHr(bpm, zones)]);
        }
      }
    }
  });

  it('marks TR as open-ended by convention', () => {
    const tr = deriveHrZones({ maxHr: 185, restingHr: 60 }).zones.at(-1);
    expect(tr).toEqual({ zone: 'TR', low: 167, high: null, convention: true });
  });

  it('asks for what is missing rather than inventing it', () => {
    expect(deriveHrZones({ maxHr: 185 }).status).toBe('needs_resting');
    expect(deriveHrZones({ restingHr: 60 }).status).toBe('needs_max');
    expect(deriveHrZones().status).toBe('needs_resting');
  });

  it('refuses out-of-range inputs and a reserve under 20', () => {
    expect(deriveHrZones({ maxHr: 185, restingHr: 0 }).status).toBe('invalid');
    expect(deriveHrZones({ maxHr: 255, restingHr: 60 }).status).toBe('invalid');
    expect(deriveHrZones({ maxHr: 79, restingHr: 60 }).status).toBe('invalid');
    expect(deriveHrZones({ maxHr: 80, restingHr: 60 }).status).toBe('ok');
    expect(deriveHrZones({ maxHr: 185.5, restingHr: 60 }).status).toBe(
      'invalid'
    );
  });
});

describe('classifyHr', () => {
  const { zones } = deriveHrZones({ maxHr: 185, restingHr: 60 });
  it('names the band at each edge', () => {
    expect(classifyHr(133, zones)).toBe('UT3');
    expect(classifyHr(134, zones)).toBe('UT2');
    expect(classifyHr(166, zones)).toBe('AT');
    expect(classifyHr(167, zones)).toBe('TR');
    expect(classifyHr(230, zones)).toBe('TR');
  });

  it('gives no band for a gap or without zones', () => {
    for (const v of [null, 0, 255, NaN])
      expect(classifyHr(v, zones)).toBeNull();
    expect(classifyHr(150, null)).toBeNull();
  });
});
