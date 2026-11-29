import { frameAt, staticMatrices } from '../frames.js';

describe('frameAt', () => {
  it('lerps position, slerps rotation, per frame', () => {
    const s2 = Math.SQRT1_2;
    // Two samples, one frame: identity at origin → 90° about z at (2, 0, 0).
    const fr = new Float32Array([0, 0, 0, 0, 0, 0, 1, 2, 0, 0, 0, 0, s2, s2]);
    const out = frameAt(new Float32Array(16), fr, 1, 0, 1, 0.5);
    expect(out[12]).toBeCloseTo(1, 6);
    const c = Math.cos(Math.PI / 4);
    expect(out[0]).toBeCloseTo(c, 6);
    expect(out[1]).toBeCloseTo(c, 6);
  });
});

describe('frameAt with a position-and-quaternion output', () => {
  const s2 = Math.SQRT1_2;
  // Three samples of two frames, stored in opposite hemispheres at sample 1.
  const fr = new Float32Array([
    ...[0, 0, 0, 0, 0, 0, 1],
    ...[1, 2, 3, s2, 0, 0, s2],
    ...[2, 0, 0, 0, 0, s2, s2],
    ...[3, 2, 1, 0, -s2, 0, -s2],
    ...[4, 0, 0, 0, 0, 1, 0],
    ...[5, 2, 1, 0, 1, 0, 0],
  ]);

  it.each([
    [0, 1, 0.5],
    [0, 1, 0],
    [1, 2, 1],
    [1, 2, 0.25],
  ])('leaves the 4×4 output exactly as it is without one', (i0, i1, t) => {
    const plain = frameAt(new Float32Array(32), fr, 2, i0, i1, t);
    const pq = new Float64Array(14);
    const withPq = frameAt(new Float32Array(32), fr, 2, i0, i1, t, pq);
    expect([...withPq]).toEqual([...plain]);
    // Without it nothing but `out` is written, and nothing is returned else.
    expect(plain).toBeInstanceOf(Float32Array);
  });

  it('holds each frame’s interpolated position and quaternion', () => {
    const pq = new Float64Array(14);
    const out = frameAt(new Float32Array(32), fr, 2, 0, 1, 0.5, pq);
    expect([...pq.subarray(0, 3)]).toEqual([1, 0, 0]);
    expect([...pq.subarray(7, 10)]).toEqual([2, 2, 2]);
    // The matrix is the same position and quaternion, in Float32.
    for (const j of [0, 1]) {
      const [px, py, pz, x, y, z, w] = pq.subarray(j * 7, j * 7 + 7);
      expect(Math.hypot(x, y, z, w)).toBeCloseTo(1, 6);
      expect([...out.subarray(j * 16 + 12, j * 16 + 15)]).toEqual(
        [px, py, pz].map(Math.fround)
      );
      expect(out[j * 16]).toBe(Math.fround(1 - 2 * (y * y + z * z)));
      expect(out[j * 16 + 1]).toBe(Math.fround(2 * (x * y + w * z)));
    }
  });

  it('takes the stored sample itself at the ends of an interval', () => {
    const pq = new Float64Array(14);
    frameAt(new Float32Array(32), fr, 2, 0, 1, 1, pq);
    expect([...pq]).toEqual([...fr.subarray(14, 28)]);
    frameAt(new Float32Array(32), fr, 2, 1, 2, 0, pq);
    expect([...pq]).toEqual([...fr.subarray(14, 28)]);
  });
});

describe('staticMatrices', () => {
  it('transposes the manifest rows into column-major and prefixes @', () => {
    const rows = [
      [1, 2, 3, 4],
      [5, 6, 7, 8],
      [9, 10, 11, 12],
      [0, 0, 0, 1],
    ];
    const m = staticMatrices({ foot: rows })['@foot'];
    expect([...m.slice(0, 4)]).toEqual([1, 5, 9, 0]);
    expect([...m.slice(12)]).toEqual([4, 8, 12, 1]);
  });

  it('tolerates no static entries', () => {
    expect(staticMatrices(undefined)).toEqual({});
  });
});
