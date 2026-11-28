import { describe, it, expect } from 'vitest';
import { medianOfLastThree, parseRestingHr } from '../restingHr.js';

const TODAY = '2026-11-29';

describe('parseRestingHr', () => {
  it('takes a whole number from 30 to 100', () => {
    expect(parseRestingHr('52')).toBe(52);
    expect(parseRestingHr(' 30 ')).toBe(30);
    expect(parseRestingHr('100')).toBe(100);
    for (const v of ['29', '101', '52.5', '', null, 'abc', '-50', '0']) {
      expect(parseRestingHr(v)).toBeNull();
    }
  });
});

describe('medianOfLastThree (H 12)', () => {
  it('waits for three different days', () => {
    expect(medianOfLastThree([], TODAY)).toEqual({ count: 0, median: null });
    expect(
      medianOfLastThree(
        [
          { date: '2026-11-29', bpm: 52 },
          { date: '2026-11-28', bpm: 55 },
        ],
        TODAY
      )
    ).toEqual({ count: 2, median: null });
  });

  it('gives the middle of the newest three days', () => {
    expect(
      medianOfLastThree(
        [
          { date: '2026-11-20', bpm: 70 },
          { date: '2026-11-29', bpm: 52 },
          { date: '2026-11-27', bpm: 58 },
          { date: '2026-11-28', bpm: 49 },
        ],
        TODAY
      )
    ).toEqual({ count: 3, median: 52 });
  });

  it('counts one reading per day and drops gaps and old days', () => {
    expect(
      medianOfLastThree(
        [
          { date: '2026-11-29', bpm: 52 },
          { date: '2026-11-29', bpm: 90 },
          { date: '2026-11-28', bpm: 0 },
          { date: '2026-11-27', bpm: 255 },
          { date: '2026-11-15', bpm: 60 },
          { date: '2026-11-16', bpm: 61 },
          { date: '2026-11-30', bpm: 40 },
        ],
        TODAY
      )
    ).toEqual({ count: 2, median: null });
  });

  it('keeps the 14th day back and drops the 15th', () => {
    const r = medianOfLastThree(
      [
        { date: '2026-11-29', bpm: 50 },
        { date: '2026-11-20', bpm: 54 },
        { date: '2026-11-16', bpm: 58 },
      ],
      TODAY
    );
    expect(r).toEqual({ count: 3, median: 54 });
  });

  it('will not offer a median outside 30–100', () => {
    expect(
      medianOfLastThree(
        [
          { date: '2026-11-29', bpm: 105 },
          { date: '2026-11-28', bpm: 110 },
          { date: '2026-11-27', bpm: 101 },
        ],
        TODAY
      )
    ).toEqual({ count: 3, median: null });
  });
});
