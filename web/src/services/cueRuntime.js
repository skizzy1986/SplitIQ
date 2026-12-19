import { getCueAudio } from './cueAudio.js';
import { createCuePlayer } from './cuePlayer.js';
import {
  GAP_MS,
  createRotation,
  resolveIntent,
  warmStems,
} from '../utils/cueStitch.js';
import { VOICES, readCueVoice } from '../utils/cueSettings.js';
// Read from the slot beatSessionState publishes (see there for why this is
// not an import).
const OVERRIDE_SLOT = Symbol.for('splitiq.cueVoiceOverride');
const getVoiceOverride = () => globalThis[OVERRIDE_SLOT] ?? null;
const coachedVoiceFolder = (v) => (v === 'encouraging' ? 'enc' : 'dry');

let runtime = null;

function effectiveVoice(voiceKey) {
  return getVoiceOverride() ?? voiceKey ?? readCueVoice();
}

export function getCueRuntime() {
  if (!runtime) {
    const player = createCuePlayer({ getContext: getCueAudio });
    runtime = { player, rotation: createRotation(Date.now() % 2 ** 31) };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.hidden) player.cancelAll();
      });
    }
  }
  return runtime;
}

async function applyCoachedGoLead(cue, intent, voiceKey, index, player) {
  if (
    !intent.coachedGoLead ||
    intent.event !== 'go' ||
    intent.lead?.kind !== 'of_n'
  ) {
    return cue;
  }
  const voice = VOICES[voiceKey];
  if (
    !voice ||
    index.clips?.[voice]?.[`of_n-${intent.lead.n}of${intent.lead.of}`]
  ) {
    return cue;
  }
  const n = Math.round(intent.lead.n);
  if (!(n >= 1 && n <= 6) || cue.parts.length < 2) return cue;
  const folder = coachedVoiceFolder(voiceKey);
  const ivStem = `iv_n-${n}`;
  const lead = (await player.getIndex('coached'))?.clips?.[folder]?.[ivStem];
  if (!lead) return cue;
  const linePart = cue.parts[1];
  const line = index.clips?.[voice]?.[linePart.id.split('/')[1]];
  const gap = Math.max(0, GAP_MS - lead[2] - (line?.[1] ?? 0));
  return {
    ...cue,
    parts: [
      { id: `${folder}/${ivStem}`, startMs: 0, pack: 'coached' },
      { ...linePart, startMs: lead[0] + gap },
    ],
  };
}

export async function playIntent(
  intent,
  voiceKey = readCueVoice(),
  options = {}
) {
  const v = effectiveVoice(voiceKey);
  const { player, rotation } = getCueRuntime();
  const index = await player.getIndex();
  if (!index) return 'no-index';
  let cue = resolveIntent(intent, { voice: VOICES[v], index, rotation });
  if (!cue) return 'silent';
  cue = await applyCoachedGoLead(cue, intent, v, index, player);
  if (intent.protect) cue = { ...cue, protect: true };
  if (options.waitForScript) cue = { ...cue, waitForScript: true };
  return player.play(cue);
}

async function resolveClipParts(
  clips,
  voiceKey,
  player,
  { skipMissing = false } = {}
) {
  const v = effectiveVoice(voiceKey);
  const folder = coachedVoiceFolder(v);
  const parts = [];
  const kept = [];
  let cursor = 0;
  let prevTail = 0;
  for (let i = 0; i < clips.length; i++) {
    const c = clips[i];
    const pack = c.pack ?? 'coached';
    const index = await player.getIndex(pack);
    if (!index) {
      if (skipMissing) continue;
      return { status: 'no-index', parts: [], kept: [] };
    }
    let id;
    let entry;
    if (pack === 'coached') {
      id = `${folder}/${c.stem}`;
      entry = index.clips?.[folder]?.[c.stem];
    } else {
      id = c.stem;
      const slash = c.stem.indexOf('/');
      const dir = slash >= 0 ? c.stem.slice(0, slash) : '';
      const name = slash >= 0 ? c.stem.slice(slash + 1) : c.stem;
      entry = index.clips?.[dir]?.[name];
    }
    if (!entry) {
      if (skipMissing) continue;
      return { status: 'missing', parts: [], kept: [] };
    }
    const [dur, head, tail] = entry;
    const startMs =
      parts.length === 0 ? 0 : cursor + Math.max(0, GAP_MS - prevTail - head);
    parts.push({ id, startMs, pack });
    kept.push(i);
    cursor = startMs + dur;
    prevTail = tail;
  }
  return { status: parts.length ? 'ok' : 'missing', parts, kept };
}

export async function playScriptIntent(
  intent,
  voiceKey = readCueVoice(),
  options = {}
) {
  if (!intent?.clips?.length) return 'silent';
  const { player } = getCueRuntime();
  const res = await resolveClipParts(intent.clips, voiceKey, player);
  if (res.status !== 'ok') return res.status;
  return player.play({
    event: 'script',
    script: true,
    pack: intent.clips[0]?.pack ?? 'coached',
    priority: intent.priority ?? 1,
    protect: Boolean(intent.protect),
    ttlMs: intent.expires ?? 20000,
    parts: res.parts,
    onPartStart: options.onPartStart,
    onDone: options.onDone,
  });
}

export async function playStoryTail(manifest, options = {}) {
  const clips = manifest?.tail?.clips;
  if (!clips?.length) return 'silent';
  const { player } = getCueRuntime();
  const res = await resolveClipParts(clips, 'dry', player, {
    skipMissing: true,
  });
  if (res.status !== 'ok') return res.status;
  const captions = manifest.tail.captions ?? [];
  return player.play({
    event: 'finish',
    script: true,
    tail: true,
    protect: true,
    pack: 'story',
    priority: 0,
    ttlMs: 60000,
    parts: res.parts,
    onPartStart: options.onCaption
      ? (partIdx) => {
          const origIdx = res.kept[partIdx];
          if (captions[origIdx]) options.onCaption(captions[origIdx]);
        }
      : undefined,
    onDone: options.onCaption ? () => options.onCaption(null) : undefined,
  });
}

export function warmScriptClips(clips, voiceKey = readCueVoice()) {
  if (!clips?.length) return;
  const folder = coachedVoiceFolder(effectiveVoice(voiceKey));
  getCueRuntime().player.warm(
    clips.map((c) => {
      const pack = c.pack ?? 'coached';
      return {
        pack,
        id: pack === 'coached' ? `${folder}/${c.stem}` : c.stem,
      };
    })
  );
}

export async function warmVoice(voiceKey, targetW) {
  const v = effectiveVoice(voiceKey);
  const { player } = getCueRuntime();
  const index = await player.getIndex();
  if (index) player.warm(warmStems({ voice: VOICES[v], index, targetW }));
}

const LIFECYCLE = {
  finish: {
    line: 'finish',
    priority: 0,
    ttlMs: 30000,
    tone: 'end_sting',
    toneAfter: true,
  },
  session_start: { line: 'session_start', priority: 0, ttlMs: 4000 },
  session_end: { line: 'session_end', priority: 0, ttlMs: 8000 },
  onboard: { line: 'onboard', priority: 0, ttlMs: 8000 },
  test: { line: 'session_start', priority: 0, ttlMs: 8000, tone: 'hit' },
};

export function playLifecycle(event, voiceKey, options) {
  return playIntent(
    { event, voiced: true, ...LIFECYCLE[event] },
    voiceKey,
    options
  );
}
