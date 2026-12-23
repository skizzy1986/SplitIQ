import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useLingui } from '@lingui/react';
import { msg } from '@lingui/core/macro';
import { i18n as coreI18n } from '@lingui/core';
import { useQueryClient } from '@tanstack/react-query';
import { messages as storyEn } from '../locales/story/en.po';
import { registerCatalogs } from '../i18n/locale.js';
import { usePM5 } from '../hooks/usePM5.js';
import { useAnchors } from '../hooks/useAnchors.js';
import { useCueLifecycle } from '../hooks/useCueLifecycle.js';
import { useScriptedSession } from '../hooks/useScriptedSession.js';
import { useScreenWakeLock } from '../hooks/useScreenWakeLock.js';
import { useOfflineQueue } from '../hooks/useOfflineQueue.js';
import { useSessionOwner } from '../hooks/useSessionOwner.js';
import { privateSessionGeneration } from '../utils/privateSessionState.js';
import { supabase } from '../supabaseClient.js';
import { toISODate, toLogDate } from '../utils/dateFormat.js';
import { invalidateSessionQueries } from '../utils/invalidateSessionQueries.js';
import { formatElapsed, parsePace } from '../services/pm5Bluetooth.js';
import { unlockCueAudio } from '../services/cueAudio.js';
import {
  getCueRuntime,
  playScriptIntent,
  playStoryTail,
} from '../services/cueRuntime.js';
import {
  clearBeatSession,
  getBeatSession,
  markPlannerStarted,
  recordEndReason,
  selectBeatSession,
  subscribeBeatSession,
} from '../services/beatSessionState.js';
import { planSignatureOf } from '../coached/coachedSessions.js';
import {
  EP01_AUDITION_CHECKS,
  EP01_AUDITION_MANIFEST,
  EP01_ID,
  EP01_MANIFEST,
  buildEp01Workout,
} from '../stories/ep01Dry.js';
import { createBeatState, stepBeats } from '../utils/beatEngine.js';
import {
  createCheckState,
  resolveStoryChecks,
  stepStoryChecks,
} from '../utils/storyChecks.js';
import {
  createSplitTracker,
  tickRest,
  restLeftOf,
  trackSample,
} from '../live-erg/pm5Splits.js';
import {
  BAND_W,
  EFFORT_CP_DEFAULT,
  currentInterval,
  effortWattsForCp,
  formatDuration,
  intervalsOf,
  rampBandForSegment,
  segmentMeta,
  setCooldown,
  setWarmup,
} from '../live-erg/intervalModel.js';
import { SRPE_GUIDE } from '../constants/trainingConfig.js';
import { SRPE_GUIDE_MESSAGES } from '../constants/srpeGuideMessages.js';
import PM5Picker from '../components/PM5Picker.jsx';
import {
  downloadEp01Offline,
  isEp01Cached,
} from '../components/train/StorySessions.jsx';
import FlywheelDial from './FlywheelDial.jsx';
import StoryControls from './StoryControls.jsx';
import StoryModals from './StoryModals.jsx';
import './StoryPlayer.css';

coreI18n.load('en', storyEn);
registerCatalogs('dashboard', {
  name: 'story',
  source: storyEn,
  loaders: { es: () => import('../locales/story/es.po') },
});

const SRPE_BUTTONS = SRPE_GUIDE.flatMap((band) => {
  const [lo, hi] = band.range.split('-').map(Number);
  return Array.from({ length: hi - lo + 1 }, (_, i) => ({
    v: lo + i,
    range: band.range,
  }));
});

const AUDITION_CH_LEN = [38, 24, 30];

