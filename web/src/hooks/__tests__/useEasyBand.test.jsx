import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';

const mocks = vi.hoisted(() => ({ settings: {}, anchors: {} }));
vi.mock('../useTrainingSettings.js', () => ({
  useTrainingSettings: () => mocks.settings,
}));
vi.mock('../useAnchors.js', () => ({ useAnchors: () => mocks.anchors }));

import { useEasyBand } from '../useEasyBand.js';

const YEAR = new Date().getFullYear();
const anchors = (rows) => ({ isSuccess: true, anchors: rows });

beforeEach(() => {
  mocks.settings = { hrPath: 'strap', birthYear: null };
  mocks.anchors = anchors({
    max_hr: { value: '190' },
    resting_hr: { value: '50' },
  });
});

const band = () => renderHook(() => useEasyBand()).result.current;

describe('useEasyBand (#869 AC 5)', () => {
  it('is the UT2 band when the strap path has a max and a resting HR', () => {
    // reserve 140: UT2 from 50 + ceil(0.59 × 140) = 133 to one below UT1's
    // 50 + ceil(0.67 × 140) = 144.
    expect(band()).toEqual({ low: 133, high: 143 });
  });

  it('uses the year-of-birth estimate when no maximum was typed', () => {
    mocks.settings = { hrPath: 'strap', birthYear: YEAR - 40 };
    mocks.anchors = anchors({ resting_hr: { value: '60' } });
    // max round(211 − 0.64 × 40) = 185, reserve 125: 60+74 = 134 to 60+84-1 = 143.
    expect(band()).toEqual({ low: 134, high: 143 });
  });

  it('is null off the strap path, whatever the inputs', () => {
    for (const hrPath of ['rpe', null, undefined]) {
      mocks.settings = { hrPath, birthYear: YEAR - 40 };
      expect(band()).toBeNull();
    }
  });

  it('is null when deriveHrZones is not ok', () => {
    mocks.anchors = anchors({ max_hr: { value: '190' } });
    expect(band()).toBeNull(); // needs_resting
    mocks.anchors = anchors({ resting_hr: { value: '50' } });
    expect(band()).toBeNull(); // needs_max
    mocks.anchors = anchors({
      max_hr: { value: '130' },
      resting_hr: { value: '120' },
    });
    expect(band()).toBeNull(); // invalid: under 20 beats apart
    mocks.anchors = anchors({
      max_hr: { value: '190' },
      resting_hr: { value: 'fifty' },
    });
    expect(band()).toBeNull(); // not a number
  });

  it('is null while the anchors are still loading or failed', () => {
    // Real values with isSuccess false (a failed refetch keeps the old
    // data), so only the isSuccess guard keeps the band away.
    const rows = { max_hr: { value: '190' }, resting_hr: { value: '50' } };
    mocks.anchors = { isSuccess: false, anchors: rows };
    expect(band()).toBeNull();
    mocks.anchors = { isSuccess: false, isLoading: true, anchors: undefined };
    expect(band()).toBeNull();
    mocks.anchors = anchors(rows);
    expect(band()).toEqual({ low: 133, high: 143 });
  });
});
