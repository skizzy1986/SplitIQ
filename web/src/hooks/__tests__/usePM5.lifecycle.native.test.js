import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createElement } from 'react';
import { render, renderHook, act } from '@testing-library/react';

// #882: the PM5 link outlives screen changes (PM5Provider), closes when its
// owner unmounts (AC2), and a new list first closes links the plugin still
// holds from an owner that went without closing them (AC4). The Android path,
// with pm5Scan and the plugin mocked as in usePM5.native.test.js.
const scan = vi.hoisted(() => ({
  check: vi.fn(),
  start: vi.fn(),
  connectChosen: vi.fn(),
}));
const ble = vi.hoisted(() => ({
  requestPermissions: vi.fn(),
  getConnectedDevices: vi.fn(),
  disconnect: vi.fn(),
}));
const disconnectPM5Mock = vi.hoisted(() => vi.fn());
const order = vi.hoisted(() => []);
const callbacks = vi.hoisted(() => ({}));
const appEvents = vi.hoisted(() => ({}));
const deviceEvents = vi.hoisted(() => ({}));

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => true, getPlatform: () => 'android' },
}));
vi.mock('@capacitor/app', () => ({
  App: {
    addListener: vi.fn((name, callback) => {
      appEvents[name] = callback;
      return Promise.resolve({ remove: vi.fn() });
    }),
  },
}));
vi.mock('@capgo/capacitor-bluetooth-low-energy', () => ({
  BluetoothLowEnergy: ble,
}));
vi.mock('../../services/pm5Scan', async () => {
  const actual = await vi.importActual('../../services/pm5Scan');
  return {
    ...actual,
    checkScanPrerequisites: (...args) => scan.check(...args),
    startPM5Scan: (...args) => scan.start(...args),
    connectToChosenPM5: (...args) => scan.connectChosen(...args),
  };
});
vi.mock('../../services/pm5Bluetooth', async () => {
  const actual = await vi.importActual('../../services/pm5Bluetooth');
  return {
    ...actual,
    subscribe: vi.fn(async (char, parser, callback) => {
      callbacks[char.id] = callback;
    }),
    disconnectPM5: (...args) => disconnectPM5Mock(...args),
  };
});
vi.mock('../../utils/sentry.js', () => ({ captureError: vi.fn() }));
vi.mock('../useAnchors.js', () => ({ useAnchors: () => ({ cp: null }) }));

import { usePM5 } from '../usePM5';
import PM5Provider from '../PM5Provider.jsx';
import { writeLastPm5Id } from '../../utils/pm5LastUsed.js';
import { createPieceTracker } from '../../live-erg/LiveErgSession.jsx';
import { createWorkout } from '../../live-erg/intervalModel.js';
import { subscribe } from '../../services/pm5Bluetooth';
import { captureError } from '../../utils/sentry.js';

const CHARS = {
  generalStatus: { id: '0031' },
  additionalStatus1: { id: '0032' },
  additionalStatus2: { id: '0033' },
  workoutSummary: { id: '0039' },
};

let onSighting;

function device(id = 'AA') {
  return {
    id,
    gatt: { connected: true, setConnected: vi.fn() },
    addEventListener: vi.fn((name, callback) => {
      deviceEvents[name] = callback;
    }),
  };
}

// Connect (opens the list), see the PM5, choose it.
async function connectTo(result, id = 'AA') {
  await act(async () => {
    await result.current.connect();
  });
  act(() => onSighting({ deviceId: id, name: 'PM5 1 Row' }));
  await act(async () => {
    await result.current.choose(id);
  });
}

