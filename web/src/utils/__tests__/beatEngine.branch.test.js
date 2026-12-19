import { describe, expect, it } from 'vitest';
import { createBeatState, stepBeats } from '../beatEngine.js';
import { createCheckState, stepStoryChecks } from '../storyChecks.js';
import {
  EP01_CHECKS,
  EP01_MANIFEST,
  buildEp01Workout,
} from '../../stories/ep01Dry.js';

const BANDS = ['high', 'ok', 'low', 'neutral'];
const RATE_FOR = { high: 22, ok: 19, low: 16 };

const EXPECTED_REPLY1 = {
  high: 'take/firsthigh',
  ok: 'lines/firstok',
  low: 'lines/firstlow',
  neutral: 'lines/sealed1',
};
const EXPECTED_REPLY2 = (r1, r2) => {
  if (r2 === 'ok' && (r1 === 'high' || r1 === 'low')) return 'take/secondback';
  return {
    high: 'lines/secondhigh',
    ok: 'lines/secondok',
    low: 'lines/secondlow',
    neutral: 'lines/sealed2',
  }[r2];
};
const EXPECTED_REPLY3 = {
  high: 'lines/thirdhigh',
  ok: 'lines/thirdok',
  low: 'lines/thirdlow',
  neutral: 'lines/sealed3',
};
const EXPECTED_VERDICT = (r1, r2, r3) => {
  if (r1 === 'neutral' || r2 === 'neutral' || r3 === 'neutral')
    return 'lines/unsigned';
  if (r1 === 'ok' && r2 === 'ok' && r3 === 'ok') return 'lines/dismissed';
  if (r3 === 'ok') return 'lines/withdrawn';
  return 'lines/mistrial';
};

function runCombo(r1, r2, r3) {
  const workout = buildEp01Workout(200);
  let eng = createBeatState();
  let chk = createCheckState(EP01_CHECKS);
  const emitted = {};

  const step = (sample, tracker) => {
    const sc = stepStoryChecks(chk, EP01_CHECKS, { sample, tracker });
    chk = sc.state;
    const res = stepBeats(eng, EP01_MANIFEST, {
      sample,
      tracker,
      workout,
      nowMs: sample.elapsedTime * 1000,
      wallMs: sample.elapsedTime * 1000,
      checks: sc.checks,
      events: { connected: true, ready: false },
    });
    eng = res.state;
    for (const intent of res.intents) emitted[intent.id] = intent.clips[0].stem;
  };

  const chapters = [
    { no: 1, baseT: 0, band: r1 },
    { no: 2, baseT: 780, band: r2 },
    { no: 3, baseT: 1560, band: r3 },
  ];

  for (const ch of chapters) {
    const tracker = {
      phase: 'work',
      intervalNo: ch.no,
      base: { t: ch.baseT, d: 0 },
      source: 'pm5',
    };
    // Drive 20 one-second slots (or 19 slots for neutral so a slot is missing)
    const count = ch.band === 'neutral' ? 19 : 20;
    const rate = RATE_FOR[ch.band] ?? 19;
    for (let i = 0; i < count; i++) {
      const t = ch.baseT + 360 + i + 0.25;
      step(
        {
          elapsedTime: t,
          distance: t * 3,
          rowingState: 1,
          strokeRate: rate,
          strokeRateElapsedTime: t,
        },
        tracker
      );
    }
    // Seal + trigger reply at 380.8 s
    const replyT = ch.baseT + 381;
    step(
      {
        elapsedTime: replyT,
        distance: replyT * 3,
        rowingState: 1,
        strokeRate: 19,
        strokeRateElapsedTime: replyT,
      },
      tracker
    );
    if (ch.no === 3) {
      // Trigger verdict at beforeEndS: 44 (676 s into 720 s chapter 3)
      const vT = ch.baseT + 676;
      step(
        {
          elapsedTime: vT,
          distance: vT * 3,
          rowingState: 1,
          strokeRate: 19,
          strokeRateElapsedTime: vT,
        },
        tracker
      );
    }
  }
  return emitted;
}

describe('Episode 01 64-combo branch harness (4^3 = 64)', () => {
  const combos = [];
  for (const r1 of BANDS) {
    for (const r2 of BANDS) {
      for (const r3 of BANDS) combos.push([r1, r2, r3]);
    }
  }

  it('produces the exact expected reply1, reply2, reply3 and verdict clips for all 64 combinations', () => {
    expect(combos).toHaveLength(64);
    for (const [r1, r2, r3] of combos) {
      const out = runCombo(r1, r2, r3);
      expect(out.ep01_reply1, `${r1}/${r2}/${r3} reply1`).toBe(
        EXPECTED_REPLY1[r1]
      );
      expect(out.ep01_reply2, `${r1}/${r2}/${r3} reply2`).toBe(
        EXPECTED_REPLY2(r1, r2)
      );
      expect(out.ep01_reply3, `${r1}/${r2}/${r3} reply3`).toBe(
        EXPECTED_REPLY3[r3]
      );
      expect(out.ep01_verdict, `${r1}/${r2}/${r3} verdict`).toBe(
        EXPECTED_VERDICT(r1, r2, r3)
      );
    }
  });
});