const EXIT_LBL = msg({ message: 'Exit', comment: 'Leave Story Player button' });
const CUE_SHEET_BTN = msg({ message: 'Cue sheet', comment: 'Top bar button' });
const CONNECT_PM5_BTN = msg({
  message: 'Connect PM5',
  comment: 'Top bar PM5 connect pill',
});
const PM5_CONNECTED_LBL = msg({
  message: 'PM5 connected',
  comment: 'Top bar connected PM5 pill',
});
const MUTE_LBL = msg({ message: 'Mute', comment: 'Top bar audio mute button' });
const UNMUTE_LBL = msg({
  message: 'Unmute',
  comment: 'Top bar audio unmute button',
});
const KICKER_LBL = msg({
  message: 'Rowing stories',
  comment: 'Episode hero badge',
});
const PITCH_LBL = msg({
  message:
    'Your flywheel has filed a complaint. The only witness is bolted to it. You’ve got three intervals to make your case.',
  comment: 'Episode 01 hero pitch',
});
const START_WORKOUT_BTN = msg({
  message: 'Start workout',
  comment: 'Primary CTA in Story Player ready state',
});
const PREVIEW_BTN = msg({
  message: 'Preview',
  comment: 'Condensed interactive preview button',
});
const STOP_PREVIEW_BTN = msg({
  message: 'Stop preview',
  comment: 'Stop interactive preview button',
});
const ADVICE_LBL = msg({
  message:
    'Row on the rising tones after the 40s briefing. Add a warm-up or adjust % CP anytime.',
  comment: 'Micro advice below Start workout button',
});
const ADVICE_NO_CP_LBL = msg({
  message:
    'Row on the rising tones after the 40s briefing. Add a warm-up or cool-down if you like.',
  comment: 'Micro advice below Start workout button when no rowing CP is set',
});
const HOW_IT_WORKS_BTN = msg({
  message: 'How it works',
  comment: 'Footer guide button',
});
const FOOTER_NOTES = msg({
  message: 'Dry coach · English',
  comment: 'Footer voice/language note',
});
const END_SESSION_BTN = msg({
  message: 'End session',
  comment: 'Live Story Player end button',
});
const CONFIRM_EXIT_TITLE = msg({
  message: 'Leave Story Session?',
  comment: 'Exit confirmation prompt',
});
const STAY_BTN = msg({ message: 'Stay', comment: 'Cancel exit button' });
const LEAVE_BTN = msg({ message: 'Leave', comment: 'Confirm exit button' });
const SAVE_SESSION_BTN = msg({
  message: 'Save session',
  comment: 'Save completed story session button',
});
const SAVING_LBL = msg({
  message: 'Saving…',
  comment: 'Saving in progress label',
});
const SAVED_LBL = msg({
  message: 'Saved to Log',
  comment: 'Saved session banner',
});
const QUEUED_LBL = msg({
  message: 'Saved locally — will sync',
  comment: 'Queued offline save banner',
});
const SAVE_FAILED_LBL = msg({
  message: 'Save failed — not stored',
  comment: 'Failed save banner',
});
const DISCARD_BTN = msg({
  message: 'Discard',
  comment: 'Discard finished session button',
});
const DONE_BTN = msg({
  message: 'Done',
  comment: 'Dismiss completed story session button',
});
const NOTES_PLACEHOLDER = msg({
  message: 'How did it feel? Technique notes…',
  comment: 'Session notes textarea placeholder',
});
const DOWNLOAD_BTN = msg({
  message: 'Download for offline',
  comment: 'Offline cache button',
});
const DOWNLOADING_BTN = msg({
  message: 'Downloading…',
  comment: 'Offline cache loading',
});
const READY_OFFLINE = msg({
  message: 'Ready offline',
  comment: 'Offline cache ready',
});
const DOWNLOAD_FAILED = msg({
  message: 'Download failed — retry',
  comment: 'Offline cache failed',
});
const SIM_RATE_LBL = msg({
  message: 'Simulated stroke rate',
  comment: 'Preview rate slider label',
});
const SPEAKER_DRY = msg({
  message: 'Dry coach',
  comment: 'Narration speaker label',
});
const WARMUP_PHASE = msg({ message: 'Warm-up', comment: 'Dial phase label' });
const COOLDOWN_PHASE = msg({
  message: 'Cool-down',
  comment: 'Dial phase label',
});
const BRIEFING_PHASE = msg({
  message: 'Briefing',
  comment: 'Dial phase label',
});
const RECOVERY_PHASE = msg({
  message: 'Recovery',
  comment: 'Dial phase label',
});
const FINISH_PHASE = msg({ message: 'Finish', comment: 'Dial phase label' });
const MAIN_SET_LBL = msg({ message: 'Main set', comment: 'Ready dial label' });
const STEADY_ROW_LBL = msg({
  message: 'Steady row',
  comment: 'Ready dial foot label',
});

const CHAPTER_TITLES = ['The complaint', 'The witnesses', 'The verdict'];

const VERDICT_COPY = {
  clean: {
    title: 'Complaint dismissed',
    note: 'All three rate checks landed inside 18–20 spm.',
  },
  back: {
    title: 'Complaint withdrawn',
    note: 'You brought the stroke rate back into 18–20 spm.',
  },
  mixed: {
    title: 'Mistrial declared',
    note: 'Final check outside 18–20 spm. Steady finish accepted.',
  },
  neutral: {
    title: 'Unsigned record',
    note: 'Not all three 20-second rate checks were verified.',
  },
};

function isDuplicate(dbError) {
  return (
    dbError?.code === '23505' || /duplicate key/i.test(dbError?.message || '')
  );
}

