// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { checkBuffer, checkEntries, checkManifest } from '../manifest.js';
import { arrayEntries } from '../arrays.js';

const ASSETS = join(process.cwd(), 'src/squat/assets');
const squatManifest = JSON.parse(
  readFileSync(join(ASSETS, 'squat-manifest.json'), 'utf8')
);

// The squat's form: one bin, no ids.
const tiny = () => ({
  a: { o: 0, n: 2, t: '<f4' },
  b: { o: 8, n: 4, t: '|u1' },
  meta: { S: [0, 1], readout: [{}, {}] },
});
// The Python writer's two-bin form, which this module refuses: it is checked
// by manifestBins.js.
const twoBins = () => ({
  pos: { o: 0, n: 4, t: '<f4', b: 'body' },
  idx: { o: 16, n: 8, t: '<u2', b: 'body' },
  curve: { o: 0, n: 6, t: '<f4', b: 'motion' },
  meta: {
    timeline: 'cycle',
    S: [0, 0.5],
    readout: [{}, {}],
    stroke: { catch: 0, finish: 0.5 },
  },
  bins: [
    { id: 'body', rawBytes: 32, rawSha256: 'a'.repeat(64) },
    { id: 'motion', rawBytes: 24, rawSha256: '0123456789abcdef'.repeat(4) },
  ],
});

describe('checkManifest: the rep timeline in one bin', () => {
  it('passes the tiny manifest, with and without a buffer', () => {
    expect(checkManifest(tiny(), 'rep')).toEqual(['a', 'b']);
    expect(() => checkBuffer(tiny(), new ArrayBuffer(12))).not.toThrow();
  });

  it('passes the real squat manifest and bin, 71 arrays', () => {
    const raw = gunzipSync(readFileSync(join(ASSETS, 'squat-anatomy.bin')));
    const buffer = raw.buffer.slice(
      raw.byteOffset,
      raw.byteOffset + raw.byteLength
    );
    expect(checkManifest(squatManifest, 'rep')).toHaveLength(71);
    expect(() => checkBuffer(squatManifest, buffer)).not.toThrow();
  });

  it("keeps today's four messages", () => {
    expect(() => checkManifest(null, 'rep')).toThrow(
      'The manifest is not an object.'
    );
    expect(() => checkManifest({}, 'rep')).toThrow(
      'The manifest has no usable meta.'
    );
    expect(() =>
      checkManifest({ meta: { S: [0], readout: 1 } }, 'rep')
    ).toThrow('The manifest has no usable meta.');
    expect(() =>
      checkManifest({ meta: { S: [0, 1], readout: [{}] } }, 'rep')
    ).toThrow('The manifest readout does not match its depth samples.');
    expect(() =>
      checkManifest({ meta: { S: [0], readout: [{}] } }, 'rep')
    ).toThrow('The manifest lists no arrays.');
  });
});

describe('checkManifest: the timeline kind', () => {
  // The kind is the caller's literal, so it is not checked on its own: a
  // mistyped one can only disagree with the data.
  it('a mistyped kind reads as a mismatch', () => {
    expect(() => checkManifest(tiny(), 'stroke')).toThrow(
      new Error('The manifest is a rep timeline, not stroke.')
    );
    expect(() => checkManifest(tiny())).toThrow(
      new Error('The manifest is a rep timeline, not undefined.')
    );
    const unknown = tiny();
    unknown.meta.timeline = 'lap';
    expect(() => checkManifest(unknown, 'rep')).toThrow(
      new Error('The manifest is a lap timeline, not rep.')
    );
  });

  it('fails a cycle manifest read as a rep, and passes one with no timeline', () => {
    const cycle = tiny();
    cycle.meta.timeline = 'cycle';
    expect(() => checkManifest(cycle, 'rep')).toThrow(
      'The manifest is a cycle timeline, not rep.'
    );
    expect(tiny().meta.timeline).toBeUndefined();
    expect(() => checkManifest(tiny(), 'rep')).not.toThrow();
  });

  it('requires meta.timeline for a cycle', () => {
    expect(() => checkManifest(tiny(), 'cycle')).toThrow(
      'The manifest is a rep timeline, not cycle.'
    );
    const m = tiny();
    m.meta.timeline = 'cycle';
    expect(checkManifest(m, 'cycle')).toEqual(['a', 'b']);
  });
});

