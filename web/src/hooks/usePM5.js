import { useState, useRef, useCallback, useContext, useEffect } from 'react';
import { Capacitor } from '@capacitor/core';
import { App } from '@capacitor/app';
// Already in the dashboard's boot chunk (utils/nativeBluetooth.js, pm5Scan.js).
import { BluetoothLowEnergy } from '@capgo/capacitor-bluetooth-low-energy';
import {
  connectToPM5,
  subscribe,
  disconnectPM5,
  parseGeneralStatus,
  parseAdditionalStatus1,
  parseAdditionalStatus2,
  parseRowingSummary,
  mergeStatus,
  buildPM5Summary,
  formatElapsed,
  summaryReference,
  REFINE_MARGIN_S,
  isWorkingState,
  isRestState,
  isEndState,
  PM5WorkoutState,
} from '../services/pm5Bluetooth';
import {
  checkScanPrerequisites,
  startPM5Scan,
  connectToChosenPM5,
  PM5_STALE_MS,
  PM5_SWEEP_MS,
  PM5_EMPTY_AFTER_MS,
  PM5_CONNECT_FAILED,
} from '../services/pm5Scan';
import { upsertMonitor, expireMonitors } from '../utils/pm5Monitors';
import { readLastPm5Id, writeLastPm5Id } from '../utils/pm5LastUsed.js';
import { captureError } from '../utils/sentry.js';
import { PM5Context } from './PM5Provider.jsx';
import { PM5_SEND_STATES } from '../constants/csafe.js';

function freshPiece() {
  return {
    samples: [],
    maxWatts: 0,
    lastSample: null,
    add1: null,
    add2: null,
    acceptedAdd1: null,
    acceptedAdd2: null,
    rowSummary: null,
    sawWork: false,
    summaryBuilt: false,
    lastRawSample: null,
    workoutType: null,
    offsetTime: 0,
    offsetDistance: 0,
  };
}

// A missing or failed optional characteristic costs only its fields; the
// piece still records from 0031.
async function subscribeOptional(
  characteristic,
  _fetchError,
  parser,
  callback,
  char
) {
  if (!characteristic) {
    captureError(new Error(`PM5 characteristic ${char} unavailable`), {
      source: 'pm5Bluetooth',
      char,
    });
    return;
  }
  try {
    return await subscribe(characteristic, parser, callback);
  } catch {
    captureError(new Error('PM5 notification setup failed'), {
      source: 'pm5Bluetooth',
      char,
    });
  }
}

// The simulated PM5's timer runs until its link closes; a real PM5's link is
// left exactly as before.
function stopSim(device) {
  if (device?.id === 'simulated') disconnectPM5(device);
}

// Links the plugin still holds when a new list opens belong to no hook: an
// earlier one unmounted without closing them (#882). Close them first, so the
// chosen PM5 is connected once instead of timing out against its own link.
async function closeStaleLinks(isCurrent) {
  try {
    const { devices = [] } = await BluetoothLowEnergy.getConnectedDevices();
    if (!isCurrent()) return;
    await Promise.all(
      devices.map(({ deviceId }) => BluetoothLowEnergy.disconnect({ deviceId }))
    );
  } catch {
    captureError(new Error('PM5 stale link cleanup failed'), {
      source: 'usePM5',
      step: 'staleLinks',
    });
  }
}

// Under PM5Provider (#882) this is the app's one connection, held above each
// shell's screens. Without one it runs its own, as before.
export function usePM5() {
  const shared = useContext(PM5Context);
  const own = usePM5Connection(shared == null);
  return shared ?? own;
}

