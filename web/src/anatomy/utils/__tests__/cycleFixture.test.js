// @vitest-environment node
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { afterAll } from 'vitest';
import { createPoser } from '../poseModel.js';
import { viewArray } from '../arrays.js';
import { dequantise } from '../dequantise.js';
import { transformPoint } from '../quat.js';
import { checkBuffers } from '../manifestBins.js';
import { checkCycleManifest } from '../manifestCycle.js';
import { checkSets } from '../manifestSets.js';

// The cycle fixture: a small two-bin dataset the pipeline writes (python -m
// row fixture, pipeline row/skinfixture.py) with one mesh set of each deform
// kind, and the positions the pipeline's own maths poses from it: the
// validated port of this runtime for frames, rigid, blend and curve sets, and
// core/dqs.py for dual quaternions. Posing the committed bytes here and
// matching them to 1e-5 m proves three things at once: this runtime's
// dual-quaternion skinning is core/dqs.py's, JS reads what Python writes, and
// a manifest that declares its sets poses with no squat array or frame name.
const DIR = join(process.cwd(), 'src/anatomy/utils/__tests__/fixtures/cycle');
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const toArrayBuffer = (b) =>
  b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);

const manifestBytes = readFileSync(join(DIR, 'cycle-manifest.json'));
const manifest = JSON.parse(manifestBytes.toString('utf8'));
const expected = JSON.parse(
  readFileSync(join(DIR, 'cycle-expected.json'), 'utf8')
);
const raw = Object.fromEntries(
  manifest.bins.map(({ id }) => [
    id,
    gunzipSync(readFileSync(join(DIR, `cycle-${id}.bin`))),
  ])
);
const buffers = () =>
  Object.fromEntries(
    Object.entries(raw).map(([id, bytes]) => [id, toArrayBuffer(bytes)])
  );
const TOL = expected.tolerance_m;
const { sets: declared } = manifest.meta;
const clone = (value) => JSON.parse(JSON.stringify(value));

// A set's posed vertices: the poser's buffer, or for a rigid set its frame
// applied to its rest positions, which is what the scene's mesh matrix does.
function posed(poser, data, set) {
  if (set.pos) return set.pos;
  const rest = dequantise(
    viewArray(manifest, data, `${set.name}_pos`),
    set.c,
    set.s
  );
  const m = poser.matrixFor(set.frame);
  const out = new Float32Array(rest.length);
  for (let i = 0; i < rest.length; i += 3) {
    transformPoint(m, 0, rest[i], rest[i + 1], rest[i + 2], out, i);
  }
  return out;
}
const worstError = (actual, want) => {
  let worst = 0;
  want.forEach((p, i) => {
    for (let r = 0; r < 3; r++) {
      worst = Math.max(worst, Math.abs(actual[i * 3 + r] - p[r]));
    }
  });
  return worst;
};

describe('the fixture files', () => {
  it('are the bytes the expected positions were computed from', () => {
    expect(sha(manifestBytes)).toBe(expected.inputs.manifest_sha256);
    expect(Object.keys(raw)).toEqual(Object.keys(expected.inputs.bins));
    for (const { id, rawBytes, rawSha256 } of manifest.bins) {
      const pinned = { rawBytes: raw[id].length, rawSha256: sha(raw[id]) };
      expect(expected.inputs.bins[id]).toEqual(pinned);
      expect({ rawBytes, rawSha256 }).toEqual(pinned);
    }
  });

  it('pass every check a cycle movement runs, before and after the download', () => {
    expect(checkCycleManifest(manifest)).toContain('frames');
    expect(() => checkSets(manifest)).not.toThrow();
    expect(() => checkBuffers(manifest, buffers())).not.toThrow();
  });

  it('declare one set of each deform kind and no squat name', () => {
    expect(
      Object.entries(declared).map(([name, s]) => [name, s.deform, s.layer])
    ).toEqual([
      ['sk', 'dqs', 'skin'],
      ['sh', 'dqs', 'clothes'],
      ['mu', 'rigid', 'muscles'],
      ['tr', 'blend2', 'muscles'],
      ['cu', 'curve', 'muscles'],
    ]);
    expect(manifest.meta.frames).not.toContain('thorax');
    for (const name of ['cm_c1', 'lb_pos', 'st_pos', 'sa_pos', 'st_meta']) {
      expect(manifest[name]).toBeUndefined();
    }
    expect(manifest.meta.lbs).toBeUndefined();
  });
});

