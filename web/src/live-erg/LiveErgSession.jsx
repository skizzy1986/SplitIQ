import { Suspense, lazy, useEffect, useState } from 'react';
import { msg } from '@lingui/core/macro';
import { useLingui } from '@lingui/react/macro';
import { THEME } from '../constants/theme.js';
import { FONT } from '../constants/type.js';
import { RADIUS, SPACE, TYPE } from '../constants/tokens.js';
import { useAnchors } from '../hooks/useAnchors.js';
import Button from '../components/Button.jsx';
import PM5Picker from '../components/PM5Picker.jsx';
import { PM5_ERROR_MESSAGES } from '../constants/pm5ErrorMessages.js';
import IntervalBuilder from './IntervalBuilder.jsx';
import PM5SendPanel from './PM5SendPanel.jsx';
import SplitTable from './SplitTable.jsx';
import CueMuteButton from './CueMuteButton.jsx';
import IntervalProgress from './IntervalProgress.jsx';
import { useWorkoutCues } from '../hooks/useWorkoutCues.js';
import { useScriptedSession } from '../hooks/useScriptedSession.js';
import { useScreenWakeLock } from '../hooks/useScreenWakeLock.js';
import {
  markPlannerStarted,
  recordEndReason,
} from '../services/beatSessionState.js';
import StoryCaptions from './StoryCaptions.jsx';
import {
  bandForInterval,
  classifyBand,
  createWorkout,
  currentInterval,
  formatPace,
  intervalsOf,
  resolvedCp,
  segmentMeta,
  term,
  validateWorkout,
} from './intervalModel.js';
import { readSavedWorkout, saveWorkout } from './liveErgFlag.js';
import { simAvailable } from './sim/simFlag.js';
import {
  assessSample,
  createSplitTracker,
  currentSplitOf,
  progressOf,
  tickRest,
  trackSample,
} from './pm5Splits.js';

// The simulated PM5's preset list and badge (#909): fetched only when the
// debug switch is on or under `vite dev`.
const SimPresetPicker = lazy(() => import('./sim/SimPresetPicker.jsx'));
const SimBadge = lazy(() =>
  import('./sim/SimPresetPicker.jsx').then((m) => ({ default: m.SimBadge }))
);

// Band colour is never the only signal: the arrow and word sit beside it.
const BAND_INK = {
  in: THEME.accent,
  under: THEME.caution,
  over: THEME.warning,
  none: THEME.muted,
};

const labelStyle = {
  fontFamily: FONT.sans,
  fontSize: TYPE.label.size,
  fontWeight: TYPE.label.weight,
  letterSpacing: TYPE.label.letterSpacing,
  lineHeight: TYPE.label.lineHeight,
  textTransform: 'uppercase',
  color: THEME.muted,
};

const bodyStyle = {
  margin: 0,
  fontFamily: FONT.sans,
  fontSize: TYPE.body.size,
  fontWeight: TYPE.body.weight,
  lineHeight: TYPE.body.lineHeight,
  color: THEME.text,
};

const card = {
  background: THEME.surface,
  borderRadius: RADIUS.md,
  padding: SPACE.lg,
  marginBottom: SPACE.md,
};

// The plan on this phone: whatever was last built in the planner or on the
// live screen, else a fresh four-interval workout from critical power. The
// planner at home and the live screen at the gym open the same plan.
const ROLE_MSGS = {
  warmup: msg({
    message: 'Warm-up',
    comment: 'Live erg planner and session: optional warm-up segment',
  }),
  cooldown: msg({
    message: 'Cool-down',
    comment: 'Live erg planner and session: optional cool-down segment',
  }),
  none: msg({
    message: 'None',
    comment: 'Live erg planner: no warm-up or cool-down selected',
  }),
  min5: msg({
    message: '5 min',
    comment: 'Live erg planner: 5-minute warm-up or cool-down option',
  }),
  min10: msg({
    message: '10 min',
    comment: 'Live erg planner: 10-minute warm-up or cool-down option',
  }),
  wu: msg({
    message: 'WU',
    comment: 'Live erg split table badge for a warm-up row',
  }),
  cd: msg({
    message: 'CD',
    comment: 'Live erg split table badge for a cool-down row',
  }),
};

