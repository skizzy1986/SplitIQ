// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { resolveSets } from '../sets.js';

const read = (path) =>
  JSON.parse(readFileSync(join(process.cwd(), path), 'utf8'));
const squat = read('src/squat/assets/squat-manifest.json');
const cycle = read(
  'src/anatomy/utils/__tests__/fixtures/cycle/cycle-manifest.json'
);

describe('resolveSets: a manifest that declares no sets', () => {
  const plans = resolveSets(squat);

  it('is the squat’s four sets, in today’s build order', () => {
    const { lbs } = squat.meta;
    expect(squat.meta.sets).toBeUndefined();
    expect(plans).toEqual([
      {
        name: 'cm',
        deform: 'curve',
        layer: 'muscles',
        mirror: true,
        nv: squat.meta.cm_nv,
        frame: null,
        frames: null,
        c: null,
        s: null,
        tw: true,
        frameError: 'Trunk frame',
      },
      {
        name: 'lb',
        deform: 'blend2',
        layer: 'muscles',
        mirror: true,
        nv: lbs.nv,
        frame: null,
        frames: lbs.frames,
        c: lbs.c,
        s: lbs.s,
        tw: false,
        frameError: 'Trunk frame',
      },
      {
        name: 'st',
        deform: 'rigid',
        layer: 'muscles',
        mirror: true,
        nv: squat.st_meta.nv,
        frame: 'thorax',
        frames: null,
        c: squat.st_meta.c,
        s: squat.st_meta.s,
        tw: true,
        frameError: 'Trunk frame',
      },
      {
        name: 'sa',
        deform: 'rigid',
        layer: 'muscles',
        mirror: false,
        nv: squat.sa_meta.nv,
        frame: 'thorax',
        frames: null,
        c: squat.sa_meta.c,
        s: squat.sa_meta.s,
        tw: true,
        frameError: 'Trunk frame',
      },
    ]);
  });

  it('takes its counts and frames from the data', () => {
    expect(plans.map((p) => p.nv)).toEqual([21394, 7759, 20275, 691]);
    expect(plans[1].frames).toBe(squat.meta.lbs.frames);
    expect(plans[1].frames).toHaveLength(7);
  });

  it('gives the trunk blend the lead-in its message has always had', () => {
    expect(plans.find((p) => p.name === 'lb').frameError).toBe('Trunk frame');
  });

  it('reads tendon weights from the _tw array: lb has none', () => {
    expect('lb_tw' in squat).toBe(false);
    expect(plans.map((p) => [p.name, p.tw])).toEqual([
      ['cm', true],
      ['lb', false],
      ['st', true],
      ['sa', true],
    ]);
    const without = { ...squat };
    delete without.st_tw;
    expect(resolveSets(without).find((p) => p.name === 'st').tw).toBe(false);
  });
});

describe('resolveSets: declared sets', () => {
  const plans = resolveSets(cycle);

  it('maps the declaration through, in key order', () => {
    const { sets } = cycle.meta;
    expect(plans.map((p) => p.name)).toEqual(Object.keys(sets));
    expect(plans.map((p) => p.name)).toEqual(['sk', 'sh', 'mu', 'tr', 'cu']);
    for (const p of plans) {
      const d = sets[p.name];
      expect(p).toEqual({
        name: p.name,
        deform: d.deform,
        layer: d.layer,
        mirror: d.mirror,
        nv: d.nv,
        frame: d.frame ?? null,
        frames: d.frames ?? null,
        c: d.c ?? null,
        s: d.s ?? null,
        tw: p.name === 'mu',
        frameError: `Set "${p.name}" frame`,
      });
    }
  });

  it('names the set in the message for a frame the data lacks', () => {
    expect(plans.find((p) => p.name === 'tr').frameError).toBe(
      'Set "tr" frame'
    );
  });

  it('does not use the default table once sets are declared, even none', () => {
    expect(resolveSets({ meta: { sets: {} } })).toEqual([]);
  });

  it('follows the order of the declaration, not of any table', () => {
    const reordered = {
      ...cycle,
      meta: {
        ...cycle.meta,
        sets: { cu: cycle.meta.sets.cu, sk: cycle.meta.sets.sk },
      },
    };
    expect(resolveSets(reordered).map((p) => p.name)).toEqual(['cu', 'sk']);
  });
});