describe('createPoser on a declared, two-bin cycle manifest', () => {
  const data = buffers();
  const poser = createPoser(manifest, data);
  const worst = {};

  afterAll(() => {
    // The record the build's stop rule reads: a figure well under the
    // tolerance that grows is a convention drifting, before it is a failure.
    console.info(
      `cycle fixture, worst error per set (m): ${Object.entries(worst)
        .map(([name, e]) => `${name} ${e.toExponential(2)}`)
        .join(', ')}`
    );
  });

  it('builds its sets from the declaration, in order', () => {
    expect(poser.ns).toBe(5);
    expect(poser.sets.map((s) => s.name)).toEqual(Object.keys(declared));
    for (const set of poser.sets) {
      expect(set.pos === null).toBe(set.deform === 'rigid');
      if (set.pos) {
        expect(set.pos).toBeInstanceOf(Float32Array);
        expect(set.pos).toHaveLength(set.nv * 3);
      }
    }
    expect(poser.sets.map((s) => s.tw)).toEqual([
      false,
      false,
      true,
      false,
      false,
    ]);
    // The squat's named buffers are the sets called cm and lb: absent here.
    expect(poser.cmPos).toBeUndefined();
    expect(poser.lbPos).toBeUndefined();
    expect(poser.cmCount).toBeUndefined();
    expect(poser.lbCount).toBeUndefined();
    expect(poser.curves).toHaveLength(2);
  });

  it.each(expected.positions.map((x, k) => [x, k]))(
    'poses every set as the pipeline does at position %s',
    (x, k) => {
      const d = poser.poseAt(x);
      expect(d.i1).toBe(d.i0 + 1);
      for (const set of poser.sets) {
        const want = expected.sets[set.name].expected[k];
        expect(want).toHaveLength(set.nv);
        const e = worstError(posed(poser, data, set), want);
        worst[set.name] = Math.max(worst[set.name] ?? 0, e);
        expect(e, `${set.name} at ${x}`).toBeLessThanOrEqual(TOL);
      }
    }
  );

  it.each(expected.positions.map((x, k) => [x, k]))(
    'gives every frame the matrix the pipeline does at position %s',
    (x, k) => {
      poser.poseAt(x);
      for (const [name, want] of Object.entries(expected.frames[k])) {
        const m = poser.matrixFor(name);
        want.forEach((value, i) =>
          expect(Math.abs(m[i] - value), name).toBeLessThanOrEqual(TOL)
        );
      }
    }
  );

  it.each(Object.entries(expected.cases))(
    'named case %s',
    (label, { set: name, vertex }) => {
      const set = poser.sets.find((s) => s.name === name);
      expected.positions.forEach((x, k) => {
        poser.poseAt(x);
        const want = expected.sets[name].expected[k][vertex];
        const at = set.pos.subarray(vertex * 3, vertex * 3 + 3);
        want.forEach((value, r) =>
          expect(Math.abs(at[r] - value), `${label} at ${x}`).toBeLessThan(TOL)
        );
      });
    }
  );

  it('leaves a vertex on the identity frame at its rest position', () => {
    const sk = poser.sets.find((s) => s.name === 'sk');
    const v = expected.cases.identity_root.vertex;
    const rest = dequantise(viewArray(manifest, data, 'sk_pos'), sk.c, sk.s);
    for (const x of expected.positions) {
      poser.poseAt(x);
      expect([...sk.pos.subarray(v * 3, v * 3 + 3)]).toEqual([
        ...rest.subarray(v * 3, v * 3 + 3),
      ]);
    }
  });

  it('poses a mirrored frame as the mirror image', () => {
    const set = poser.sets.find((s) => s.name === expected.mirror_set);
    expect(expected.mirror_pairs.length).toBeGreaterThan(0);
    for (const x of expected.positions) {
      poser.poseAt(x);
      for (const [i, j] of expected.mirror_pairs) {
        const a = set.pos.subarray(i * 3, i * 3 + 3);
        const b = set.pos.subarray(j * 3, j * 3 + 3);
        const e = Math.max(
          Math.abs(b[0] - a[0]),
          Math.abs(b[1] - a[1]),
          Math.abs(b[2] + a[2])
        );
        worst['mirror pairs'] = Math.max(worst['mirror pairs'] ?? 0, e);
        expect(e).toBeLessThanOrEqual(1e-6);
      }
    }
  });

  it('resolves a static transform, transposed from its rows', () => {
    const m = poser.matrixFor('@base');
    const rows = manifest.meta.static.base;
    expect([...m]).toEqual(
      [0, 1, 2, 3].flatMap((c) => rows.map((row) => Math.fround(row[c])))
    );
  });

  it('writes every pose into the same buffers', () => {
    const before = poser.sets.map((s) => s.pos);
    const { frames } = poser;
    poser.poseAt(0.4);
    poser.poseAt(0.9, { skin: false });
    expect(poser.sets.map((s) => s.pos)).toEqual(before);
    poser.sets.forEach((s, i) => expect(s.pos).toBe(before[i]));
    expect(poser.frames).toBe(frames);
  });
});

