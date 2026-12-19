import { describe, expect, it } from 'vitest';
import { createBeatState, stepBeats } from '../beatEngine.js';

// Branching harness (#983 AC 18, shared with #987):
// 3 checks x 4 outcomes = 64 combinations, exercising choice beats, check
// memory across beats, and neutral fallback on missing/paused/unverified data.

const OUTCOMES = ['high', 'ok', 'low', 'neutral'];

function makeFixture() {
  const optionsFor = (prefix) =>
    Object.fromEntries(
      OUTCOMES.map((k) => [
        k,
        {
          clips: [{ pack: 'story', stem: `${prefix}_${k}` }],
          caption: `${prefix}:${k}`,
        },
      ])
    );

  return {
    id: 'branch_fixture',
    kind: 'story',
    intervalCount: 1,
    beats: [
      {
        id: 'b1',
        anchor: { interval: 1, phase: 'work', atS: 30 },
        choice: { on: 'c1', options: optionsFor('c1'), fallback: 'neutral' },
      },
      {
        id: 'b2',
        anchor: { interval: 1, phase: 'work', atS: 60 },
        choice: { on: 'c2', options: optionsFor('c2'), fallback: 'neutral' },
      },
      {
        id: 'b3',
        anchor: { interval: 1, phase: 'work', atS: 90 },
        choice: { on: 'c3', options: optionsFor('c3'), fallback: 'neutral' },
      },
      {
        id: 'b4_recall',
        anchor: { interval: 1, phase: 'work', atS: 120 },
        choice: {
          on: 'c1',
          useMemory: true,
          options: optionsFor('recall'),
          fallback: 'neutral',
        },
      },
    ],
  };
}

const WORKOUT = {
  type: 'int',
  ints: [{ work: 300, unit: 's', rest: 0, watts: 200, rate: 24 }],
};
const TRACKER = {
  phase: 'work',
  source: 'pm5',
  intervalNo: 1,
  base: { t: 0, d: 0 },
  splits: [],
};

describe('beatEngine — branching & check memory (64 combinations)', () => {
  const manifest = makeFixture();

  it('resolves all 64 (4^3) combinations and preserves check memory across beats', () => {
    let combinations = 0;
    for (const o1 of OUTCOMES) {
      for (const o2 of OUTCOMES) {
        for (const o3 of OUTCOMES) {
          combinations += 1;
          let st = createBeatState();
          const stems = [];
          const captions = [];
          const runAt = (elapsedTime, checks) => {
            const res = stepBeats(st, manifest, {
              sample: {
                elapsedTime,
                distance: elapsedTime * 4,
                rowingState: 1,
              },
              tracker: TRACKER,
              workout: WORKOUT,
              nowMs: elapsedTime * 1000,
              checks,
            });
            st = res.state;
            for (const i of res.intents) stems.push(i.clips[0].stem);
            if (res.caption) captions.push(res.caption);
          };

          runAt(30, { c1: o1 });
          runAt(60, { c2: o2 });
          runAt(90, { c3: o3 });
          // Fourth beat recalls c1 from memory without a live check!
          runAt(120, {});

          expect(stems).toEqual([
            `c1_${o1}`,
            `c2_${o2}`,
            `c3_${o3}`,
            `recall_${o1}`,
          ]);
          expect(captions).toEqual([
            `c1:${o1}`,
            `c2:${o2}`,
            `c3:${o3}`,
            `recall:${o1}`,
          ]);
          expect(st.memory).toEqual({ c1: o1, c2: o2, c3: o3 });
        }
      }
    }
    expect(combinations).toBe(64);
  });

  it('falls back to neutral on missing, unverified, or unknown check data', () => {
    // Missing check -> neutral
    const missing = stepBeats(createBeatState(), manifest, {
      sample: { elapsedTime: 30, distance: 120, rowingState: 1 },
      tracker: TRACKER,
      workout: WORKOUT,
      nowMs: 30000,
      checks: {},
    });
    expect(missing.intents[0].clips[0].stem).toBe('c1_neutral');
    expect(missing.state.memory.c1).toBe('neutral');

    // Unverified (post-disconnect) -> ignores live 'high', resolves to 'neutral'
    const afterDisconnect = stepBeats(
      { ...createBeatState(), unverified: true },
      manifest,
      {
        sample: { elapsedTime: 30, distance: 120, rowingState: 1 },
        tracker: TRACKER,
        workout: WORKOUT,
        nowMs: 30000,
        checks: { c1: 'high' },
      }
    );
    expect(afterDisconnect.intents[0].clips[0].stem).toBe('c1_neutral');
    expect(afterDisconnect.state.memory.c1).toBe('neutral');
  });
  it('falls back to neutral on an unmapped check value and records neutral in memory (AC 18)', () => {
    const res = stepBeats(createBeatState(), manifest, {
      sample: { elapsedTime: 30, distance: 120, rowingState: 1 },
      tracker: TRACKER,
      workout: WORKOUT,
      nowMs: 30000,
      checks: { c1: 'unexpected_value' },
    });
    expect(res.intents).toHaveLength(1);
    expect(res.intents[0].clips[0].stem).toBe('c1_neutral');
    expect(res.state.memory.c1).toBe('neutral');
  });
});