// `enabled` is false only for a usePM5() call under a provider: that copy
// starts nothing and its state is never read.
function usePM5Connection(enabled) {
  const [status, setStatus] = useState('idle');
  // idle | choosing | connecting | connected | rowing | finished | error
  // `choosing` is the native PM5 list; the browser shows its own chooser.
  const [metrics, setMetrics] = useState(null);
  const [summary, setSummary] = useState(null);
  const [error, setError] = useState(null);
  // Set only for errors pm5Bluetooth.js throws with a string code; a browser
  // DOMException's numeric legacy `code` is not one of ours.
  const [errorCode, setErrorCode] = useState(null);
  const [monitors, setMonitors] = useState([]);
  const [scanPhase, setScanPhase] = useState('searching');
  const [connectingId, setConnectingId] = useState(null);
  const [locationOff, setLocationOff] = useState(false);
  // True while the piece comes from the simulated PM5 (#909).
  const [simulated, setSimulated] = useState(false);
  // How this piece's summary was saved ('saved' | 'queued'), or null. Held
  // here, not in the screen, so a screen that remounts cannot save it twice
  // (#882).
  const [saved, setSaved] = useState(null);
  const [saveDraft, setSaveDraft] = useState(null);
  const saveRef = useRef(null);
  const claimSave = useCallback((draft) => {
    const current = saveRef.current;
    if (
      current &&
      current.state !== 'failed' &&
      current.state !== 'account-error'
    )
      return null;
    if (
      current &&
      (current.draft.ownerId !== draft.ownerId ||
        current.draft.generation !== draft.generation)
    )
      return null;
    const claim = current ?? { draft };
    claim.state = 'saving';
    saveRef.current = claim;
    setSaveDraft(claim.draft);
    setSaved('saving');
    return claim;
  }, []);
  const settleSave = useCallback((claim, state) => {
    if (saveRef.current !== claim) return false;
    claim.state = state;
    setSaved(state);
    return true;
  }, []);
  // Latches true once work begins on this connection and stays true through
  // flywheel pauses, rests and tab switches (#981).
  const [pieceActive, setPieceActive] = useState(false);
  // Active piece's split tracker, held above LiveErgSession so pauses, rests
  // and tab switches do not wipe splits (#981). Null until LiveErgSession seeds
  // it, keeping pm5Splits out of PM5Provider's chunk.
  const [splitTracker, setSplitTracker] = useState(null);
  const [lifecycle, setLifecycle] = useState('foreground');
  const [recoveryReason, setRecoveryReason] = useState(null);
  const [checkUnconfirmed, setCheckUnconfirmed] = useState(false);
  const lifecycleRef = useRef('foreground');
  const checkRef = useRef(0);
  const readingRef = useRef(0);
  const changeLifecycle = useCallback((next) => {
    lifecycleRef.current = next;
    setLifecycle(next);
  }, []);
  const trackerRef = useRef(null);
  const preparedWorkoutRef = useRef(null);
  const [sendReady, setSendReady] = useState(false);
  const [lastSent, setLastSent] = useState(null);
  const [keyForWorkout, setKeyForWorkout] = useState(null);
  const [sending, setSending] = useState(false);

  const deviceRef = useRef(null);
  const deviceAttemptRef = useRef(null);
  // Notification callbacks are created once per connect, so everything they
  // read lives in this ref; React state inside them would be a stale closure.
  const pieceRef = useRef(freshPiece());

  // The native list. Scan results arrive many times a second per PM5, so the
  // rows live in a ref and `monitors` is set only when the screen changes.
  const rowsRef = useRef([]);
  // The running scan: {stop, abort, sweep, emptySince}, or null.
  const scanRef = useRef(null);
  const scanBarrierRef = useRef(Promise.resolve());
  const connectAbortRef = useRef(null);
  const connectingRef = useRef(null);
  const choosingRef = useRef(false);
  // Last-used auto-choose (#771): one attempt per Start, never a loop.
  const autoTriedRef = useRef(false);
  const autoSkipRef = useRef(null);
  const autoConnectingRef = useRef(false);
  const chooseRef = useRef(null);
  // Bumped by every scan start, cancel, pause and unmount. An await that
  // returns to an older number belongs to a list that has gone.
  const genRef = useRef(0);
  // One per connect attempt. A disconnect event or notification from an
  // attempt that is no longer current does nothing: the shim reuses one
  // device object per id, so an earlier attempt's listener is still on it.
  // In the browser it changes only when connect() starts a new attempt.
  const attemptRef = useRef(0);
  const streamStateRef = useRef(null);
  const sendReadyRef = useRef(false);
  const sendBusyRef = useRef(null);
  const controlRef = useRef(null);
  const openingByDeviceRef = useRef(new WeakMap());
  const clearOwnedChooser = useCallback((attempt) => {
    if (deviceAttemptRef.current !== attempt || !connectingRef.current) return;
    connectAbortRef.current = null;
    connectingRef.current = null;
    choosingRef.current = false;
    autoConnectingRef.current = false;
    rowsRef.current = [];
    setMonitors([]);
    setConnectingId(null);
  }, []);
  const subscriptionsRef = useRef([]);
  const releaseRef = useRef(null);
  const [releaseState, setReleaseState] = useState('idle');
  const disposeSubscriptions = useCallback(() => {
    for (const dispose of subscriptionsRef.current.splice(0)) dispose?.();
  }, []);
  const releaseOwned = useCallback((device) => {
    if (!device) return;
    const deviceId = typeof device === 'string' ? device : device.id;
    if (
      !Capacitor.isNativePlatform() ||
      deviceId === 'simulated' ||
      (typeof device !== 'string' && !device.gatt?.setConnected)
    ) {
      disconnectPM5(device);
      return;
    }
    if (releaseRef.current?.pending) return;
    const release = { device, pending: true };
    releaseRef.current = release;
    if (typeof device !== 'string') device.gatt.setConnected(false);
    setReleaseState('pending');
    Promise.resolve()
      .then(async () => {
        await BluetoothLowEnergy.disconnect({ deviceId });
        const { devices = [] } = await BluetoothLowEnergy.getConnectedDevices();
        if (devices.some((entry) => entry.deviceId === deviceId))
          throw new Error('PM5 release unconfirmed');
        if (releaseRef.current === release) {
          releaseRef.current = null;
          setReleaseState('idle');
        }
      })
      .catch(() => {
        captureError(new Error('PM5 release failed'), {
          source: 'usePM5',
          step: 'release',
        });
        if (releaseRef.current === release) setReleaseState('failed');
      })
      .finally(() => {
        release.pending = false;
      });
  }, []);

  const updatePreparedWorkout = useCallback((workout) => {
    if (trackerRef.current && !trackerRef.current.updatePlan(workout))
      return false;
    preparedWorkoutRef.current = workout;
    return true;
  }, []);
  const installTracker = useCallback((create) => {
    trackerRef.current = create(preparedWorkoutRef.current);
    setSplitTracker(trackerRef.current.snapshot());
  }, []);
  const advanceClock = useCallback((now) => {
    if (trackerRef.current) setSplitTracker(trackerRef.current.advance(now));
  }, []);

  // An opening or subscribing transport also belongs to the connection.
  // Cancelling its promise makes teardown immediate even if the plugin hangs;
  // the continuation still disposes any resource that opens afterwards.
  const closeControl = useCallback(() => {
    sendReadyRef.current = false;
    sendBusyRef.current = null;
    setSending(false);
    setSendReady(false);
    setLastSent(null);
    streamStateRef.current = null;
    const control = controlRef.current;
    controlRef.current = null;
    if (control) {
      control.cancel();
      control.queue?.close();
      if (control.transport) void control.transport.stop();
    }
  }, []);

  const checkAgain = useCallback(async () => {
    const device = deviceRef.current;
    if (!device || !pieceRef.current.sawWork || pieceRef.current.summaryBuilt)
      return;
    const check = ++checkRef.current;
    const attempt = attemptRef.current;
    const reading = readingRef.current;
    changeLifecycle('checking');
    setCheckUnconfirmed(false);
    let timer;
    try {
      const result = await Promise.race([
        BluetoothLowEnergy.getConnectedDevices(),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error('timeout')), 5000);
        }),
      ]);
      if (
        check !== checkRef.current ||
        attempt !== attemptRef.current ||
        deviceRef.current !== device ||
        pieceRef.current.summaryBuilt
      )
        return;
      if (readingRef.current !== reading) return changeLifecycle('foreground');
      if (!result.devices?.some((entry) => entry.deviceId === device.id)) {
        attemptRef.current += 1;
        clearOwnedChooser(attempt);
        closeControl();
        disposeSubscriptions();
        pieceRef.current.add1 = pieceRef.current.acceptedAdd1;
        pieceRef.current.add2 = pieceRef.current.acceptedAdd2;
        releaseOwned(device);
        deviceRef.current = null;
        setRecoveryReason('disconnected');
        changeLifecycle('recovery');
      } else changeLifecycle('waiting');
    } catch {
      if (
        check === checkRef.current &&
        attempt === attemptRef.current &&
        !pieceRef.current.summaryBuilt
      ) {
        captureError(new Error('PM5 status check failed'), {
          source: 'usePM5',
          step: 'statusCheck',
        });
        setCheckUnconfirmed(true);
        changeLifecycle('waiting');
      }
    } finally {
      clearTimeout(timer);
    }
  }, [
    changeLifecycle,
    closeControl,
    disposeSubscriptions,
    releaseOwned,
    clearOwnedChooser,
  ]);

  const sendWorkout = useCallback(async (workout, { onProgress } = {}) => {
    const fail = (step, code, retryable = false) => ({
      ok: false,
      step,
      code,
      retryable,
    });
    const disconnected = () => fail('connect', 'disconnected');
    if (
      !deviceRef.current ||
      deviceRef.current.gatt?.connected === false ||
      pieceRef.current.summaryBuilt
    )
      return fail('connect', 'not-connected');
    if (deviceRef.current.id === 'simulated')
      return fail('connect', 'simulated');
    if (!sendReadyRef.current) return fail('connect', 'connecting');
    if (sendBusyRef.current) return fail('connect', 'busy');
    const sendToken = {};
    sendBusyRef.current = sendToken;
    setSending(true);
    const attempt = attemptRef.current;
    const device = deviceRef.current;
    const current = () =>
      attemptRef.current === attempt &&
      deviceRef.current === device &&
      device.gatt?.connected !== false &&
      sendReadyRef.current;
    let control = controlRef.current;
    let type = 'unknown';
    try {
      workout = workout && {
        ...workout,
        ints: Array.isArray(workout.ints)
          ? workout.ints.map((interval) => ({ ...interval }))
          : workout.ints,
      };
      if (['int', 'dist', 'time', 'justrow'].includes(workout?.type))
        type = workout.type;
      const [program, sender, ble, queueModule] = await Promise.all([
        import('../services/csafe/workoutProgram.js'),
        import('../services/csafe/sendWorkout.js'),
        import('../services/csafe/bleTransport.js'),
        import('../services/csafe/queue.js'),
      ]);
      if (!current()) return disconnected();
      setKeyForWorkout(() => program.programKey);
      const errors = program.validateForPM5(workout);
      if (errors.length)
        return {
          ...fail('validate', 'invalid-workout'),
          errors: errors.map((e) => e.code),
        };
      const state = streamStateRef.current;
      if (state != null && PM5_SEND_STATES.running.includes(state))
        return { ...fail('check-state', 'workout-running'), state };
      if (!control) {
        let cancel;
        const cancelled = new Promise((resolve) => {
          cancel = () => resolve(disconnected());
        });
        control = { attempt, cancel, cancelled, transport: null, queue: null };
        controlRef.current = control;
        // A late startNotifications on the same shim device must finish its
        // cleanup before the replacement connection starts notifications.
        const previous = openingByDeviceRef.current.get(device);
        const opening = (async () => {
          if (previous) await previous;
          if (!current() || controlRef.current !== control)
            return disconnected();
          let chars;
          try {
            chars = await ble.openControl(device);
          } catch {
            return fail('open-control', 'no-control-service');
          }
          if (!current() || controlRef.current !== control)
            return disconnected();
          const transport = ble.createBleTransport(chars);
          control.transport = transport;
          try {
            await transport.start();
          } catch {
            await transport.stop();
            return fail('subscribe-replies', 'subscribe-failed', true);
          }
          if (!current() || controlRef.current !== control) {
            await transport.stop();
            return disconnected();
          }
          control.queue = queueModule.createCsafeQueue(transport);
          return null;
        })();
        const barrier = opening.then(
          () => {},
          () => {}
        );
        openingByDeviceRef.current.set(device, barrier);
        void barrier.then(() => {
          if (openingByDeviceRef.current.get(device) === barrier)
            openingByDeviceRef.current.delete(device);
        });
        const openingFailure = await Promise.race([opening, cancelled]);
        if (!current()) return disconnected();
        if (openingFailure) {
          if (controlRef.current === control) controlRef.current = null;
          if (openingFailure.code !== 'disconnected')
            captureError(
              new Error(
                `PM5 send ${openingFailure.code} at ${openingFailure.step}`
              ),
              {
                source: 'pm5Send',
                step: openingFailure.step,
                code: openingFailure.code,
                platform: Capacitor.isNativePlatform() ? 'android' : 'web',
                type,
              }
            );
          return openingFailure;
        }
      }
      if (!current() || controlRef.current !== control) return disconnected();
      setLastSent(null);
      const result = await Promise.race([
        sender.sendWorkoutToPM5({
          queue: control.queue,
          workout,
          getStreamState: () => streamStateRef.current,
          onProgress: (p) => {
            if (current()) onProgress?.(p);
          },
        }),
        control.cancelled,
      ]);
      if (!current()) return disconnected();
      if (result.ok) setLastSent(result.key);
      else if (
        ![
          'invalid-workout',
          'workout-running',
          'pm5-finishing',
          'state-changed',
          'busy',
          'disconnected',
        ].includes(result.code)
      ) {
        const context = {
          source: 'pm5Send',
          step: result.step,
          code: result.code,
          platform: Capacitor.isNativePlatform() ? 'android' : 'web',
          type,
        };
        for (const key of [
          'frame',
          'frames',
          'interval',
          'intervals',
          'state',
          'status',
          'ids',
          'replyLength',
        ])
          if (result[key] !== undefined) context[key] = result[key];
        captureError(
          new Error(`PM5 send ${result.code} at ${result.step}`),
          context
        );
      }
      // Do not pass underlying errors (which can contain device details) out.
      const { cause: _cause, ...safeResult } = result;
      return safeResult;
    } catch {
      if (!current()) return disconnected();
      const result = fail('internal', 'internal-error');
      captureError(new Error('PM5 send internal-error at internal'), {
        source: 'pm5Send',
        step: result.step,
        code: result.code,
        platform: Capacitor.isNativePlatform() ? 'android' : 'web',
        type,
      });
      return result;
    } finally {
      if (sendBusyRef.current === sendToken) {
        sendBusyRef.current = null;
        setSending(false);
      }
    }
  }, []);

  const publishRows = useCallback((list) => {
    rowsRef.current = list;
    setMonitors(list.map(({ id, name, stale }) => ({ id, name, stale })));
  }, []);

  // If the remembered PM5 is live in this scan, choose it once. Skipped when
  // nothing is remembered, when that id failed earlier in this Start, or
  // when a connect is already in flight.
  const maybeAutoChoose = useCallback((list) => {
    if (autoTriedRef.current || autoConnectingRef.current) return;
    if (connectingRef.current || !choosingRef.current) return;
    const want = readLastPm5Id();
    if (!want || want === autoSkipRef.current) return;
    if (!list.some((m) => m.id === want && !m.stale)) return;
    autoTriedRef.current = true;
    autoConnectingRef.current = true;
    chooseRef.current?.(want);
  }, []);

  const stopScanning = useCallback(() => {
    const scan = scanRef.current;
    if (!scan) return;
    scanRef.current = null;
    scan.abort.abort();
    clearInterval(scan.sweep);
    if (scan.stop) {
      let stopping;
      try {
        stopping = Promise.resolve(scan.stop());
      } catch (err) {
        stopping = Promise.reject(err);
      }
      const stopped = stopping.catch(() =>
        captureError(new Error('PM5 scan stop failed'), {
          source: 'usePM5',
          step: 'scanStop',
        })
      );
      scanBarrierRef.current = Promise.all([scanBarrierRef.current, stopped]);
    }
  }, []);

  // Cancel and pause: back to the Connect screen with nothing connected.
  const leaveList = useCallback(() => {
    genRef.current += 1;
    attemptRef.current += 1;
    closeControl();
    stopScanning();
    connectAbortRef.current?.abort();
    if (deviceRef.current) {
      disposeSubscriptions();
      releaseOwned(deviceRef.current);
      deviceRef.current = null;
    }
    connectAbortRef.current = null;
    connectingRef.current = null;
    choosingRef.current = false;
    rowsRef.current = [];
    setMonitors([]);
    setConnectingId(null);
    setError(null);
    setErrorCode(null);
    setStatus('idle');
  }, [stopScanning, closeControl, disposeSubscriptions, releaseOwned]);

  const failList = useCallback(
    (err) => {
      stopScanning();
      choosingRef.current = false;
      rowsRef.current = [];
      setMonitors([]);
      setConnectingId(null);
      setError(err.message);
      setErrorCode(typeof err.code === 'string' ? err.code : null);
      setStatus('error');
    },
    [stopScanning]
  );

  // Start, or restart, the scan behind the list. Rows already listed stay.
  const beginScan = useCallback(async () => {
    genRef.current += 1;
    const gen = genRef.current;
    stopScanning();
    choosingRef.current = true;
    autoTriedRef.current = false;
    autoConnectingRef.current = false;
    setStatus('choosing');
    setScanPhase('searching');

    let prerequisites;
    try {
      // AC4 (#882): no stale link is left for the chosen PM5 to time out on.
      [prerequisites] = await Promise.all([
        checkScanPrerequisites(),
        closeStaleLinks(() => gen === genRef.current),
      ]);
    } catch (err) {
      if (gen === genRef.current) failList(err);
      return;
    }
    if (gen !== genRef.current) return;
    setLocationOff(prerequisites.locationOff);

    // An obsolete start may still have a global native stop to finish.
    await scanBarrierRef.current;
    if (gen !== genRef.current) return;

    const scan = {
      stop: null,
      abort: new window.AbortController(),
      sweep: null,
      emptySince: null,
    };
    scanRef.current = scan;
    const onSighting = (sighting) => {
      if (scanRef.current !== scan) return;
      const { list, changed } = upsertMonitor(
        rowsRef.current,
        sighting,
        Date.now()
      );
      if (changed) publishRows(list);
      else rowsRef.current = list;
      maybeAutoChoose(list);
    };

    let finishScanStart;
    scanBarrierRef.current = new Promise((resolve) => {
      finishScanStart = resolve;
    });
    let stop;
    try {
      stop = await startPM5Scan(onSighting, { signal: scan.abort.signal });
    } catch (err) {
      finishScanStart();
      if (gen === genRef.current) failList(err);
      return;
    }
    if (gen !== genRef.current || scanRef.current !== scan) {
      try {
        await stop();
      } catch {
        captureError(new Error('PM5 scan stop failed'), {
          source: 'usePM5',
          step: 'scanStop',
        });
      } finally {
        finishScanStart();
      }
      return;
    }
    scan.stop = stop;
    finishScanStart();
    // Rows kept from before a restart get a fresh window to be seen again.
    const started = Date.now();
    rowsRef.current = rowsRef.current.map((m) => ({ ...m, lastSeen: started }));
    const hasLive = (list) => list.some((m) => !m.stale);
    scan.emptySince = hasLive(rowsRef.current) ? null : started;
    scan.sweep = setInterval(() => {
      const now = Date.now();
      const { list, changed } = expireMonitors(
        rowsRef.current,
        now,
        PM5_STALE_MS
      );
      if (changed) publishRows(list);
      maybeAutoChoose(list);
      // "None found" counts only monitors still in range.
      if (hasLive(list)) {
        scan.emptySince = null;
      } else if (scan.emptySince == null) {
        scan.emptySince = now;
      } else if (now - scan.emptySince >= PM5_EMPTY_AFTER_MS) {
        stopScanning();
        setScanPhase('empty');
      }
    }, PM5_SWEEP_MS);
  }, [stopScanning, failList, publishRows, maybeAutoChoose]);

  useEffect(() => {
    if (!enabled || !Capacitor.isNativePlatform()) return;
    const initBle = async () => {
      try {
        const { BluetoothLowEnergy } =
          await import('@capgo/capacitor-bluetooth-low-energy');
        await BluetoothLowEnergy.requestPermissions();
      } catch (err) {
        setError(err.message);
      }
    };
    initBle();
  }, [enabled]);

  useEffect(() => {
    if (!enabled || !Capacitor.isNativePlatform()) return;
    const handle = App.addListener('pause', () => {
      if (lifecycleRef.current === 'recovery') return;
      if (
        Capacitor.getPlatform?.() === 'android' &&
        deviceRef.current &&
        deviceRef.current?.id !== 'simulated' &&
        (pieceRef.current.sawWork || pieceRef.current.summaryBuilt)
      ) {
        checkRef.current += 1;
        if (!pieceRef.current.summaryBuilt) changeLifecycle('background');
        return;
      }
      if (deviceRef.current?.gatt?.connected) {
        attemptRef.current += 1;
        closeControl();
        disposeSubscriptions();
        releaseOwned(deviceRef.current);
        deviceRef.current = null;
        setPieceActive(false);
        setSplitTracker(null);
        setStatus('idle');
        setMetrics(null);
        pieceRef.current = freshPiece();
        changeLifecycle('foreground');
      }
      if (choosingRef.current) leaveList();
    });
    const resume = App.addListener('resume', () => {
      if (
        ['background', 'checking', 'waiting'].includes(lifecycleRef.current)
      ) {
        advanceClock(Date.now());
        checkAgain();
      }
    });
    return () => {
      handle.then((h) => h.remove());
      resume.then((h) => h.remove());
    };
  }, [
    enabled,
    leaveList,
    closeControl,
    changeLifecycle,
    checkAgain,
    advanceClock,
    disposeSubscriptions,
    releaseOwned,
  ]);

  // Unmounting closes the link (#882, AC2): left open, the PM5 stays
  // connected to nothing and the next Connect cannot reach it.
  useEffect(
    () => () => {
      genRef.current += 1;
      attemptRef.current += 1;
      closeControl();
      disposeSubscriptions();
      stopScanning();
      connectAbortRef.current?.abort();
      connectingRef.current = null;
      choosingRef.current = false;
      const device = deviceRef.current;
      deviceRef.current = null;
      if (!device) return;
      releaseOwned(device);
    },
    [stopScanning, closeControl, disposeSubscriptions, releaseOwned]
  );

  const finishPiece = useCallback(() => {
    const piece = pieceRef.current;
    if (piece.summaryBuilt) return;
    piece.summaryBuilt = true;
    clearOwnedChooser(deviceAttemptRef.current);
    closeControl();
    setPieceActive(false);
    setSummary({
      ...buildPM5Summary({
        ...piece,
        add1: piece.acceptedAdd1,
        add2: piece.acceptedAdd2,
      }),
      ...(lifecycleRef.current === 'recovery' ? { incomplete: true } : {}),
    });
    checkRef.current += 1;
    changeLifecycle('foreground');
    setStatus('finished');
  }, [closeControl, changeLifecycle, clearOwnedChooser]);

  // Subscribe to a connected PM5 for a fresh piece. Throws when 0031 cannot
  // be subscribed; the caller closes the link. Every callback belongs to
  // `attempt` and does nothing once another attempt has started.
  const startPiece = useCallback(
    async ({ device, chars, errors = {} }, attempt) => {
      pieceRef.current = freshPiece();
      saveRef.current = null;
      setSaveDraft(null);
      setSaved(null);
      const current = (fn) => (value) => {
        if (attemptRef.current === attempt) fn(value);
      };

      const onGeneralStatus = current((general) => {
        const piece = pieceRef.current;
        if (piece.summaryBuilt) return;
        // End states before any work belong to a previous PM5 workout.
        if (!piece.sawWork && isEndState(general.workoutState)) return;
        if (
          piece.sawWork &&
          (general.workoutState === PM5WorkoutState.waitToBegin ||
            general.workoutState === PM5WorkoutState.rearm) &&
          general.elapsedTime === 0 &&
          general.distance === 0
        ) {
          piece.add1 = null;
          piece.add2 = null;
          setStatus('connected');
          return;
        }
        const sample = mergeStatus(general, piece.add1, piece.add2);
        let result;
        if (trackerRef.current) {
          result = trackerRef.current.accept(
            sample,
            general.workoutType,
            Date.now()
          );
        } else if (piece.sawWork && piece.lastRawSample) {
          const previous = piece.lastRawSample;
          const timeBack = sample.elapsedTime < previous.elapsedTime;
          const distanceBack = sample.distance < previous.distance;
          const reset =
            isRestState(previous.workoutState) &&
            isWorkingState(sample.workoutState) &&
            timeBack &&
            distanceBack;
          if (general.workoutType !== piece.workoutType)
            result = { accepted: false, reason: 'workout-changed' };
          else if ((timeBack || distanceBack) && !reset)
            result = { accepted: false, reason: 'counters-regressed' };
        }
        if (result && !result.accepted) {
          if (piece.sawWork) {
            attemptRef.current += 1;
            clearOwnedChooser(attempt);
            closeControl();
            disposeSubscriptions();
            piece.add1 = piece.acceptedAdd1;
            piece.add2 = piece.acceptedAdd2;
            releaseOwned(device);
            deviceRef.current = null;
            setRecoveryReason(result.reason);
            changeLifecycle('recovery');
          }
          return;
        }
        if (trackerRef.current && result) {
          setSplitTracker(result.tracker);
        }
        readingRef.current += 1;
        if (
          lifecycleRef.current === 'checking' ||
          lifecycleRef.current === 'waiting'
        ) {
          checkRef.current += 1;
          changeLifecycle('foreground');
        }
        const previous = piece.lastRawSample;
        if (
          previous &&
          isRestState(previous.workoutState) &&
          isWorkingState(sample.workoutState) &&
          sample.elapsedTime < previous.elapsedTime &&
          sample.distance < previous.distance
        ) {
          piece.offsetTime += previous.elapsedTime;
          piece.offsetDistance += previous.distance;
        }
        piece.lastRawSample = sample;
        const totalSample = {
          ...sample,
          elapsedTime: sample.elapsedTime + piece.offsetTime,
          distance: sample.distance + piece.offsetDistance,
        };
        totalSample.elapsedStr = formatElapsed(totalSample.elapsedTime);
        streamStateRef.current = general.workoutState;
        setMetrics(totalSample);
        // Frozen once built, so a later 0039 is judged against the piece that ended.
        if (piece.summaryBuilt) return;
        piece.lastSample = totalSample;
        piece.acceptedAdd1 = piece.add1 && {
          ...piece.add1,
          elapsedTime: piece.add1.elapsedTime + piece.offsetTime,
        };
        piece.acceptedAdd2 = piece.add2 && {
          ...piece.add2,
          elapsedTime: piece.add2.elapsedTime + piece.offsetTime,
        };

        if (isWorkingState(sample.workoutState)) {
          if (!piece.sawWork) piece.workoutType = general.workoutType;
          piece.sawWork = true;
          setPieceActive(true);
          if (sample.rowingState === 1) {
            piece.samples.push(totalSample);
            if (sample.watts != null && sample.watts > piece.maxWatts) {
              piece.maxWatts = sample.watts;
            }
            setStatus('rowing');
          } else {
            setStatus('connected');
          }
        } else if (isEndState(sample.workoutState) && piece.sawWork) {
          finishPiece();
        } else {
          setStatus('connected');
        }
      });

      const onRowSummary = current((rowSummary) => {
        const piece = pieceRef.current;
        // A summary arriving before any work belongs to an earlier piece.
        if (!piece.sawWork) return;
        if (!piece.summaryBuilt) {
          piece.rowSummary = rowSummary;
          finishPiece();
          return;
        }
        // Already ended by a status packet or END. A 0039 without a valid
        // elapsed time cannot be matched to this piece, and one ending well
        // before the piece did is the next piece's; neither may overwrite an
        // unsaved summary.
        if (rowSummary.elapsedTime == null) return;
        const ref = summaryReference(piece.samples, piece.lastSample);
        if (ref && rowSummary.elapsedTime < ref.elapsedTime - REFINE_MARGIN_S) {
          return;
        }
        piece.rowSummary = rowSummary;
        // Refine only what 0039 carries.
        const refined = buildPM5Summary({
          ...piece,
          add1: piece.acceptedAdd1,
          add2: piece.acceptedAdd2,
        });
        setSummary((prev) =>
          prev
            ? {
                ...prev,
                elapsedTime: refined.elapsedTime,
                elapsedStr: refined.elapsedStr,
                distance: refined.distance,
                avgSpm: refined.avgSpm,
              }
            : prev
        );
      });

      deviceRef.current = device;
      deviceAttemptRef.current = attempt;

      const onDisconnect = current(() => {
        attemptRef.current += 1;
        clearOwnedChooser(attempt);
        closeControl();
        disposeSubscriptions();
        deviceRef.current = null;
        if (pieceRef.current.summaryBuilt) return;
        if (pieceRef.current.sawWork && lifecycleRef.current !== 'foreground') {
          pieceRef.current.add1 = pieceRef.current.acceptedAdd1;
          pieceRef.current.add2 = pieceRef.current.acceptedAdd2;
          setRecoveryReason('disconnected');
          changeLifecycle('recovery');
          return;
        }
        setPieceActive(false);
        setSplitTracker(null);
        setStatus('idle');
        setMetrics(null);
        pieceRef.current = freshPiece();
        changeLifecycle('foreground');
      });
      device.addEventListener('gattserverdisconnected', onDisconnect);
      subscriptionsRef.current.push(() =>
        device.removeEventListener?.('gattserverdisconnected', onDisconnect)
      );

      const retain = (dispose) => {
        if (typeof dispose !== 'function') return;
        if (attemptRef.current !== attempt) dispose();
        else subscriptionsRef.current.push(dispose);
      };

      retain(
        await subscribe(
          chars.generalStatus,
          parseGeneralStatus,
          onGeneralStatus
        )
      );
      if (attemptRef.current !== attempt) return;
      retain(
        await subscribeOptional(
          chars.additionalStatus1,
          errors.additionalStatus1,
          parseAdditionalStatus1,
          current((add1) => {
            pieceRef.current.add1 = add1;
          }),
          '0032'
        )
      );
      if (attemptRef.current !== attempt) return;
      retain(
        await subscribeOptional(
          chars.additionalStatus2,
          errors.additionalStatus2,
          parseAdditionalStatus2,
          current((add2) => {
            pieceRef.current.add2 = add2;
          }),
          '0033'
        )
      );
      if (attemptRef.current !== attempt) return;
      retain(
        await subscribeOptional(
          chars.workoutSummary,
          errors.workoutSummary,
          parseRowingSummary,
          onRowSummary,
          '0039'
        )
      );
    },
    [
      finishPiece,
      closeControl,
      changeLifecycle,
      disposeSubscriptions,
      releaseOwned,
      clearOwnedChooser,
    ]
  );

  // On Android, Connect opens the list of PM5s in range; in the browser it
  // opens the browser's own chooser, as before. connect({ simulated: preset })
  // skips both and runs the same piece on the lazy simulated PM5 (#909).
  const connect = useCallback(
    async (options) => {
      if (releaseRef.current) {
        if (!releaseRef.current.pending)
          releaseOwned(releaseRef.current.device);
        return;
      }
      const sim = options?.simulated;
      checkRef.current += 1;
      changeLifecycle('foreground');
      setRecoveryReason(null);
      closeControl();
      attemptRef.current += 1;
      const attempt = attemptRef.current;
      stopSim(deviceRef.current);
      setError(null);
      setErrorCode(null);
      setSummary(null);
      setSaved(null);
      setPieceActive(false);
      setSplitTracker(null);
      pieceRef.current = freshPiece();
      setSimulated(!!sim);
      if (!sim && Capacitor.isNativePlatform()) {
        rowsRef.current = [];
        setMonitors([]);
        setConnectingId(null);
        autoSkipRef.current = null;
        return beginScan();
      }
      setStatus('connecting');

      let device = null;
      try {
        const connected = sim
          ? (await import('../live-erg/sim/simPM5.js')).connectSimulatedPM5(sim)
          : await connectToPM5();
        device = connected.device;
        if (attempt !== attemptRef.current) {
          if (deviceRef.current !== device) disconnectPM5(device);
          return;
        }
        await startPiece(connected, attempt);
        if (attempt !== attemptRef.current || deviceRef.current !== device)
          return;
        if (!pieceRef.current.summaryBuilt) {
          sendReadyRef.current = true;
          setSendReady(true);
        }
        if (!sim && device?.id) writeLastPm5Id(device.id);

        // 0031 packets can land during the awaits above; don't clobber them.
        setStatus((prev) => (prev === 'connecting' ? 'connected' : prev));
      } catch (err) {
        if (attempt !== attemptRef.current) return;
        if (pieceRef.current.sawWork || pieceRef.current.summaryBuilt) {
          attemptRef.current += 1;
          closeControl();
          disposeSubscriptions();
          releaseOwned(device);
          deviceRef.current = null;
          if (!pieceRef.current.summaryBuilt) {
            setRecoveryReason('disconnected');
            changeLifecycle('recovery');
          }
          return;
        }
        // Only failures after the link is up are reported: before that the
        // rejection is usually the user dismissing the device chooser.
        if (device) {
          captureError(new Error('PM5 connection setup failed'), {
            source: sim ? 'pm5Sim' : 'pm5Bluetooth',
          });
          disconnectPM5(device);
          deviceRef.current = null;
        }
        setError(err.message);
        setErrorCode(typeof err.code === 'string' ? err.code : null);
        setStatus('error');
      }
    },
    [
      beginScan,
      startPiece,
      closeControl,
      releaseOwned,
      disposeSubscriptions,
      changeLifecycle,
    ]
  );

  // The user tapped a row. Only that id is ever connected, and further taps
  // are ignored until this attempt ends.
  const choose = useCallback(
    async (id) => {
      if (connectingRef.current || !choosingRef.current) return;
      if (!rowsRef.current.some((m) => m.id === id && !m.stale)) return;
      // A new generation, so a scan still starting behind the list (after a
      // failed connect) stops when it arrives instead of running on.
      genRef.current += 1;
      const gen = genRef.current;
      attemptRef.current += 1;
      closeControl();
      const attempt = attemptRef.current;
      connectingRef.current = id;
      setConnectingId(id);
      setError(null);
      setErrorCode(null);
      stopScanning();
      const abort = new window.AbortController();
      connectAbortRef.current = abort;

      // Failure keeps the rows and scans again, so the user can tap again.
      const backToList = (err) => {
        attemptRef.current += 1;
        connectAbortRef.current = null;
        connectingRef.current = null;
        setConnectingId(null);
        if (autoConnectingRef.current) {
          autoSkipRef.current = id;
          autoConnectingRef.current = false;
        }
        setError(err.message);
        setErrorCode(typeof err.code === 'string' ? err.code : null);
        if (releaseRef.current) {
          choosingRef.current = false;
          setStatus('error');
          return;
        }
        beginScan();
      };

      let connected;
      let released = false;
      try {
        connected = await connectToChosenPM5(id, {
          signal: abort.signal,
          onRelease: (deviceId, device) => {
            released = true;
            releaseOwned(device ?? deviceId);
          },
        });
      } catch (err) {
        if (gen === genRef.current) backToList(err);
        return;
      }
      if (gen !== genRef.current) {
        if (abort.signal.aborted) {
          if (
            !released &&
            deviceRef.current?.id !== id &&
            connectingRef.current !== id
          )
            releaseOwned(connected.device);
          return;
        }
        if (deviceRef.current !== connected.device)
          releaseOwned(connected.device);
        return;
      }
      try {
        await startPiece(connected, attempt);
      } catch (err) {
        if (gen !== genRef.current || attempt !== attemptRef.current) return;
        if (pieceRef.current.sawWork || pieceRef.current.summaryBuilt) {
          attemptRef.current += 1;
          closeControl();
          disposeSubscriptions();
          releaseOwned(connected.device);
          deviceRef.current = null;
          connectAbortRef.current = null;
          connectingRef.current = null;
          choosingRef.current = false;
          if (!pieceRef.current.summaryBuilt) {
            setRecoveryReason('disconnected');
            changeLifecycle('recovery');
          }
          return;
        }
        // Before the disconnect, whose event must not reset the list.
        attemptRef.current += 1;
        captureError(new Error('PM5 connection setup failed'), {
          source: 'pm5Bluetooth',
        });
        disposeSubscriptions();
        if (connected.device.gatt?.setConnected) {
          releaseOwned(connected.device);
          deviceRef.current = null;
          connectAbortRef.current = null;
          connectingRef.current = null;
          choosingRef.current = false;
          setConnectingId(null);
          setError(err.message);
          setErrorCode(PM5_CONNECT_FAILED);
          setStatus('error');
          return;
        }
        disconnectPM5(connected.device);
        deviceRef.current = null;
        if (gen !== genRef.current) return;
        const failed = new Error(err.message, { cause: err });
        failed.code = PM5_CONNECT_FAILED;
        backToList(failed);
        return;
      }
      if (attempt !== attemptRef.current) return;
      if (gen !== genRef.current) {
        // A newer attempt may already own this same shim device object.
        if (
          deviceRef.current !== connected.device ||
          deviceAttemptRef.current === attempt
        )
          releaseOwned(connected.device);
        if (
          deviceRef.current === connected.device &&
          deviceAttemptRef.current === attempt
        )
          deviceRef.current = null;
        return;
      }
      if (
        attempt !== attemptRef.current ||
        deviceRef.current !== connected.device
      )
        return;
      if (!pieceRef.current.summaryBuilt) {
        sendReadyRef.current = true;
        setSendReady(true);
      }
      stopScanning();
      connectAbortRef.current = null;
      connectingRef.current = null;
      choosingRef.current = false;
      autoConnectingRef.current = false;
      rowsRef.current = [];
      setMonitors([]);
      setConnectingId(null);
      writeLastPm5Id(id);
      // 0031 packets can land during the awaits above; don't clobber them.
      setStatus((prev) => (prev === 'choosing' ? 'connected' : prev));
    },
    [
      beginScan,
      startPiece,
      stopScanning,
      closeControl,
      disposeSubscriptions,
      releaseOwned,
      changeLifecycle,
    ]
  );

  useEffect(() => {
    chooseRef.current = choose;
  }, [choose]);

  const retryScan = useCallback(() => {
    if (releaseRef.current) {
      if (!releaseRef.current.pending) releaseOwned(releaseRef.current.device);
      return;
    }
    setError(null);
    setErrorCode(null);
    rowsRef.current = [];
    setMonitors([]);
    return beginScan();
  }, [beginScan, releaseOwned]);

  // Manual END: the PM5 may never send an end state (Just Row), so build the
  // summary from what has been seen rather than dropping the session.
  function finish() {
    finishPiece();
  }

  // The Disconnect button (#958) and Leave: a packet or disconnect event still
  // in flight belongs to the attempt that has gone and changes nothing, and
  // Connect starts clean. The last-used PM5 (#771) is kept.
  const disconnect = useCallback(() => {
    genRef.current += 1;
    stopScanning();
    connectAbortRef.current?.abort();
    clearOwnedChooser(deviceAttemptRef.current);
    connectAbortRef.current = null;
    connectingRef.current = null;
    choosingRef.current = false;
    autoConnectingRef.current = false;
    setConnectingId(null);
    attemptRef.current += 1;
    closeControl();
    disposeSubscriptions();
    releaseOwned(deviceRef.current);
    deviceRef.current = null;
    setPieceActive(false);
    setSplitTracker(null);
    setStatus('idle');
    setMetrics(null);
    setSimulated(false);
    setError(null);
    setErrorCode(null);
    checkRef.current += 1;
    changeLifecycle('foreground');
    setRecoveryReason(null);
    pieceRef.current = freshPiece();
    trackerRef.current = null;
    rowsRef.current = [];
    setMonitors([]);
  }, [
    closeControl,
    disposeSubscriptions,
    changeLifecycle,
    releaseOwned,
    clearOwnedChooser,
    stopScanning,
  ]);

  function reset() {
    if (saveRef.current?.state === 'saving') return;
    disconnect();
    saveRef.current = null;
    setSaveDraft(null);
    setSummary(null);
    setSaved(null);
    setError(null);
    setErrorCode(null);
  }

  return {
    status,
    metrics,
    summary,
    error,
    errorCode,
    pieceActive,
    splitTracker,
    setSplitTracker,
    preparePiece: updatePreparedWorkout,
    updatePreparedWorkout,
    installTracker,
    advanceClock,
    lifecycle,
    recoveryReason,
    checkAgain,
    checkUnconfirmed,
    releaseState,
    connect,
    disconnect,
    reset,
    finish,
    simulated,
    sendWorkout,
    sendBlock: ['idle', 'error', 'finished'].includes(status)
      ? 'not-connected'
      : simulated
        ? 'simulated'
        : !sendReady
          ? 'connecting'
          : PM5_SEND_STATES.running.includes(metrics?.workoutState)
            ? 'workout-running'
            : sending
              ? 'sending'
              : null,
    isSent: (workout) => {
      if (!lastSent || !keyForWorkout) return false;
      try {
        return keyForWorkout(workout) === lastSent;
      } catch {
        return false;
      }
    },
    hasSent: !!lastSent,
    saved,
    saveDraft,
    claimSave,
    settleSave,
    markSaved: setSaved,
    monitors,
    scanPhase,
    connectingId,
    locationOff,
    choose,
    retryScan,
    cancelScan: leaveList,
  };
}