function roleWords(i18n) {
  return {
    warmup: i18n._(ROLE_MSGS.warmup),
    cooldown: i18n._(ROLE_MSGS.cooldown),
    none: i18n._(ROLE_MSGS.none),
    min5: i18n._(ROLE_MSGS.min5),
    min10: i18n._(ROLE_MSGS.min10),
    wu: i18n._(ROLE_MSGS.wu),
    cd: i18n._(ROLE_MSGS.cd),
  };
}

function initialWorkout(cp, storage) {
  return (
    readSavedWorkout(storage) ?? createWorkout({ type: 'int', reps: 4 }, cp)
  );
}

// The provider owns this controller so every notification is reduced at
// receipt, even while the live screen is unmounted or React batches renders.
export function createPieceTracker(workout) {
  let plan = workout ?? initialWorkout(null);
  let tracker = createSplitTracker();
  let type = null;
  let started = false;
  return {
    updatePlan(next) {
      if (started || validateWorkout(next).length) return false;
      plan = next;
      return true;
    },
    accept(sample, workoutType, now) {
      const result = assessSample(
        tracker,
        sample,
        plan,
        now,
        workoutType,
        type
      );
      if (!result.accepted) return result;
      tracker = result.tracker;
      if (tracker.phase !== 'ready') {
        started = true;
        type = workoutType;
      }
      return result;
    },
    advance(now) {
      tracker = tickRest(tracker, now);
      return tracker;
    },
    snapshot: () => tracker,
  };
}

