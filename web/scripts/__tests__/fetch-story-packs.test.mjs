// @vitest-environment node
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  fetchStoryPacks,
  parseSums,
  readStoryPacksPin,
  sha256,
  storyCacheName,
  verifyPack,
} from '../fetch-story-packs.mjs';

const pwa = vi.hoisted(() => ({ options: null }));
vi.mock('vite-plugin-pwa', () => ({
  VitePWA: (options) => {
    pwa.options = options;
    return [];
  },
}));

const here = dirname(fileURLToPath(import.meta.url));
const FILES = {
  'story.index.json':
    '{"v":1,"gap_ms":220,"clips":{"lines":{},"take":{},"tone":{}}}',
  'lines/summons.mp3': 'line-one',
  'take/witness.mp3': 'take-one',
  'tone/start.mp3': 'tone-one',
};
const sums = new Map(
  Object.entries(FILES).map(([p, body]) => [p, sha256(Buffer.from(body))])
);

let work;
beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), 'story-test-'));
});
afterEach(() => rmSync(work, { recursive: true, force: true }));

function writePack(dir, files = FILES) {
  for (const [p, body] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, p)), { recursive: true });
    writeFileSync(join(dir, p), body);
  }
}

function harness({ files = FILES, tarballBytes = 'tarball', sha } = {}) {
  const bytes = Buffer.from(tarballBytes);
  return {
    root: join(work, 'public'),
    config: {
      url: 'https://example.test/story-ep01-dry-v1.tar.gz',
      asset: 'story-ep01-dry-v1.tar.gz',
      sha256: sha ?? sha256(bytes),
    },
    sums,
    fetchFn: vi.fn(async () => ({
      ok: true,
      status: 200,
      arrayBuffer: async () =>
        bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length),
    })),
    untar: vi.fn((_file, dest) => writePack(dest, files)),
    log: vi.fn(),
  };
}

describe('fetch-story-packs', () => {
  it('parses sha256sum lines and rejects malformed lines', () => {
    expect(
      parseSums(`${'a'.repeat(64)}  lines/summons.mp3\n`).get(
        'lines/summons.mp3'
      )
    ).toBe('a'.repeat(64));
    expect(() => parseSums('bad line\n')).toThrow(/Bad checksum line/);
  });

  it('keeps committed checksum list (63 clips + index = 64) in step with pin', () => {
    const config = readStoryPacksPin();
    expect(config.tag).toBe('story-ep01-dry-v1');
    expect(config.sha256).toBe(
      '00176c34872e990c82f7a6f78ce27144591cd7511ac8e12bc011f9256258ac9a'
    );
    const committed = parseSums(
      readFileSync(resolve(here, '../story-ep01-dry-v1.sha256'), 'utf8')
    );
    expect(committed.size).toBe(64);
    expect(committed.has('story.index.json')).toBe(true);
    expect(
      [...committed.keys()].filter((k) => k.startsWith('lines/'))
    ).toHaveLength(53);
    expect(
      [...committed.keys()].filter((k) => k.startsWith('take/'))
    ).toHaveLength(4);
    expect(
      [...committed.keys()].filter((k) => k.startsWith('tone/'))
    ).toHaveLength(6);
    expect(
      [...committed.keys()].filter((k) => k.startsWith('dry/'))
    ).toHaveLength(0);
  });

  it('fetches, verifies tarball and per-file checksums, and short-circuits when already present', async () => {
    const h = harness();
    expect(await fetchStoryPacks(h)).toBe('fetched');
    expect(verifyPack(h.root, sums)).toEqual([]);
    expect(await fetchStoryPacks(h)).toBe('present');
    expect(h.fetchFn).toHaveBeenCalledTimes(1);
  });

  it('rejects tarball checksum mismatch and per-file tampering', async () => {
    await expect(
      fetchStoryPacks(harness({ sha: '0'.repeat(64) }))
    ).rejects.toThrow(/tarball checksum mismatch/);
    await expect(
      fetchStoryPacks(
        harness({ files: { ...FILES, 'lines/summons.mp3': 'tampered' } })
      )
    ).rejects.toThrow(/pack checks failed/);
    await expect(
      fetchStoryPacks(
        harness({ files: { ...FILES, 'lines/extra.mp3': 'sneaky' } })
      )
    ).rejects.toThrow(/unexpected lines\/extra\.mp3/);
  });

  it('registers its own CacheFirst SW route in vite.config.js without touching cues-v1 or coached', async () => {
    const mod = await import('../../vite.config.js');
    if (typeof mod.default === 'function')
      mod.default({ mode: 'production', command: 'build' });
    const routes = pwa.options?.workbox?.runtimeCaching ?? [];
    const storyRoute = routes.find(
      (r) => r.options?.cacheName === storyCacheName('story-ep01-dry-v1')
    );
    expect(storyRoute).toBeDefined();
    expect(storyRoute.handler).toBe('CacheFirst');
    expect(storyRoute.urlPattern.test('/audio/story/lines/summons.mp3')).toBe(
      true
    );
    expect(storyRoute.urlPattern.test('/audio/story/story.index.json')).toBe(
      true
    );
    expect(storyRoute.urlPattern.test('/audio/cues/dry/start-1.mp3')).toBe(
      false
    );
    expect(routes.some((r) => r.options?.cacheName === 'cues-v1')).toBe(true);
    expect(
      routes.some((r) => r.options?.cacheName === 'coached-sessions-v1')
    ).toBe(true);
  });
});
