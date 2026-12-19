import { getCueAudio } from './cueAudio.js';
import { createCuePlayer } from './cuePlayer.js';
import {
  GAP_MS,
  createRotation,
  resolveIntent,
  warmStems,
} from '../utils/cueStitch.js';
import { VOICES, readCueVoice } from '../utils/cueSettings.js';
const coachedVoiceFolder = (v) => (v === 'encouraging' ? 'enc' : 'dry');

let runtime = null;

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
  const { player, rotation } = getCueRuntime();
  const index = await player.getIndex();
  if (!index) return 'no-index';
  let cue = resolveIntent(intent, { voice: VOICES[voiceKey], index, rotation });
  if (!cue) return 'silent';
  cue = await applyCoachedGoLead(cue, intent, voiceKey, index, player);
  if (intent.protect) cue = { ...cue, protect: true };
  if (options.waitForScript) cue = { ...cue, waitForScript: true };
  return player.play(cue);
}

export async function playScriptIntent(intent, voiceKey = readCueVoice()) {
  const { player } = getCueRuntime();
  const index = await player.getIndex('coached');
  if (!index) return 'no-index';
  const folder = coachedVoiceFolder(voiceKey);
  const table = index.clips?.[folder];
  if (!table || !intent?.clips?.length) return 'silent';
  const parts = [];
  let cursor = 0;
  let prevTail = 0;
  for (let i = 0; i < intent.clips.length; i++) {
    const c = intent.clips[i];
    const entry = table[c.stem];
    if (!entry) return 'missing';
    const [dur, head, tail] = entry;
    const startMs =
      i === 0 ? 0 : cursor + Math.max(0, GAP_MS - prevTail - head);
    parts.push({
      id: `${folder}/${c.stem}`,
      startMs,
      pack: c.pack ?? 'coached',
    });
    cursor = startMs + dur;
    prevTail = tail;
  }
  return player.play({
    event: 'script',
    script: true,
    pack: 'coached',
    priority: intent.priority ?? 1,
    ttlMs: intent.expires ?? 20000,
    parts,
  });
}

export function warmScriptClips(clips, voiceKey = readCueVoice()) {
  if (!clips?.length) return;
  const folder = coachedVoiceFolder(voiceKey);
  getCueRuntime().player.warm(
    clips.map((c) => ({ pack: c.pack ?? 'coached', id: `${folder}/${c.stem}` }))
  );
}

export async function warmVoice(voiceKey, targetW) {
  const { player } = getCueRuntime();
  const index = await player.getIndex();
  if (index)
    player.warm(warmStems({ voice: VOICES[voiceKey], index, targetW }));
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
