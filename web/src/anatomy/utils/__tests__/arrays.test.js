import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { arrayEntries, DTYPES, isArrayEntry, viewArray } from '../arrays.js';
import { DATA_ASSET } from '../../../squat/constants/dataAsset.js';

const ASSETS = join(process.cwd(), 'src/squat/assets');
const manifest = JSON.parse(
  readFileSync(join(ASSETS, 'squat-manifest.json'), 'utf8')
);

describe('manifest array readers', () => {
  const tiny = {
    a: { o: 0, n: 2, t: '<f4' },
    b: { o: 8, n: 4, t: '|u1' },
    meta: { S: [0, 1], readout: [{}, {}] },
  };
  const buf = new ArrayBuffer(16);

  it('maps every dtype the pipeline writes', () => {
    expect(Object.keys(DTYPES).sort()).toEqual(
      ['<f4', '<i2', '<u2', '<u4', '|i1', '|u1'].sort()
    );
  });

  it('tells an array entry from plain data', () => {
    expect(isArrayEntry(tiny.a)).toBe(true);
    expect(isArrayEntry(tiny.meta)).toBe(false);
    expect(isArrayEntry(null)).toBe(false);
    expect(isArrayEntry('a')).toBe(false);
    expect(arrayEntries(tiny).map(([k]) => k)).toEqual(['a', 'b']);
  });

  it('views an array without copying', () => {
    const a = viewArray(tiny, buf, 'a');
    expect(a).toBeInstanceOf(Float32Array);
    expect(a.buffer).toBe(buf);
    expect(a.length).toBe(2);
  });

  it('rejects a missing name, a bad dtype, misalignment and overrun', () => {
    expect(() => viewArray(tiny, buf, 'meta')).toThrow(/No array/);
    expect(() => viewArray({ x: { o: 0, n: 1, t: '<f8' } }, buf, 'x')).toThrow(
      /unknown dtype/
    );
    expect(() => viewArray({ x: { o: 2, n: 1, t: '<f4' } }, buf, 'x')).toThrow(
      /misaligned/
    );
    expect(() => viewArray({ x: { o: 8, n: 4, t: '<f4' } }, buf, 'x')).toThrow(
      /past the end/
    );
  });

  it('indexes the real decompressed data exactly', () => {
    const raw = gunzipSync(readFileSync(join(ASSETS, 'squat-anatomy.bin')));
    expect(raw.length).toBe(DATA_ASSET.bin.rawBytes);
    const buffer = raw.buffer.slice(
      raw.byteOffset,
      raw.byteOffset + raw.byteLength
    );
    const frames = viewArray(manifest, buffer, 'frames');
    expect(frames.length).toBe(41 * 11 * 7);
    for (const [name] of arrayEntries(manifest)) {
      expect(() => viewArray(manifest, buffer, name)).not.toThrow();
    }
  });
});

describe('an entry, by the Python predicate', () => {
  const buf = new ArrayBuffer(16);

  it('counts {o, t} as an entry and reports its missing n', () => {
    const m = { x: { o: 0, t: '<f4' } };
    expect(isArrayEntry(m.x)).toBe(true);
    expect(isArrayEntry({ o: 0, n: 1 })).toBe(false);
    expect(arrayEntries(m).map(([k]) => k)).toEqual(['x']);
    expect(() => viewArray(m, buf, 'x')).toThrow(
      new Error('Array "x" has no n.')
    );
  });

  it('keeps its exact messages', () => {
    expect(() => viewArray({ meta: {} }, buf, 'meta')).toThrow(
      new Error('No array "meta" in the manifest.')
    );
    expect(() => viewArray({}, buf, 'x')).toThrow(
      new Error('No array "x" in the manifest.')
    );
    expect(() => viewArray({ x: { o: 0, n: 1, t: '<f8' } }, buf, 'x')).toThrow(
      new Error('Array "x" has unknown dtype <f8.')
    );
    expect(() => viewArray({ x: { o: 2, n: 1, t: '<f4' } }, buf, 'x')).toThrow(
      new Error('Array "x" is misaligned for <f4.')
    );
    expect(() => viewArray({ x: { o: 8, n: 4, t: '<f4' } }, buf, 'x')).toThrow(
      new Error('Array "x" runs past the end of the data.')
    );
  });

  it('refuses an inherited name as a dtype', () => {
    expect(() =>
      viewArray({ x: { o: 0, n: 1, t: 'constructor' } }, buf, 'x')
    ).toThrow(new Error('Array "x" has unknown dtype constructor.'));
  });
});

describe('viewArray over several bins', () => {
  const lock = [
    { id: 'body', rawBytes: 16, rawSha256: 'a'.repeat(64) },
    { id: 'motion', rawBytes: 24, rawSha256: 'b'.repeat(64) },
  ];
  const twoBins = () => ({
    pos: { o: 8, n: 2, t: '<f4', b: 'body' },
    curve: { o: 4, n: 5, t: '<f4', b: 'motion' },
    meta: { S: [0, 1], readout: [{}, {}] },
    bins: lock,
  });
  const buffers = () => ({
    body: new ArrayBuffer(16),
    motion: new ArrayBuffer(24),
  });

  it('views each array in its own bin, at its offset, without copying', () => {
    const data = buffers();
    new Float32Array(data.body)[2] = 1.5;
    new Float32Array(data.motion)[1] = -2.5;
    const pos = viewArray(twoBins(), data, 'pos');
    expect(pos).toBeInstanceOf(Float32Array);
    expect(pos.buffer).toBe(data.body);
    expect(pos.byteOffset).toBe(8);
    expect(pos).toHaveLength(2);
    expect(pos[0]).toBe(1.5);
    const curve = viewArray(twoBins(), data, 'curve');
    expect(curve.buffer).toBe(data.motion);
    expect(curve.byteOffset).toBe(4);
    expect(curve).toHaveLength(5);
    expect(curve[0]).toBe(-2.5);
  });

  it('fails an entry with no bin', () => {
    const m = twoBins();
    delete m.pos.b;
    expect(() => viewArray(m, buffers(), 'pos')).toThrow(
      new Error('Array "pos" has no bin.')
    );
  });

  it('fails a bin that was not given', () => {
    expect(() =>
      viewArray(twoBins(), { body: new ArrayBuffer(16) }, 'curve')
    ).toThrow(new Error('Bin "motion" was not given for array "curve".'));
  });

  it('fails an entry that runs past the end of its bin', () => {
    const m = twoBins();
    m.curve.n = 6;
    expect(() => viewArray(m, buffers(), 'curve')).toThrow(
      new Error('Array "curve" runs past the end of bin "motion".')
    );
    // It would fit the other bin: the bounds are the entry's own bin's.
    m.pos.n = 3;
    expect(() => viewArray(m, buffers(), 'pos')).toThrow(
      new Error('Array "pos" runs past the end of bin "body".')
    );
  });

  it('reads the one buffer when a one-bin manifest entry carries b', () => {
    const m = twoBins();
    delete m.bins;
    const one = new ArrayBuffer(16);
    const pos = viewArray(m, one, 'pos');
    expect(pos.buffer).toBe(one);
    expect(pos.byteOffset).toBe(8);
  });
});
