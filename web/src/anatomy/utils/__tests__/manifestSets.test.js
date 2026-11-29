// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkSets } from '../manifestSets.js';

const squatManifest = JSON.parse(
  readFileSync(
    join(process.cwd(), 'src/squat/assets/squat-manifest.json'),
    'utf8'
  )
);

const NV = 4;
const entry = (n, t) => ({ o: 0, n, t });
const quantised = { c: [0, 0.8, 0], s: 1e-4 };
// One valid set of each deform kind, four vertices and two triangles each.
const declared = () => ({
  mu_pos: entry(NV * 3, '<i2'),
  mu_idx: entry(6, '<u2'),
  mu_mid: entry(NV, '|u1'),
  tr_pos: entry(NV * 3, '<i2'),
  tr_i0: entry(NV, '|u1'),
  tr_w: entry(NV, '|u1'),
  tr_idx: entry(6, '<u4'),
  tr_mid: entry(NV, '|u1'),
  tr_tw: entry(NV, '|u1'),
  sk_pos: entry(NV * 3, '<i2'),
  sk_bi: entry(NV * 4, '|u1'),
  sk_bw: entry(NV * 4, '|u1'),
  sk_idx: entry(6, '<u2'),
  cu_c1: entry(NV, '|u1'),
  cu_c2: entry(NV, '|u1'),
  cu_w: entry(NV, '|u1'),
  cu_s1: entry(NV, '<u2'),
  cu_s2: entry(NV, '<u2'),
  cu_l1: entry(NV * 3, '<i2'),
  cu_l2: entry(NV * 3, '<i2'),
  cu_idx: entry(6, '<u2'),
  cu_mid: entry(NV, '|u1'),
  cv_pos: entry(30, '<i2'),
  cv_quat: entry(40, '<i2'),
  meta: {
    S: [0, 1],
    readout: [{}, {}],
    frames: ['root', 'chest', 'arm'],
    static: { base: [[1, 0, 0, 0]] },
    curves: [{ n: 5, K: 2, nseg: 4, sig: [1, 1] }],
    LQ: 0.00002,
    sets: {
      mu: {
        deform: 'rigid',
        layer: 'muscles',
        mirror: false,
        nv: NV,
        frame: 'chest',
        ...quantised,
      },
      tr: {
        deform: 'blend2',
        layer: 'muscles',
        mirror: false,
        nv: NV,
        frames: ['root', 'chest'],
        ...quantised,
      },
      sk: {
        deform: 'dqs',
        layer: 'skin',
        mirror: true,
        nv: NV,
        frames: ['root', 'chest', 'arm'],
        ...quantised,
      },
      cu: { deform: 'curve', layer: 'muscles', mirror: true, nv: NV },
    },
  },
});
const only = (name) => {
  const m = declared();
  m.meta.sets = { [name]: m.meta.sets[name] };
  return m;
};
// One spoiled copy of the valid declaration.
const failing = (spoil) => () => {
  const m = declared();
  spoil(m, m.meta.sets);
  checkSets(m);
};

