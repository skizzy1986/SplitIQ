import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { I18nProvider } from '@lingui/react';
import { i18n } from '@lingui/core';
import StorySessions, {
  downloadEp01Offline,
  isEp01Cached,
} from '../StorySessions.jsx';
import {
  EP01_CAPTIONS,
  EP01_ID,
  EP01_MANIFEST,
  EP01_PACK_TAG,
  EP01_REUSED_DRY_CLIPS,
  ep01OfflineUrls,
} from '../../../stories/ep01Dry.js';
import { createCuePlayer } from '../../../services/cuePlayer.js';
import {
  clearBeatSession,
  getBeatSession,
} from '../../../services/beatSessionState.js';

function makeFakeCaches() {
  const stores = new Map();
  return {
    stores,
    async open(name) {
      if (!stores.has(name)) stores.set(name, new Map());
      const map = stores.get(name);
      return {
        async put(url, res) {
          map.set(url, res);
        },
        async match(url) {
          return map.get(url);
        },
      };
    },
  };
}

function makeFakeAudio() {
  const sources = [];
  return {
    sources,
    ctx: {
      currentTime: 0,
      destination: {},
      createGain: () => ({ gain: { value: 1 }, connect: vi.fn() }),
      createBufferSource: () => {
        const src = {
          buffer: null,
          connect: vi.fn(),
          start: vi.fn(),
          stop: vi.fn(),
          onended: null,
        };
        sources.push(src);
        return src;
      },
      decodeAudioData: vi.fn(async () => ({
        duration: 1,
        length: 48000,
        numberOfChannels: 1,
      })),
    },
  };
}

function wrap(ui) {
  const qc = new QueryClient();
  return (
    <QueryClientProvider client={qc}>
      <I18nProvider i18n={i18n}>{ui}</I18nProvider>
    </QueryClientProvider>
  );
}

