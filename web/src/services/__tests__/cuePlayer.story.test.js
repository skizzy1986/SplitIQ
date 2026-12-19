import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createCuePlayer } from '../cuePlayer.js';

function fakeAudio() {
  const sources = [];
  const ctx = {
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
      duration: 4,
      length: 48000,
      numberOfChannels: 1,
    })),
  };
  return { ctx, sources };
}

function makeFetch(urls) {
  return vi.fn(async (url) => {
    urls.push(url);
    if (url.endsWith('.json')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          v: 1,
          gap_ms: 220,
          clips: { lines: {}, take: {}, tone: {}, dry: {} },
        }),
      };
    }
    return {
      ok: true,
      status: 200,
      arrayBuffer: async () => new ArrayBuffer(8),
    };
  });
}

describe('cuePlayer — Story Sessions (#987 conflict regressions)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('loads story pack from /audio/story/ and mixed reused dry/ clips from /audio/cues/', async () => {
    const { ctx, sources } = fakeAudio();
    const urls = [];
    const player = createCuePlayer({
      getContext: () => ctx,
      fetchFn: makeFetch(urls),
    });
    const res = await player.play({
      event: 'script',
      script: true,
      priority: 1,
      ttlMs: 10000,
      parts: [
        { id: 'tone/start', startMs: 0, pack: 'story' },
        { id: 'dry/go-4', startMs: 700, pack: 'cues' },
      ],
    });
    expect(res).toBe('started');
    expect(urls).toContain('/audio/story/tone/start.mp3');
    expect(urls).toContain('/audio/cues/dry/go-4.mp3');
    expect(sources).toHaveLength(2);
    expect(sources[0].start).toHaveBeenCalledTimes(1);
    expect(sources[1].start).toHaveBeenCalledTimes(1);
  });

  it('protects go (>1.5 s) and rest (>3 s) transitions from expiry while a >3 s narrative line speaks', async () => {
    let t = 0;
    const { ctx, sources } = fakeAudio();
    const player = createCuePlayer({
      getContext: () => ctx,
      fetchFn: makeFetch([]),
      nowMs: () => t,
    });
    await player.play({
      event: 'script',
      script: true,
      priority: 1,
      ttlMs: 20000,
      parts: [{ id: 'lines/firstEnd', startMs: 0, pack: 'story' }],
    });
    expect(sources).toHaveLength(1);

    // Queue protected rest (ttlMs 3000) and delay 4000 ms before narrative line finishes
    expect(
      await player.play({
        event: 'script',
        script: true,
        protect: true,
        priority: 0,
        ttlMs: 3000,
        parts: [{ id: 'dry/rest-2', startMs: 0, pack: 'cues' }],
      })
    ).toBe('queued');
    t = 4000;
    sources[0].onended();
    await vi.advanceTimersByTimeAsync(0);
    expect(sources).toHaveLength(2);
    expect(sources[1].start).toHaveBeenCalledTimes(1);

    // Queue protected go (ttlMs 1500) and delay 2500 ms before previous line finishes
    expect(
      await player.play({
        event: 'script',
        script: true,
        protect: true,
        priority: 0,
        ttlMs: 1500,
        parts: [{ id: 'dry/go-4', startMs: 0, pack: 'cues' }],
      })
    ).toBe('queued');
    t = 6500;
    sources[1].onended();
    await vi.advanceTimersByTimeAsync(0);
    expect(sources).toHaveLength(3);
    expect(sources[2].start).toHaveBeenCalledTimes(1);
  });

  it('lets a natural-finish story tail complete without being cut by reactive finish, and cancels immediately on cancelAll/cancelScript', async () => {
    const { ctx, sources } = fakeAudio();
    const player = createCuePlayer({
      getContext: () => ctx,
      fetchFn: makeFetch([]),
    });
    const onDone = vi.fn();
    expect(
      await player.play({
        event: 'finish',
        script: true,
        tail: true,
        protect: true,
        priority: 0,
        ttlMs: 60000,
        parts: [
          { id: 'tone/finish', startMs: 0, pack: 'story' },
          { id: 'dry/finish-3', startMs: 500, pack: 'cues' },
          { id: 'lines/receipt', startMs: 3000, pack: 'story' },
          { id: 'tone/wink', startMs: 9000, pack: 'story' },
        ],
        onDone,
      })
    ).toBe('started');
    expect(sources).toHaveLength(4);

    // Reactive finish must NOT cut a running story tail
    expect(
      await player.play({
        event: 'finish',
        priority: 0,
        ttlMs: 30000,
        parts: [{ id: 'dry/finish-1', startMs: 0, pack: 'cues' }],
      })
    ).toBe('dropped');
    expect(sources[0].stop).not.toHaveBeenCalled();

    // Manual exit cancels everything immediately
    player.cancelScript();
    for (const src of sources) expect(src.stop).toHaveBeenCalledTimes(1);
    expect(onDone).toHaveBeenCalledTimes(1);
  });
});
