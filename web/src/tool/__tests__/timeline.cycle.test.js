import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CYCLE_TIMELINE as cycle } from '../timeline/cycle.js';
import { viewReducer } from '../hooks/useAnatomyViewState.js';
import { frameNear } from '../../anatomy/utils/cycle.js';

// The cycle adapter on the committed cycle fixture, read and never edited:
// one case per row of the #758 cycle table.
const FIXTURE = join(
  process.cwd(),
  'src/anatomy/utils/__tests__/fixtures/cycle'
);
const { stroke } = JSON.parse(
  readFileSync(join(FIXTURE, 'cycle-manifest.json'), 'utf8')
).meta;
const PHASES = [
  { id: 'drive', from: 'catch', to: 'finish' },
  { id: 'recovery', from: 'finish', to: 'catch' },
];
const RATES = { min: 20, default: 20, max: 28, step: 2 };
const info = cycle.info(stroke, PHASES, { spm: 20 });
const { last } = info;

describe('the cycle timeline (#758 D8), on the fixture', () => {
  it('reads the fixture at 20 spm', () => {
    expect(info.frames).toBe(150);
    expect(last).toBe(149);
  });

  it('Tick: wraps frame + delta, and keeps playing', () => {
    expect(cycle.tick(10, 3, last)).toEqual({ frame: 13 });
    expect(cycle.tick(last, 1, last)).toEqual({ frame: 0 });
    expect(cycle.tick(last - 1, 5, last)).toEqual({ frame: 3 });
    const s = viewReducer(
      { frame: last, playing: true, moved: true },
      { type: 'tick', delta: 2, last },
      cycle
    );
    expect(s).toMatchObject({ frame: 1, playing: true });
  });

  it('Play: continues from the current frame, the last one included', () => {
    expect(cycle.play(42, last)).toBe(42);
    expect(cycle.play(last, last)).toBe(last);
    expect(
      viewReducer(
        { frame: last, playing: false },
        { type: 'play', last },
        cycle
      ).frame
    ).toBe(last);
  });

  it('Step: wraps both ways', () => {
    expect(cycle.step(0, -1, last)).toBe(last);
    expect(cycle.step(last, 1, last)).toBe(0);
    expect(cycle.step(3, -5, last)).toBe(last - 1);
    expect(cycle.step(10, 5, last)).toBe(15);
  });

  it('Rate change: frameNear(newInfo, oldInfo.u[frame]); a rate outside the rates keeps the current one', () => {
    const frame = 60;
    const to = cycle.rateChange(info, frame, 28, {
      stroke,
      phases: PHASES,
      rates: RATES,
    });
    expect(to.info.spm).toBe(28);
    expect(to.frame).toBe(frameNear(to.info, info.u[frame]));
    expect(Math.abs(to.info.u[to.frame] - info.u[frame])).toBeLessThan(0.02);
    for (const spm of [18, 30, NaN]) {
      const kept = cycle.rateChange(info, frame, spm, {
        stroke,
        phases: PHASES,
        rates: RATES,
      });
      expect(kept.info).toBe(info);
      expect(kept.frame).toBe(frame);
    }
    // 28 is in the stroke but outside these rates: the rates decide.
    const capped = cycle.rateChange(info, frame, 28, {
      stroke,
      phases: PHASES,
      rates: { ...RATES, max: 26 },
    });
    expect(capped.info).toBe(info);
    expect(capped.frame).toBe(frame);
  });

  it('Pose: the position is u at the frame', () => {
    for (const f of [0, 1, 75, last]) {
      expect(cycle.position(info, f)).toBe(info.u[f]);
    }
  });

  it('Activation: position u, series 0', () => {
    for (const f of [0, 75, last]) expect(cycle.series(info, f)).toBe(0);
  });

  it('Phase jump: starts[code]', () => {
    for (const code of [0, 1]) {
      expect(
        viewReducer(
          { frame: 7, playing: true },
          { type: 'phase', code, starts: info.starts },
          cycle
        ).frame
      ).toBe(info.starts[code]);
    }
  });

  it('turns a time into a frame and back, and wraps a frame it is handed', () => {
    for (const f of [0, 1, 74, last]) {
      expect(
        cycle.frameAt(info, Number(cycle.timeAt(info, f).toFixed(2)))
      ).toBe(f);
    }
    expect(cycle.frameAt(info, info.period)).toBe(0);
    expect(cycle.clamp(last + 1, last)).toBe(0);
    expect(cycle.clamp(-1, last)).toBe(last);
  });
});
