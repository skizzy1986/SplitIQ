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
