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

// The rowing cut: about 300 vertices of the real rowing stroke (python -m
// row build, then python -m row rowfixture; pipeline row/skinfixture.py),
// with their real weights, rest positions, frames and curves, and the
// positions the pipeline's own maths poses them to. Every array is a slice
// of the built one but the triangle strips, the curve indices and the curves
// kept, so posing these bytes here and matching them to 1e-5 m proves this
// runtime poses the stroke as the pipeline does, before the stroke's data
// reaches the web.
const DIR = join(process.cwd(), 'src/anatomy/utils/__tests__/fixtures/cycle');
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const toArrayBuffer = (b) =>
  b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);

const manifestBytes = readFileSync(join(DIR, 'row-cut-manifest.json'));
const manifest = JSON.parse(manifestBytes.toString('utf8'));
const expected = JSON.parse(
  readFileSync(join(DIR, 'row-skinning-fixture.json'), 'utf8')
);
const raw = Object.fromEntries(
  manifest.bins.map(({ id }) => [
    id,
    gunzipSync(readFileSync(join(DIR, `row-cut-${id}.bin`))),
  ])
);
const buffers = () =>
  Object.fromEntries(
    Object.entries(raw).map(([id, bytes]) => [id, toArrayBuffer(bytes)])
  );
const TOL = expected.tolerance_m;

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

describe('the row cut files', () => {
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

  it("declare the stroke's four sets with their deform kinds", () => {
    expect(
      Object.entries(manifest.meta.sets).map(([name, s]) => [name, s.deform])
    ).toEqual([
      ['cm', 'curve'],
      ['lb', 'dqs'],
      ['st', 'dqs'],
      ['sa', 'rigid'],
    ]);
    expect(Object.keys(expected.sets)).toEqual(Object.keys(manifest.meta.sets));
  });
});

describe('createPoser on the row cut', () => {
  const data = buffers();
  const poser = createPoser(manifest, data);
  const worst = {};

  afterAll(() => {
    // The record the build's evidence reads (spec-759 §7 V7): a figure well
    // under the tolerance that grows is a convention drifting, before it is
    // a failure.
    console.info(
      `row cut fixture, worst error per set (m): ${Object.entries(worst)
        .map(([name, e]) => `${name} ${e.toExponential(2)}`)
        .join(', ')}`
    );
  });

  it("builds the stroke's 49 samples and its sets, in order", () => {
    expect(poser.ns).toBe(49);
    expect(poser.sets.map((s) => s.name)).toEqual(['cm', 'lb', 'st', 'sa']);
    for (const set of poser.sets) {
      expect(set.pos === null).toBe(set.deform === 'rigid');
    }
  });

  it.each(expected.positions.map((x, k) => [x, k]))(
    'poses every set as the pipeline does at position %s',
    (x, k) => {
      poser.poseAt(x);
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
      expect(Object.keys(expected.frames[k])).toEqual(manifest.meta.frames);
      for (const [name, want] of Object.entries(expected.frames[k])) {
        const m = poser.matrixFor(name);
        want.forEach((value, i) =>
          expect(Math.abs(m[i] - value), name).toBeLessThanOrEqual(TOL)
        );
      }
    }
  );
});
