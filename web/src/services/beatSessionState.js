const listeners = new Set();
const init = () => ({
  sessionId: null,
  planSignature: null,
  manifest: null,
  engineState: null,
  endReason: null,
  finishAnnounced: false,
  hasConnected: false,
  scriptBusy: false,
});
let cur = init();
const emit = () => listeners.forEach((fn) => fn());

export const getBeatSession = () => cur;
export const getEndReason = () => cur.endReason;
export const hasFinishAnnounced = () => cur.finishAnnounced;
export const isScriptBusy = () => cur.scriptBusy;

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
