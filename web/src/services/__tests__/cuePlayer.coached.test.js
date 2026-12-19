import { describe, expect, it, vi } from 'vitest';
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
        json: async () => ({ v: 1, gap_ms: 220, clips: { dry: {}, enc: {} } }),
      };
    }
    return {
      ok: true,
      status: 200,
      arrayBuffer: async () => new ArrayBuffer(8),
    };
  });
}

describe('cuePlayer — coached pack, protected transitions, and natural-finish hold', () => {
  it('loads coached clips and index from /audio/coached/ separately from /audio/cues/', async () => {
    const { ctx } = fakeAudio();
    const urls = [];
    const player = createCuePlayer({
      getContext: () => ctx,
      fetchFn: makeFetch(urls),
      nowMs: () => 0,
      report: vi.fn(),
    });
    await player.getIndex('coached');
    await player.play({
      event: 'script',
      script: true,
      pack: 'coached',
      priority: 1,
      ttlMs: 20000,
      parts: [{ id: 'dry/cs_steady_intro-1', startMs: 0, pack: 'coached' }],
    });
    expect(urls).toContain('/audio/coached/coached.index.json');
    expect(urls).toContain('/audio/coached/dry/cs_steady_intro-1.mp3');
  });

  it('keeps a protected go/rest transition alive past ttlMs while a 4 s script beat speaks', async () => {
    const { ctx, sources } = fakeAudio();
    const urls = [];
    let clock = 0;
    const player = createCuePlayer({
      getContext: () => ctx,
      fetchFn: makeFetch(urls),
      nowMs: () => clock,
      report: vi.fn(),
    });

    // Start a long (4 s) script beat
    await player.play({
      event: 'script',
      script: true,
      pack: 'coached',
      priority: 1,
      ttlMs: 20000,
      parts: [{ id: 'dry/cs_stepdown_intro-1', startMs: 0, pack: 'coached' }],
    });
    expect(player.hasScriptActivity()).toBe(true);

    // Go transition arrives at t = 100 ms with ttlMs 1500, protected
    clock = 100;
    const q = await player.play({
      event: 'go',
      protect: true,
      priority: 0,
      ttlMs: 1500,
      parts: [{ id: 'dry/go-1', startMs: 0 }],
    });
    expect(q).toBe('queued');

    // A lower-priority reactive cue cannot displace the protected transition
    await player.play({
      event: 'zone',
      priority: 2,
      ttlMs: 3000,
      parts: [{ id: 'dry/in_band-1', startMs: 0 }],
    });

    // Script beat ends at t = 5000 ms (well past go's 1500 ms ttlMs!)
    clock = 5000;
    sources[0].onended();
    await Promise.resolve();
    await Promise.resolve();

    // Protected go STILL plays!
    expect(urls).toContain('/audio/cues/dry/go-1.mp3');
    expect(urls).not.toContain('/audio/cues/dry/in_band-1.mp3');
  });

  it('holds natural finish until a speaking script beat ends, while manual cancelScript cuts immediately', async () => {
    const { ctx, sources } = fakeAudio();
    const urls = [];
    const player = createCuePlayer({
      getContext: () => ctx,
      fetchFn: makeFetch(urls),
      nowMs: () => 0,
      report: vi.fn(),
    });

    // Speaking script beat
    await player.play({
      event: 'script',
      script: true,
      pack: 'coached',
      priority: 1,
      ttlMs: 20000,
      parts: [{ id: 'dry/cs_steady_i3_mid-1', startMs: 0, pack: 'coached' }],
    });
    const scriptSrc = sources[0];

    // Natural finish arrives with waitForScript: true -> does NOT cut scriptSrc
    const finRes = await player.play({
      event: 'finish',
      waitForScript: true,
      priority: 0,
      ttlMs: 30000,
      parts: [{ id: 'dry/finish-1', startMs: 0 }],
    });
    expect(finRes).toBe('queued');
    expect(scriptSrc.stop).not.toHaveBeenCalled();
    expect(urls).not.toContain('/audio/cues/dry/finish-1.mp3');

    // Script beat ends -> finish plays immediately after
    scriptSrc.onended();
    await Promise.resolve();
    await Promise.resolve();
    expect(urls).toContain('/audio/cues/dry/finish-1.mp3');

    // Flush finish load and end it
    await new Promise((r) => setTimeout(r, 0));
    sources[sources.length - 1].onended();
    await new Promise((r) => setTimeout(r, 0));
    await player.play({
      event: 'script',
      script: true,
      pack: 'coached',
      priority: 1,
      ttlMs: 20000,
      parts: [{ id: 'dry/cs_hard_rest-1', startMs: 0, pack: 'coached' }],
    });
    const manualScriptSrc = sources[sources.length - 1];
    player.cancelScript();
    expect(manualScriptSrc.stop).toHaveBeenCalledTimes(1);
    expect(player.hasScriptActivity()).toBe(false);
  });

  it('keeps scriptPending separate from reactive pending so reactive cues cannot displace a due script beat', async () => {
    const { ctx, sources } = fakeAudio();
    const urls = [];
    const player = createCuePlayer({
      getContext: () => ctx,
      fetchFn: makeFetch(urls),
      nowMs: () => 0,
      report: vi.fn(),
    });

    // Initial session_start speaking
    await player.play({
      event: 'session_start',
      priority: 0,
      ttlMs: 4000,
      parts: [{ id: 'dry/session_start-1', startMs: 0 }],
    });

    // Script beat queues in scriptPending
    await player.play({
      event: 'script',
      script: true,
      pack: 'coached',
      priority: 1,
      ttlMs: 20000,
      parts: [{ id: 'dry/cs_steady_intro-1', startMs: 0, pack: 'coached' }],
    });

    // Reactive P0/P1 cue arrives in pending -> must NOT displace scriptPending
    await player.play({
      event: 'half',
      priority: 1,
      ttlMs: 3000,
      parts: [{ id: 'dry/half-1', startMs: 0 }],
    });

    sources[0].onended();
    await Promise.resolve();
    await Promise.resolve();
    expect(urls).toContain('/audio/coached/dry/cs_steady_intro-1.mp3');
  });
});
