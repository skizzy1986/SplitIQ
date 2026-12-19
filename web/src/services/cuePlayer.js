import { captureError } from '../utils/sentry.js';

// Plays the voice cues (#785), coached-session beats (#983), and story-session
// beats (#987) through Web Audio. Not <audio>: a buffer source triggers fast
// and is scheduled on the audio clock, so a lead and its line sit 220 ms apart
// to the sample.
//
// One voice at a time. A speaking cue is never cut except by finish (unless
// waitForScript holds finish for a speaking script beat on a natural end, or
// a story closing tail is running) and cancelAll(). Protected transitions
// (go/rest in coached and story sessions) wait in their own slot without ttlMs
// expiry; script beats wait in their own slot so reactive cues cannot displace
// them.

// Decoded audio is 32-bit float: about 187 KB a second at 48 kHz. 24 MiB is
// about two minutes. Not measured on a phone yet (WIRING-SPEC manual test M8).
export const CACHE_MAX_BYTES = 24 * 1024 * 1024;
export const TONE_GAIN_DB = 0;
export const TONE_MIN_GAP_MS = 400;
export const END_STING_DELAY_MS = 150;
export const TONE_TO_VOICE_MS = 60;
const START_AHEAD_S = 0.03;
const FREE_SLACK_MS = 250;

function bytesOf(buffer) {
  return buffer.length * buffer.numberOfChannels * 4;
}

