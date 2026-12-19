const listeners = new Set();
const init = () => ({
  sessionId: null,
  planSignature: null,
  manifest: null,
  engineState: null,
  checkState: null,
  caption: null,
  plannerStarted: false,
  reserved: false,
  endReason: null,
  finishAnnounced: false,
  hasConnected: false,
  scriptBusy: false,
});
let cur = init();
// The voice override is published on a global slot so cueRuntime can read it
// without importing this module. A static import would make this module (also
// imported by the lazy live screen) a shared chunk that the phone shell's
// preload list names, growing phone first load (#987).
const OVERRIDE_SLOT = Symbol.for('splitiq.cueVoiceOverride');
const emit = () => {
  globalThis[OVERRIDE_SLOT] = cur.manifest?.voiceOverride ?? null;
  listeners.forEach((fn) => fn());
};

export const getBeatSession = () => cur;
export const getEndReason = () => cur.endReason;
export const hasFinishAnnounced = () => cur.finishAnnounced;
export const isScriptBusy = () => cur.scriptBusy;
export const isBeatReserved = () => cur.reserved;
export const isStorySession = () => cur.manifest?.kind === 'story';
export const getVoiceOverride = () => cur.manifest?.voiceOverride ?? null;

export function selectBeatSession(
  sessionId,
  planSignature = null,
  manifest = null
) {
  cur = { ...init(), sessionId, planSignature, manifest };
  emit();
  return cur;
}

export function setBeatEngineState(engineState) {
  cur = { ...cur, engineState };
  emit();
}

export function setBeatCheckState(checkState) {
  cur = { ...cur, checkState };
  emit();
}

export function setBeatCaption(caption) {
  const next = caption ?? null;
  if (cur.caption === next) return;
  cur = { ...cur, caption: next };
  emit();
}

export function markPlannerStarted() {
  if (!cur.sessionId || cur.plannerStarted) return;
  cur = { ...cur, plannerStarted: true };
  emit();
}

export function setBeatReserved(reserved) {
  const next = Boolean(reserved);
  if (cur.reserved === next) return;
  cur = { ...cur, reserved: next };
  emit();
}

export function markBeatConnected() {
  if (!cur.sessionId) return;
  cur = { ...cur, hasConnected: true };
  emit();
}

export function markBeatDisconnected() {
  if (!cur.sessionId || !cur.hasConnected) return;
  cur = {
    ...cur,
    scriptBusy: false,
    reserved: false,
    caption: null,
    engineState: {
      played: [],
      missed: [],
      memory: {},
      ...(cur.engineState ?? {}),
      unverified: true,
      restAt: null,
      restIv: null,
      restCueAt: null,
    },
  };
  emit();
}

export function recordEndReason(endReason) {
  cur = { ...cur, endReason };
  emit();
}

export function markFinishAnnounced() {
  cur = { ...cur, finishAnnounced: true };
}

export function setScriptBusy(busy) {
  const next = Boolean(busy);
  if (cur.scriptBusy === next) return;
  cur = { ...cur, scriptBusy: next };
  emit();
}

export function disableForPlanChange() {
  if (!cur.sessionId) return;
  cur = {
    ...cur,
    sessionId: null,
    planSignature: null,
    manifest: null,
    checkState: null,
    caption: null,
    plannerStarted: false,
    reserved: false,
    scriptBusy: false,
  };
  emit();
}

export function clearBeatSession() {
  cur = init();
  emit();
}

export function subscribeBeatSession(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