// The v10 live screen, fed by ErgLiveView's usePM5 samples. Connecting, the
// PM5 list, the summary and saving all stay with ErgLiveView.
export function LiveErgSessionView({
  metrics = null,
  status = 'connected',
  onEnd,
  cp = null,
  termsMode = 'rowing',
  storage,
  simulated = false,
  pm5Send = null,
  splitTracker = null,
  setSplitTracker,
  trackerSnapshot = null,
  onAdvanceClock,
  onUpdatePreparedWorkout,
}) {
  const { t, i18n } = useLingui();
  const [workout, setWorkout] = useState(() => initialWorkout(cp, storage));
  // A plan saved earlier (the planner at home, or the last piece) is what
  // opened here; say so, so it is not mistaken for a blank builder.
  const [planLoaded] = useState(() => readSavedWorkout(storage) !== null);
  // Seed from the provider's tracker when remounting mid-piece (#981), so
  // splits, intervalNo, base and phase survive pauses, rests and tab switches.
  const [localTracker, setTracker] = useState(
    () => splitTracker ?? createSplitTracker()
  );
  const tracker = trackerSnapshot ?? localTracker;
  const externalTracker = trackerSnapshot != null;
  const [seen, setSeen] = useState(() => tracker.sample);
  const [seenExternal, setSeenExternal] = useState(splitTracker);
  const [seenCp, setSeenCp] = useState(cp);
  if (cp !== seenCp) {
    // CP lands after the anchors query; re-seed an unsaved plan from it.
    setSeenCp(cp);
    if (tracker.phase === 'ready' && !readSavedWorkout(storage)) {
      setWorkout(createWorkout({ type: 'int', reps: 4 }, cp));
    }
  }
  if (splitTracker !== seenExternal) {
    setSeenExternal(splitTracker);
    if (splitTracker == null) {
      setTracker(createSplitTracker());
      setSeen(null);
    }
  } else if (!trackerSnapshot && metrics !== seen) {
    // Adjusting state from a new sample during render, not in an effect.
    setSeen(metrics);
    setTracker(trackSample(tracker, metrics, workout));
  }
  useEffect(() => {
    if (
      !trackerSnapshot &&
      setSplitTracker &&
      (tracker.phase !== 'ready' ||
        tracker.sample !== null ||
        tracker.splits.length > 0)
    ) {
      setSplitTracker(tracker);
    }
  }, [tracker, trackerSnapshot, setSplitTracker]);
  // A phone-timed rest (#881: the PM5 in Just Row never sends one) counts
  // down on the phone's clock, which a render may not read: the effect starts
  // it at once, ticks it each second and hands over to the next interval at
  // zero. Stopped when the rest ends or the screen unmounts.
  const [clock, setClock] = useState(null);
  const phoneRest =
    tracker.phase === 'rest' &&
    tracker.source === 'phone' &&
    tracker.restS != null;
  useEffect(() => {
    if (!phoneRest) return undefined;
    const tick = () => {
      const now = Date.now();
      setClock(now);
      if (externalTracker) onAdvanceClock?.(now);
      else setTracker((prev) => tickRest(prev, now));
    };
    let id = null;
    // The seconds are counted from the first tick, so the last one lands on
    // zero rather than a beat after it.
    const start = setTimeout(() => {
      tick();
      id = setInterval(tick, 1000);
    }, 0);
    return () => {
      clearTimeout(start);
      clearInterval(id);
    };
  }, [phoneRest, externalTracker, onAdvanceClock]);

  const changeWorkout = (next) => {
    onUpdatePreparedWorkout?.(next);
    setWorkout(next);
    saveWorkout(next, storage);
  };

  const { placeholder } = resolvedCp(cp);
  const phase = tracker.phase;
  const iv = currentInterval(workout, tracker.intervalNo);
  const band = bandForInterval(workout, tracker.intervalNo);
  const watts = metrics?.watts ?? null;
  const verdict =
    phase === 'work' && watts != null ? classifyBand(watts, band) : null;
  const current = currentSplitOf(tracker, workout);
  const progress = progressOf(tracker, workout, clock);
  const words = roleWords(i18n);
  const segList = intervalsOf(workout);
  const segIdx = Math.min(
    Math.max((tracker.intervalNo || 1) - 1, 0),
    Math.max(segList.length - 1, 0)
  );
  const seg = segList.length ? segmentMeta(segList, segIdx) : null;
  const nextNo = seg?.workNo ?? tracker.intervalNo;
  const activeSegLabel =
    seg?.role === 'warmup'
      ? words.warmup
      : seg?.role === 'cooldown'
        ? words.cooldown
        : `${term('interval', termsMode)} ${nextNo}`;
  const nextWatts = iv?.watts;
  const nextRate = iv?.rate;
  let restLine = t({
    message: 'Rest',
    comment:
      'Live erg: the rest between intervals, when no next one is planned',
  });
  if (iv && seg?.role && seg.role !== 'work') {
    const unit = term('spm', termsMode);
    restLine = `${restLine} · ${activeSegLabel} · ${nextWatts} W · ${nextRate} ${unit}`;
  } else if (iv && termsMode === 'plain') {
    restLine = t({
      message: `Rest · next: Interval ${nextNo} · ${nextWatts} W · ${nextRate} strokes/min`,
      comment: 'Live erg: the rest, then the next interval and its targets',
    });
  } else if (iv) {
    restLine = t({
      message: `Rest · next: Interval ${nextNo} · ${nextWatts} W · ${nextRate} spm`,
      comment:
        'Live erg: the rest, then the next interval and its targets; spm stays as is',
    });
  }
  const doneLine =
    termsMode === 'plain'
      ? t({
          message: 'Workout done',
          comment: 'Live erg: every planned interval is rowed (plain words)',
        })
      : t({
          message: 'Piece done',
          comment: 'Live erg: every planned interval is rowed (rowing words)',
        });
  const coached = useScriptedSession({
    metrics,
    tracker,
    workout,
    status,
    clock,
    storage,
  });
  useScreenWakeLock(
    coached.active &&
      (status === 'connected' || status === 'rowing') &&
      phase !== 'done'
  );
  useWorkoutCues({ metrics, tracker, workout, storage });
  const handleEnd = () => {
    recordEndReason('manual');
    coached.cancelScript();
    onEnd?.();
  };

  return (
    <main
      data-testid="live-erg-session"
      data-phase={phase}
      style={{
        minHeight: '100%',
        boxSizing: 'border-box',
        padding: SPACE.lg,
        background: THEME.bg,
        color: THEME.text,
        fontFamily: FONT.sans,
      }}
    >
      <header
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: SPACE.sm,
          marginBottom: SPACE.md,
        }}
      >
        <h1
          style={{
            flex: 1,
            margin: 0,
            color: THEME.text,
            fontFamily: FONT.sans,
            fontSize: TYPE.title.size,
            fontWeight: TYPE.title.weight,
            letterSpacing: TYPE.title.letterSpacing,
            lineHeight: TYPE.title.lineHeight,
          }}
        >
          Live session
        </h1>
        <span style={labelStyle}>v10 beta</span>
        {simulated && (
          <Suspense fallback={null}>
            <SimBadge label={t`Simulated`} />
          </Suspense>
        )}
        <CueMuteButton storage={storage} />
        {onEnd && (status === 'connected' || status === 'rowing') && (
          <button
            type="button"
            onClick={handleEnd}
            style={{
              minHeight: 44,
              padding: `0 ${SPACE.md}px`,
              border: `1px solid ${THEME.border}`,
              borderRadius: RADIUS.md,
              background: THEME.raised,
              color: THEME.text,
              fontFamily: FONT.sans,
              fontSize: TYPE.body.size,
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            End {term('piece', termsMode).toLowerCase()}
          </button>
        )}
      </header>
      {coached.isStory && <StoryCaptions text={coached.caption} />}

      {phase === 'ready' && (
        <>
          <section style={card} aria-label="Before you row">
            <p style={bodyStyle}>
              {planLoaded
                ? t`PM5 connected. Your saved plan is loaded; change it here if you need to. SplitIQ follows each interval’s target here.`
                : t`PM5 connected. Build your intervals here. SplitIQ follows each interval’s target here.`}
            </p>
            {!pm5Send && (
              <p
                style={bodyStyle}
              >{t`Set the same workout on the PM5 (Intervals, then Variable) and start rowing.`}</p>
            )}
            {pm5Send && (
              <PM5SendPanel
                workout={workout}
                pm5Send={pm5Send}
                termsMode={termsMode}
              />
            )}
            {placeholder && (
              <p
                style={{
                  ...bodyStyle,
                  marginTop: SPACE.sm,
                  color: THEME.muted,
                }}
              >
                {t`Watt targets start from a 200 W critical power placeholder until onboarding sets yours.`}
              </p>
            )}
          </section>
          <IntervalBuilder
            workout={workout}
            onChange={changeWorkout}
            termsMode={termsMode}
            words={words}
          />
        </>
      )}

      {phase !== 'ready' && (
        <>
          <section
            aria-label="Now"
            aria-live="polite"
            style={{
              ...card,
              display: 'flex',
              flexDirection: 'column',
              gap: SPACE.xs,
            }}
          >
            {phase === 'rest' && (
              <>
                <div style={{ ...bodyStyle, fontWeight: 700 }}>{restLine}</div>
                {progress && <IntervalProgress {...progress} />}
              </>
            )}
            {phase === 'done' && (
              <div style={{ ...bodyStyle, fontWeight: 700 }}>{doneLine}</div>
            )}
            {phase === 'work' && (
              <>
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'baseline',
                    gap: SPACE.sm,
                  }}
                >
                  <span
                    style={{
                      fontFamily: FONT.mono,
                      fontSize: TYPE.display.size,
                      fontWeight: 700,
                      color: THEME.textStrong,
                      fontVariantNumeric: 'tabular-nums',
                    }}
                  >
                    {watts != null ? `${watts} W` : '\u2014'}
                  </span>
                  <span
                    style={{
                      fontFamily: FONT.mono,
                      fontSize: TYPE.body.size,
                      color: THEME.muted,
                    }}
                  >
                    {formatPace(
                      metrics?.pace500 > 0 ? metrics.pace500 / 100 : null
                    )}{' '}
                    {term('splitPace', termsMode)}
                  </span>
                </div>
                {progress && <IntervalProgress {...progress} />}
                {verdict && (
                  <div
                    data-testid="live-erg-band"
                    data-band={verdict.dir}
                    style={{
                      ...bodyStyle,
                      fontWeight: 700,
                      color: BAND_INK[verdict.dir] || THEME.text,
                    }}
                  >
                    {verdict.label}
                  </div>
                )}
                {iv && (
                  <div
                    data-testid="live-erg-segment-label"
                    data-role={seg?.role || 'work'}
                    style={{ ...bodyStyle, color: THEME.muted }}
                  >
                    {activeSegLabel} {'\u00b7'} {term('rate', termsMode)}{' '}
                    {iv.rate} {term('spm', termsMode)} target
                    {metrics?.strokeRate != null
                      ? ` \u00b7 ${metrics.strokeRate} now`
                      : ''}{' '}
                    {'\u00b7'} phone only
                  </div>
                )}
              </>
            )}
          </section>
          <SplitTable
            workout={workout}
            splits={tracker.splits}
            current={current}
            phase={phase}
            termsMode={termsMode}
            labels={{ wu: words.wu, cd: words.cd }}
          />
        </>
      )}
    </main>
  );
}