describe('layers the poser is told not to pose', () => {
  const byName = (poser) =>
    Object.fromEntries(poser.sets.map((s) => [s.name, s]));
  const copyOf = (poser) =>
    Object.fromEntries(
      poser.sets.filter((s) => s.pos).map((s) => [s.name, [...s.pos]])
    );
  const fresh = (x) => {
    const poser = createPoser(manifest, buffers());
    poser.poseAt(x);
    return copyOf(poser);
  };

  it.each([
    ['skin', ['sk']],
    ['clothes', ['sh']],
    ['muscles', ['tr', 'cu']],
  ])('keeps the %s buffers while the layer is hidden', (layer, names) => {
    const poser = createPoser(manifest, buffers());
    poser.poseAt(0.3);
    const before = copyOf(poser);
    poser.poseAt(0.8125, { [layer]: false });
    const after = copyOf(poser);
    const moved = fresh(0.8125);
    for (const name of Object.keys(before)) {
      if (names.includes(name)) expect(after[name]).toEqual(before[name]);
      else expect(after[name]).toEqual(moved[name]);
      expect(moved[name]).not.toEqual(before[name]);
    }
    // The frames are always posed: rigid sets and bones ride them.
    expect([...poser.matrixFor('chest')]).toEqual(
      (() => {
        const other = createPoser(manifest, buffers());
        other.poseAt(0.8125);
        return [...other.matrixFor('chest')];
      })()
    );
    // Shown again, it is posed at the current position before it is drawn.
    poser.poseAt(0.8125, { [layer]: true });
    expect(copyOf(poser)).toEqual(moved);
  });

  it('poses everything when told nothing, and nothing but frames when all are off', () => {
    const poser = createPoser(manifest, buffers());
    poser.poseAt(0.5);
    const before = copyOf(poser);
    poser.poseAt(0.125, { skin: false, clothes: false, muscles: false });
    expect(copyOf(poser)).toEqual(before);
    poser.poseAt(0.125, {});
    expect(copyOf(poser)).toEqual(fresh(0.125));
    expect(Object.keys(byName(poser))).toEqual(Object.keys(declared));
  });
});

