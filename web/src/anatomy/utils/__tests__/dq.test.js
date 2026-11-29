// @vitest-environment node
import { checkInfluences, dualQuats, skinDualQuat } from '../dq.js';
import { composeColumnMajor, transformPoint } from '../quat.js';

// Frames as [px, py, pz, qx, qy, qz, qw], seven numbers each.
const S = Math.SQRT1_2;
const IDENTITY = [0, 0, 0, 0, 0, 0, 1];
const QUARTER_Z = [0.3, -0.2, 0.5, 0, 0, S, S]; // 90° about z, then a shift
const THIRD = [-0.1, 0.4, 0.2, 0.5, 0.5, 0.5, 0.5]; // 120° about (1, 1, 1)
const HALF_X = [0, 0, 0, 1, 0, 0, 0]; // 180° about x

const dq = (...frames) =>
  dualQuats(
    new Float64Array(frames.length * 8),
    new Float64Array(frames.flat()),
    frames.length
  );
const identitySlots = (n) => Array.from({ length: n }, (_, j) => j);
// One vertex with the given slots: [[frame, weight], ...], padded as stored.
const skin = (rest, slots, frames, map = identitySlots(frames.length)) => {
  const padded = [...slots];
  while (padded.length < 4) padded.push([slots[0][0], 0]);
  return skinDualQuat(
    new Float32Array(3),
    new Float32Array(rest),
    new Uint8Array(padded.map(([frame]) => frame)),
    new Uint8Array(padded.map(([, weight]) => weight)),
    map,
    dq(...frames),
    1
  );
};
const byMatrix = (frame, rest) => {
  const m = composeColumnMajor(new Float64Array(16), 0, ...frame);
  return transformPoint(m, 0, ...rest, [0, 0, 0]);
};
const near = (actual, want, tol = 1e-6) =>
  want.forEach((v, r) => expect(Math.abs(actual[r] - v)).toBeLessThan(tol));

describe('dualQuats', () => {
  it('keeps the quaternion as the real part and halves (p, 0) ⊗ q into the dual', () => {
    const out = dq(IDENTITY, [1, 2, 3, 0, 0, 0, 1], [1, 2, 3, 1, 0, 0, 0]);
    expect([...out.subarray(0, 8)]).toEqual([0, 0, 0, 1, 0, 0, 0, -0]);
    // q = 1: the dual part is p / 2.
    expect([...out.subarray(8, 16)]).toEqual([0, 0, 0, 1, 0.5, 1, 1.5, -0]);
    // q = i: (p, 0) ⊗ i = (0, pz, −py, −px), halved.
    expect([...out.subarray(16, 24)]).toEqual([1, 0, 0, 0, 0, 1.5, -1, -0.5]);
  });

  it('writes into the buffer it is given', () => {
    const out = new Float64Array(8);
    expect(dualQuats(out, new Float64Array(IDENTITY), 1)).toBe(out);
  });
});

