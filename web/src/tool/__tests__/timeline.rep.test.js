import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REP_TIMELINE as rep } from '../timeline/rep.js';
import { viewReducer } from '../hooks/useAnatomyViewState.js';
import { directionAt } from '../../anatomy/utils/rep.js';
import { PHASES } from '../../squat/constants/phases.js';

// The rep adapter (#758 D8): today's reducer rules, moved unchanged, read on
// the squat's real rep. One case per row of the #758 table's rep column.
const manifest = JSON.parse(
  readFileSync(
    join(process.cwd(), 'src/squat/assets/squat-manifest.json'),
    'utf8'
  )
);
const info = rep.info(manifest.meta.rep, PHASES);
const { last } = info;

describe('the rep timeline (#758 D8), on the squat rep', () => {
  it('reads the rep', () => {
    expect(info.frames).toBeGreaterThan(100);
    expect(last).toBe(info.frames - 1);
  });

  it('Tick: advances, and stops on the last frame', () => {
    expect(rep.tick(10, 3, last)).toEqual({ frame: 13 });
    expect(rep.tick(last - 1, 5, last)).toEqual({
      frame: last,
      playing: false,
    });
    expect(rep.tick(last, 1, last)).toEqual({ frame: last, playing: false });
  });

  // #886 Reality Checker N6: landing exactly on the last frame stops there.
  it('Tick: a tick onto the last frame exactly stops on it', () => {
    expect(rep.tick(last - 1, 1, last)).toEqual({
      frame: last,
      playing: false,
    });
    expect(rep.tick(last - 3, 3, last)).toEqual({
      frame: last,
      playing: false,
    });
  });

  it('Play: restarts from 0 on the last frame, otherwise continues', () => {
    expect(rep.play(last, last)).toBe(0);
    expect(rep.play(42, last)).toBe(42);
  });

  it('Step: clamps at both ends', () => {
    expect(rep.step(0, -1, last)).toBe(0);
    expect(rep.step(last, 1, last)).toBe(last);
    expect(rep.step(10, 5, last)).toBe(15);
    expect(rep.clamp(-3, last)).toBe(0);
    expect(rep.clamp(last + 9, last)).toBe(last);
    expect(rep.clamp(2.6, last)).toBe(3);
  });

  it('has no rate change', () => {
    expect(rep.rateChange).toBeUndefined();
  });

  it('Pose: the position is s at the frame', () => {
    for (const f of [0, 1, last]) expect(rep.position(info, f)).toBe(info.s[f]);
  });

  it('Activation: position s, series from directionAt', () => {
    for (const f of [0, info.bottom - 1, info.bottom, last]) {
      expect(rep.series(info, f)).toBe(directionAt(info, f));
    }
    expect(rep.series(info, 0)).toBe(0);
    expect(rep.series(info, last)).toBe(1);
  });

  it('Phase jump: starts[code], through the reducer', () => {
    for (const code of PHASES.keys()) {
      expect(
        viewReducer(
          { frame: 7, playing: true },
          { type: 'phase', code, starts: info.starts },
          rep
        ).frame
      ).toBe(info.starts[code]);
    }
  });

  it('turns a time into a frame and back', () => {
    for (const f of [0, 1, last]) {
      expect(rep.frameAt(info, Number(rep.timeAt(info, f).toFixed(2)))).toBe(f);
    }
  });
});