beforeEach(() => {
  vi.mocked(captureError).mockClear();
  Object.keys(callbacks).forEach((key) => delete callbacks[key]);
  Object.keys(appEvents).forEach((key) => delete appEvents[key]);
  Object.keys(deviceEvents).forEach((key) => delete deviceEvents[key]);
  vi.useFakeTimers();
  window.localStorage.clear();
  order.length = 0;
  scan.check.mockReset().mockImplementation(async () => {
    order.push('check');
    return { locationOff: false };
  });
  scan.start.mockReset().mockImplementation(async (fn) => {
    order.push('scan');
    onSighting = fn;
    return vi.fn();
  });
  scan.connectChosen.mockReset().mockImplementation(async (id) => {
    order.push(`connect ${id}`);
    return { device: device(id), chars: CHARS, errors: {} };
  });
  ble.requestPermissions.mockReset().mockResolvedValue({});
  ble.getConnectedDevices.mockReset().mockResolvedValue({ devices: [] });
  ble.disconnect.mockReset().mockImplementation(async ({ deviceId }) => {
    order.push(`close ${deviceId}`);
  });
  disconnectPM5Mock.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('#996 Android recording lifecycle', () => {
  it.each(
    ['start', 'stop'].flatMap((phase) =>
      [false, true].map((before) => [phase, before])
    )
  )(
    'cancels a waiting second scan while %s is pending; third requested before release: %s',
    async (phase, before) => {
      const { result } = renderHook(() => usePM5());
      let release;
      const gate = new Promise((resolve) => {
        release = resolve;
      });
      const firstStop = vi.fn(() =>
        phase === 'stop' ? gate : Promise.resolve()
      );
      const thirdStop = vi.fn();
      scan.start
        .mockImplementationOnce((callback) => {
          onSighting = callback;
          return phase === 'start'
            ? gate.then(() => firstStop)
            : Promise.resolve(firstStop);
        })
        .mockImplementationOnce(async (callback) => {
          onSighting = callback;
          return thirdStop;
        });
      let first;
      act(() => {
        first = result.current.connect();
      });
      if (phase === 'stop')
        await act(async () => {
          await first;
        });
      else await act(async () => {});
      act(() => result.current.disconnect());
      let second;
      act(() => {
        second = result.current.connect();
      });
      await act(async () => {});
      act(() => result.current.disconnect());
      let third;
      if (before) {
        act(() => {
          third = result.current.connect();
        });
        await act(async () => {});
      }
      expect(scan.start).toHaveBeenCalledTimes(1);
      await act(async () => {
        release();
        await first;
        await second;
      });
      if (!before)
        act(() => {
          third = result.current.connect();
        });
      await act(async () => {
        await third;
      });
      expect(scan.start).toHaveBeenCalledTimes(2);
      expect(firstStop).toHaveBeenCalledOnce();
      expect(thirdStop).not.toHaveBeenCalled();
      act(() => onSighting({ deviceId: 'AA', name: 'PM5 1 Row' }));
      await act(async () => {
        await result.current.choose('AA');
      });
      expect(result.current.status).toBe('connected');
    }
  );
  it('reports a failed scan stop and allows a replacement after it settles', async () => {
    const { result } = renderHook(() => usePM5());
    scan.start.mockImplementationOnce(async (callback) => {
      onSighting = callback;
      return vi.fn().mockRejectedValue(new Error('private device AA'));
    });
    await act(async () => {
      await result.current.connect();
    });
    await act(async () => {
      result.current.disconnect();
    });
    expect(captureError).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'PM5 scan stop failed' }),
      { source: 'usePM5', step: 'scanStop' }
    );
    await connectTo(result);
    expect(result.current.status).toBe('connected');
  });
  it('does not close a newer link when an older stale-link lookup returns late', async () => {
    const { result } = renderHook(() => usePM5());
    let settle;
    ble.getConnectedDevices.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          settle = resolve;
        })
    );
    let old;
    act(() => {
      old = result.current.connect();
    });
    await act(async () => {});
    act(() => result.current.disconnect());
    await connectTo(result);
    act(() =>
      callbacks['0031']({
        elapsedTime: 2,
        distance: 8,
        workoutType: 8,
        workoutState: 5,
        rowingState: 1,
      })
    );
    await act(async () => {
      settle({ devices: [{ deviceId: 'AA' }] });
      await old;
    });
    expect(ble.disconnect).not.toHaveBeenCalled();
    expect(result.current.status).toBe('rowing');
  });

  it.each(['cancel', 'pause'])(
    'releases once when %s interrupts pending primary setup',
    async (action) => {
      const { result } = renderHook(() => usePM5());
      let settle;
      vi.mocked(subscribe).mockImplementationOnce((char, parser, callback) => {
        callbacks[char.id] = callback;
        return new Promise((resolve) => {
          settle = resolve;
        });
      });
      await act(async () => {
        await result.current.connect();
      });
      act(() => onSighting({ deviceId: 'AA', name: 'PM5 1 Row' }));
      let old;
      act(() => {
        old = result.current.choose('AA');
      });
      await act(async () => {});
      await act(async () => {
        if (action === 'cancel') result.current.cancelScan();
        else appEvents.pause();
      });
      expect(ble.disconnect).toHaveBeenCalledTimes(1);
      await connectTo(result);
      const dispose = vi.fn();
      await act(async () => {
        settle(dispose);
        await old;
      });
      expect(dispose).toHaveBeenCalledOnce();
      expect(ble.disconnect).toHaveBeenCalledTimes(1);
      expect(result.current.status).toBe('connected');
    }
  );
  it('ignores a late prerequisite result after exit', async () => {
    const { result } = renderHook(() => usePM5());
    let settle;
    ble.getConnectedDevices.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          settle = resolve;
        })
    );
    let opening;
    act(() => {
      opening = result.current.connect();
    });
    await act(async () => {});
    act(() => result.current.disconnect());
    await act(async () => {
      settle({ devices: [] });
      await opening;
    });
    expect(scan.start).not.toHaveBeenCalled();
    expect(result.current.status).toBe('idle');
    await connectTo(result);
    expect(result.current.status).toBe('connected');
  });
  it.each([false, true])(
    'does not overlap a late scan stop (rejects: %s)',
    async (rejectStop) => {
      const { result } = renderHook(() => usePM5());
      let finishScan, sight;
      const stop = rejectStop
        ? vi.fn().mockRejectedValue(new Error('private AA'))
        : vi.fn();
      scan.start.mockImplementationOnce((callback) => {
        sight = callback;
        return new Promise((resolve) => {
          finishScan = () => resolve(stop);
        });
      });
      let opening;
      act(() => {
        opening = result.current.connect();
      });
      await act(async () => {});
      act(() => result.current.disconnect());
      act(() => sight({ deviceId: 'AA', name: 'PM5 1 Row' }));
      let replacement;
      act(() => {
        replacement = result.current.connect();
      });
      await act(async () => {});
      expect(scan.start).toHaveBeenCalledTimes(1);
      await act(async () => {
        finishScan();
        await opening;
        await replacement;
      });
      expect(stop).toHaveBeenCalledOnce();
      if (rejectStop)
        expect(captureError).toHaveBeenCalledWith(
          expect.objectContaining({ message: 'PM5 scan stop failed' }),
          { source: 'usePM5', step: 'scanStop' }
        );
      expect(scan.connectChosen).not.toHaveBeenCalled();
      act(() => onSighting({ deviceId: 'AA', name: 'PM5 1 Row' }));
      await act(async () => {
        await result.current.choose('AA');
      });
      expect(result.current.status).toBe('connected');
    }
  );

  it.each([true, false])(
    'ignores an obsolete connect result after same-device reuse (released: %s)',
    async (released) => {
      const { result } = renderHook(() => usePM5());
      const owned = device('AA');
      let finishOld;
      scan.connectChosen.mockImplementationOnce(
        (id, { signal, onRelease }) =>
          new Promise((resolve) => {
            finishOld = () =>
              resolve({ device: owned, chars: CHARS, errors: {} });
            if (released)
              signal.addEventListener('abort', () => onRelease(id, owned));
          })
      );
      await act(async () => {
        await result.current.connect();
      });
      act(() => onSighting({ deviceId: 'AA', name: 'PM5 1 Row' }));
      let old;
      act(() => {
        old = result.current.choose('AA');
      });
      await act(async () => {
        result.current.disconnect();
      });
      expect(ble.disconnect).toHaveBeenCalledTimes(released ? 1 : 0);
      scan.connectChosen.mockResolvedValueOnce({
        device: owned,
        chars: CHARS,
        errors: {},
      });
      await connectTo(result);
      await act(async () => {
        finishOld();
        await old;
      });
      expect(ble.disconnect).toHaveBeenCalledTimes(released ? 1 : 0);
      expect(result.current.status).toBe('connected');
    }
  );
  it('allows a fresh selection after explicit Leave while optional startup is pending', async () => {
    const { result } = renderHook(() => usePM5());
    let settle;
    vi.mocked(subscribe)
      .mockImplementationOnce(async (char, parser, callback) => {
        callbacks[char.id] = callback;
      })
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            settle = resolve;
          })
      );
    await act(async () => {
      await result.current.connect();
    });
    act(() => onSighting({ deviceId: 'AA', name: 'PM5 1 Row' }));
    let old;
    act(() => {
      old = result.current.choose('AA');
    });
    await act(async () => {});
    act(() => {
      callbacks['0031']({
        elapsedTime: 120,
        distance: 500,
        workoutType: 8,
        workoutState: 5,
        rowingState: 1,
      });
      callbacks['0031']({
        elapsedTime: 120,
        distance: 500,
        workoutType: 8,
        workoutState: 3,
        rowingState: 0,
      });
      appEvents.pause();
    });
    ble.getConnectedDevices.mockResolvedValue({
      devices: [{ deviceId: 'AA' }],
    });
    await act(async () => {
      appEvents.resume();
    });
    act(() =>
      callbacks['0031']({
        elapsedTime: 120,
        distance: 500,
        workoutType: 8,
        workoutState: 3,
        rowingState: 0,
      })
    );
    ble.getConnectedDevices.mockResolvedValue({ devices: [] });
    await act(async () => {
      result.current.disconnect();
    });
    await connectTo(result);
    const dispose = vi.fn();
    await act(async () => {
      settle(dispose);
      await old;
    });
    expect(dispose).toHaveBeenCalledOnce();
    expect(result.current.status).toBe('connected');
  });

  it.each(['leave', 'drop'])(
    'does not treat an idle app switch after %s as part of the next recording',
    async (exit) => {
      const { result } = renderHook(() => usePM5());
      await connectTo(result);
      act(() =>
        callbacks['0031']({
          elapsedTime: 120,
          distance: 500,
          workoutType: 8,
          workoutState: 5,
          rowingState: 1,
        })
      );
      await act(async () => {
        if (exit === 'leave') result.current.disconnect();
        else deviceEvents.gattserverdisconnected();
      });
      act(() => {
        appEvents.pause();
        appEvents.resume();
      });
      expect(result.current.lifecycle).toBe('foreground');
      await connectTo(result);
      act(() =>
        callbacks['0031']({
          elapsedTime: 2,
          distance: 8,
          workoutType: 8,
          workoutState: 5,
          rowingState: 1,
        })
      );
      act(() => deviceEvents.gattserverdisconnected());
      expect(result.current.status).toBe('idle');
      expect(result.current.lifecycle).toBe('foreground');
      expect(result.current.summary).toBeNull();
    }
  );
  it.each([false, true])(
    'retains work or summary after required startup rejects (ended: %s)',
    async (ended) => {
      const { result } = renderHook(() => usePM5());
      let rejectStart;
      vi.mocked(subscribe).mockImplementationOnce((char, parser, callback) => {
        callbacks[char.id] = callback;
        return new Promise((_, reject) => {
          rejectStart = reject;
        });
      });
      await act(async () => {
        await result.current.connect();
      });
      act(() => onSighting({ deviceId: 'AA', name: 'PM5 1 Row' }));
      let choosing;
      act(() => {
        choosing = result.current.choose('AA');
      });
      await act(async () => {});
      act(() => {
        callbacks['0031']({
          elapsedTime: 120,
          distance: 500,
          workoutType: 8,
          workoutState: 5,
          rowingState: 1,
        });
        if (ended)
          callbacks['0031']({
            elapsedTime: 120,
            distance: 500,
            workoutType: 8,
            workoutState: 10,
            rowingState: 0,
          });
      });
      await act(async () => {
        rejectStart(new Error('startup failed'));
        await choosing;
      });
      if (!ended) {
        expect(result.current.lifecycle).toBe('recovery');
        act(() => result.current.finish());
      }
      expect(result.current.summary).toMatchObject({
        elapsedTime: 120,
        distance: 500,
      });
      await act(async () => {
        result.current.reset();
      });
      await connectTo(result);
      expect(result.current.status).toBe('connected');
    }
  );
  it.each(['counter', 'type'])(
    'preserves legacy work on a conflicting %s reading',
    async (conflict) => {
      const { result } = renderHook(() => usePM5());
      await connectTo(result);
      act(() => {
        callbacks['0031']({
          elapsedTime: 120,
          distance: 500,
          workoutType: 8,
          workoutState: 5,
          rowingState: 1,
        });
        appEvents.pause();
      });
      ble.getConnectedDevices.mockResolvedValue({
        devices: [{ deviceId: 'AA' }],
      });
      await act(async () => {
        appEvents.resume();
      });
      await act(async () =>
        callbacks['0031']({
          elapsedTime: conflict === 'counter' ? 119 : 121,
          distance: conflict === 'counter' ? 499 : 504,
          workoutType: conflict === 'type' ? 0 : 8,
          workoutState: 5,
          rowingState: 1,
        })
      );
      expect(result.current.lifecycle).toBe('recovery');
      expect(result.current.metrics.distance).toBe(500);
      act(() => result.current.finish());
      expect(result.current.summary).toMatchObject({
        elapsedTime: 120,
        distance: 500,
        incomplete: true,
      });
    }
  );

  it.each(['drop', 'missing', 'conflict', 'end'])(
    'permits a fresh chooser after %s while optional startup remains pending',
    async (outcome) => {
      const { result } = renderHook(() => usePM5());
      let settle;
      vi.mocked(subscribe)
        .mockImplementationOnce(async (char, parser, callback) => {
          callbacks[char.id] = callback;
        })
        .mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              settle = resolve;
            })
        );
      await act(async () => {
        await result.current.connect();
      });
      act(() => onSighting({ deviceId: 'AA', name: 'PM5 1 Row' }));
      let old;
      act(() => {
        old = result.current.choose('AA');
      });
      await act(async () => {});
      act(() => {
        callbacks['0031']({
          elapsedTime: 120,
          distance: 500,
          workoutType: 8,
          workoutState: 5,
          rowingState: 1,
        });
        appEvents.pause();
      });
      if (outcome === 'missing')
        await act(async () => {
          appEvents.resume();
        });
      else if (outcome === 'conflict')
        await act(async () => {
          callbacks['0031']({
            elapsedTime: 121,
            distance: 504,
            workoutType: 0,
            workoutState: 5,
            rowingState: 1,
          });
        });
      else if (outcome === 'end')
        act(() => {
          callbacks['0031']({
            elapsedTime: 120,
            distance: 500,
            workoutType: 8,
            workoutState: 10,
            rowingState: 0,
          });
          deviceEvents.gattserverdisconnected();
        });
      else act(() => deviceEvents.gattserverdisconnected());
      await act(async () => {
        if (outcome !== 'end') result.current.finish();
        result.current.reset();
      });
      await connectTo(result);
      expect(result.current.status).toBe('connected');
      const lateDispose = vi.fn();
      await act(async () => {
        settle(lateDispose);
        await old;
      });
      expect(lateDispose).toHaveBeenCalledOnce();
      expect(result.current.status).toBe('connected');
    }
  );
  it('blocks a new scan until native release is confirmed even if the connect promise never settles', async () => {
    const { result } = renderHook(() => usePM5());
    let settleRelease;
    ble.disconnect.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          settleRelease = resolve;
        })
    );
    const owned = device('AA');
    scan.connectChosen.mockImplementationOnce(
      (id, { signal, onRelease }) =>
        new Promise((_, reject) => {
          signal.addEventListener('abort', () => {
            onRelease(id, owned);
            const err = new Error('aborted');
            err.name = 'AbortError';
            reject(err);
          });
        })
    );
    await act(async () => {
      await result.current.connect();
    });
    act(() => onSighting({ deviceId: 'AA', name: 'PM5 1 Row' }));
    let choosing;
    act(() => {
      choosing = result.current.choose('AA');
    });
    await act(async () => {
      appEvents.pause();
      await choosing;
    });
    expect(result.current.releaseState).toBe('pending');
    expect(ble.disconnect).toHaveBeenCalledTimes(1);
    await act(async () => {
      await result.current.connect();
    });
    expect(scan.start).toHaveBeenCalledTimes(1);
    await act(async () => {
      settleRelease();
    });
    expect(result.current.releaseState).toBe('idle');
    await act(async () => {
      await result.current.connect();
    });
    expect(scan.start).toHaveBeenCalledTimes(2);
  });
  it('freezes the trusted record on a mid-piece workout type conflict', async () => {
    const { result } = renderHook(() => usePM5());
    act(() => result.current.installTracker(createPieceTracker));
    await connectTo(result);
    const feed = callbacks['0031'];
    await act(async () => {
      feed({
        elapsedTime: 10,
        distance: 40,
        workoutType: 8,
        workoutState: 5,
        rowingState: 1,
      });
      feed({
        elapsedTime: 11,
        distance: 44,
        workoutType: 0,
        workoutState: 5,
        rowingState: 1,
      });
    });
    expect(result.current.lifecycle).toBe('recovery');
    expect(result.current.recoveryReason).toBe('workout-changed');
    act(() =>
      feed({
        elapsedTime: 12,
        distance: 48,
        workoutType: 8,
        workoutState: 5,
        rowingState: 1,
      })
    );
    act(() => result.current.finish());
    expect(result.current.summary).toMatchObject({
      elapsedTime: 10,
      distance: 40,
      incomplete: true,
    });
  });
  it('reports a rejected status check without exposing native error details', async () => {
    const { result } = renderHook(() => usePM5());
    await connectTo(result);
    ble.getConnectedDevices.mockRejectedValueOnce(
      new Error('private device AA')
    );
    await act(async () => {
      callbacks['0031']({
        elapsedTime: 10,
        distance: 40,
        workoutType: 8,
        workoutState: 5,
        rowingState: 1,
      });
      appEvents.pause();
      appEvents.resume();
    });
    expect(result.current.lifecycle).toBe('waiting');
    expect(result.current.checkUnconfirmed).toBe(true);
    expect(captureError).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'PM5 status check failed' }),
      { source: 'usePM5', step: 'statusCheck' }
    );
    expect(
      captureError.mock.calls.map(([error]) => error.message).join()
    ).not.toContain('AA');
  });

  it('recovers retained work when a current check finds the owned device missing', async () => {
    const { result } = renderHook(() => usePM5());
    await connectTo(result);
    await act(async () => {
      callbacks['0031']({
        elapsedTime: 10,
        distance: 40,
        workoutType: 8,
        workoutState: 5,
        rowingState: 1,
      });
      appEvents.pause();
      appEvents.resume();
    });
    expect(result.current.lifecycle).toBe('recovery');
    expect(result.current.metrics.distance).toBe(40);
    expect(ble.disconnect).toHaveBeenCalledTimes(1);
  });
  it('supersedes an in-flight status check on another resume', async () => {
    const { result } = renderHook(() => usePM5());
    await connectTo(result);
    let first, second;
    ble.getConnectedDevices
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            first = resolve;
          })
      )
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            second = resolve;
          })
      );
    act(() => {
      callbacks['0031']({
        elapsedTime: 10,
        distance: 40,
        workoutType: 8,
        workoutState: 5,
        rowingState: 1,
      });
      appEvents.pause();
      appEvents.resume();
      appEvents.resume();
    });
    await act(async () => {
      first({ devices: [] });
    });
    expect(result.current.lifecycle).toBe('checking');
    expect(ble.disconnect).not.toHaveBeenCalled();
    await act(async () => {
      second({ devices: [{ deviceId: 'AA' }] });
    });
    expect(result.current.lifecycle).toBe('waiting');
    expect(result.current.metrics.distance).toBe(40);
    ble.getConnectedDevices
      .mockClear()
      .mockResolvedValue({ devices: [{ deviceId: 'AA' }] });
    await act(async () => {
      appEvents.resume();
    });
    expect(ble.getConnectedDevices).toHaveBeenCalledOnce();
    act(() =>
      callbacks['0031']({
        elapsedTime: 11,
        distance: 44,
        workoutType: 8,
        workoutState: 5,
        rowingState: 1,
      })
    );
    expect(result.current.lifecycle).toBe('foreground');
    act(() => appEvents.resume());
    expect(ble.getConnectedDevices).toHaveBeenCalledOnce();
  });

  it('ignores a previous logged workout before preparing and starting new work', async () => {
    const { result } = renderHook(() => usePM5());
    act(() => result.current.installTracker(createPieceTracker));
    await connectTo(result);
    const feed = (elapsedTime, distance, workoutType, workoutState) =>
      callbacks['0031']({
        elapsedTime,
        distance,
        workoutType,
        workoutState,
        rowingState: 1,
      });
    act(() => {
      feed(300, 1250, 0, 12);
      feed(0, 0, 8, 0);
    });
    expect(result.current.status).toBe('connected');
    expect(result.current.sendBlock).toBeNull();
    expect(result.current.splitTracker.phase).toBe('ready');
    const plan = createWorkout({
      type: 'int',
      ints: [{ work: 500, unit: 'm', rest: 0, watts: 200, rate: 24 }],
    });
    expect(result.current.updatePreparedWorkout(plan)).toBe(true);
    act(() => feed(1, 4, 8, 5));
    expect(result.current.lifecycle).toBe('foreground');
    expect(result.current.splitTracker.phase).toBe('work');
    expect(result.current.metrics.distance).toBe(4);
  });
  it('serialises native release after a pre-work subscription failure', async () => {
    const { result } = renderHook(() => usePM5());
    vi.mocked(subscribe).mockRejectedValueOnce(new Error('private device AA'));
    let finishRelease;
    ble.disconnect.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishRelease = resolve;
        })
    );
    await connectTo(result);
    expect(result.current.status).toBe('error');
    expect(result.current.releaseState).toBe('pending');
    expect(scan.start).toHaveBeenCalledTimes(1);
    await act(async () => {
      await result.current.connect();
    });
    expect(scan.start).toHaveBeenCalledTimes(1);
    await act(async () => {
      finishRelease();
    });
    expect(result.current.releaseState).toBe('idle');
  });
  it('reduces all batched status transitions before END', async () => {
    const { result } = renderHook(() => usePM5());
    act(() => result.current.installTracker(createPieceTracker));
    await connectTo(result);
    act(() => {
      for (const [elapsedTime, distance, workoutState] of [
        [2, 8, 5],
        [240, 1000, 5],
        [240, 1000, 3],
        [241, 1004, 5],
        [250, 1040, 5],
        [250, 1040, 10],
      ]) {
        callbacks['0031']({
          elapsedTime,
          distance,
          workoutType: 8,
          workoutState,
          rowingState: 1,
        });
      }
    });
    expect(result.current.status).toBe('finished');
    expect(result.current.splitTracker.splits).toHaveLength(2);
    expect(result.current.summary).toMatchObject({
      elapsedTime: 250,
      distance: 1040,
    });
  });

  it('freezes the plan on work and advances phone rest by its receipt deadline', () => {
    const plan = createWorkout({
      type: 'int',
      ints: [
        { work: 500, unit: 'm', rest: 30, watts: 200, rate: 24 },
        { work: 500, unit: 'm', rest: 0, watts: 200, rate: 24 },
      ],
    });
    const tracker = createPieceTracker(plan);
    expect(tracker.updatePlan(plan)).toBe(true);
    tracker.accept({ elapsedTime: 0, distance: 0, workoutState: 1 }, 0, 1000);
    expect(tracker.updatePlan(plan)).toBe(false);
    tracker.accept(
      { elapsedTime: 125, distance: 500, workoutState: 1 },
      0,
      10000
    );
    expect(tracker.snapshot().restEndsAt).toBe(40000);
    expect(tracker.advance(41000)).toMatchObject({
      phase: 'work',
      awaitingBase: true,
    });
  });
  it('blocks replacement during release and retries only after each settled failure', async () => {
    const { result } = renderHook(() => usePM5());
    await connectTo(result);
    let rejectRelease;
    ble.disconnect.mockReset().mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          rejectRelease = reject;
        })
    );
    act(() => result.current.disconnect());
    await act(async () => {});
    expect(result.current.releaseState).toBe('pending');
    await act(async () => {
      vi.advanceTimersByTime(5000);
    });
    expect(result.current.releaseState).toBe('pending');
    await act(async () => {
      await result.current.connect();
    });
    expect(ble.disconnect).toHaveBeenCalledTimes(1);
    await act(async () => {
      rejectRelease(new Error('private device AA'));
    });
    expect(result.current.releaseState).toBe('failed');
    expect(captureError.mock.lastCall[0].message).not.toContain('AA');
    ble.disconnect.mockRejectedValueOnce(new Error('private device AA'));
    await act(async () => {
      await result.current.connect();
    });
    expect(result.current.releaseState).toBe('failed');
    ble.disconnect.mockResolvedValueOnce();
    await act(async () => {
      await result.current.connect();
    });
    expect(result.current.releaseState).toBe('idle');
    expect(ble.disconnect).toHaveBeenCalledTimes(3);
  });

  it('claims save synchronously, holds the frozen draft and rejects stale completion', () => {
    const { result } = renderHook(() => usePM5());
    let claim;
    const first = { ownerId: 'A', generation: 1, label: 'first' };
    act(() => {
      claim = result.current.claimSave(first);
      expect(
        result.current.claimSave({ ...first, label: 'second' })
      ).toBeNull();
      result.current.reset();
    });
    expect(result.current.saved).toBe('saving');
    act(() => result.current.settleSave(claim, 'failed'));
    let retry;
    act(() => {
      retry = result.current.claimSave({ ...first, label: 'second' });
    });
    expect(retry.draft.label).toBe('first');
    act(() => result.current.settleSave(retry, 'queued'));
    act(() => result.current.reset());
    expect(result.current.settleSave(claim, 'saved')).toBe(false);
  });

  it('disposes a notification handle that resolves after its attempt is cancelled', async () => {
    const { result } = renderHook(() => usePM5());
    let finishSubscribe;
    const dispose = vi.fn();
    vi.mocked(subscribe).mockImplementationOnce((char, parser, callback) => {
      callbacks[char.id] = callback;
      return new Promise((resolve) => {
        finishSubscribe = () => resolve(dispose);
      });
    });
    await act(async () => {
      await result.current.connect();
    });
    act(() => onSighting({ deviceId: 'AA', name: 'PM5 1 Row' }));
    let opening;
    act(() => {
      opening = result.current.choose('AA');
    });
    await act(async () => {});
    const oldCallback = callbacks['0031'];
    act(() => result.current.disconnect());
    await act(async () => {
      finishSubscribe();
      await opening;
    });
    expect(dispose).toHaveBeenCalledOnce();
    act(() =>
      oldCallback({
        elapsedTime: 9,
        distance: 40,
        workoutType: 8,
        workoutState: 5,
        rowingState: 1,
      })
    );
    expect(result.current.metrics).toBeNull();
  });
  it.each([false, true])(
    'ignores zeroed idle after work while retaining a prepared tracker (pause: %s)',
    async (pause) => {
      const { result } = renderHook(() => usePM5());
      act(() => result.current.installTracker(createPieceTracker));
      await connectTo(result);
      const feed = (elapsedTime, distance, workoutState) =>
        callbacks['0031']({
          elapsedTime,
          distance,
          workoutType: 8,
          workoutState,
          rowingState: 1,
        });
      act(() => {
        feed(120, 500, 5);
        if (pause) appEvents.pause();
        callbacks['0032']({
          elapsedTime: 0,
          strokeRate: 99,
          currentPace: 1000,
        });
        feed(0, 0, 0);
      });
      expect(result.current.lifecycle).toBe(
        pause ? 'background' : 'foreground'
      );
      expect(result.current.metrics).toMatchObject({
        elapsedTime: 120,
        distance: 500,
      });
      expect(result.current.splitTracker.sample.elapsedTime).toBe(120);
      await act(async () => {
        feed(119, 499, 5);
      });
      expect(result.current.lifecycle).toBe('recovery');
      act(() => result.current.finish());
      expect(result.current.summary).toMatchObject({
        elapsedTime: 120,
        distance: 500,
        incomplete: true,
      });
      expect(result.current.summary.avgSpm).not.toBe(99);
    }
  );
  it('offers a retry after a timed-out check and ignores its obsolete result', async () => {
    const { result } = renderHook(() => usePM5());
    await connectTo(result);
    let oldResult;
    ble.getConnectedDevices.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          oldResult = resolve;
        })
    );
    act(() => {
      callbacks['0031']({
        elapsedTime: 10,
        distance: 40,
        workoutType: 8,
        workoutState: 5,
        rowingState: 1,
      });
      appEvents.pause();
      appEvents.resume();
    });
    await act(async () => {
      vi.advanceTimersByTime(5000);
    });
    expect(result.current.lifecycle).toBe('waiting');
    expect(result.current.checkUnconfirmed).toBe(true);
    expect(captureError).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'PM5 status check failed' }),
      { source: 'usePM5', step: 'statusCheck' }
    );
    ble.getConnectedDevices.mockResolvedValue({
      devices: [{ deviceId: 'AA' }],
    });
    await act(async () => {
      await result.current.checkAgain();
    });
    expect(result.current.lifecycle).toBe('waiting');
    expect(result.current.checkUnconfirmed).toBe(false);
    await act(async () => {
      oldResult({ devices: [] });
    });
    expect(result.current.lifecycle).toBe('waiting');
    act(() =>
      callbacks['0031']({
        elapsedTime: 11,
        distance: 44,
        workoutType: 8,
        workoutState: 5,
        rowingState: 1,
      })
    );
    expect(result.current.lifecycle).toBe('foreground');
  });

  it.each(['manual', 'drop', 'summary'])(
    'retains totals across repeated observed resets: %s',
    async (ending) => {
      const { result } = renderHook(() => usePM5());
      await connectTo(result);
      const feed = (elapsedTime, distance, workoutState) =>
        callbacks['0031']({
          elapsedTime,
          distance,
          workoutType: 8,
          workoutState,
          rowingState: 1,
        });
      act(() => {
        feed(240, 1000, 5);
        feed(240, 1000, 3);
        feed(1, 4, 5);
        feed(50, 200, 5);
        feed(50, 200, 3);
        feed(1, 4, 5);
      });
      expect(result.current.metrics).toMatchObject({
        elapsedTime: 291,
        distance: 1204,
      });
      act(() => {
        if (ending === 'drop') {
          appEvents.pause();
          deviceEvents.gattserverdisconnected();
          result.current.finish();
        } else if (ending === 'summary') {
          callbacks['0039']({ elapsedTime: 292, distance: 1208 });
        } else result.current.finish();
      });
      expect(result.current.summary).toMatchObject(
        ending === 'summary'
          ? { elapsedTime: 292, distance: 1208 }
          : { elapsedTime: 291, distance: 1204 }
      );
    }
  );
  it('retains rest through pause and resumes on an accepted reading', async () => {
    const { result } = renderHook(() => usePM5());
    await connectTo(result);
    act(() => {
      callbacks['0031']({
        elapsedTime: 240,
        distance: 1000,
        workoutType: 8,
        workoutState: 5,
        rowingState: 1,
      });
      callbacks['0031']({
        elapsedTime: 240,
        distance: 1000,
        workoutType: 8,
        workoutState: 3,
        rowingState: 0,
      });
      appEvents.pause();
    });
    expect(result.current.lifecycle).toBe('background');
    expect(result.current.metrics.distance).toBe(1000);
    ble.getConnectedDevices.mockResolvedValue({
      devices: [{ deviceId: 'AA' }],
    });
    await act(async () => {
      appEvents.resume();
    });
    expect(result.current.lifecycle).toBe('waiting');
    act(() =>
      callbacks['0031']({
        elapsedTime: 241,
        distance: 1004,
        workoutType: 8,
        workoutState: 5,
        rowingState: 1,
      })
    );
    expect(result.current.lifecycle).toBe('foreground');
    expect(result.current.metrics.distance).toBe(1004);
  });

  it('retains work on a drop and repeated pause, then builds an incomplete summary', async () => {
    const { result } = renderHook(() => usePM5());
    await connectTo(result);
    act(() => {
      callbacks['0031']({
        elapsedTime: 240,
        distance: 1000,
        workoutType: 8,
        workoutState: 5,
        rowingState: 1,
      });
      appEvents.pause();
      deviceEvents.gattserverdisconnected();
    });
    expect(result.current.lifecycle).toBe('recovery');
    act(() => appEvents.pause());
    expect(result.current.lifecycle).toBe('recovery');
    act(() => result.current.finish());
    expect(result.current.summary).toMatchObject({
      distance: 1000,
      incomplete: true,
    });
  });
});

