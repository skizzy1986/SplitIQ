import { describe, expect, it } from 'vitest';
import { SIM_PRESETS } from '../simPresets.js';
import { isSavedIntervalPlan } from '../../liveErgFlag.js';
import { validateWorkout } from '../../intervalModel.js';

describe('simPresets', () => {
  it('ships P1 to P5, each with a unique id', () => {
    expect(SIM_PRESETS.map((p) => p.id)).toEqual([
      'p1',
      'p2',
      'p3',
      'p4',
      'p5',
    ]);
  });

  it('gives every preset with a plan a valid v10 plan, one script piece per interval', () => {
    for (const p of SIM_PRESETS.filter((x) => x.plan)) {
      expect(isSavedIntervalPlan(p.plan), p.id).toBe(true);
      expect(validateWorkout(p.plan), p.id).toEqual([]);
      expect(p.script.pieces).toHaveLength(p.plan.ints.length);
      p.plan.ints.forEach((iv, i) => {
        expect(iv.watts, `${p.id} interval ${i + 1}`).toBe(
          p.script.pieces[i].watts
        );
      });
    }
  });

  it('P1 changes the target on intervals 2 and 3', () => {
    const [a, b, c] = SIM_PRESETS[0].plan.ints.map((iv) => iv.watts);
    expect(b).not.toBe(a);
    expect(c).not.toBe(b);
  });

  it('keeps every script piece rowable and every end a known kind', () => {
    for (const p of SIM_PRESETS) {
      expect(['pm5', 'manual']).toContain(p.script.end);
      for (const piece of p.script.pieces) {
        expect(piece.watts).toBeGreaterThan(0);
        expect(piece.spm).toBeGreaterThanOrEqual(16);
        expect(piece.noiseW).toBeGreaterThanOrEqual(0);
      }
      expect(p.leadInS).toBeGreaterThanOrEqual(5);
    }
  });
});
