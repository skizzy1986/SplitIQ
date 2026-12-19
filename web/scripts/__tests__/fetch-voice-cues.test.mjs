// @vitest-environment node
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
  existsSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  fetchVoiceCues,
  parseSums,
  sha256,
  verifyClips,
} from '../fetch-voice-cues.mjs';

// The PWA options as vite.config.js passes them, for the cues-v1 route test.
const pwa = vi.hoisted(() => ({ options: null }));
vi.mock('vite-plugin-pwa', () => ({
  VitePWA: (options) => {
    pwa.options = options;
    return [];
  },
}));

const here = dirname(fileURLToPath(import.meta.url));
const FILES = {
  'dry/go-1.mp3': 'one',
  'enc/go-1.mp3': 'two',
  'tech/work-1.mp3': 'three',
  'tones/hit.mp3': 'four',
};
const sums = new Map(
  Object.entries(FILES).map(([p, body]) => [p, sha256(Buffer.from(body))])
);

let work;
beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), 'cues-test-'));
});
afterEach(() => rmSync(work, { recursive: true, force: true }));

function writeClips(dir, files = FILES) {
  for (const [p, body] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, p)), { recursive: true });
    writeFileSync(join(dir, p), body);
  }
}

// The "tarball" is any bytes; `untar` is injected and writes the clips.
function harness({ files = FILES, tarballBytes = 'tarball', sha } = {}) {
  const bytes = Buffer.from(tarballBytes);
  return {
    root: join(work, 'public'),
    config: {
      url: 'https://example.test/voice-cues-v1.tar.gz',
      asset: 'voice-cues-v1.tar.gz',
      sha256: sha ?? sha256(bytes),
    },
    sums,
    fetchFn: vi.fn(async () => ({
      ok: true,
      status: 200,
      arrayBuffer: async () =>
        bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length),
    })),
    untar: vi.fn((_file, dest) => writeClips(dest, files)),
    log: vi.fn(),
  };
}

describe('fetch-voice-cues', () => {
  it('parses sha256sum lines and rejects anything else', () => {
    expect(parseSums(`${'a'.repeat(64)}  dry/x.mp3\n`).get('dry/x.mp3')).toBe(
      'a'.repeat(64)
    );
    expect(() => parseSums('nonsense\n')).toThrow(/Bad checksum line/);
  });

  it('keeps the committed checksum list in step with the pinned tarball config', () => {
    const config = JSON.parse(
      readFileSync(resolve(here, '../voice-cues.json'), 'utf8')
    );
    expect(config.url).toContain(
      `/releases/download/${config.tag}/${config.asset}`
    );
    expect(config.sha256).toMatch(/^[0-9a-f]{64}$/);
    const list = parseSums(
      readFileSync(resolve(here, '../voice-cues.sha256'), 'utf8')
    );
    expect(list.size).toBe(782);
    expect(
      [...list.keys()].every((p) =>
        /^(dry|enc|tech|tones)\/[\w-]+\.mp3$/.test(p)
      )
    ).toBe(true);
  });

  it('downloads, verifies and places the clips', async () => {
    const h = harness();
    expect(await fetchVoiceCues(h)).toBe('fetched');
    expect(verifyClips(h.root, sums)).toEqual([]);
    expect(h.fetchFn).toHaveBeenCalledWith(h.config.url);
  });

  it('does not download again when the clips are already in place', async () => {
    const h = harness();
    writeClips(h.root);
    expect(await fetchVoiceCues(h)).toBe('present');
    expect(h.fetchFn).not.toHaveBeenCalled();
  });

  it('repairs a changed clip by fetching again', async () => {
    const h = harness();
    writeClips(h.root);
    writeFileSync(join(h.root, 'dry/go-1.mp3'), 'tampered');
    expect(await fetchVoiceCues(h)).toBe('fetched');
    expect(readFileSync(join(h.root, 'dry/go-1.mp3'), 'utf8')).toBe('one');
  });

  it('fails on a download error and places nothing', async () => {
    const h = harness();
    h.fetchFn.mockResolvedValue({ ok: false, status: 404 });
    await expect(fetchVoiceCues(h)).rejects.toThrow(/HTTP 404/);
    expect(existsSync(h.root)).toBe(false);
  });

  it('fails when the tarball does not match the pinned checksum', async () => {
    const h = harness({ sha: 'f'.repeat(64) });
    await expect(fetchVoiceCues(h)).rejects.toThrow(
      /tarball checksum mismatch/
    );
    expect(h.untar).not.toHaveBeenCalled();
    expect(existsSync(h.root)).toBe(false);
  });

  it('fails when a clip is wrong, missing or unexpected, and places nothing', async () => {
    for (const files of [
      { ...FILES, 'dry/go-1.mp3': 'wrong' },
      Object.fromEntries(Object.entries(FILES).slice(1)),
      { ...FILES, 'dry/extra.mp3': 'extra' },
    ]) {
      const h = harness({ files });
      await expect(fetchVoiceCues(h)).rejects.toThrow(/clip checks failed/);
      expect(existsSync(h.root)).toBe(false);
    }
  });
});