// Reads CP from the rowing_cp anchor; LiveErgSessionView falls back to the
// labelled 200 W placeholder when it is missing.
export default function LiveErgSession(props) {
  const { cp } = useAnchors();
  return <LiveErgSessionView {...props} cp={cp} />;
}

const planNoteStyle = {
  margin: 0,
  fontFamily: FONT.sans,
  fontSize: TYPE.body.size,
  fontWeight: TYPE.body.weight,
  lineHeight: TYPE.body.lineHeight,
  color: THEME.muted,
};

function PlannerConnect({
  status = 'idle',
  error = null,
  errorCode = null,
  onConnect,
  native = false,
  monitors = [],
  scanPhase,
  connectingId,
  locationOff,
  onChoose,
  onRetry,
  onCancel,
}) {
  const { t, i18n } = useLingui();
  const errorText =
    errorCode && Object.hasOwn(PM5_ERROR_MESSAGES, errorCode)
      ? i18n._(PM5_ERROR_MESSAGES[errorCode])
      : error;
  const connected = status === 'connected';
  const connecting = status === 'connecting';
  const choosing = status === 'choosing';
  let stateLabel;
  if (connected) stateLabel = t`PM5 connected`;
  else if (connecting) stateLabel = t`Connecting…`;
  else if (choosing) stateLabel = t`Searching for PM5s…`;
  else stateLabel = t`PM5 not connected`;

  return (
    <section
      data-testid="live-erg-connect"
      data-status={status}
      aria-label={t`PM5 connection`}
      style={{
        background: THEME.surface,
        borderRadius: RADIUS.md,
        padding: SPACE.lg,
        marginBottom: SPACE.md,
      }}
    >
      <div
        style={{
          fontFamily: FONT.sans,
          fontSize: TYPE.label.size,
          fontWeight: TYPE.label.weight,
          letterSpacing: TYPE.label.letterSpacing,
          lineHeight: TYPE.label.lineHeight,
          textTransform: 'uppercase',
          color: THEME.muted,
          marginBottom: SPACE.sm,
        }}
      >
        {stateLabel}
      </div>
      {!connected && !choosing && (
        <p
          style={{
            ...planNoteStyle,
            color: THEME.text,
            marginBottom: SPACE.md,
          }}
        >
          {native
            ? t`Power on your PM5, then tap Connect to PM5 and choose your monitor from the list.`
            : t`Power on your PM5, then tap Connect to PM5. Your browser will ask you to pick the device.`}
        </p>
      )}
      {errorText && !choosing && (
        <div
          role="alert"
          style={{
            background:
              'color-mix(in srgb, var(--color-critical) 12%, var(--color-bg))',
            border: `1px solid ${THEME.critical}`,
            borderRadius: RADIUS.md,
            padding: `${SPACE.md}px ${SPACE.lg}px`,
            marginBottom: SPACE.md,
            fontFamily: FONT.sans,
            fontSize: TYPE.body.size,
            lineHeight: TYPE.body.lineHeight,
            color: THEME.critical,
          }}
        >
          {errorText}
        </div>
      )}
      {choosing && (
        <PM5Picker
          embedded
          monitors={monitors}
          phase={scanPhase}
          connectingId={connectingId}
          errorCode={errorCode}
          locationOff={locationOff}
          onChoose={onChoose}
          onRetry={onRetry}
          onCancel={onCancel}
        />
      )}
      {!connected && !choosing && (
        <Button
          variant="primary"
          onClick={connecting ? undefined : onConnect}
          disabled={connecting || !onConnect}
        >
          {connecting ? t`Connecting…` : t`Connect to PM5`}
        </Button>
      )}
    </section>
  );
}