describe('checkSets', () => {
  it('does nothing for a manifest that declares no sets: the real squat', () => {
    expect(squatManifest.meta.sets).toBeUndefined();
    expect(() => checkSets(squatManifest)).not.toThrow();
  });

  it.each(['mu', 'tr', 'sk', 'cu'])(
    'passes a valid %s declaration on its own',
    (name) => {
      expect(() => checkSets(only(name))).not.toThrow();
    }
  );

  it('passes all four together, and an empty declaration', () => {
    expect(() => checkSets(declared())).not.toThrow();
    expect(failing((m) => (m.meta.sets = {}))).not.toThrow();
  });

  it('meta.sets is an object', () => {
    expect(failing((m) => (m.meta.sets = []))).toThrow(
      new Error('meta.sets is not an object.')
    );
    expect(failing((m) => (m.meta.sets = null))).toThrow(
      new Error('meta.sets is not an object.')
    );
  });

  it.each(['Mu', '2a', 'm_u', '7', ''])(
    'a set name its arrays can use: %j',
    (name) => {
      expect(failing((m, sets) => (sets[name] = sets.mu))).toThrow(
        new Error(`Set "${name}" has a name its arrays cannot use.`)
      );
    }
  );

  it('a known deform kind', () => {
    expect(failing((m, sets) => (sets.mu.deform = 'lbs'))).toThrow(
      new Error('Set "mu" has unknown deform lbs.')
    );
    expect(failing((m, sets) => delete sets.mu.deform)).toThrow(
      new Error('Set "mu" has unknown deform undefined.')
    );
    expect(failing((m, sets) => (sets.mu = null))).toThrow(
      new Error('Set "mu" has unknown deform undefined.')
    );
  });

  it('a known layer', () => {
    expect(failing((m, sets) => (sets.sk.layer = 'skeleton'))).toThrow(
      new Error('Set "sk" has unknown layer skeleton.')
    );
    expect(failing((m, sets) => delete sets.sk.layer)).toThrow(
      new Error('Set "sk" has unknown layer undefined.')
    );
  });

  it.each([[0], [-4], [2.5], ['4'], [undefined]])(
    'a vertex count: %j',
    (nv) => {
      expect(failing((m, sets) => (sets.tr.nv = nv))).toThrow(
        new Error('Set "tr" has no vertex count (nv).')
      );
    }
  );

  // A set with no flag would be drawn on one side only, with no message.
  it.each([
    ['missing', (set) => delete set.mirror],
    ["the string 'false'", (set) => (set.mirror = 'false')],
    ['the number 1', (set) => (set.mirror = 1)],
    ['null', (set) => (set.mirror = null)],
  ])('a set says whether it is mirrored: %s', (_, spoil) => {
    for (const name of ['mu', 'tr', 'sk', 'cu']) {
      expect(failing((m, sets) => spoil(sets[name]))).toThrow(
        new Error(`Set "${name}" needs mirror true or false.`)
      );
    }
  });

  it('accepts mirror true and mirror false on any set', () => {
    for (const name of ['mu', 'tr', 'sk', 'cu']) {
      for (const mirror of [true, false]) {
        expect(
          failing((m, sets) => (sets[name].mirror = mirror))
        ).not.toThrow();
      }
    }
  });

  it('asks for the mirror flag after the vertex count and before the frames', () => {
    expect(
      failing((m, sets) => {
        delete sets.mu.mirror;
        delete sets.mu.nv;
      })
    ).toThrow(new Error('Set "mu" has no vertex count (nv).'));
    expect(
      failing((m, sets) => {
        delete sets.mu.mirror;
        delete sets.mu.frame;
      })
    ).toThrow(new Error('Set "mu" needs mirror true or false.'));
  });

  it('a rigid set needs a frame', () => {
    expect(failing((m, sets) => delete sets.mu.frame)).toThrow(
      new Error('Set "mu" needs a frame.')
    );
    expect(failing((m, sets) => (sets.mu.frame = ['chest']))).toThrow(
      new Error('Set "mu" needs a frame.')
    );
  });

  it('a blend2 set needs two frames or more, a dqs set 1 to 256', () => {
    expect(failing((m, sets) => (sets.tr.frames = ['root']))).toThrow(
      new Error('Set "tr" needs frames.')
    );
    expect(failing((m, sets) => delete sets.tr.frames)).toThrow(
      new Error('Set "tr" needs frames.')
    );
    expect(failing((m, sets) => (sets.sk.frames = []))).toThrow(
      new Error('Set "sk" needs frames.')
    );
    expect(failing((m, sets) => (sets.sk.frames = ['root', 3]))).toThrow(
      new Error('Set "sk" needs frames.')
    );
    expect(
      failing((m, sets) => (sets.sk.frames = new Array(257).fill('root')))
    ).toThrow(new Error('Set "sk" needs frames.'));
    expect(
      failing((m, sets) => (sets.sk.frames = new Array(256).fill('root')))
    ).not.toThrow();
    expect(failing((m, sets) => (sets.sk.frames = ['arm']))).not.toThrow();
  });

  it('every frame is in meta.frames, or for a rigid set a static', () => {
    expect(failing((m, sets) => (sets.mu.frame = 'thorax'))).toThrow(
      new Error('Set "mu" frame thorax is not in meta.frames.')
    );
    expect(failing((m, sets) => (sets.mu.frame = '@nope'))).toThrow(
      new Error('Set "mu" frame @nope is not in meta.frames.')
    );
    expect(failing((m, sets) => (sets.mu.frame = '@base'))).not.toThrow();
    expect(failing((m, sets) => (sets.tr.frames = ['root', 'thorax']))).toThrow(
      new Error('Set "tr" frame thorax is not in meta.frames.')
    );
    // A static is not a frame a blend can use.
    expect(failing((m, sets) => (sets.sk.frames = ['root', '@base']))).toThrow(
      new Error('Set "sk" frame @base is not in meta.frames.')
    );
    expect(failing((m) => delete m.meta.frames)).toThrow(
      new Error('Set "mu" frame chest is not in meta.frames.')
    );
    expect(
      failing((m, sets) => {
        delete m.meta.static;
        sets.mu.frame = '@base';
      })
    ).toThrow(new Error('Set "mu" frame @base is not in meta.frames.'));
  });

  it.each([
    ['no c', (set) => delete set.c],
    ['a short c', (set) => (set.c = [0, 0])],
    ['a c that is not numbers', (set) => (set.c = [0, '0.8', 0])],
    ['no s', (set) => delete set.s],
    ['an infinite s', (set) => (set.s = Infinity)],
  ])('rigid, blend2 and dqs sets are quantised: %s', (_, spoil) => {
    for (const name of ['mu', 'tr', 'sk']) {
      expect(failing((m, sets) => spoil(sets[name]))).toThrow(
        new Error(`Set "${name}" has no quantisation (c, s).`)
      );
    }
    // A curve set has no positions of its own to dequantise.
    expect(() => checkSets(only('cu'))).not.toThrow();
  });

  it.each([
    ['mu', 'pos', `${NV * 3} × <i2`],
    ['mu', 'mid', `${NV} × |u1`],
    ['tr', 'pos', `${NV * 3} × <i2`],
    ['tr', 'i0', `${NV} × |u1`],
    ['tr', 'w', `${NV} × |u1`],
    ['tr', 'mid', `${NV} × |u1`],
    ['sk', 'pos', `${NV * 3} × <i2`],
    ['sk', 'bi', `${NV * 4} × |u1`],
    ['sk', 'bw', `${NV * 4} × |u1`],
    ['cu', 'c1', `${NV} × |u1`],
    ['cu', 'c2', `${NV} × |u1`],
    ['cu', 'w', `${NV} × |u1`],
    ['cu', 's1', `${NV} × <u2`],
    ['cu', 's2', `${NV} × <u2`],
    ['cu', 'l1', `${NV * 3} × <i2`],
    ['cu', 'l2', `${NV * 3} × <i2`],
    ['cu', 'mid', `${NV} × |u1`],
  ])('set %s needs its %s array', (name, key, as) => {
    const message = `Set "${name}" needs array "${name}_${key}" as ${as}.`;
    const array = `${name}_${key}`;
    expect(failing((m) => delete m[array])).toThrow(new Error(message));
    expect(failing((m) => (m[array].n += 1))).toThrow(new Error(message));
    expect(failing((m) => (m[array].t = '<f4'))).toThrow(new Error(message));
  });

  it('tendon weights are optional, and checked when they are there', () => {
    expect('mu_tw' in declared()).toBe(false);
    expect(failing((m) => (m.tr_tw.n = NV - 1))).toThrow(
      new Error(`Set "tr" needs array "tr_tw" as ${NV} × |u1.`)
    );
    expect(failing((m) => (m.sk_tw = entry(NV, '<u2')))).toThrow(
      new Error(`Set "sk" needs array "sk_tw" as ${NV} × |u1.`)
    );
  });

  it('a skin or clothes set has no muscle ids', () => {
    expect('sk_mid' in declared()).toBe(false);
    expect(failing((m, sets) => (sets.sk.layer = 'clothes'))).not.toThrow();
    expect(failing((m, sets) => (sets.sk.layer = 'muscles'))).toThrow(
      new Error(`Set "sk" needs array "sk_mid" as ${NV} × |u1.`)
    );
  });

  it.each([
    ['missing', (m) => delete m.mu_idx],
    ['of bytes', (m) => (m.mu_idx.t = '|u1')],
    ['not whole triangles', (m) => (m.mu_idx.n = 7)],
    ['without a count', (m) => delete m.mu_idx.n],
  ])('the index array is whole triangles: %s', (_, spoil) => {
    expect(failing(spoil)).toThrow(
      new Error(
        'Set "mu" needs array "mu_idx" as whole triangles of <u2 or <u4.'
      )
    );
  });

  it.each([
    ['no meta.curves', (m) => delete m.meta.curves],
    ['no meta.LQ', (m) => delete m.meta.LQ],
    ['no cv_pos', (m) => delete m.cv_pos],
    ['no cv_quat', (m) => delete m.cv_quat],
  ])('a curve set needs the curve table: %s', (_, spoil) => {
    expect(failing(spoil)).toThrow(
      new Error(
        'Set "cu" is curve-skinned, but the manifest has no curve table.'
      )
    );
    // Only a curve set needs it.
    const m = declared();
    delete m.meta.sets.cu;
    spoil(m);
    expect(() => checkSets(m)).not.toThrow();
  });

  it('passes the sets the pipeline declares, one of each deform kind', () => {
    const manifest = JSON.parse(
      readFileSync(
        join(
          process.cwd(),
          'src/anatomy/utils/__tests__/fixtures/cycle/cycle-manifest.json'
        ),
        'utf8'
      )
    );
    const { sets } = manifest.meta;
    expect(Object.keys(sets)).toEqual(['sk', 'sh', 'mu', 'tr', 'cu']);
    expect(new Set(Object.values(sets).map((set) => set.deform))).toEqual(
      new Set(['rigid', 'blend2', 'curve', 'dqs'])
    );
    expect(new Set(Object.values(sets).map((set) => set.layer))).toEqual(
      new Set(['muscles', 'skin', 'clothes'])
    );
    expect(() => checkSets(manifest)).not.toThrow();
  });
});