describe('what the poser refuses', () => {
  const withBody = (edit) => {
    const data = buffers();
    edit((name) => viewArray(manifest, data, name));
    return data;
  };

  it('a dual-quaternion or blend frame that is not in meta.frames', () => {
    const m = clone(manifest);
    m.meta.sets.sk.frames[3] = 'nope';
    expect(() => createPoser(m, buffers())).toThrow(
      new Error('Set "sk" frame nope is not in meta.frames.')
    );
    const t = clone(manifest);
    t.meta.sets.tr.frames[1] = 'thorax';
    expect(() => createPoser(t, buffers())).toThrow(
      new Error('Set "tr" frame thorax is not in meta.frames.')
    );
  });

  it('a slot past the set’s frame list', () => {
    const data = withBody((A) => {
      A('sk_bi')[5 * 4 + 2] = 9;
    });
    expect(() => createPoser(manifest, data)).toThrow(
      new Error('Set "sk" vertex 5 names influence 9, past its 9 frames.')
    );
  });

  it('weights that do not sum to 255', () => {
    const data = withBody((A) => {
      A('sh_bw')[7 * 4] -= 1;
    });
    expect(() => createPoser(manifest, data)).toThrow(
      new Error('Set "sh" vertex 7 has weights summing to 254, not 255.')
    );
  });

  it('an array whose bin was not given', () => {
    const { body } = buffers();
    expect(() => createPoser(manifest, { body })).toThrow(
      new Error('Bin "motion" was not given for array "frames".')
    );
    const { motion } = buffers();
    expect(() => createPoser(manifest, { motion })).toThrow(
      new Error('Bin "body" was not given for array "sk_pos".')
    );
  });

  it('a set whose array is missing, and tables that do not match meta.S', () => {
    const m = clone(manifest);
    delete m.tr_i0;
    expect(() => createPoser(m, buffers())).toThrow(
      new Error('No array "tr_i0" in the manifest.')
    );
    const s = clone(manifest);
    s.meta.S = [0, 0.5, 1];
    expect(() => createPoser(s, buffers())).toThrow(
      new Error('Anatomy data shape mismatch: frames does not match meta.S.')
    );
    const c = clone(manifest);
    c.meta.curves[0].n += 1;
    expect(() => createPoser(c, buffers())).toThrow(
      new Error(
        'Anatomy data shape mismatch: the curve arrays does not match meta.S.'
      )
    );
    const g = clone(manifest);
    g.meta.curves[1].sig.pop();
    expect(() => createPoser(g, buffers())).toThrow(
      new Error(
        'Anatomy data shape mismatch: a curve sig table does not match meta.S.'
      )
    );
  });

  it('reads no curve table for a manifest with no curve set', () => {
    const m = clone(manifest);
    delete m.meta.sets.cu;
    delete m.meta.curves;
    delete m.cv_pos;
    delete m.cv_quat;
    const poser = createPoser(m, buffers());
    expect(poser.curves).toBeUndefined();
    expect(() => poser.poseAt(0.3)).not.toThrow();
    const none = clone(manifest);
    none.meta.sets = {};
    const bare = createPoser(none, buffers());
    expect(bare.sets).toEqual([]);
    expect(bare.poseAt(1)).toEqual({ i0: 3, i1: 4, t: 1 });
  });
});

describe('two sets of one deform kind', () => {
  it('poses a second curve set from the same curves', () => {
    // The same binding under a second name: both sets must land on the same
    // points, from curves that were posed once.
    const m = clone(manifest);
    for (const [key, entry] of Object.entries(manifest)) {
      if (key.startsWith('cu_')) m[key.replace('cu_', 'cz_')] = entry;
    }
    m.meta.sets = { cu: m.meta.sets.cu, cz: { ...m.meta.sets.cu } };
    expect(() => checkSets(m)).not.toThrow();
    const poser = createPoser(m, buffers());
    const [cu, cz] = poser.sets;
    expect(cz.pos).not.toBe(cu.pos);
    for (const x of [0.3, 0.8125]) {
      poser.poseAt(x);
      expect([...cz.pos]).toEqual([...cu.pos]);
    }
    const moved = [...cu.pos];
    poser.poseAt(0.125, { muscles: false });
    expect([...cu.pos]).toEqual(moved);
  });
});