describe('checkManifest: array entries', () => {
  const withEntry = (entry) => ({ ...tiny(), a: { ...tiny().a, ...entry } });

  it('counts {o, t} as an entry, by the Python predicate, and requires its n', () => {
    const m = { ...tiny(), c: { o: 12, t: '|u1' } };
    expect(arrayEntries(m).map(([k]) => k)).toEqual(['a', 'b', 'c']);
    expect(() => checkManifest(m, 'rep')).toThrow('Array "c" has no n.');
  });

  it('ignores what is not an object with o and t', () => {
    const m = {
      ...tiny(),
      noT: { o: 0, n: 1 },
      list: [1, 2],
      nothing: null,
      word: 'o t',
    };
    expect(arrayEntries(m).map(([k]) => k)).toEqual(['a', 'b']);
    expect(checkEntries(m, 'rep').map(([k]) => k)).toEqual(['a', 'b']);
  });

  it('selects the same arrays in the squat manifest as the array readers', () => {
    expect(checkEntries(squatManifest, 'rep')).toEqual(
      arrayEntries(squatManifest)
    );
  });

  it.each([
    [{ o: -4 }],
    [{ o: 1.5 }],
    [{ o: '4' }],
    [{ n: -1 }],
    [{ n: 2.5 }],
    [{ n: null }],
  ])('refuses a negative or non-integer offset or count: %j', (entry) => {
    expect(() => checkManifest(withEntry(entry), 'rep')).toThrow(
      'Array "a" has a negative or non-integer offset or count.'
    );
  });

  it('refuses an unknown dtype, inherited names included', () => {
    expect(() => checkManifest(withEntry({ t: '<f8' }), 'rep')).toThrow(
      'Array "a" has unknown dtype <f8.'
    );
    expect(() => checkManifest(withEntry({ t: 'constructor' }), 'rep')).toThrow(
      'Array "a" has unknown dtype constructor.'
    );
  });

  it('refuses a misaligned offset', () => {
    expect(() => checkManifest(withEntry({ o: 2 }), 'rep')).toThrow(
      'Array "a" is misaligned for <f4.'
    );
  });
});

describe('one bin', () => {
  it('fails an entry that names a bin when there is no lock', () => {
    const m = tiny();
    m.b.b = 'body';
    expect(() => checkManifest(m, 'rep')).toThrow(
      'Array "b" names bin "body", but the manifest has no bins lock.'
    );
  });

  it('fails an entry past the end of the buffer', () => {
    expect(() => checkBuffer(tiny(), new ArrayBuffer(11))).toThrow(
      'Array "b" runs past the end of the data.'
    );
  });

  it('checkBuffer refuses a locked manifest', () => {
    expect(() => checkBuffer(twoBins(), new ArrayBuffer(64))).toThrow(
      'The manifest locks its bins.'
    );
  });

  it('refuses a locked manifest read as one bin', () => {
    expect(() => checkManifest(twoBins(), 'cycle')).toThrow(
      new Error('The manifest locks its bins.')
    );
    // The shared rules still ran, and passed.
    expect(checkEntries(twoBins(), 'cycle').map(([k]) => k)).toEqual([
      'pos',
      'idx',
      'curve',
    ]);
  });
});

// What runs before the squat's first paint must not pull in the lock, the
// cycle rules or the typed-array reader (#757).
describe('what the one-bin check imports', () => {
  const SPECIFIER = /(?:\bfrom|\bimport)\s*\(?\s*['"]([^'"]+)['"]/g;
  const importsOf = (path) =>
    [
      ...readFileSync(join(process.cwd(), path), 'utf8').matchAll(SPECIFIER),
    ].map((m) => m[1]);

  it('manifest.js imports only entries.js', () => {
    expect(importsOf('src/anatomy/utils/manifest.js')).toEqual([
      './entries.js',
    ]);
    expect(importsOf('src/anatomy/utils/entries.js')).toEqual([]);
  });

  it("the squat's binding imports only manifest.js", () => {
    expect(importsOf('src/squat/utils/manifest.js')).toEqual([
      '../../anatomy/utils/manifest.js',
    ]);
  });
});
