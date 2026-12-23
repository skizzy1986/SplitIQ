import { useCallback, useEffect, useRef, useState } from 'react';
import { readLiveErgFlag } from '../live-erg/liveErgFlag.js';
import {
  currentInterval,
  segmentRole,
  warmupDurationOf,
} from '../live-erg/intervalModel.js';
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

// Story Sessions hash only core work intervals' durations/units/rests so
// toggling warm-up/cool-down or sliding % CP effort never trips
// disableForPlanChange() (#1000 AC 7, AC 8).
const sigOf = (w, isStory = false) =>
  w?.type === 'int' && Array.isArray(w.ints)
    ? JSON.stringify(
        w.ints
          .filter((iv) => !isStory || (iv.role ?? 'work') === 'work')
          .map((iv) => [iv.work, iv.unit, iv.rest ?? 0, iv.role ?? 'work'])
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
    if (saved && sigOf(workout, isStory) !== saved) {
      disableForPlanChange();
      getCueRuntime().player.cancelScript();
    }
  }, [active, isStory, workout]);

  const hasWarmup = isStory && warmupDurationOf(workout) > 0;
  const inWarmupRest =
    hasWarmup &&
    tracker?.phase === 'rest' &&
    tracker?.intervalNo === 2 &&
    segmentRole(currentInterval(workout, 1)) === 'warmup';
  const briefingReadyPhase = hasWarmup
    ? inWarmupRest
    : (tracker?.phase ?? 'ready') === 'ready';

  // Wall-clock tick for story opening briefing so lines and the 0:40 opening
  // tone fire even when the athlete sits idle before the first stroke.
  useEffect(() => {
    if (
      !active ||
      !isStory ||
      !meta.plannerStarted ||
      !briefingReadyPhase ||
      (status !== 'connected' && status !== 'rowing')
    ) {
      return;
    }
    const id = setInterval(() => setWallTick((n) => n + 1), 500);
    return () => clearInterval(id);
  }, [active, isStory, meta.plannerStarted, briefingReadyPhase, status]);

  useEffect(() => {
    if (!active || !manifest) return;
    const before = prevPhase.current;
    const phase = tracker?.phase ?? 'ready';
    prevPhase.current = phase;

    const session = getBeatSession();
    const { player } = getCueRuntime();
    const curRole =
      workout?.type === 'int' && tracker
        ? segmentRole(currentInterval(workout, tracker.intervalNo))
        : 'work';
    const firstStroke =
      phase !== 'ready' && before === 'ready' && curRole === 'work';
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
        workout,
        unverified: Boolean(session.engineState?.unverified),
        disconnected: false,
      });
      setBeatCheckState(stepped.state);
      resolvedChecks = stepped.checks;
    }

    const ready = isStory
      ? Boolean(session.plannerStarted && briefingReadyPhase)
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

    // A direct first pull has no pre-row briefing. Offer the opening summons
    // after the protected start tone; never replay the remaining instructions.
    if (
      isStory &&
      firstStroke &&
      session.plannerStarted &&
      !session.engineState?.readyAt
    ) {
      const opening = manifest.beats?.[0];
      if (opening?.clips?.length) {
        playScriptIntent(opening, cfg.voice, {
          onPartStart: () => setBeatCaption(opening.caption),
          onDone: () => setBeatCaption(null),
        });
      }
    }

    if (isStory && manifest.checks?.length) {
      setBeatReserved(
        isCheckReserved(
          manifest.checks,
          tracker,
          metrics,
          state,
          intents.length > 0 || player.hasScriptActivity(),
          workout
        )
      );
    }

    const enteredCooldown =
      isStory && phase === 'work' && curRole === 'cooldown';

    if ((plannedComplete || enteredCooldown) && !hasFinishAnnounced()) {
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
    briefingReadyPhase,
    wallTick,
  ]);

  return {
    active,
    isStory,
    caption: isStory ? meta.caption : null,
    cancelScript,
  };
}
