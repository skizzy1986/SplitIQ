import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { directionAt, frameAt, repInfo, timeAt } from '../rep.js';
import { SQUAT_MOVEMENT } from '../../../movements/squat/movement.js';

const manifest = JSON.parse(
  readFileSync(
    join(process.cwd(), 'src/squat/assets/squat-manifest.json'),
    'utf8'
  )
);
const rep = manifest.meta.rep;
const info = repInfo(rep, 5);

describe('repInfo', () => {
  it('rejects anything it cannot index safely', () => {
    const ok = { dt: 0.02, s: [0, 1, 0], ph: [0, 1, 1] };
    expect(repInfo(ok, 2)).not.toBeNull();
    expect(repInfo(null, 2)).toBeNull();
    expect(repInfo('rep', 2)).toBeNull();
    expect(repInfo({ ...ok, dt: undefined }, 2)).toBeNull();
    expect(repInfo({ ...ok, dt: 0 }, 2)).toBeNull();
    expect(repInfo({ ...ok, s: undefined }, 2)).toBeNull();
    expect(repInfo({ ...ok, ph: [0, 1] }, 2)).toBeNull();
    expect(repInfo({ ...ok, ph: [0, 1, 2] }, 2)).toBeNull();
    expect(repInfo({ ...ok, ph: [0, 1.5, 1] }, 2)).toBeNull();
    expect(repInfo({ ...ok, ph: [0, 0, 0] }, 2)).toBeNull();
    expect(repInfo({ dt: 0.02, s: [0], ph: [0] }, 1)).toBeNull();
  });

  it('reads the reference rep', () => {
    expect(info.frames).toBe(185);
    expect(info.last).toBe(184);
    expect(info.bottom).toBe(110);
    expect(info.starts).toEqual([0, 29, 101, 116, 157]);
  });
});

describe('frameAt / timeAt', () => {
  it('rounds to the nearest frame and clamps', () => {
    expect(frameAt(info, 2.44)).toBe(122);
    expect(frameAt(info, 2.45)).toBe(123);
    expect(frameAt(info, 0.29)).toBe(15);
    expect(frameAt(info, 99)).toBe(184);
    expect(frameAt(info, -1)).toBe(0);
    expect(frameAt(info, NaN)).toBe(0);
  });

  it('round-trips every frame through a two-decimal time', () => {
    for (let i = 0; i <= info.last; i++) {
      expect(frameAt(info, Number(timeAt(info, i).toFixed(2)))).toBe(i);
    }
  });
});

describe('directionAt', () => {
  it('turns at the first maximum of depth: 0 before it, 1 from it', () => {
    expect(directionAt(info, 0)).toBe(0);
    expect(directionAt(info, 109)).toBe(0);
    expect(directionAt(info, 110)).toBe(1);
    expect(directionAt(info, 184)).toBe(1);
  });

  it("holds no vocabulary: the squat's config names the two halves", () => {
    const { directions } = SQUAT_MOVEMENT.timeline;
    expect(directions[directionAt(info, 0)]).toBe('lowering');
    expect(directions[directionAt(info, 109)]).toBe('lowering');
    expect(directions[directionAt(info, 110)]).toBe('drive');
    expect(directions[directionAt(info, 184)]).toBe('drive');
  });

  it('reads a two-phase rep with its own two words', () => {
    const config = {
      phases: [{ name: 'Pull' }, { name: 'Return' }],
      timeline: { directions: ['pulling', 'returning'] },
    };
    // The peak is held for two frames: the turn is at the first of them.
    const pull = repInfo(
      { dt: 0.1, s: [0, 0.5, 1, 1, 0.4, 0], ph: [0, 0, 0, 1, 1, 1] },
      config.phases.length
    );
    expect(pull.bottom).toBe(2);
    expect(pull.starts).toEqual([0, 3]);
    const words = pull.s.map(
      (_, frame) => config.timeline.directions[directionAt(pull, frame)]
    );
    expect(words).toEqual([
      'pulling',
      'pulling',
      'returning',
      'returning',
      'returning',
      'returning',
    ]);
  });

  it('names no movement in its source', () => {
    const source = readFileSync(
      join(process.cwd(), 'src/anatomy/utils/rep.js'),
      'utf8'
    );
    expect(source).not.toMatch(/lowering|drive|squat/i);
  });
});
