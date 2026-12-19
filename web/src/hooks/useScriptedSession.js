import { useCallback, useEffect, useRef, useState } from 'react';
import { readLiveErgFlag } from '../live-erg/liveErgFlag.js';
import { stepBeats } from '../utils/beatEngine.js';
import {
  disableForPlanChange,
  getBeatSession,
  hasFinishAnnounced,
  markFinishAnnounced,
  recordEndReason,
  setBeatEngineState,
  setScriptBusy,
  subscribeBeatSession,
} from '../services/beatSessionState.js';
import {
  getCueRuntime,
  playLifecycle,
  playScriptIntent,
  warmScriptClips,
} from '../services/cueRuntime.js';
import { readCueVoice, readCuesEnabled } from '../utils/cueSettings.js';

const sigOf = (w) =>
  w?.type === 'int' && Array.isArray(w.ints)
    ? JSON.stringify(
        w.ints.map((iv) => [iv.work, iv.unit, iv.rest ?? 0, iv.role ?? 'work'])
      )
    : null;

export function useScriptedSession({
  metrics,
  tracker,
  workout,
  status,
  clock,
  storage,
}) {
  const [cfg] = useState(() => ({
    on: readLiveErgFlag(storage) && readCuesEnabled(storage),
    voice: readCueVoice(storage),
  }));
  const [meta, setMeta] = useState(() => {
    const s = getBeatSession();
    return { id: s.sessionId, manifest: s.manifest };
  });
  const lastWarm = useRef('');
  const prevPhase = useRef(tracker?.phase ?? 'ready');

  useEffect(
    () =>
      subscribeBeatSession(() => {
        const s = getBeatSession();
        setMeta((prev) =>
          prev.id === s.sessionId && prev.manifest === s.manifest
            ? prev
            : { id: s.sessionId, manifest: s.manifest }
        );
      }),
    []
  );

  const manifest = cfg.on && meta.id ? meta.manifest : null;
  const active = Boolean(manifest);

  const cancelScript = useCallback(() => {
    setScriptBusy(false);
    getCueRuntime().player.cancelScript();
  }, []);

  useEffect(() => {
    if (!active) return;
    const saved = getBeatSession().planSignature;
    if (saved && sigOf(workout) !== saved) {
      disableForPlanChange();
      getCueRuntime().player.cancelScript();
    }
  }, [active, workout]);

  useEffect(() => {
    if (!active || !manifest) return;
    const before = prevPhase.current;
    const phase = tracker?.phase ?? 'ready';
    prevPhase.current = phase;

    const { player } = getCueRuntime();
    const firstStroke = phase !== 'ready' && before === 'ready';
    if (firstStroke && player.hasScriptActivity()) {
      const st = getBeatSession().engineState;
      if (st && st.played.length <= 1 && st.played[0]?.endsWith('_intro')) {
        player.cancelScript();
      }
    }

    const plannedComplete =
      phase === 'done' && before !== 'done' && tracker?.source === 'phone';
    if (plannedComplete) recordEndReason('plannedComplete');

    const { state, intents, preload } = stepBeats(
      getBeatSession().engineState,
      manifest,
      {
        sample: metrics,
        tracker,
        workout,
        nowMs: globalThis.performance.now(),
        wallMs: clock ?? Date.now(),
        events: {
          connected: status === 'connected' || status === 'rowing',
          ready: phase === 'ready',
          firstStroke,
          hidden: typeof document !== 'undefined' && Boolean(document.hidden),
          muted: player.isMuted(),
          end: plannedComplete ? 'plannedComplete' : null,
        },
      }
    );

    setBeatEngineState(state);

    if (preload.length) {
      const key = preload.map((c) => `${c.pack}:${c.stem}`).join(',');
      if (key !== lastWarm.current) {
        lastWarm.current = key;
        warmScriptClips(preload, cfg.voice);
      }
    }

    if (intents.length) {
      setScriptBusy(true);
      for (const intent of intents) {
        playScriptIntent(intent, cfg.voice).finally(() =>
          setScriptBusy(getCueRuntime().player.hasScriptActivity())
        );
      }
    } else {
      setScriptBusy(player.hasScriptActivity());
    }

    if (plannedComplete && !hasFinishAnnounced()) {
      markFinishAnnounced();
      playLifecycle('finish', cfg.voice, { waitForScript: true });
    }
  }, [active, manifest, metrics, tracker, workout, status, clock, cfg.voice]);

  useEffect(() => {
    if (!active || !manifest || typeof document === 'undefined')
      return undefined;
    const onVis = () => {
      if (document.hidden) setScriptBusy(false);
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [active, manifest]);

  return { active, cancelScript };
}