// Plan a piece with no PM5 in range. Every change is saved on this phone under
// the key the live screen loads from, so connecting at the gym opens the same
// plan. Nothing here touches Bluetooth or Supabase.
export function LiveErgPlannerView({
  onStart,
  cp = null,
  termsMode = 'rowing',
  storage,
  pm5 = null,
  native = false,
  onSimulate,
  onPreparePiece,
  onUpdatePreparedWorkout,
}) {
  const { t, i18n } = useLingui();
  const [workout, setWorkout] = useState(() => initialWorkout(cp, storage));
  const [seenCp, setSeenCp] = useState(cp);
  if (cp !== seenCp) {
    // CP lands after the anchors query; re-seed a plan nobody has saved yet.
    setSeenCp(cp);
    if (!readSavedWorkout(storage)) {
      setWorkout(createWorkout({ type: 'int', reps: 4 }, cp));
    }
  }
  const { placeholder } = resolvedCp(cp);

  const change = (next) => {
    onUpdatePreparedWorkout?.(next);
    setWorkout(next);
    saveWorkout(next, storage);
  };

  // Persist even when the default plan was not edited, so the live screen
  // opens with it and says it is loaded.
  const start = () => {
    onPreparePiece?.(workout);
    markPlannerStarted();
    saveWorkout(workout, storage);
    onStart();
  };
  const invalid = validateWorkout(workout).length > 0;

  return (
    <div
      data-testid="live-erg-planner"
      style={{
        boxSizing: 'border-box',
        minHeight: '100%',
        padding: `${SPACE.sm}px ${SPACE.lg}px ${SPACE.xl}px`,
        background: THEME.bg,
        color: THEME.text,
        fontFamily: FONT.sans,
      }}
    >
      <h1
        style={{
          margin: `0 0 ${SPACE.sm}px`,
          color: THEME.text,
          fontFamily: FONT.sans,
          fontSize: TYPE.title.size,
          fontWeight: TYPE.title.weight,
          letterSpacing: TYPE.title.letterSpacing,
          lineHeight: TYPE.title.lineHeight,
        }}
      >
        {t`Plan a session`}
      </h1>
      <section
        aria-label={t`About this plan`}
        style={{
          background: THEME.surface,
          borderRadius: RADIUS.md,
          padding: SPACE.lg,
          marginBottom: SPACE.md,
        }}
      >
        <p style={{ ...planNoteStyle, color: THEME.text }}>
          {pm5
            ? t`Build your intervals here. Every change saves on this phone. Connect the PM5 when you are ready, then Start.`
            : t`No PM5 needed. Every change saves on this phone, and the live screen opens with this plan when you connect.`}
        </p>
        {placeholder && (
          <p style={{ ...planNoteStyle, marginTop: SPACE.sm }}>
            {t`Watt targets start from a 200 W critical power placeholder until onboarding sets yours.`}
          </p>
        )}
      </section>
      {pm5 && (
        <PlannerConnect
          {...pm5}
          native={native}
          onConnect={() => {
            onPreparePiece?.(workout);
            pm5.onConnect?.();
          }}
        />
      )}
      {onSimulate && simAvailable(storage) && (
        <Suspense fallback={null}>
          <SimPresetPicker
            onSimulate={(preset) => {
              onPreparePiece?.(workout);
              onSimulate(preset);
            }}
            storage={storage}
            words={{
              title: t`Simulate (no PM5)`,
              note: t`Debug only. A made-up PM5 rows the plan, and nothing is saved.`,
              badge: t`Simulated`,
              p1: t`3 × 1,000 m, 2:00 rest`,
              p2: t`Just Row, 15 s pause`,
              p3: t`1 × 500 m, the PM5 ends it`,
              p4: t`1 × 2,000 m, tap End partway`,
              p5: t`Smoke run, 250 m at 4× speed`,
            }}
          />
        </Suspense>
      )}
      <IntervalBuilder
        workout={workout}
        onChange={change}
        termsMode={termsMode}
        words={roleWords(i18n)}
      />
      {onStart && (
        <div style={{ marginTop: SPACE.md }}>
          <Button
            variant={
              pm5 && pm5.status !== 'connected' ? 'secondary' : 'primary'
            }
            onClick={start}
            disabled={invalid || (pm5 != null && pm5.status !== 'connected')}
          >
            {pm5 ? t`Start` : t`Start on PM5`}
          </Button>
          {pm5 && pm5.status !== 'connected' && !invalid && (
            <p style={{ ...planNoteStyle, marginTop: SPACE.sm }}>
              {t`Connect the PM5 to start.`}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

export function LiveErgPlanner(props) {
  const { cp } = useAnchors();
  return <LiveErgPlannerView {...props} cp={cp} />;
}