describe('usePM5 on Android: unmount closes the link (#882 AC2)', () => {
  it('unmounting while connected closes the device and the native link', async () => {
    const { result, unmount } = renderHook(() => usePM5());
    await connectTo(result);
    expect(result.current.status).toBe('connected');
    const linked = disconnectPM5Mock.mock.calls.length;
    ble.disconnect.mockClear();

    await act(async () => {
      unmount();
    });

    expect(disconnectPM5Mock).toHaveBeenCalledTimes(linked);
    expect(ble.disconnect).toHaveBeenCalledTimes(1);
    expect(ble.disconnect).toHaveBeenCalledWith({ deviceId: 'AA' });
  });

  it('unmounting with nothing connected closes nothing', async () => {
    const { unmount } = renderHook(() => usePM5());
    await act(async () => {});
    unmount();
    expect(disconnectPM5Mock).not.toHaveBeenCalled();
    expect(ble.disconnect).not.toHaveBeenCalled();
  });
});

describe('usePM5 on Android: a stale native link (#882 AC4)', () => {
  it('closes a link the plugin still holds before scanning, then connects once', async () => {
    writeLastPm5Id('AA');
    ble.getConnectedDevices.mockResolvedValue({
      devices: [{ deviceId: 'AA', name: 'PM5 1 Row' }],
    });
    const { result } = renderHook(() => usePM5());
    await act(async () => {
      await result.current.connect();
    });
    // Last-used auto-choose (#771) fires on the first sighting.
    await act(async () => {
      onSighting({ deviceId: 'AA', name: 'PM5 1 Row' });
    });
    expect(result.current.status).toBe('connected');
    expect(order).toEqual(['check', 'close AA', 'scan', 'connect AA']);
    expect(scan.connectChosen).toHaveBeenCalledTimes(1);
    expect(scan.start).toHaveBeenCalledTimes(1);
  });

  it('waits for the stale link to close before it scans or connects (TRA-2)', async () => {
    writeLastPm5Id('AA');
    ble.getConnectedDevices.mockResolvedValue({
      devices: [{ deviceId: 'AA', name: 'PM5 1 Row' }],
    });
    let closed;
    ble.disconnect.mockImplementation(({ deviceId }) => {
      order.push(`close ${deviceId}`);
      return new Promise((resolve) => {
        closed = resolve;
      });
    });
    const { result } = renderHook(() => usePM5());
    act(() => {
      result.current.connect();
    });
    await act(async () => {});
    expect(order).toEqual(['check', 'close AA']);
    expect(scan.start).not.toHaveBeenCalled();
    expect(scan.connectChosen).not.toHaveBeenCalled();

    await act(async () => {
      closed();
    });
    expect(scan.start).toHaveBeenCalledTimes(1);
    await act(async () => {
      onSighting({ deviceId: 'AA', name: 'PM5 1 Row' });
    });
    expect(order).toEqual(['check', 'close AA', 'scan', 'connect AA']);
    expect(result.current.status).toBe('connected');
  });

  it('closes nothing when the plugin holds no link', async () => {
    const { result } = renderHook(() => usePM5());
    await connectTo(result);
    expect(ble.disconnect).not.toHaveBeenCalled();
    expect(order).toEqual(['check', 'scan', 'connect AA']);
  });
});