describe('skinDualQuat', () => {
  const REST = [0.25, -0.5, 0.75];

  it('leaves a vertex on the identity frame at rest', () => {
    expect([...skin(REST, [[0, 255]], [IDENTITY])]).toEqual(REST);
  });

  it('moves a vertex with one influence as the frame’s matrix does', () => {
    for (const frame of [QUARTER_Z, THIRD, HALF_X]) {
      near(skin(REST, [[0, 255]], [frame]), byMatrix(frame, REST));
    }
    // 90° about z takes (x, y) to (−y, x).
    near(skin([1, 0, 0], [[0, 255]], [QUARTER_Z]), [0.3, 0.8, 0.5]);
  });

  it('blends two frames that are the same frame into that frame', () => {
    near(
      skin(
        REST,
        [
          [0, 128],
          [1, 127],
        ],
        [THIRD, THIRD]
      ),
      byMatrix(THIRD, REST)
    );
  });

  it('gives the same result for q and −q, as pivot or as influence', () => {
    const negated = (f) => [f[0], f[1], f[2], -f[3], -f[4], -f[5], -f[6]];
    const slots = [
      [0, 153],
      [1, 102],
    ];
    const want = skin(REST, slots, [QUARTER_Z, THIRD]);
    near(skin(REST, slots, [QUARTER_Z, negated(THIRD)]), want, 1e-7);
    near(skin(REST, slots, [negated(QUARTER_Z), THIRD]), want, 1e-7);
    near(skin(REST, slots, [negated(QUARTER_Z), negated(THIRD)]), want, 1e-7);
    // And it is a real blend: neither frame alone.
    const alone = byMatrix(QUARTER_Z, REST);
    expect(Math.abs(want[0] - alone[0])).toBeGreaterThan(1e-3);
  });

  it('counts a dot of exactly zero as +1', () => {
    // The pivot is the identity and the other frame is 180° about x: their
    // quaternions' dot is exactly 0. With +1 the blend (0.4, 0, 0, 0.6)
    // turns about +x by 2·atan2(0.4, 0.6); with −1 it would turn the other
    // way, and z would be negative.
    const out = skin(
      [0, 1, 0],
      [
        [0, 153],
        [1, 102],
      ],
      [IDENTITY, HALF_X]
    );
    const a = 2 * Math.atan2(0.4, 0.6);
    near(out, [0, Math.cos(a), Math.sin(a)]);
    expect(out[2]).toBeGreaterThan(0.5);
  });

  it('takes slot 0 as the pivot, whatever the other weights', () => {
    // Three frames whose quaternions are pairwise in opposite hemispheres
    // (0°, 240° and 480° about x): each pivot gives a different blend, so
    // the order of equal weights decides the result.
    const h = Math.sqrt(3) / 2;
    const frames = [
      [0.1, 0, 0, 0, 0, 0, 1],
      [0, 0.2, 0, h, 0, 0, -0.5],
      [0, 0, 0.3, -h, 0, 0, -0.5],
    ];
    const first = skin(
      REST,
      [0, 1, 2].map((f) => [f, 85]),
      frames
    );
    const second = skin(
      REST,
      [1, 0, 2].map((f) => [f, 85]),
      frames
    );
    const third = skin(
      REST,
      [2, 0, 1].map((f) => [f, 85]),
      frames
    );
    const gap = (a, b) =>
      Math.max(...[0, 1, 2].map((r) => Math.abs(a[r] - b[r])));
    expect(gap(first, second)).toBeGreaterThan(1e-3);
    expect(gap(first, third)).toBeGreaterThan(1e-3);
    expect(gap(second, third)).toBeGreaterThan(1e-3);
    // The other two slots' order does not matter.
    near(
      skin(
        REST,
        [0, 2, 1].map((f) => [f, 85]),
        frames
      ),
      first,
      1e-7
    );
  });

  it('ignores a zero-weight slot, whatever its index', () => {
    const frames = [QUARTER_Z, THIRD];
    const out = skinDualQuat(
      new Float32Array(3),
      new Float32Array(REST),
      new Uint8Array([1, 0, 200, 7]),
      new Uint8Array([255, 0, 0, 0]),
      identitySlots(2),
      dq(...frames),
      1
    );
    near(out, byMatrix(THIRD, REST));
  });

  it('maps the set’s frame list to slots in the frame table', () => {
    // The set lists two frames; in the table they sit at 2 and 0.
    const out = skin(REST, [[0, 255]], [IDENTITY, QUARTER_Z, THIRD], [2, 0]);
    near(out, byMatrix(THIRD, REST));
    const other = skin(REST, [[1, 255]], [IDENTITY, QUARTER_Z, THIRD], [2, 0]);
    expect([...other]).toEqual([...new Float32Array(REST)]);
  });

  it('skins every vertex into the buffer it is given, and leaves its inputs as they were', () => {
    const rest = new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1]);
    const out = new Float32Array(9);
    const table = dq(IDENTITY, QUARTER_Z);
    const snapshot = [...table];
    const bi = new Uint8Array([0, 0, 0, 0, 1, 1, 1, 1, 1, 0, 1, 1]);
    const bw = new Uint8Array([255, 0, 0, 0, 255, 0, 0, 0, 128, 127, 0, 0]);
    expect(skinDualQuat(out, rest, bi, bw, [0, 1], table, 3)).toBe(out);
    expect([...out.subarray(0, 3)]).toEqual([1, 0, 0]);
    near(out.subarray(3, 6), byMatrix(QUARTER_Z, [0, 1, 0]));
    expect([...table]).toEqual(snapshot);
    expect([...rest]).toEqual([1, 0, 0, 0, 1, 0, 0, 0, 1]);
    // Only `count` vertices are written.
    const partial = new Float32Array(9).fill(9);
    skinDualQuat(partial, rest, bi, bw, [0, 1], table, 2);
    expect([...partial.subarray(6)]).toEqual([9, 9, 9]);
  });
});

describe('checkInfluences', () => {
  const bi = () => new Uint8Array([0, 1, 2, 0, 2, 2, 2, 2]);
  const bw = () => new Uint8Array([128, 100, 27, 0, 255, 0, 0, 0]);

  it('passes slots that name the set’s frames and sum to 255', () => {
    expect(() => checkInfluences('sk', bi(), bw(), 3, 2)).not.toThrow();
  });

  it('refuses an influence past the set’s frames', () => {
    expect(() => checkInfluences('sk', bi(), bw(), 2, 2)).toThrow(
      new Error('Set "sk" vertex 0 names influence 2, past its 2 frames.')
    );
    const padded = bi();
    padded[7] = 3;
    expect(() => checkInfluences('sk', padded, bw(), 3, 2)).toThrow(
      new Error('Set "sk" vertex 1 names influence 3, past its 3 frames.')
    );
  });

  it('refuses weights that do not sum to 255', () => {
    const light = bw();
    light[2] = 26;
    expect(() => checkInfluences('sh', bi(), light, 3, 2)).toThrow(
      new Error('Set "sh" vertex 0 has weights summing to 254, not 255.')
    );
    const heavy = bw();
    heavy[5] = 1;
    expect(() => checkInfluences('sh', bi(), heavy, 3, 2)).toThrow(
      new Error('Set "sh" vertex 1 has weights summing to 256, not 255.')
    );
    // Only `count` vertices are checked.
    expect(() => checkInfluences('sh', bi(), heavy, 3, 1)).not.toThrow();
  });
});