export default function StoryPlayerView({
  onExit,
  storage,
  cacheStorage,
  fetchFn,
  tickMs = 200,
}) {
  const { i18n } = useLingui();
  const {
    status,
    metrics,
    summary,
    connect: connectPM5,
    reset,
    finish,
    simulated,
    saved,
    markSaved,
    monitors,
    scanPhase,
    connectingId,
    locationOff,
    choose,
    retryScan,
    cancelScan,
    errorCode,
  } = usePM5();
  const { cp: anchorCp, cpAvailable: cpSet } = useAnchors();
  // Gate 2 Amendment (21 Dec 2026): no 200 W placeholder in the Story Player.
  // Without a valid rowing CP, CP labels, % CP controls and derived watt
  // targets (ramp guides included) stay hidden.
  const cpAvailable = Boolean(
    cpSet && Number.isFinite(anchorCp) && anchorCp > 0
  );
  const effectiveCp = cpAvailable ? anchorCp : null;
  const { addToQueue } = useOfflineQueue();
  const queryClient = useQueryClient();
  const ownerId = useSessionOwner();
  const [producerGeneration] = useState(privateSessionGeneration);
  const isCurrentProducer = () =>
    producerGeneration === privateSessionGeneration();

  const [warmupS, setWarmupS] = useState(0);
  const [cooldownS, setCooldownS] = useState(0);
  const [effortPct, setEffortPct] = useState(EFFORT_CP_DEFAULT);
  const [manualStage, setManualStage] = useState('ready'); // ready | live | done
  const pulledLive = status === 'rowing' || metrics?.rowingState === 1;
  const [muted, setMuted] = useState(false);
  const [openModal, setOpenModal] = useState(null); // null | 'sheet' | 'guide'
  const [confirmExit, setConfirmExit] = useState(false);
  const [offlineState, setOfflineState] = useState('idle');
  const [auditioning, setAuditioning] = useState(false);
  const [simRate, setSimRate] = useState(19);
  const [auditionCaption, setAuditionCaption] = useState(null);
  const [srpe, setSrpe] = useState(5);
  const [notes, setNotes] = useState('');
  const [saveState, setSaveState] = useState(() => saved ?? 'idle');
  const [beatSnap, setBeatSnap] = useState(() => getBeatSession());

  const rateRef = useRef(simRate);
  const auditionTimer = useRef(null);
  const trackerRef = useRef(null);
  const [manualResults, setManualResults] = useState(null);
  const completedRef = useRef(false);
  const [tracker, setTracker] = useState(null);
  const [now, setNow] = useState(() => Date.now());
  const stage = summary
    ? 'done'
    : manualStage === 'ready' &&
        (pulledLive || (tracker && tracker.phase !== 'ready'))
      ? 'live'
      : manualStage;

  const targetWatts = useMemo(
    () => (cpAvailable ? effortWattsForCp(effectiveCp, effortPct) : null),
    [cpAvailable, effectiveCp, effortPct]
  );

  // Build Episode 01 workout with optional warm-up, cool-down, and live effort watts.
  const workout = useMemo(() => {
    const base = buildEp01Workout(effectiveCp);
    let w = cpAvailable
      ? {
          ...base,
          ints: base.ints.map((iv) => ({ ...iv, watts: targetWatts })),
        }
      : base;
    if (warmupS > 0) w = setWarmup(w, warmupS);
    if (cooldownS > 0) w = setCooldown(w, cooldownS);
    return w;
  }, [cpAvailable, effectiveCp, targetWatts, warmupS, cooldownS]);

  // Arm Story Session on mount if not already armed.
  useEffect(() => {
    const cur = getBeatSession();
    if (cur.sessionId !== EP01_ID) {
      const base = buildEp01Workout(effectiveCp);
      selectBeatSession(EP01_ID, planSignatureOf(base), EP01_MANIFEST);
    }
    return subscribeBeatSession(() => setBeatSnap(getBeatSession()));
  }, [effectiveCp]);

  // Check offline pack status.
  useEffect(() => {
    let alive = true;
    isEp01Cached(cacheStorage)
      .then((ok) => {
        if (alive && ok) setOfflineState('ready');
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [cacheStorage]);

  // Lifecycle + scripted beat hooks (never mounts useWorkoutCues — AC 6).
  const cues = useCueLifecycle(status, saveState, storage);
  const scripted = useScriptedSession({
    metrics,
    tracker,
    workout,
    status,
    storage,
  });

  useScreenWakeLock(stage === 'live');

  // Keep split tracker synced with live PM5 telemetry without resetting on effort slider changes.
  useEffect(() => {
    if (!trackerRef.current) {
      trackerRef.current = createSplitTracker();
      setTracker(trackerRef.current);
    }
  }, [workout]);

  // Re-initialise tracker only before rowing starts when warmup/cooldown structure changes.
  useEffect(() => {
    if (stage === 'ready') {
      trackerRef.current = createSplitTracker();
      setTracker(trackerRef.current);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [warmupS, cooldownS]);

  useEffect(() => {
    if (!metrics || !trackerRef.current) return;
    const next = trackSample(trackerRef.current, metrics, workout);
    trackerRef.current = next;
    setTracker(next);
  }, [metrics, workout]);

  useEffect(() => {
    if (stage !== 'live' || tracker?.phase !== 'rest') return;
    const id = setInterval(() => {
      if (!trackerRef.current) return;
      const time = Date.now();
      setNow(time);
      const next = tickRest(trackerRef.current, time);
      if (next !== trackerRef.current) {
        trackerRef.current = next;
        setTracker(next);
      }
    }, 500);
    return () => clearInterval(id);
  }, [stage, tracker?.phase, workout]);

  useEffect(() => {
    if (stage !== 'live' || tracker?.phase !== 'ready') return;
    const id = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(id);
  }, [stage, tracker?.phase]);

  useEffect(() => {
    if (
      stage === 'live' &&
      tracker?.phase === 'done' &&
      tracker.source === 'phone' &&
      !completedRef.current
    ) {
      completedRef.current = true;
      finish?.();
    }
  }, [stage, tracker?.phase, tracker?.source, finish]);

  // Auto-arm briefing if athlete pulls on PM5 directly from ready state (AC 5).
  useEffect(() => {
    if (manualStage === 'ready' && pulledLive) {
      unlockCueAudio();
      markPlannerStarted();
    }
  }, [manualStage, pulledLive]);

  const stopAudition = () => {
    if (auditionTimer.current != null) {
      clearInterval(auditionTimer.current);
      auditionTimer.current = null;
    }
    setAuditioning(false);
    setAuditionCaption(null);
    getCueRuntime().player.cancelScript();
  };

  useEffect(() => () => stopAudition(), []);

  const startAudition = () => {
    unlockCueAudio();
    stopAudition();
    setAuditioning(true);
    let engState = createBeatState();
    let chkState = createCheckState(EP01_AUDITION_CHECKS);
    let tickNo = 0;
    const stepS = 0.4;
    let t = 0;
    const chStarts = [
      0,
      AUDITION_CH_LEN[0],
      AUDITION_CH_LEN[0] + AUDITION_CH_LEN[1],
    ];
    const totalS = chStarts[2] + AUDITION_CH_LEN[2];
    const auditionWorkout = {
      type: 'int',
      ints: AUDITION_CH_LEN.map((w) => ({ work: w, unit: 's', rest: 0 })),
    };

    const tick = () => {
      if (t >= totalS) {
        if (auditionTimer.current != null) {
          clearInterval(auditionTimer.current);
          auditionTimer.current = null;
        }
        playStoryTail(EP01_AUDITION_MANIFEST, {
          onCaption: (c) => {
            setAuditionCaption(c);
            if (!c) setAuditioning(false);
          },
        }).then((r) => {
          if (r !== 'started' && r !== 'queued') setAuditioning(false);
        });
        return;
      }
      const intervalNo = t < chStarts[1] ? 1 : t < chStarts[2] ? 2 : 3;
      const baseT = chStarts[intervalNo - 1];
      const tkr = {
        phase: 'work',
        intervalNo,
        base: { t: baseT, d: 0 },
        source: 'phone',
      };
      const sample = {
        elapsedTime: t,
        distance: t * 3.5,
        rowingState: 1,
        strokeRate: rateRef.current,
        strokeRateElapsedTime: t,
      };
      const stepped = stepStoryChecks(chkState, EP01_AUDITION_CHECKS, {
        sample,
        tracker: tkr,
      });
      chkState = stepped.state;
      const res = stepBeats(engState, EP01_AUDITION_MANIFEST, {
        sample,
        tracker: tkr,
        workout: auditionWorkout,
        nowMs: t * 1000,
        wallMs: t * 1000,
        checks: stepped.checks,
        events: { connected: true, ready: false },
      });
      engState = res.state;
      for (const intent of res.intents) {
        const cap = intent.caption ?? null;
        if (cap) setAuditionCaption(cap);
        playScriptIntent(intent, 'dry', {
          onPartStart: cap ? () => setAuditionCaption(cap) : undefined,
        });
      }
      tickNo += 1;
      t = Math.round(tickNo * stepS * 10) / 10;
    };

    tick();
    auditionTimer.current = setInterval(tick, tickMs);
  };

  const handleStartWorkout = () => {
    stopAudition();
    cues.unlock();
    unlockCueAudio();
    if (getBeatSession().sessionId !== EP01_ID) {
      const base = buildEp01Workout(effectiveCp);
      selectBeatSession(EP01_ID, planSignatureOf(base), EP01_MANIFEST);
    }
    markPlannerStarted();
    setManualStage('live');
  };

  const handleConnect = () => {
    if (connectBlocked) return;
    cues.unlock();
    unlockCueAudio();
    connectPM5?.();
  };

  const handleToggleMute = () => {
    const next = !muted;
    setMuted(next);
    getCueRuntime().player.setMuted(next);
  };

  const handleDownload = async () => {
    if (offlineState === 'loading') return;
    setOfflineState('loading');
    try {
      await downloadEp01Offline({ cacheStorage, fetchFn });
      setOfflineState('ready');
    } catch {
      setOfflineState('error');
    }
  };

  const handleAuditionBeat = (beat) => {
    unlockCueAudio();
    const clips = beat.clips?.length
      ? beat.clips
      : (beat.choice?.options?.ok?.clips ?? []);
    if (!clips.length) return;
    const cap = beat.caption ?? beat.choice?.options?.ok?.caption ?? null;
    playScriptIntent(
      { id: beat.id, kind: beat.kind ?? 'story', clips, caption: cap },
      'dry',
      { onPartStart: cap ? () => setAuditionCaption(cap) : undefined }
    );
  };

  const connected = status === 'connected' || status === 'rowing';
  const connectBlocked =
    connected ||
    ['scanning', 'choosing', 'connecting'].includes(status) ||
    stage === 'done';
  const needsExitConfirm =
    connected ||
    stage === 'live' ||
    (stage === 'done' &&
      saveState !== 'saved' &&
      saveState !== 'queued' &&
      !simulated);

  const handleExitClick = () => {
    if (needsExitConfirm) {
      setConfirmExit(true);
    } else {
      stopAudition();
      clearBeatSession();
      if (stage === 'done') reset?.();
      onExit?.();
    }
  };

  const handleConfirmExit = () => {
    setConfirmExit(false);
    stopAudition();
    recordEndReason('manual');
    clearBeatSession();
    reset?.();
    onExit?.();
  };

  const hasWork =
    metrics?.elapsedTime > 0 ||
    metrics?.distance > 0 ||
    tracker?.last?.elapsedTime > 0 ||
    tracker?.last?.distance > 0;
  const handleEndSession = () => {
    if (!hasWork) return;
    setManualResults(getBeatSession().checkState?.results ?? {});
    recordEndReason('manual');
    finish?.();
    setManualStage('done');
  };

  async function handleSave() {
    if (
      simulated ||
      !isCurrentProducer() ||
      !summary ||
      !(summary.elapsedTime > 0 || summary.distance > 0)
    )
      return;
    setSaveState('saving');

    const now = new Date();
    const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(
      now.getMinutes()
    ).padStart(2, '0')}`;

    let user = null;
    let authFailed;
    try {
      const { data } = await supabase.auth.getUser();
      user = data?.user ?? null;
      authFailed = !user;
    } catch {
      authFailed = true;
    }

    if (!isCurrentProducer()) return;
    if (ownerId && user && ownerId !== user.id) return;
    const userId = ownerId ?? user?.id;
    if (!userId) {
      setSaveState('failed');
      return;
    }

    const row = {
      date: toLogDate(now),
      type: 'erg',
      label: `The Flywheel Complaint ${hhmm}`,
      duration: formatElapsed(summary.elapsedTime || 0),
      srpe,
      distance_m: summary.distance || null,
      avg_watts: summary.avgWatts || null,
      status: 'logged',
      source: 'bluetooth',
      exercises: notes ? [{ name: 'Notes', notes }] : [],
      user_id: userId,
    };

    const queue = () => {
      if (!isCurrentProducer()) return;
      try {
        if (addToQueue(row) === false) return;
        setSaveState('queued');
        markSaved?.('queued');
      } catch {
        setSaveState('failed');
      }
    };

    if (authFailed || (typeof navigator !== 'undefined' && !navigator.onLine)) {
      queue();
      return;
    }

    if (!isCurrentProducer()) return;
    let dbError;
    try {
      ({ error: dbError } = await supabase.from('sessions').insert(row));
    } catch (err) {
      dbError = err;
    }

    if (!isCurrentProducer()) return;
    if (!dbError || isDuplicate(dbError)) {
      invalidateSessionQueries(queryClient);
      setSaveState('saved');
      markSaved?.('saved');
    } else {
      queue();
    }
  }

  const handleDone = () => {
    stopAudition();
    clearBeatSession();
    reset?.();
    onExit?.();
  };

  // Current segment & phase computation for live dial + telemetry
  const list = intervalsOf(workout);
  const segIndex = Math.max(0, (tracker?.intervalNo ?? 1) - 1);
  const curSeg = currentInterval(workout, tracker?.intervalNo ?? 1);
  const curMeta = list.length
    ? segmentMeta(list, Math.min(segIndex, list.length - 1))
    : { role: 'work', workNo: 1, workTotal: 3 };
  const isRest = stage === 'live' && tracker?.phase === 'rest';
  const isWarmup = stage === 'live' && !isRest && curMeta.role === 'warmup';
  const isCooldown = stage === 'live' && !isRest && curMeta.role === 'cooldown';
  const isBriefing = stage === 'live' && tracker?.phase === 'ready';

  const segDoneS =
    tracker?.base && metrics?.elapsedTime != null
      ? Math.max(0, metrics.elapsedTime - tracker.base.t)
      : 0;
  const segTotalS = curSeg?.work ?? 720;
  const segProgress = segTotalS > 0 ? Math.min(1, segDoneS / segTotalS) : 0;
  const rampBand =
    cpAvailable && (isWarmup || isCooldown)
      ? rampBandForSegment(curSeg, segProgress, targetWatts, effectiveCp)
      : null;

  const mainTotalS = 38 * 60 + warmupS + cooldownS;
  const dialLabel =
    stage === 'ready'
      ? i18n._(MAIN_SET_LBL)
      : stage === 'done'
        ? i18n._(FINISH_PHASE)
        : isRest
          ? i18n._(RECOVERY_PHASE)
          : isWarmup
            ? i18n._(WARMUP_PHASE)
            : isCooldown
              ? i18n._(COOLDOWN_PHASE)
              : isBriefing
                ? i18n._(BRIEFING_PHASE)
                : `Interval ${curMeta.workNo ?? 1} of 3`;

  const dialClock =
    stage === 'ready'
      ? formatDuration(mainTotalS)
      : stage === 'done'
        ? formatElapsed(summary?.elapsedTime ?? 0)
        : isRest
          ? formatDuration(restLeftOf(tracker, now) ?? 60)
          : isBriefing
            ? formatDuration(
                Math.max(
                  0,
                  Math.min(
                    40,
                    40 -
                      Math.floor(
                        (now - (beatSnap.engineState?.readyAt ?? now)) / 1000
                      )
                  )
                )
              )
            : formatDuration(Math.max(0, segTotalS - segDoneS));

  const wattSuffix = cpAvailable ? ` · ${targetWatts} W` : '';
  const dialFoot =
    stage === 'ready' ? (
      `${i18n._(STEADY_ROW_LBL)}${wattSuffix}`
    ) : rampBand ? (
      <>
        {isWarmup ? 'Warm-up' : 'Cool-down'} guide · {rampBand.target} W<br />(
        {rampBand.startW} → {rampBand.endW} W)
      </>
    ) : stage === 'live' && (isWarmup || isCooldown) && !cpAvailable ? (
      isWarmup ? (
        i18n._(WARMUP_PHASE)
      ) : (
        i18n._(COOLDOWN_PHASE)
      )
    ) : (
      `18–20 spm${wattSuffix}`
    );

  const underDial =
    stage === 'ready'
      ? `${formatDuration(mainTotalS + 56)} with briefing & finish`
      : null;

  const checkResults = manualResults ?? beatSnap.checkState?.results ?? {};
  const resolved = resolveStoryChecks(checkResults);
  const verdictInfo = VERDICT_COPY[resolved.verdict] ?? VERDICT_COPY.neutral;
  const activeCaption = auditioning ? auditionCaption : scripted.caption;
  const speaking = Boolean(activeCaption);
  const inCheckWindow =
    stage === 'live' &&
    !isRest &&
    curMeta.role === 'work' &&
    segDoneS >= 360 &&
    segDoneS < 380;

  const dlLabel =
    offlineState === 'loading'
      ? i18n._(DOWNLOADING_BTN)
      : offlineState === 'ready'
        ? i18n._(READY_OFFLINE)
        : offlineState === 'error'
          ? i18n._(DOWNLOAD_FAILED)
          : i18n._(DOWNLOAD_BTN);

  const showPicker = status === 'choosing';

  return (
    <div
      className="sp-root"
      data-testid="story-player-view"
      data-kind={isRest ? 'rest' : 'work'}
      data-speaking={speaking ? 'yes' : 'no'}
      data-today={toISODate(toLogDate(new Date()))}
    >
      <div className="sp-page">
        <header className="sp-header">
          <div className="sp-brand-row">
            <button
              type="button"
              className="sp-btn sp-btn-ghost"
              data-testid="story-exit-btn"
              onClick={handleExitClick}
            >
              ← {i18n._(EXIT_LBL)}
            </button>
            <div className="sp-brand">
              Split<span>IQ</span>
            </div>
            <span className="sp-mono sp-eyebrow">Story</span>
          </div>

          <nav className="sp-nav" aria-label="Story tools">
            <button
              type="button"
              className="sp-btn sp-btn-ghost"
              data-testid="story-cue-sheet-btn"
              aria-haspopup="dialog"
              onClick={() => setOpenModal('sheet')}
            >
              {i18n._(CUE_SHEET_BTN)}
            </button>
            <button
              type="button"
              className="sp-btn sp-btn-connect"
              data-testid="story-connect-pm5-btn"
              data-state={connected ? 'connected' : status}
              onClick={handleConnect}
              disabled={connectBlocked}
            >
              {connected ? i18n._(PM5_CONNECTED_LBL) : i18n._(CONNECT_PM5_BTN)}
            </button>
            <button
              type="button"
              className="sp-btn sp-btn-mute"
              data-testid="story-mute-btn"
              aria-pressed={muted}
              aria-label={muted ? i18n._(UNMUTE_LBL) : i18n._(MUTE_LBL)}
              onClick={handleToggleMute}
            >
              {muted ? '✕' : '♪'}
            </button>
          </nav>
        </header>

        {showPicker && (
          <div style={{ marginTop: 14 }}>
            <PM5Picker
              monitors={monitors ?? []}
              phase={scanPhase}
              connectingId={connectingId}
              errorCode={errorCode}
              locationOff={locationOff}
              onChoose={choose}
              onRetry={retryScan}
              onCancel={cancelScan}
              embedded
            />
          </div>
        )}

        {confirmExit && (
          <div
            className="sp-card"
            role="alertdialog"
            data-testid="story-exit-confirm"
            style={{ marginTop: 14 }}
          >
            <div style={{ fontWeight: 700, marginBottom: 8 }}>
              {i18n._(CONFIRM_EXIT_TITLE)}
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button
                type="button"
                className="sp-btn"
                onClick={() => setConfirmExit(false)}
              >
                {i18n._(STAY_BTN)}
              </button>
              <button
                type="button"
                className="sp-btn sp-btn-primary"
                data-testid="story-exit-confirm-leave"
                onClick={handleConfirmExit}
              >
                {i18n._(LEAVE_BTN)}
              </button>
            </div>
          </div>
        )}

        <main className="sp-main">
          <div>
            <div className="sp-badge sp-mono">
              <span className="sp-wave" aria-hidden="true">
                <i style={{ height: 8 }} />
                <i style={{ height: 14 }} />
                <i style={{ height: 10 }} />
                <i style={{ height: 16 }} />
              </span>
              <span>{i18n._(KICKER_LBL)}</span>
              <span style={{ opacity: 0.65 }}>EP. 01</span>
            </div>

            {stage === 'ready' && (
              <>
                <h1 className="sp-title">
                  The Flywheel
                  <br />
                  Complaint<span>.</span>
                </h1>
                <p className="sp-pitch">{i18n._(PITCH_LBL)}</p>
                <ul className="sp-stats" data-testid="story-stats">
                  {warmupS > 0 && <li>{warmupS / 60} min warm-up</li>}
                  <li>3 × 12 min</li>
                  <li>1 min rests</li>
                  <li>{cpAvailable ? `UT2 · ${targetWatts} W` : 'UT2'}</li>
                  <li>18–20 spm</li>
                  {cooldownS > 0 && <li>{cooldownS / 60} min cool-down</li>}
                </ul>

                <StoryControls
                  warmupS={warmupS}
                  cooldownS={cooldownS}
                  onWarmupChange={setWarmupS}
                  onCooldownChange={setCooldownS}
                  effortPct={effortPct}
                  onEffortChange={setEffortPct}
                  targetWatts={targetWatts}
                  cpAvailable={cpAvailable}
                />

                {auditioning && (
                  <div
                    className="sp-card"
                    data-testid="story-preview-panel"
                    style={{ marginTop: 14 }}
                  >
                    <div className="sp-control-row" style={{ marginBottom: 6 }}>
                      <label className="sp-mono" htmlFor="sp-sim-rate">
                        {i18n._(SIM_RATE_LBL)}
                      </label>
                      <span className="sp-mono">{simRate} spm</span>
                    </div>
                    <input
                      id="sp-sim-rate"
                      type="range"
                      className="sp-slider"
                      min={15}
                      max={23}
                      step={1}
                      value={simRate}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        rateRef.current = v;
                        setSimRate(v);
                      }}
                    />
                    <p
                      className="sp-caption"
                      role="status"
                      style={{ marginTop: 8, fontSize: 15 }}
                    >
                      {auditionCaption ?? '…'}
                    </p>
                  </div>
                )}

                <div className="sp-actions">
                  <button
                    type="button"
                    className="sp-btn sp-btn-primary"
                    data-testid="story-start-workout-btn"
                    onClick={handleStartWorkout}
                  >
                    {i18n._(START_WORKOUT_BTN)}
                  </button>
                  <button
                    type="button"
                    className="sp-btn sp-btn-secondary"
                    data-testid="story-preview-btn"
                    onClick={auditioning ? stopAudition : startAudition}
                  >
                    {auditioning
                      ? i18n._(STOP_PREVIEW_BTN)
                      : i18n._(PREVIEW_BTN)}
                  </button>
                  <button
                    type="button"
                    className="sp-btn"
                    data-testid="story-download-btn"
                    disabled={offlineState === 'loading'}
                    onClick={handleDownload}
                  >
                    {dlLabel}
                  </button>
                </div>
                <div className="sp-micro">
                  {i18n._(cpAvailable ? ADVICE_LBL : ADVICE_NO_CP_LBL)}
                </div>
              </>
            )}

            {stage === 'live' && (
              <section className="sp-narration" data-testid="story-live-stage">
                <h2 className="sp-chapter-title">
                  {isWarmup
                    ? i18n._(WARMUP_PHASE)
                    : isCooldown
                      ? i18n._(COOLDOWN_PHASE)
                      : isRest
                        ? i18n._(RECOVERY_PHASE)
                        : (CHAPTER_TITLES[(curMeta.workNo ?? 1) - 1] ??
                          CHAPTER_TITLES[0])}
                </h2>

                <div className="sp-readings" data-testid="story-readings">
                  {['c1', 'c2', 'c3'].map((id, idx) => (
                    <span
                      key={id}
                      className="sp-mono sp-pill"
                      data-result={checkResults[id] ?? 'pending'}
                    >
                      Check {idx + 1}: {checkResults[id] ?? '—'}
                    </span>
                  ))}
                </div>

                <div className="sp-speech">
                  <div className="sp-mono sp-speaker">
                    {i18n._(SPEAKER_DRY)}
                  </div>
                  <p
                    className="sp-caption"
                    role="status"
                    data-testid="story-live-caption"
                  >
                    {activeCaption ??
                      (rampBand ? (
                        <>
                          {isWarmup ? 'Warm-up' : 'Cool-down'} guide ·{' '}
                          {rampBand.target} W<br />({rampBand.startW} →{' '}
                          {rampBand.endW} W)
                        </>
                      ) : (
                        'Listening to the flywheel…'
                      ))}
                  </p>
                </div>

                <div className="sp-telemetry" data-testid="story-telemetry">
                  <div className="sp-metric">
                    <div
                      className="sp-mono"
                      style={{ color: 'var(--sp-muted)' }}
                    >
                      Watts
                    </div>
                    <div
                      className="sp-metric-val"
                      data-testid="story-metric-watts"
                    >
                      {metrics?.watts ?? '--'}
                    </div>
                    {(rampBand || cpAvailable) && (
                      <div
                        className="sp-metric-sub"
                        data-testid="story-target-guide"
                      >
                        {rampBand
                          ? `${isWarmup ? 'Warm-up' : 'Cool-down'} guide · ${rampBand.target} W`
                          : `Target ${targetWatts} ± ${BAND_W} W`}
                      </div>
                    )}
                  </div>
                  <div className="sp-metric">
                    <div
                      className="sp-mono"
                      style={{ color: 'var(--sp-muted)' }}
                    >
                      Pace /500m
                    </div>
                    <div
                      className="sp-metric-val"
                      data-testid="story-metric-pace"
                    >
                      {metrics?.pace500 ? parsePace(metrics.pace500) : '--'}
                    </div>
                  </div>
                  <div
                    className="sp-metric"
                    data-highlight={inCheckWindow ? 'true' : 'false'}
                  >
                    <div
                      className="sp-mono"
                      style={{ color: 'var(--sp-muted)' }}
                    >
                      Rate
                    </div>
                    <div
                      className="sp-metric-val"
                      data-testid="story-metric-spm"
                    >
                      {metrics?.strokeRate ?? '--'}
                    </div>
                    <div className="sp-metric-sub">
                      {inCheckWindow ? 'Check · 18–20 spm' : '18–20 spm'}
                    </div>
                  </div>
                  {metrics?.heartRate > 0 && (
                    <div className="sp-metric">
                      <div
                        className="sp-mono"
                        style={{ color: 'var(--sp-muted)' }}
                      >
                        HR
                      </div>
                      <div
                        className="sp-metric-val"
                        data-testid="story-metric-hr"
                      >
                        {metrics.heartRate}
                      </div>
                      <div className="sp-metric-sub">bpm</div>
                    </div>
                  )}
                </div>

                {cpAvailable && (
                  <div style={{ marginTop: 14 }}>
                    <StoryControls
                      compact
                      cpAvailable
                      effortPct={effortPct}
                      onEffortChange={setEffortPct}
                      targetWatts={targetWatts}
                    />
                  </div>
                )}

                <div className="sp-actions">
                  <button
                    type="button"
                    className="sp-btn"
                    data-testid="story-end-session-btn"
                    disabled={
                      !(metrics?.elapsedTime > 0 || metrics?.distance > 0)
                    }
                    onClick={handleEndSession}
                  >
                    {i18n._(END_SESSION_BTN)}
                  </button>
                </div>
              </section>
            )}

            {stage === 'done' && (
              <section
                className="sp-narration"
                data-testid="story-verdict-stage"
              >
                <h2 className="sp-chapter-title">{verdictInfo.title}</h2>
                <p className="sp-pitch">{verdictInfo.note}</p>

                <div className="sp-readings" style={{ marginTop: 12 }}>
                  {['c1', 'c2', 'c3'].map((id, idx) => (
                    <span
                      key={id}
                      className="sp-mono sp-pill"
                      data-result={checkResults[id] ?? 'neutral'}
                    >
                      Check {idx + 1}: {checkResults[id] ?? 'neutral'}
                    </span>
                  ))}
                </div>

                <div className="sp-telemetry">
                  <div className="sp-metric">
                    <div
                      className="sp-mono"
                      style={{ color: 'var(--sp-muted)' }}
                    >
                      Time
                    </div>
                    <div className="sp-metric-val">
                      {formatElapsed(summary?.elapsedTime ?? 0)}
                    </div>
                  </div>
                  <div className="sp-metric">
                    <div
                      className="sp-mono"
                      style={{ color: 'var(--sp-muted)' }}
                    >
                      Distance
                    </div>
                    <div className="sp-metric-val">
                      {summary?.distance ?? 0} m
                    </div>
                  </div>
                  <div className="sp-metric">
                    <div
                      className="sp-mono"
                      style={{ color: 'var(--sp-muted)' }}
                    >
                      Avg watts
                    </div>
                    <div className="sp-metric-val">
                      {summary?.avgWatts ?? 0} W
                    </div>
                  </div>
                </div>

                {!simulated &&
                  saveState !== 'saved' &&
                  saveState !== 'queued' && (
                    <div className="sp-card" style={{ marginTop: 14 }}>
                      <div className="sp-mono">sRPE</div>
                      <div className="sp-srpe-row">
                        {SRPE_BUTTONS.map(({ v, range }) => (
                          <button
                            key={v}
                            type="button"
                            className="sp-seg-btn"
                            aria-pressed={srpe === v}
                            onClick={() => setSrpe(v)}
                          >
                            {v} — {i18n._(SRPE_GUIDE_MESSAGES[range].label)}
                          </button>
                        ))}
                      </div>
                      <textarea
                        className="sp-textarea"
                        rows={2}
                        value={notes}
                        placeholder={i18n._(NOTES_PLACEHOLDER)}
                        onChange={(e) => setNotes(e.target.value)}
                      />
                    </div>
                  )}

                {saveState === 'saved' && (
                  <div
                    className="sp-card"
                    data-testid="story-save-saved"
                    style={{ marginTop: 12, color: 'var(--sp-positive)' }}
                  >
                    {i18n._(SAVED_LBL)}
                  </div>
                )}
                {saveState === 'queued' && (
                  <div
                    className="sp-card"
                    data-testid="story-save-queued"
                    style={{ marginTop: 12, color: 'var(--sp-caution)' }}
                  >
                    {i18n._(QUEUED_LBL)}
                  </div>
                )}
                {saveState === 'failed' && (
                  <div
                    className="sp-card"
                    data-testid="story-save-failed"
                    style={{ marginTop: 12 }}
                  >
                    {i18n._(SAVE_FAILED_LBL)}
                  </div>
                )}

                <div className="sp-actions">
                  {!simulated &&
                  saveState !== 'saved' &&
                  saveState !== 'queued' ? (
                    <>
                      <button
                        type="button"
                        className="sp-btn sp-btn-primary"
                        data-testid="story-save-btn"
                        disabled={
                          saveState === 'saving' ||
                          !(summary?.elapsedTime > 0 || summary?.distance > 0)
                        }
                        onClick={handleSave}
                      >
                        {saveState === 'saving'
                          ? i18n._(SAVING_LBL)
                          : i18n._(SAVE_SESSION_BTN)}
                      </button>
                      <button
                        type="button"
                        className="sp-btn"
                        data-testid="story-discard-btn"
                        onClick={handleDone}
                      >
                        {i18n._(DISCARD_BTN)}
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="sp-btn sp-btn-primary"
                      data-testid="story-done-btn"
                      onClick={handleDone}
                    >
                      {i18n._(DONE_BTN)}
                    </button>
                  )}
                </div>
              </section>
            )}
          </div>

          <FlywheelDial
            phaseLabel={dialLabel}
            clock={dialClock}
            footLabel={dialFoot}
            underLabel={underDial}
            strokeRate={
              stage === 'live'
                ? (metrics?.strokeRate ?? 0)
                : auditioning
                  ? simRate
                  : 0
            }
            spinning={
              (stage === 'live' &&
                !isRest &&
                (metrics?.strokeRate ?? 0) > 0 &&
                metrics?.rowingState !== 0) ||
              auditioning
            }
            isRest={isRest}
          />
        </main>

        <section aria-label="Session chapters" data-testid="story-chapters">
          <div className="sp-chapters">
            {list.map((iv, idx) => {
              const meta = segmentMeta(list, idx);
              const active = stage === 'live' && segIndex === idx && !isRest;
              const title =
                meta.role === 'warmup'
                  ? i18n._(WARMUP_PHASE)
                  : meta.role === 'cooldown'
                    ? i18n._(COOLDOWN_PHASE)
                    : (CHAPTER_TITLES[(meta.workNo ?? 1) - 1] ??
                      `Interval ${meta.workNo}`);
              const checkKey = meta.workNo ? `c${meta.workNo}` : null;
              return (
                <div
                  key={`${meta.role}-${idx}`}
                  className="sp-chapter-card"
                  data-active={active ? 'true' : 'false'}
                >
                  <span className="sp-mono" style={{ color: 'var(--sp-tone)' }}>
                    {meta.role === 'work'
                      ? `Interval ${meta.workNo}`
                      : meta.role}
                  </span>
                  <strong>{title}</strong>
                  <span
                    className="sp-mono"
                    style={{ color: 'var(--sp-muted)' }}
                  >
                    {formatDuration(iv.work)}
                    {checkKey && checkResults[checkKey]
                      ? ` · ${checkResults[checkKey]}`
                      : ''}
                  </span>
                </div>
              );
            })}
          </div>
        </section>

        <footer className="sp-footer">
          <span>{i18n._(FOOTER_NOTES)}</span>
          <button
            type="button"
            className="sp-btn sp-btn-ghost"
            data-testid="story-how-it-works-btn"
            aria-haspopup="dialog"
            onClick={() => setOpenModal('guide')}
          >
            {i18n._(HOW_IT_WORKS_BTN)} →
          </button>
        </footer>
      </div>

      <StoryModals
        openModal={openModal}
        onClose={() => setOpenModal(null)}
        canAuditionLine={stage === 'ready'}
        onAuditionBeat={handleAuditionBeat}
        cpAvailable={cpAvailable}
      />
    </div>
  );
}
