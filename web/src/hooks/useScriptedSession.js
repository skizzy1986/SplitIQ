import { useCallback, useEffect, useRef, useState } from 'react';
import { readLiveErgFlag } from '../live-erg/liveErgFlag.js';
import { stepBeats } from '../utils/beatEngine.js';
import { isCheckReserved, stepStoryChecks } from '../utils/storyChecks.js';
import {
  disableForPlanChange,
  getBeatSession,
  hasFinishAnnounced,
  markFinishAnnounced,
  recordEndReason,
  setBeatCaption,
  setBeatCheckState,
  setBeatEngineState,
  setBeatReserved,
  setScriptBusy,
  subscribeBeatSession,
} from '../services/beatSessionState.js';
import {
  getCueRuntime,
  playLifecycle,
  playScriptIntent,
  playStoryTail,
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
    return {
      id: s.sessionId,
      manifest: s.manifest,
      caption: s.caption,
      plannerStarted: s.plannerStarted,
    };
  });
  const [wallTick, setWallTick] = useState(0);
  const lastWarm = useRef('');
  const prevPhase = useRef(tracker?.phase ?? 'ready');

  useEffect(
    () =>
      subscribeBeatSession(() => {
        const s = getBeatSession();
        setMeta((prev) =>
          prev.id === s.sessionId &&
          prev.manifest === s.manifest &&
          prev.caption === s.caption &&
          prev.plannerStarted === s.plannerStarted
            ? prev
            : {
                id: s.sessionId,
                manifest: s.manifest,
                caption: s.caption,
                plannerStarted: s.plannerStarted,
              }
        );
      }),
    []
  );

  const manifest = cfg.on && meta.id ? meta.manifest : null;
  const active = Boolean(manifest);
  const isStory = manifest?.kind === 'story';

  const cancelScript = useCallback(() => {
    setScriptBusy(false);
    setBeatReserved(false);
    setBeatCaption(null);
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

  // Wall-clock tick for story opening briefing so lines and the 0:40 opening
  // tone fire even when the athlete sits idle before the first stroke.
  useEffect(() => {
    if (
      !active ||
      !isStory ||
      !meta.plannerStarted ||
      (tracker?.phase ?? 'ready') !== 'ready' ||
      (status !== 'connected' && status !== 'rowing')
    ) {
      return;
    }
    const id = setInterval(() => setWallTick((n) => n + 1), 500);
    return () => clearInterval(id);
  }, [active, isStory, meta.plannerStarted, tracker?.phase, status]);

  useEffect(() => {
    if (!active || !manifest) return;
    const before = prevPhase.current;
    const phase = tracker?.phase ?? 'ready';
    prevPhase.current = phase;

    const session = getBeatSession();
    const { player } = getCueRuntime();
    const firstStroke = phase !== 'ready' && before === 'ready';
    if (firstStroke && player.hasScriptActivity()) {
      const st = session.engineState;
      const onlyIntro =
        st &&
        st.played.length > 0 &&
        st.played.every(
          (id) => id.endsWith('_intro') || id.startsWith('ep01_b')
        );
      if (onlyIntro) {
        player.cancelScript();
        setBeatCaption(null);
      }
    }

    const plannedComplete =
      phase === 'done' && before !== 'done' && tracker?.source === 'phone';
    if (plannedComplete) recordEndReason('plannedComplete');

    let resolvedChecks = null;
    if (isStory && manifest.checks?.length) {
      const stepped = stepStoryChecks(session.checkState, manifest.checks, {
        sample: metrics,
        tracker,
        unverified: Boolean(session.engineState?.unverified),
        disconnected: false,
      });
      setBeatCheckState(stepped.state);
      resolvedChecks = stepped.checks;
    }

    const ready = isStory
      ? Boolean(session.plannerStarted && phase === 'ready')
      : phase === 'ready';

    const { state, intents, preload } = stepBeats(
      session.engineState,
      manifest,
      {
        sample: metrics,
        tracker,
        workout,
        nowMs: globalThis.performance.now(),
        wallMs: clock ?? Date.now(),
        checks: resolvedChecks,
        events: {
          connected: status === 'connected' || status === 'rowing',
          ready,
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
        const cap = intent.caption ?? null;
        playScriptIntent(intent, cfg.voice, {
          onPartStart: cap ? () => setBeatCaption(cap) : undefined,
          onDone: cap
            ? () => {
                if (getBeatSession().caption === cap) setBeatCaption(null);
              }
            : undefined,
        }).finally(() =>
          setScriptBusy(getCueRuntime().player.hasScriptActivity())
        );
      }
    } else {
      setScriptBusy(player.hasScriptActivity());
    }

    if (isStory && manifest.checks?.length) {
      setBeatReserved(
        isCheckReserved(
          manifest.checks,
          tracker,
          metrics,
          state,
          intents.length > 0 || player.hasScriptActivity()
        )
      );
    }

    if (plannedComplete && !hasFinishAnnounced()) {
      markFinishAnnounced();
      if (isStory) {
        if (!state.unverified && manifest.tail) {
          playStoryTail(manifest, { onCaption: setBeatCaption });
        }
      } else {
        playLifecycle('finish', cfg.voice, { waitForScript: true });
      }
    }
  }, [
    active,
    isStory,
    manifest,
    metrics,
    tracker,
    workout,
    status,
    clock,
    cfg.voice,
    meta.plannerStarted,
    wallTick,
  ]);

  return {
    active,
    isStory,
    caption: isStory ? meta.caption : null,
    cancelScript,
  };
}
