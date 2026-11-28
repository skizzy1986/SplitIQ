import { describe, it, expect } from 'vitest';
import {
  HR_ZONE_PCT,
  HR_READING_MIN,
  HR_READING_MAX,
  HR_MIN_RESERVE,
  MAX_HR_MIN,
  MAX_HR_MAX,
  RESTING_HR_MIN,
  RESTING_HR_MAX,
} from '../hrZones.js';
import { HR_ZONE_COPY, hrZoneCopyFor } from '../hrZoneCopy.js';

describe('HR zone constants (#819 S5, H 10)', () => {
  it('holds the British Rowing reserve shares, in order, with no AN band', () => {
    expect(HR_ZONE_PCT.map((b) => [b.zone, b.pctLow])).toEqual([
      ['UT3', 0],
      ['UT2', 59],
      ['UT1', 67],
      ['AT', 75],
      ['TR', 85],
    ]);
    expect(HR_ZONE_PCT.some((b) => b.zone === 'AN')).toBe(false);
  });

  it('marks only the open-topped TR band as a convention', () => {
    expect(HR_ZONE_PCT.filter((b) => b.convention).map((b) => b.zone)).toEqual([
      'TR',
    ]);
  });

  it('keeps the reading and anchor limits from the spec and 028', () => {
    expect([HR_READING_MIN, HR_READING_MAX, HR_MIN_RESERVE]).toEqual([
      30, 230, 20,
    ]);
    expect([MAX_HR_MIN, MAX_HR_MAX]).toEqual([120, 220]);
    expect([RESTING_HR_MIN, RESTING_HR_MAX]).toEqual([30, 100]);
  });

  it('says "estimated" wherever the estimate shows, in both languages', () => {
    expect(HR_ZONE_COPY.en.basis.estimate).toMatch(/^Estimated\b/);
    expect(HR_ZONE_COPY.es.basis.estimate).toMatch(/^Estimada\b/);
  });

  it('has the same words in English and Spanish, and picks by locale', () => {
    const shape = (o) =>
      Object.keys(o)
        .sort()
        .map((k) => [k, typeof o[k] === 'object' ? shape(o[k]) : typeof o[k]]);
    expect(shape(HR_ZONE_COPY.es)).toEqual(shape(HR_ZONE_COPY.en));
    expect(hrZoneCopyFor('es-CO')).toBe(HR_ZONE_COPY.es);
    expect(hrZoneCopyFor('es')).toBe(HR_ZONE_COPY.es);
    expect(hrZoneCopyFor('en')).toBe(HR_ZONE_COPY.en);
    expect(hrZoneCopyFor(undefined)).toBe(HR_ZONE_COPY.en);
    expect(Object.keys(HR_ZONE_COPY.en.feels)).toEqual(
      HR_ZONE_PCT.map((b) => b.zone)
    );
  });
});
