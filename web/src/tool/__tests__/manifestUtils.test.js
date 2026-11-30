import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { validateManifest } from '../utils/manifest.js';
import { arrayEntries } from '../../anatomy/utils/arrays.js';
import { DATA_ASSET } from '../../squat/constants/dataAsset.js';
import { SQUAT_MOVEMENT } from '../../movements/squat/movement.js';

const ASSETS = join(process.cwd(), 'src/squat/assets');
const manifest = JSON.parse(
  readFileSync(join(ASSETS, 'squat-manifest.json'), 'utf8')
);

describe('validateManifest', () => {
  const tiny = {
    a: { o: 0, n: 2, t: '<f4' },
    b: { o: 8, n: 4, t: '|u1' },
    meta: { S: [0, 1], readout: [{}, {}] },
  };
  const buf = new ArrayBuffer(16);

  it('validates structure, with and without a buffer', () => {
    expect(
      validateManifest(tiny, undefined, SQUAT_MOVEMENT.timeline.kind)
    ).toBe(2);
    expect(validateManifest(tiny, buf, SQUAT_MOVEMENT.timeline.kind)).toBe(2);
    expect(() =>
      validateManifest(null, undefined, SQUAT_MOVEMENT.timeline.kind)
    ).toThrow(/not an object/);
    expect(() =>
      validateManifest({}, undefined, SQUAT_MOVEMENT.timeline.kind)
    ).toThrow(/no usable meta/);
    expect(() =>
      validateManifest(
        { meta: { S: [0, 1], readout: [{}] } },
        undefined,
        SQUAT_MOVEMENT.timeline.kind
      )
    ).toThrow(/does not match/);
    expect(() =>
      validateManifest(
        { meta: { S: [0], readout: [{}] } },
        undefined,
        SQUAT_MOVEMENT.timeline.kind
      )
    ).toThrow(/lists no arrays/);
  });

  // #886 Test Results Analyser finding 4: the kind is the caller's, not
  // always 'rep'. The cycle fixture locks two bins, which this one-bin binding
  // still refuses (#760). That refusal comes after the kind check, so the
  // exact message shows 'cycle' got through it and nothing failed earlier.
  it('checks the timeline kind it is given', () => {
    const cycle = JSON.parse(
      readFileSync(
        join(
          process.cwd(),
          'src/anatomy/utils/__tests__/fixtures/cycle/cycle-manifest.json'
        ),
        'utf8'
      )
    );
    expect(() => validateManifest(manifest, null, 'cycle')).toThrow(
      'The manifest is a rep timeline, not cycle.'
    );
    expect(() => validateManifest(cycle, null, 'rep')).toThrow(
      'The manifest is a cycle timeline, not rep.'
    );
    expect(() => validateManifest(cycle, null, 'cycle')).toThrow(
      'The manifest locks its bins.'
    );
  });

  it('accepts the real decompressed data', () => {
    const raw = gunzipSync(readFileSync(join(ASSETS, 'squat-anatomy.bin')));
    expect(raw.length).toBe(DATA_ASSET.bin.rawBytes);
    const buffer = raw.buffer.slice(
      raw.byteOffset,
      raw.byteOffset + raw.byteLength
    );
    expect(
      validateManifest(manifest, buffer, SQUAT_MOVEMENT.timeline.kind)
    ).toBe(arrayEntries(manifest).length);
  });
});
