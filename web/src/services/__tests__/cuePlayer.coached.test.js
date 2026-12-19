/* global process */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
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

  it.each([
    ['go', 1500, 'dry/go-1', '/audio/cues/dry/go-1.mp3'],
    ['rest', 3000, 'dry/rest-1', '/audio/cues/dry/rest-1.mp3'],
  ])(
    'plays a protected %s transition queued past its ttlMs while a 4 s script beat speaks (AC 8)',
    async (event, ttlMs, id, url) => {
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
      expect(sources).toHaveLength(1);
      expect(sources[0].start).toHaveBeenCalledTimes(1);

      // Transition arrives at t = 100 ms, protected
      clock = 100;
      const q = await player.play({
        event,
        protect: true,
        priority: 0,
        ttlMs,
        parts: [{ id, startMs: 0 }],
      });
      expect(q).toBe('queued');

      // A lower-priority reactive cue cannot displace the protected transition
      await player.play({
        event: 'zone',
        priority: 2,
        ttlMs: 3000,
        parts: [{ id: 'dry/in_band-1', startMs: 0 }],
      });

      // Script beat ends at t = 5000 ms (well past the transition's ttlMs)
      clock = 5000;
      sources[0].onended();
      // Flush the queued transition's async load, decode and start.
      await new Promise((r) => setTimeout(r, 0));
      await new Promise((r) => setTimeout(r, 0));

      // The protected transition is actually played, not dropped as stale.
      // (urls alone is not proof: load() fetches before the staleness check.)
      expect(urls).toContain(url);
      expect(urls).not.toContain('/audio/cues/dry/in_band-1.mp3');
      expect(sources).toHaveLength(2);
      expect(sources[1].start).toHaveBeenCalledTimes(1);
    }
  );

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

// cueRuntime (#983): the coached "Interval N" go-lead swap (Gate 2 decision 5,
// Spec AC 15), the Technical -> Dry script mapping (AC 9), and coached warming.
// Uses the real player with a fake AudioContext and a fetch that serves the
// real indexes and placeholder clip bytes, and records what reaches play/warm.
// The coached pack is fetched at build time and not committed
// (web/public/audio/coached/ is gitignored), and CI's Test & Coverage job runs
// vitest without fetching it. Serve the clip timings the swap reads from this
// fixture, copied from coached-sessions-v1's coached.index.json
// ([durationMs, headTrimMs, tailTrimMs]), so the test does not depend on it.
const COACHED_INDEX = {
  v: 1,
  gap_ms: 220,
  clips: {
    dry: {
      'cs_steady_intro-1': [5616, 65, 59],
      'iv_n-2': [1019, 65, 58],
      'iv_n-3': [1019, 70, 58],
    },
    enc: {
      'cs_steady_intro-1': [5224, 65, 58],
      'iv_n-2': [993, 65, 56],
      'iv_n-3': [1045, 70, 59],
    },
  },
};