describe('usePM5: the save record (#882 CR-2, TRA N1)', () => {
  it('holds a save until reset() clears it for the next piece', async () => {
    const { result } = renderHook(() => usePM5());
    await connectTo(result);
    expect(result.current.saved).toBeNull();
    act(() => result.current.markSaved('saved'));
    expect(result.current.saved).toBe('saved');
    await act(async () => {
      result.current.reset();
    });
    expect(result.current.saved).toBeNull();
  });
});

describe('PM5Provider: one connection for every screen (#882 AC1)', () => {
  const wrapper = ({ children }) => createElement(PM5Provider, null, children);

  it('a screen leaving and another arriving share the same live link', async () => {
    const both = renderHook(() => ({ live: usePM5(), other: usePM5() }), {
      wrapper,
    });
    const live = { current: null };
    Object.defineProperty(live, 'current', {
      get: () => both.result.current.live,
    });
    await connectTo(live);
    expect(both.result.current.other.status).toBe('connected');
    expect(both.result.current.other).toBe(both.result.current.live);
    // Only the provider started anything: one permission request.
    expect(ble.requestPermissions).toHaveBeenCalledTimes(1);
  });

  it('the live screen unmounting (a tab change) leaves the link up', async () => {
    const seen = {};
    const Screen = ({ name }) => {
      seen[name] = usePM5();
      return null;
    };
    const tree = (live) =>
      createElement(
        PM5Provider,
        null,
        createElement(Screen, { name: 'shell' }),
        live ? createElement(Screen, { name: 'live' }) : null
      );
    const view = render(tree(true));
    const live = { current: null };
    Object.defineProperty(live, 'current', { get: () => seen.live });
    await connectTo(live);
    const before = disconnectPM5Mock.mock.calls.length;
    ble.disconnect.mockClear();

    view.rerender(tree(false));

    expect(seen.shell.status).toBe('connected');
    expect(disconnectPM5Mock).toHaveBeenCalledTimes(before);
    expect(ble.disconnect).not.toHaveBeenCalled();

    // Unmounting the provider itself does close it (AC2).
    await act(async () => {
      view.unmount();
    });
    expect(ble.disconnect).toHaveBeenCalledWith({ deviceId: 'AA' });
  });
});