describe('cues-v1 runtime cache route (vite.config.js)', () => {
  it('caches clips and the index on first use, and never precaches them', async () => {
    const mod = await import('../../vite.config.js');
    const config =
      typeof mod.default === 'function'
        ? await mod.default({ command: 'build', mode: 'production' })
        : mod.default;
    expect(config.plugins).toBeDefined();
    const { workbox } = pwa.options;
    const route = workbox.runtimeCaching.find(
      (r) => r.options?.cacheName === 'cues-v1'
    );
    expect(route).toBeDefined();
    expect(route.handler).toBe('CacheFirst');
    expect(route.options.cacheableResponse).toEqual({ statuses: [200] });
    const index = JSON.parse(
      readFileSync(
        resolve(here, '../../public/audio/cues/cues.index.json'),
        'utf8'
      )
    );
    const clips = Object.values(index.clips).reduce(
      (n, voice) => n + Object.keys(voice).length,
      0
    );
    expect(clips).toBe(782);
    expect(route.options.expiration.maxEntries).toBeGreaterThanOrEqual(clips);
    for (const url of [
      'https://splitiq.app/audio/cues/cues.index.json',
      'https://splitiq.app/audio/cues/dry/go-1.mp3',
      'https://splitiq.app/audio/cues/tones/hit.mp3',
    ]) {
      expect(route.urlPattern.test(url)).toBe(true);
    }
    for (const url of [
      'https://splitiq.app/assets/index.js',
      'https://splitiq.app/audio/other/x.mp3',
    ]) {
      expect(route.urlPattern.test(url)).toBe(false);
    }
    expect(workbox.globPatterns.join(' ')).not.toMatch(/mp3|json/);
  });

  it('names the cache after the clip bank tag in voice-cues.json', async () => {
    const real = JSON.parse(
      readFileSync(resolve(here, '../voice-cues.json'), 'utf8')
    );
    expect(real.tag).toBe('voice-cues-v1');
    let tagNow = real.tag;
    vi.doMock('../fetch-voice-cues.mjs', async (importOriginal) => ({
      ...(await importOriginal()),
      readVoiceCuesPin: () => ({ ...real, tag: tagNow }),
    }));
    const pinned = async (tag) => {
      tagNow = tag;
      vi.resetModules();
      const mod = await import('../../vite.config.js');
      if (typeof mod.default === 'function') {
        await mod.default({ command: 'build', mode: 'production' });
      }
      return pwa.options.workbox.runtimeCaching
        .filter((r) => r.urlPattern?.test?.('/audio/cues/dry/go-1.mp3'))
        .map((r) => r.options.cacheName);
    };
    try {
      expect(await pinned('voice-cues-v1')).toEqual(['cues-v1']);
      // A new bank gets a new cache, so no phone keeps the old clips.
      expect(await pinned('voice-cues-v2')).toEqual(['cues-v2']);
      const coachedCaches = pwa.options.workbox.runtimeCaching
        .filter((r) =>
          r.urlPattern?.test?.('/audio/coached/dry/cs_steady_intro-1.mp3')
        )
        .map((r) => r.options.cacheName);
      expect(coachedCaches).toEqual(['coached-sessions-v1']);
    } finally {
      vi.doUnmock('../fetch-voice-cues.mjs');
      vi.resetModules();
    }
  });
});
