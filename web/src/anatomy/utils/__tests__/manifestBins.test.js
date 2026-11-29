// @vitest-environment node
import { checkBuffers, checkLocked } from '../manifestBins.js';

const tiny = () => ({
  a: { o: 0, n: 2, t: '<f4' },
  b: { o: 8, n: 4, t: '|u1' },
  meta: { S: [0, 1], readout: [{}, {}] },
});
// The Python writer's two-bin form: `b` on every entry, offsets within each
// bin, and a lock of each bin's raw bytes and sha256.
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
const buffers = (body = 32, motion = 24) => ({
  body: new ArrayBuffer(body),
  motion: new ArrayBuffer(motion),
});

describe('checkLocked: two bins (the Python form)', () => {
  it('passes the structure', () => {
    expect(checkLocked(twoBins(), 'cycle')).toEqual(['pos', 'idx', 'curve']);
  });

  it('runs the shared rules first', () => {
    expect(() => checkLocked(null, 'cycle')).toThrow(
      new Error('The manifest is not an object.')
    );
    expect(() => checkLocked(twoBins(), 'rep')).toThrow(
      new Error('The manifest is a cycle timeline, not rep.')
    );
    const m = twoBins();
    m.pos.t = '<f8';
    expect(() => checkLocked(m, 'cycle')).toThrow(
      new Error('Array "pos" has unknown dtype <f8.')
    );
  });

  it('refuses a manifest with no lock', () => {
    expect(() => checkLocked(tiny(), 'rep')).toThrow(
      new Error('The manifest has no bins lock.')
    );
  });

  it('fails an entry with no bin, or a bin the lock does not list', () => {
    const noBin = twoBins();
    delete noBin.idx.b;
    expect(() => checkLocked(noBin, 'cycle')).toThrow(
      new Error('Array "idx" has no bin.')
    );
    const unlisted = twoBins();
    unlisted.curve.b = 'skin';
    expect(() => checkLocked(unlisted, 'cycle')).toThrow(
      new Error(
        'Array "curve" names bin "skin", which the bins lock does not list.'
      )
    );
  });

  it.each([
    ['a lock that is not a list', (m) => (m.bins = { body: {} })],
    ['a bin that is not an object', (m) => (m.bins[1] = 'motion')],
    ['a non-string id', (m) => (m.bins[1].id = 2)],
    ['an empty id', (m) => (m.bins[1].id = '')],
    ['negative rawBytes', (m) => (m.bins[0].rawBytes = -1)],
    ['non-integer rawBytes', (m) => (m.bins[0].rawBytes = 3.5)],
    ['an uppercase sha256', (m) => (m.bins[0].rawSha256 = 'A'.repeat(64))],
    ['a short sha256', (m) => (m.bins[0].rawSha256 = 'a'.repeat(63))],
    ['a missing sha256', (m) => delete m.bins[0].rawSha256],
    // RegExp.test stringifies this to 64 hex digits: only the typeof stops it.
    [
      'a sha256 inside an array',
      (m) => (m.bins[0].rawSha256 = ['a'.repeat(64)]),
    ],
    ['a numeric sha256', (m) => (m.bins[0].rawSha256 = 1234)],
  ])('fails a malformed lock: %s', (_, spoil) => {
    const m = twoBins();
    spoil(m);
    expect(() => checkLocked(m, 'cycle')).toThrow(
      new Error('The bins lock is malformed.')
    );
  });

  it('fails a lock that repeats a bin', () => {
    const m = twoBins();
    m.bins[1].id = 'body';
    expect(() => checkLocked(m, 'cycle')).toThrow(
      new Error('The bins lock repeats bin "body".')
    );
  });
});

describe('checkBuffers', () => {
  it('passes when every bin is the locked size and every entry fits', () => {
    expect(() => checkBuffers(twoBins(), buffers())).not.toThrow();
  });

  it('fails bins missing or extra', () => {
    expect(() =>
      checkBuffers(twoBins(), { body: new ArrayBuffer(32) })
    ).toThrow(
      new Error('Bins given [body], the manifest locks [body, motion].')
    );
    expect(() =>
      checkBuffers(twoBins(), { ...buffers(), skin: new ArrayBuffer(1) })
    ).toThrow(
      new Error(
        'Bins given [body, motion, skin], the manifest locks [body, motion].'
      )
    );
    expect(() =>
      checkBuffers(twoBins(), {
        body: new ArrayBuffer(32),
        skin: new ArrayBuffer(24),
      })
    ).toThrow(
      new Error('Bins given [body, skin], the manifest locks [body, motion].')
    );
  });

  it('fails a buffer whose size is not the locked rawBytes', () => {
    expect(() => checkBuffers(twoBins(), buffers(31))).toThrow(
      new Error('Bin "body" is 31 bytes, the lock says 32.')
    );
  });

  it('fails an entry that runs past the end of its own bin', () => {
    const m = twoBins();
    m.curve.n = 7;
    expect(checkLocked(m, 'cycle')).toHaveLength(3);
    expect(() => checkBuffers(m, buffers())).toThrow(
      new Error('Array "curve" runs past the end of bin "motion".')
    );
  });

  it('refuses a manifest with no lock', () => {
    expect(() => checkBuffers(tiny(), buffers())).toThrow(
      new Error('The manifest has no bins lock: check it with checkBuffer.')
    );
  });
});