describe('cueRuntime — coached go-lead swap, script voice folder, warming', () => {
  let played;
  let warmed;
  let fetched;
  let runtime;

  const fakeCtx = () => ({
    currentTime: 0,
    state: 'running',
    destination: {},
    createGain: () => ({ gain: { value: 1 }, connect: vi.fn() }),
    createBufferSource: () => ({
      buffer: null,
      connect: vi.fn(),
      start: vi.fn(),
      stop: vi.fn(),
      onended: null,
    }),
    decodeAudioData: vi.fn(async () => ({
      duration: 1,
      length: 48000,
      numberOfChannels: 1,
    })),
  });

  beforeEach(async () => {
    vi.resetModules();
    played = [];
    warmed = [];
    fetched = [];
    const disk = (p) =>
      JSON.parse(readFileSync(resolve(process.cwd(), p), 'utf8'));
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url) => {
        fetched.push(url);
        if (url.endsWith('cues.index.json')) {
          return {
            ok: true,
            status: 200,
            json: async () => disk('public/audio/cues/cues.index.json'),
          };
        }
        if (url.endsWith('coached.index.json')) {
          return { ok: true, status: 200, json: async () => COACHED_INDEX };
        }
        return {
          ok: true,
          status: 200,
          arrayBuffer: async () => new ArrayBuffer(8),
        };
      })
    );
    const audio = await import('../cueAudio.js');
    audio.unlockCueAudio(fakeCtx);
    runtime = await import('../cueRuntime.js');
    const { player } = runtime.getCueRuntime();
    const realPlay = player.play;
    player.play = (cue) => {
      played.push(cue);
      return realPlay(cue);
    };
    const realWarm = player.warm;
    player.warm = (ids, pack) => {
      warmed.push({ ids, pack: pack ?? 'cues' });
      return realWarm(ids, pack);
    };
  });

  afterEach(async () => {
    const audio = await import('../cueAudio.js');
    audio.resetCueAudioForTest();
    vi.unstubAllGlobals();
  });

  const goIntent = (n, of, extra = {}) => ({
    event: 'go',
    priority: 0,
    ttlMs: 1500,
    line: 'go',
    lead: { kind: 'of_n', n, of },
    voiced: true,
    ...extra,
  });

  it('swaps "Rep N" for coached "Interval N" when the voice has no of_n clip, with the head-trim gap', async () => {
    const cues = JSON.parse(
      readFileSync(
        resolve(process.cwd(), 'public/audio/cues/cues.index.json'),
        'utf8'
      )
    );
    const coached = COACHED_INDEX;
    // Dry has of_n only for totals 4, 5 and 8: Steady interval 2 of 3 says "Rep two".
    await runtime.playIntent(goIntent(2, 3, { coachedGoLead: true }), 'dry');
    const cue = played.at(-1);
    const lead = coached.clips.dry['iv_n-2'];
    const lineStem = cue.parts[1].id.split('/')[1];
    const line = cues.clips.dry[lineStem];
    expect(cue.parts[0]).toEqual({
      id: 'dry/iv_n-2',
      startMs: 0,
      pack: 'coached',
    });
    expect(cue.parts[1].id.startsWith('dry/')).toBe(true);
    expect(line[1]).toBeGreaterThan(0);
    const gap = Math.max(0, 220 - lead[2] - line[1]);
    expect(cue.parts[1].startMs).toBe(lead[0] + gap);
    // The head trim really changes the gap here, so the check is not vacuous.
    expect(gap).toBeLessThan(Math.max(0, 220 - lead[2]));
  });

  it('maps Technical to the Dry coached folder for the swap, script lines and warming', async () => {
    await runtime.playIntent(
      goIntent(3, 3, { coachedGoLead: true }),
      'technical'
    );
    expect(played.at(-1).parts[0]).toMatchObject({
      id: 'dry/iv_n-3',
      pack: 'coached',
    });

    await runtime.playScriptIntent(
      { clips: [{ pack: 'coached', stem: 'cs_steady_intro-1' }] },
      'technical'
    );
    expect(played.at(-1).parts[0].id).toBe('dry/cs_steady_intro-1');

    await runtime.playScriptIntent(
      { clips: [{ pack: 'coached', stem: 'cs_steady_intro-1' }] },
      'encouraging'
    );
    expect(played.at(-1).parts[0].id).toBe('enc/cs_steady_intro-1');

    runtime.warmScriptClips([{ pack: 'coached', stem: 'iv_n-2' }], 'technical');
    runtime.warmScriptClips(
      [{ pack: 'coached', stem: 'iv_n-2' }],
      'encouraging'
    );
    expect(warmed.map((w) => w.ids)).toEqual([
      [{ pack: 'coached', id: 'dry/iv_n-2' }],
      [{ pack: 'coached', id: 'enc/iv_n-2' }],
    ]);
  });

  it('keeps an existing of_n lead, and leaves non-coached go cues untouched', async () => {
    // Dry has of_n-2of4 ("Interval two of four"): no swap.
    await runtime.playIntent(goIntent(2, 4, { coachedGoLead: true }), 'dry');
    expect(played.at(-1).parts[0].id).toBe('dry/of_n-2of4');

    // Technical has of_n-2of6: no swap.
    await runtime.playIntent(
      goIntent(2, 6, { coachedGoLead: true }),
      'technical'
    );
    expect(played.at(-1).parts[0].id).toBe('tech/of_n-2of6');

    // Not a coached session: "Rep two" stays.
    await runtime.playIntent(goIntent(2, 3), 'dry');
    expect(played.at(-1).parts[0].id).toBe('dry/rep_n-2');
  });
});
