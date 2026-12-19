import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  COACHED_SESSIONS,
  buildCoachedWorkout,
  coachedVoiceFolder,
  isMaterialPlanChange,
  planSignatureOf,
} from '../coachedSessions.js';
import {
  PLACEHOLDER_CP_W,
  midZoneWatts,
} from '../../live-erg/intervalModel.js';

const here = dirname(fileURLToPath(import.meta.url));

describe('coachedSessions', () => {
  it('defines the four approved sessions with card ranges and numeric targets 19, 25, 29 spm', () => {
    expect(COACHED_SESSIONS.map((s) => s.id)).toEqual([
      'steady',
      'threshold',
      'hard',
      'stepdown',
    ]);
    const byId = Object.fromEntries(COACHED_SESSIONS.map((s) => [s.id, s]));
    expect(byId.steady.rateRangeLabel).toBe('18–20 spm');
    expect(byId.steady.intervals.every((iv) => iv.rate === 19)).toBe(true);
    expect(byId.threshold.rateRangeLabel).toBe('24–26 spm');
    expect(byId.threshold.intervals.every((iv) => iv.rate === 25)).toBe(true);
    expect(byId.hard.rateRangeLabel).toBe('28–30 spm');
    expect(byId.hard.intervals.every((iv) => iv.rate === 29)).toBe(true);
    expect(byId.stepdown.intervals.map((iv) => iv.rate)).toEqual([
      22, 24, 26, 28,
    ]);
  });

  it('derives watt targets from midZoneWatts at CP 200 W, CP 250 W, and placeholder null CP', () => {
    for (const cp of [200, 250]) {
      for (const session of COACHED_SESSIONS) {
        const w = buildCoachedWorkout(session.id, cp);
        expect(w.type).toBe('int');
        expect(w.ints).toHaveLength(session.intervals.length);
        w.ints.forEach((iv, idx) => {
          expect(iv.watts).toBe(midZoneWatts(cp, session.intervals[idx].zone));
          expect(iv.work).toBe(session.intervals[idx].work);
          expect(iv.unit).toBe(session.intervals[idx].unit);
          expect(iv.rest).toBe(session.intervals[idx].rest);
          expect(iv.rate).toBe(session.intervals[idx].rate);
        });
      }
    }
    const placeholderW = buildCoachedWorkout('steady', null);
    expect(placeholderW.ints[0].watts).toBe(
      midZoneWatts(PLACEHOLDER_CP_W, 'UT2')
    );
  });

  it('contains no fixed watt numbers in session definitions', () => {
    const src = readFileSync(resolve(here, '../coachedSessions.js'), 'utf8');
    expect(src).not.toMatch(/watts\s*:\s*\d+/);
    expect(src).not.toMatch(/\b\d{2,3}\s*W\b/);
  });

  it('maps Dry and Technical to dry script clips, and Encouraging to enc', () => {
    expect(coachedVoiceFolder('dry')).toBe('dry');
    expect(coachedVoiceFolder('technical')).toBe('dry');
    expect(coachedVoiceFolder('encouraging')).toBe('enc');
  });

  it('detects material plan changes while ignoring watt-only tweaks', () => {
    const plan = buildCoachedWorkout('steady', 200);
    const sig = planSignatureOf(plan);
    expect(isMaterialPlanChange(sig, plan)).toBe(false);
    // Changing work duration or adding/removing intervals is material
    const edited = {
      ...plan,
      ints: plan.ints.map((iv, i) => (i === 0 ? { ...iv, work: 600 } : iv)),
    };
    expect(isMaterialPlanChange(sig, edited)).toBe(true);
    const shorter = { ...plan, ints: plan.ints.slice(0, 2) };
    expect(isMaterialPlanChange(sig, shorter)).toBe(true);
  });
  it('returns null for an unknown session id', () => {
    expect(buildCoachedWorkout('unknown', 200)).toBeNull();
  });
});