export function createCuePlayer({
  getContext,
  fetchFn = (...args) => fetch(...args),
  nowMs = () => globalThis.performance.now(),
  report = captureError,
  base = '/audio/cues',
  coachedBase = '/audio/coached',
  storyBase = '/audio/story',
} = {}) {
  const packs = {
    cues: [base, 'cues.index.json'],
    coached: [coachedBase, 'coached.index.json'],
    story: [storyBase, 'story.index.json'],
  };
  const cache = new Map();
  const inflight = new Map();
  const listeners = new Set();
  const indices = new Map();
  const indexLoading = new Map();
  const indexReported = new Set();
  let gains = null;
  let slot = null;
  let pending = null;
  let protectedPending = null;
  let scriptPending = null;
  let heldFinish = null;
  let muted = false;
  let lastToneAt = -Infinity;
  const toneSources = new Set();

  const packInfo = (pack = 'cues') => packs[pack] ?? packs.cues;

  function cacheKey(id, pack = 'cues') {
    return pack === 'cues' ? id : `${pack}:${id}`;
  }

  function gainsFor(ctx) {
    if (gains?.ctx === ctx) return gains;
    const voice = ctx.createGain();
    const tone = ctx.createGain();
    tone.gain.value = 10 ** (TONE_GAIN_DB / 20);
    voice.connect(ctx.destination);
    tone.connect(ctx.destination);
    gains = { ctx, voice, tone };
    return gains;
  }

  async function getIndex(pack = 'cues') {
    if (indices.has(pack)) return indices.get(pack);
    if (!indexLoading.has(pack)) {
      const [pBase, pIdx] = packInfo(pack);
      const job = (async () => {
        let loaded = null;
        try {
          const res = await fetchFn(`${pBase}/${pIdx}`);
          if (!res.ok) throw new Error(`cue index HTTP ${res.status}`);
          loaded = await res.json();
          indices.set(pack, loaded);
        } catch (err) {
          if (!indexReported.has(pack)) {
            indexReported.add(pack);
            report(err, { source: 'cuePlayer', clip: pIdx });
          }
        }
        indexLoading.delete(pack);
        return loaded;
      })();
      indexLoading.set(pack, job);
    }
    return indexLoading.get(pack);
  }

  function evict() {
    let total = 0;
    for (const b of cache.values()) total += bytesOf(b);
    for (const [id, b] of cache) {
      if (total <= CACHE_MAX_BYTES || cache.size <= 1) break;
      cache.delete(id);
      total -= bytesOf(b);
    }
  }

  function load(id, pack = 'cues') {
    const key = cacheKey(id, pack);
    const hit = cache.get(key);
    if (hit) {
      // Re-insert so the oldest-used clip is the first to go.
      cache.delete(key);
      cache.set(key, hit);
      return Promise.resolve(hit);
    }
    if (inflight.has(key)) return inflight.get(key);
    const ctx = getContext();
    const [pBase] = packInfo(pack);
    const job = (async () => {
      try {
        const res = await fetchFn(`${pBase}/${id}.mp3`);
        if (!res.ok) throw new Error(`cue clip HTTP ${res.status}`);
        const decoded = await ctx.decodeAudioData(await res.arrayBuffer());
        cache.set(key, decoded);
        evict();
        return decoded;
      } catch (err) {
        report(err, { source: 'cuePlayer', clip: key });
        throw err;
      } finally {
        inflight.delete(key);
      }
    })();
    inflight.set(key, job);
    return job;
  }

  function playBuffer(ctx, buffer, when, node) {
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(node);
    src.start(when);
    return src;
  }

  function stopSources(list) {
    for (const src of list) {
      try {
        src.stop();
      } catch {
        // Already ended: stopping a finished source throws, and that is fine.
      }
    }
  }

  function clearTimers(mine) {
    if (!mine?.timers) return;
    for (const id of mine.timers) clearTimeout(id);
    mine.timers.length = 0;
  }

  function free(mine) {
    if (slot !== mine) return;
    clearTimers(mine);
    slot = null;
    mine.cue.onDone?.();
    drain();
  }

  function clearQueues() {
    pending = protectedPending = scriptPending = heldFinish = null;
  }

  function drain() {
    if (heldFinish) {
      const fin = heldFinish;
      clearQueues();
      start(fin);
      return;
    }
    if (protectedPending) {
      const next = protectedPending;
      protectedPending = null;
      start(next);
      return;
    }
    if (scriptPending) {
      const next = scriptPending;
      scriptPending = null;
      if (nowMs() - next.queuedAt <= next.ttlMs) {
        start(next);
        return;
      }
    }
    const next = pending;
    pending = null;
    if (next && nowMs() - next.queuedAt <= next.ttlMs) start(next);
  }

  async function start(cue) {
    const mine = { cue, sources: [], timers: [] };
    slot = mine;
    const ctx = getContext();
    let buffers;
    try {
      const loads = cue.parts.map((p) =>
        load(p.id, p.pack ?? cue.pack ?? 'cues')
      );
      if (cue.tone) loads.push(load(cue.tone.id, cue.tone.pack ?? 'cues'));
      buffers = await Promise.all(loads);
    } catch {
      // load() has already reported it; the cue is skipped.
      free(mine);
      return 'failed';
    }
    if (slot !== mine) return 'cancelled';
    if (
      cue.event !== 'finish' &&
      !cue.protect &&
      !cue.tail &&
      nowMs() - cue.queuedAt > cue.ttlMs
    ) {
      free(mine);
      return 'stale';
    }
    const g = gainsFor(ctx);
    const t0 = ctx.currentTime + START_AHEAD_S;
    const toneBuf = cue.tone ? buffers[buffers.length - 1] : null;
    const lead =
      toneBuf && !cue.tone.after
        ? toneBuf.duration + TONE_TO_VOICE_MS / 1000
        : 0;
    let end = t0;
    let last = null;
    if (toneBuf && !cue.tone.after) {
      const src = playBuffer(ctx, toneBuf, t0, g.tone);
      mine.sources.push(src);
      end = t0 + toneBuf.duration;
      last = src;
      lastToneAt = nowMs();
    }
    cue.parts.forEach((part, i) => {
      const buf = buffers[i];
      const at = t0 + lead + part.startMs / 1000;
      const isTonePart = part.id.startsWith('tone/');
      const src = playBuffer(ctx, buf, at, isTonePart ? g.tone : g.voice);
      mine.sources.push(src);
      if (cue.onPartStart) {
        const delayMs = Math.max(0, (at - ctx.currentTime) * 1000);
        if (delayMs === 0 || i === 0) cue.onPartStart(i);
        else {
          mine.timers.push(
            setTimeout(() => {
              if (slot === mine) cue.onPartStart(i);
            }, delayMs)
          );
        }
      }
      if (at + buf.duration >= end) {
        end = at + buf.duration;
        last = src;
      }
    });
    if (toneBuf && cue.tone.after) {
      const at = end + END_STING_DELAY_MS / 1000;
      const src = playBuffer(ctx, toneBuf, at, g.tone);
      mine.sources.push(src);
      end = at + toneBuf.duration;
      last = src;
      lastToneAt = nowMs();
    }
    const done = () => free(mine);
    if (last) last.onended = done;
    // A suspended context never fires ended; this keeps the slot from
    // sticking shut.
    mine.timers.push(
      setTimeout(done, (end - ctx.currentTime) * 1000 + FREE_SLACK_MS)
    );
    return 'started';
  }

  async function playTone(cue) {
    const ctx = getContext();
    if (!cue.tone || slot || nowMs() - lastToneAt < TONE_MIN_GAP_MS) {
      return 'dropped';
    }
    try {
      const buf = await load(cue.tone.id, cue.tone.pack ?? 'cues');
      const src = playBuffer(
        ctx,
        buf,
        ctx.currentTime + START_AHEAD_S,
        gainsFor(ctx).tone
      );
      toneSources.add(src);
      src.onended = () => toneSources.delete(src);
      lastToneAt = nowMs();
      return 'started';
    } catch {
      // load() has already reported it.
      return 'failed';
    }
  }

  // cue: { event, priority, ttlMs, parts: [{ id, startMs, pack? }], tone,
  // protect?, script?, tail?, waitForScript?, onPartStart?, onDone? }.
  async function play(input) {
    if (muted) return 'muted';
    if (!getContext()) return 'no-audio';
    const cue = { ...input, queuedAt: nowMs() };
    if (!cue.parts.length) return playTone(cue);
    if (slot) {
      if (slot.cue?.tail && !cue.tail) {
        // A natural-finish story tail plays to completion; reactive cues
        // (including reactive finish) do not cut it (#987).
        return 'dropped';
      }
      if (cue.tail) {
        clearQueues();
        if (slot.cue?.script) {
          heldFinish = cue;
          return 'queued';
        }
        clearTimers(slot);
        stopSources(slot.sources);
        slot = null;
        return start(cue);
      }
      if (cue.event === 'finish') {
        // Natural finish during a scripted session lets a speaking script beat
        // finish before playing the finish line and end sting (#983).
        if (cue.waitForScript && slot.cue?.script) {
          clearQueues();
          heldFinish = cue;
          return 'queued';
        }
        clearQueues();
        clearTimers(slot);
        stopSources(slot.sources);
        slot = null;
        return start(cue);
      }
      if (cue.protect) {
        protectedPending = cue;
        return 'queued';
      }
      if (cue.script) {
        scriptPending = cue;
        return 'queued';
      }
      if (cue.priority <= 2) {
        if (!pending || cue.priority <= pending.priority) pending = cue;
        return 'queued';
      }
      return 'dropped';
    }
    return start(cue);
  }

  function cancelScript() {
    scriptPending = null;
    if (protectedPending?.script) protectedPending = null;
    if (heldFinish?.script || heldFinish?.tail) heldFinish = null;
    if (slot?.cue?.script || slot?.cue?.tail) {
      clearTimers(slot);
      stopSources(slot.sources);
      const old = slot;
      slot = null;
      old.cue.onDone?.();
      drain();
    }
  }

  function cancelAll() {
    clearQueues();
    if (slot) {
      clearTimers(slot);
      stopSources(slot.sources);
      const old = slot;
      slot = null;
      old.cue.onDone?.();
    }
    stopSources(toneSources);
    toneSources.clear();
  }

  const clearPending = clearQueues;

  return {
    getIndex,
    play,
    cancelScript,
    cancelAll,
    clearPending,
    hasScriptActivity: () =>
      Boolean(
        slot?.cue?.script ||
        slot?.cue?.tail ||
        scriptPending ||
        protectedPending?.script ||
        heldFinish?.tail
      ),
    warm(ids, pack = 'cues') {
      if (!getContext()) return;
      ids.reduce(
        (chain, entry) =>
          chain
            .then(() =>
              typeof entry === 'string'
                ? load(entry, pack)
                : load(entry.id, entry.pack ?? pack)
            )
            .catch(() => {}),
        Promise.resolve()
      );
    },
    setMuted(value) {
      muted = !!value;
      if (muted) cancelAll();
      listeners.forEach((fn) => fn());
    },
    isMuted: () => muted,
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    dispose() {
      cancelAll();
      cache.clear();
      indices.clear();
      listeners.clear();
    },
  };
}
