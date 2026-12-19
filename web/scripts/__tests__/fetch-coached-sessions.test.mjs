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
  fetchCoachedSessions,
  parseSums,
  sha256,
  verifyPack,
} from '../fetch-coached-sessions.mjs';

const pwa = vi.hoisted(() => ({ options: null }));
vi.mock('vite-plugin-pwa', () => ({
  VitePWA: (options) => {
    pwa.options = options;
    return [];
  },
}));

const here = dirname(fileURLToPath(import.meta.url));
const FILES = {
  'coached.index.json': '{"v":1,"gap_ms":220,"clips":{"dry":{},"enc":{}}}',
  'dry/cs_steady_intro-1.mp3': 'dry-one',
  'enc/cs_steady_intro-1.mp3': 'enc-one',
};
const sums = new Map(
  Object.entries(FILES).map(([p, body]) => [p, sha256(Buffer.from(body))])
);

let work;
beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), 'coached-test-'));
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
      url: 'https://example.test/coached-sessions-v1.tar.gz',
      asset: 'coached-sessions-v1.tar.gz',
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

describe('fetch-coached-sessions', () => {
  it('parses sha256sum lines and rejects malformed lines', () => {
    expect(
      parseSums(`${'a'.repeat(64)}  dry/cs_steady_intro-1.mp3\n`).get(
        'dry/cs_steady_intro-1.mp3'
      )
    ).toBe('a'.repeat(64));
    expect(() => parseSums('bad line\n')).toThrow(/Bad checksum line/);
  });

  it('keeps committed checksum list (54 clips + index = 55) in step with pin', () => {
    const config = JSON.parse(
      readFileSync(resolve(here, '../coached-sessions.json'), 'utf8')
    );
    expect(config.tag).toBe('coached-sessions-v1');
    expect(config.url).toContain(
      `/releases/download/${config.tag}/${config.asset}`
    );
    expect(config.sha256).toMatch(/^[0-9a-f]{64}$/);
    const list = parseSums(
      readFileSync(resolve(here, '../coached-sessions-v1.sha256'), 'utf8')
    );
    expect(list.size).toBe(55);
    expect(list.has('coached.index.json')).toBe(true);
    const clips = [...list.keys()].filter((k) => k !== 'coached.index.json');
    expect(clips).toHaveLength(54);
    expect(clips.every((p) => /^(dry|enc)\/[\w-]+\.mp3$/.test(p))).toBe(true);
  });

  it('downloads, verifies and places the coached pack', async () => {
    const h = harness();
    expect(await fetchCoachedSessions(h)).toBe('fetched');
    expect(verifyPack(h.root, sums)).toEqual([]);
    expect(h.fetchFn).toHaveBeenCalledWith(h.config.url);
  });

  it('skips download when pack is already present and valid', async () => {
    const h = harness();
    writePack(h.root);
    expect(await fetchCoachedSessions(h)).toBe('present');
    expect(h.fetchFn).not.toHaveBeenCalled();
  });

  it('fails on HTTP error, tarball mismatch, or missing/changed/unexpected file', async () => {
    const h404 = harness();
    h404.fetchFn.mockResolvedValue({ ok: false, status: 404 });
    await expect(fetchCoachedSessions(h404)).rejects.toThrow(/HTTP 404/);
    expect(existsSync(h404.root)).toBe(false);

    const hBadSha = harness({ sha: 'f'.repeat(64) });
    await expect(fetchCoachedSessions(hBadSha)).rejects.toThrow(
      /tarball checksum mismatch/
    );

    for (const files of [
      { ...FILES, 'dry/cs_steady_intro-1.mp3': 'tampered' },
      Object.fromEntries(Object.entries(FILES).slice(1)),
      { ...FILES, 'dry/extra.mp3': 'extra' },
    ]) {
      const h = harness({ files });
      await expect(fetchCoachedSessions(h)).rejects.toThrow(
        /pack checks failed/
      );
      expect(existsSync(h.root)).toBe(false);
    }
  });

  it('registers a separate CacheFirst SW route coached-sessions-v1 without touching cues-v1', async () => {
    const mod = await import('../../vite.config.js');
    if (typeof mod.default === 'function') {
      mod.default({ mode: 'production', command: 'build' });
    }
    const routes = pwa.options?.workbox?.runtimeCaching ?? [];
    const coachedRoute = routes.find(
      (r) => r.options?.cacheName === 'coached-sessions-v1'
    );
    const cuesRoute = routes.find((r) => r.options?.cacheName === 'cues-v1');
    expect(coachedRoute).toBeDefined();
    expect(coachedRoute.handler).toBe('CacheFirst');
    expect(coachedRoute.urlPattern.test('/audio/coached/dry/iv_n-2.mp3')).toBe(
      true
    );
    expect(
      coachedRoute.urlPattern.test('/audio/coached/coached.index.json')
    ).toBe(true);
    expect(coachedRoute.urlPattern.test('/audio/cues/dry/go-1.mp3')).toBe(
      false
    );
    expect(cuesRoute).toBeDefined();
  });
});
