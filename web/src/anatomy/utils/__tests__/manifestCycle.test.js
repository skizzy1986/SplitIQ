// @vitest-environment node
import { checkCycle, checkCycleManifest } from '../manifestCycle.js';

const oneBin = () => ({
  a: { o: 0, n: 2, t: '<f4' },
  b: { o: 8, n: 4, t: '|u1' },
  meta: {
    timeline: 'cycle',
    S: [0, 1],
    readout: [{}, {}],
    stroke: { catch: 0 },
  },
});
const twoBins = () => ({
  pos: { o: 0, n: 4, t: '<f4', b: 'body' },
  curve: { o: 0, n: 6, t: '<f4', b: 'motion' },
  meta: {
    timeline: 'cycle',
    S: [0, 0.5],
    readout: [{}, {}],
    stroke: { catch: 0, finish: 0.5 },
  },
  bins: [
    { id: 'body', rawBytes: 16, rawSha256: 'a'.repeat(64) },
    { id: 'motion', rawBytes: 24, rawSha256: 'b'.repeat(64) },
  ],
});

describe('checkCycle', () => {
  it('requires meta.stroke for a cycle', () => {
    const m = oneBin();
    delete m.meta.stroke;
    expect(() => checkCycle(m)).toThrow(
      'The manifest has no stroke timeline (meta.stroke).'
    );
    m.meta.stroke = [];
    expect(() => checkCycle(m)).toThrow(/no stroke timeline/);
    m.meta.stroke = null;
    expect(() => checkCycle(m)).toThrow(/no stroke timeline/);
    m.meta.stroke = { catch: 0 };
    expect(() => checkCycle(m)).not.toThrow();
  });
});

describe('checkCycleManifest', () => {
  it('passes a cycle in one bin and in two', () => {
    expect(checkCycleManifest(oneBin())).toEqual(['a', 'b']);
    expect(checkCycleManifest(twoBins())).toEqual(['pos', 'curve']);
  });

  it('picks the form from the manifest', () => {
    const noBin = twoBins();
    delete noBin.curve.b;
    expect(() => checkCycleManifest(noBin)).toThrow(
      'Array "curve" has no bin.'
    );
    const binned = oneBin();
    binned.b.b = 'body';
    expect(() => checkCycleManifest(binned)).toThrow(
      'Array "b" names bin "body", but the manifest has no bins lock.'
    );
  });

  it('refuses a rep manifest, and what is not a manifest', () => {
    const rep = oneBin();
    delete rep.meta.timeline;
    expect(() => checkCycleManifest(rep)).toThrow(
      'The manifest is a rep timeline, not cycle.'
    );
    expect(() => checkCycleManifest(null)).toThrow(
      'The manifest is not an object.'
    );
    expect(() => checkCycleManifest('cycle')).toThrow(
      'The manifest is not an object.'
    );
  });

  it('runs the cycle rules after the shared ones', () => {
    const m = twoBins();
    delete m.meta.stroke;
    expect(() => checkCycleManifest(m)).toThrow(
      'The manifest has no stroke timeline (meta.stroke).'
    );
  });
});
