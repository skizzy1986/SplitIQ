// @vitest-environment node
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { createPoser } from '../poseModel.js';
import { DATA_ASSET } from '../../../squat/constants/dataAsset.js';

// A characterisation pin: every byte the poser writes for the squat, at five
// depths, as a sha256 per buffer. poseModel.test.js checks a handful of
// vertices to 1e-5 m; this fails on a one-bit change anywhere in `frames`,
// `cmPos` or `lbPos`, so a refactor of the poser cannot move the model.
//
// The fixture was captured by this file from unchanged code and is never
// regenerated to make a refactor pass. Capture is explicit:
//   CAPTURE_POSER_PIN=1 npx vitest run <this file>
// Without that variable a run only ever reads the fixture.
const ASSETS = join(process.cwd(), 'src/squat/assets');
const FIXTURE_PATH = join(
  process.cwd(),
  'src/anatomy/utils/__tests__/fixtures/squat-poser-buffers.json'
);
const DEPTHS = [0, 0.3125, 0.5, 0.7, 1];
const BUFFERS = ['frames', 'cmPos', 'lbPos'];
const CAPTURE = process.env.CAPTURE_POSER_PIN === '1';

const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const bytesOf = (a) => new Uint8Array(a.buffer, a.byteOffset, a.byteLength);

const manifestBytes = readFileSync(join(ASSETS, DATA_ASSET.manifest.file));
const manifest = JSON.parse(manifestBytes.toString('utf8'));
const raw = gunzipSync(readFileSync(join(ASSETS, DATA_ASSET.bin.file)));
const buffer = raw.buffer.slice(
  raw.byteOffset,
  raw.byteOffset + raw.byteLength
);

function capture() {
  const poser = createPoser(manifest, buffer);
  // A list, not an object keyed by depth: JSON object order would put the
  // integer-like keys "0" and "1" first.
  const poses = DEPTHS.map((S) => {
    poser.poseAt(S);
    return {
      S,
      ...Object.fromEntries(
        BUFFERS.map((name) => [
          name,
          { length: poser[name].length, sha256: sha(bytesOf(poser[name])) },
        ])
      ),
    };
  });
  return {
    description:
      "sha256 of the bytes of the squat poser's frames, cmPos and lbPos " +
      'buffers (Float32, little-endian) after poseAt(S), posed in the order ' +
      'listed on one poser.',
    capture:
      'CAPTURE_POSER_PIN=1 npx vitest run ' +
      'src/anatomy/utils/__tests__/poseModel.characterisation.test.js',
    data: {
      raw_sha256: sha(raw),
      manifest_sha256: sha(manifestBytes),
    },
    poses,
  };
}

describe('the squat poser, byte for byte', () => {
  if (CAPTURE) {
    it('captures the pin', () => {
      const fixture = capture();
      writeFileSync(FIXTURE_PATH, `${JSON.stringify(fixture, null, 2)}\n`);
      expect(existsSync(FIXTURE_PATH)).toBe(true);
    });
    return;
  }

  const fixture = JSON.parse(readFileSync(FIXTURE_PATH, 'utf8'));
  const actual = capture();

  it('was captured from the data this repo ships', () => {
    expect(actual.data).toEqual(fixture.data);
    expect(fixture.data.manifest_sha256).toBe(DATA_ASSET.manifest.sha256);
  });

  it('pins the five depths and the three buffers', () => {
    expect(fixture.poses.map((pose) => pose.S)).toEqual(DEPTHS);
    for (const pose of fixture.poses) {
      expect(Object.keys(pose)).toEqual(['S', ...BUFFERS]);
    }
  });

  it.each(DEPTHS.map((S, k) => [S, k]))(
    'writes the pinned bytes at S = %s',
    (S, k) => {
      expect(actual.poses[k]).toEqual(fixture.poses[k]);
    }
  );

  it('does not depend on the pose before it', () => {
    const poser = createPoser(manifest, buffer);
    poser.poseAt(1);
    poser.poseAt(0.3125);
    for (const name of BUFFERS) {
      expect(sha(bytesOf(poser[name]))).toBe(fixture.poses[1][name].sha256);
    }
  });
});