describe('StorySessions card, audition, and fresh-install offline playback (#987)', () => {
  beforeEach(() => {
    clearBeatSession();
    i18n.activate('en');
  });
  afterEach(() => {
    cleanup();
    clearBeatSession();
    vi.useRealTimers();
  });

  it('renders Episode 01 card with Dry voice label, Audition, Download for offline, and Start', () => {
    const onSelect = vi.fn();
    render(
      wrap(
        <StorySessions onSelect={onSelect} cacheStorage={makeFakeCaches()} />
      )
    );
    expect(screen.getByTestId('story-sessions')).toBeInTheDocument();
    expect(screen.getByText('The Flywheel Complaint')).toBeVisible();
    expect(screen.getByTestId('story-voice-badge')).toHaveTextContent(
      'Dry voice'
    );
    expect(screen.getByText(/3 × 12:00 · 1:00 rest/)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Audition' })).toBeVisible();
    expect(
      screen.getByRole('button', { name: 'Download for offline' })
    ).toBeVisible();
    expect(screen.getByRole('button', { name: 'Start' })).toBeVisible();

    fireEvent.click(screen.getByRole('button', { name: 'Start' }));
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(getBeatSession().sessionId).toBe(EP01_ID);
    expect(getBeatSession().manifest?.voiceOverride).toBe('dry');
  });

  it('plays interactive audition with changeable simulated rate and stops on Stop or unmount without starting PM5', async () => {
    vi.useFakeTimers();
    const onSelect = vi.fn();
    const { unmount } = render(
      wrap(
        <StorySessions
          onSelect={onSelect}
          cacheStorage={makeFakeCaches()}
          tickMs={50}
        />
      )
    );
    fireEvent.click(screen.getByRole('button', { name: 'Audition' }));
    expect(screen.getByTestId('story-audition-panel')).toBeVisible();
    expect(screen.getByTestId('story-caption')).toHaveTextContent(
      EP01_CAPTIONS['lines/summons']
    );
    // Athlete can change simulated stroke rate
    const btn22 = screen.getByRole('button', { name: '22 spm' });
    fireEvent.click(btn22);
    expect(btn22).toHaveAttribute('aria-pressed', 'true');
    // Never starts a PM5 piece
    expect(onSelect).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Stop audition' }));
    expect(
      screen.queryByTestId('story-audition-panel')
    ).not.toBeInTheDocument();
    unmount();
  });

  it('audition plays non-neutral Check 1, 2, 3 replies and the verdict, following a mid-audition rate change', async () => {
    vi.useFakeTimers();
    render(
      wrap(
        <StorySessions
          onSelect={vi.fn()}
          cacheStorage={makeFakeCaches()}
          tickMs={50}
        />
      )
    );
    const captionText = () =>
      screen.queryByTestId('story-caption')?.textContent ?? null;
    const advanceTo = async (targetS, seen) => {
      // Each 50 ms tick advances the audition by 0.4 s.
      while (auditionS < targetS) {
        await act(async () => {
          await vi.advanceTimersByTimeAsync(50);
        });
        auditionS += 0.4;
        const c = captionText();
        if (c && seen[seen.length - 1] !== c) seen.push(c);
      }
    };
    let auditionS = 0;

    // 22 spm through Check 1: reply 1 is high.
    fireEvent.click(screen.getByRole('button', { name: 'Audition' }));
    fireEvent.click(screen.getByRole('button', { name: '22 spm' }));
    const seen = [];
    await advanceTo(37.6, seen);
    expect(seen).toContain(EP01_CAPTIONS['take/firsthigh']);
    expect(seen).not.toContain(EP01_CAPTIONS['lines/sealed1']);

    // Change to 19 spm for Checks 2 and 3: Check 2 says back (Check 1 was
    // high), Check 3 is ok, and the verdict is back.
    fireEvent.click(screen.getByRole('button', { name: '19 spm' }));
    await advanceTo(92, seen);
    expect(seen).toContain(EP01_CAPTIONS['take/secondback']);
    expect(seen).toContain(EP01_CAPTIONS['lines/thirdok']);
    expect(seen).toContain(EP01_CAPTIONS['lines/withdrawn']);
    for (const neutral of ['sealed2', 'sealed3', 'unsigned']) {
      expect(seen).not.toContain(EP01_CAPTIONS['lines/' + neutral]);
    }
  });

  it('fresh-install Download for offline caches story pack, 7 reused dry/ clips and both indexes, then plays full episode offline with network off', async () => {
    const fakeCaches = makeFakeCaches();
    expect(await isEp01Cached(fakeCaches)).toBe(false);

    // Build mock online server responses for all 64 story files + cues.index.json + 7 dry/ clips
    const storyClipsIndex = { lines: {}, take: {}, tone: {} };
    for (const key of Object.keys(EP01_CAPTIONS)) {
      if (key.startsWith('dry/')) continue;
      const [dir, name] = key.split('/');
      storyClipsIndex[dir][name] = [1000, 50, 50];
    }
    const cuesClipsIndex = { dry: {} };
    for (const key of EP01_REUSED_DRY_CLIPS) {
      cuesClipsIndex.dry[key.split('/')[1]] = [1000, 50, 50];
    }

    const onlineFetch = vi.fn(async (url) => {
      if (url.endsWith('story.index.json')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ v: 1, gap_ms: 220, clips: storyClipsIndex }),
        };
      }
      if (url.endsWith('cues.index.json')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ v: 1, gap_ms: 220, clips: cuesClipsIndex }),
        };
      }
      return {
        ok: true,
        status: 200,
        arrayBuffer: async () => new ArrayBuffer(16),
      };
    });

    // Tap Download for offline on fresh install
    render(
      wrap(
        <StorySessions
          onSelect={vi.fn()}
          cacheStorage={fakeCaches}
          fetchFn={onlineFetch}
        />
      )
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'Download for offline' })
    );
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Ready offline' })
      ).toBeVisible()
    );

    // Verify Cache Storage holds story pack in story-ep01-dry-v1 and reused dry/ + index in cues-v1
    const urls = ep01OfflineUrls();
    expect(fakeCaches.stores.get(EP01_PACK_TAG).size).toBe(urls.story.length);
    expect(fakeCaches.stores.get('cues-v1').size).toBe(urls.cues.length);
    expect(await isEp01Cached(fakeCaches)).toBe(true);

    // Go completely OFFLINE: network rejects every call; CacheFirst serves from Cache Storage
    const offlineFetch = vi.fn(async (url) => {
      const storeName = url.startsWith('/audio/story/')
        ? EP01_PACK_TAG
        : 'cues-v1';
      const cached = fakeCaches.stores.get(storeName)?.get(url);
      if (cached) return cached;
      throw new Error(`Network offline: uncached ${url}`);
    });

    const { ctx, sources } = makeFakeAudio();
    const player = createCuePlayer({
      getContext: () => ctx,
      fetchFn: offlineFetch,
    });
    expect(await player.getIndex('story')).toBeTruthy();
    expect(await player.getIndex('cues')).toBeTruthy();

    // Play every beat clip + every closing tail clip (including all 7 reused dry/ clips) offline
    const allClips = [
      ...EP01_MANIFEST.beats.flatMap((b) =>
        b.choice
          ? Object.values(b.choice.options).flatMap((o) => o.clips)
          : b.clips
      ),
      ...EP01_MANIFEST.tail.clips,
    ];
    for (const c of allClips) {
      const status = await player.play({
        event: 'script',
        script: true,
        priority: 1,
        ttlMs: 10000,
        parts: [{ id: c.stem, startMs: 0, pack: c.pack }],
      });
      expect(status, c.stem).toBe('started');
      sources[sources.length - 1].onended?.();
    }
    expect(sources.length).toBe(allClips.length);
  });

  it('downloadEp01Offline throws when cache storage is unavailable', async () => {
    await expect(downloadEp01Offline({ cacheStorage: null })).rejects.toThrow(
      /Offline cache unavailable/
    );
  });
});
