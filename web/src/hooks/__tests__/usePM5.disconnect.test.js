import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';

// #958: the hook's disconnect() behind the Disconnect button. The real hook
// runs; only the ways a PM5 is reached are mocked. disconnectPM5 is spied and
// still runs for real, so the simulated PM5's timer stops as it would.
const platform = vi.hoisted(() => ({ native: false }));
const web = vi.hoisted(() => ({ connect: vi.fn() }));
const scan = vi.hoisted(() => ({
  check: vi.fn(),
  start: vi.fn(),
  connectChosen: vi.fn(),
}));
const ble = vi.hoisted(() => ({ permissions: vi.fn() }));
const spy = vi.hoisted(() => ({ disconnectPM5: vi.fn() }));
const subs = vi.hoisted(() => ({}));

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => platform.native },
}));
vi.mock('@capacitor/app', () => ({
  App: {
    addListener: vi.fn(() => Promise.resolve({ remove: vi.fn() })),
  },
}));
vi.mock('@capgo/capacitor-bluetooth-low-energy', () => ({
  BluetoothLowEnergy: {
    requestPermissions: (...a) => ble.permissions(...a),
    getConnectedDevices: vi.fn(() => Promise.resolve({ devices: [] })),
    disconnect: vi.fn(() => Promise.resolve()),
  },
}));
vi.mock('../../services/pm5Bluetooth', async () => {
  const actual = await vi.importActual('../../services/pm5Bluetooth');
  return {
    ...actual,
    connectToPM5: (...a) => web.connect(...a),
    // Mocked characteristics are recorded; the simulated PM5's are real.
    subscribe: async (char, parser, callback) => {
      subs[char.id] = callback;
      if (char.startNotifications)
        return actual.subscribe(char, parser, callback);
    },
    disconnectPM5: (device) => {
      spy.disconnectPM5(device);
      return actual.disconnectPM5(device);
    },
  };
});
vi.mock('../../services/pm5Scan', async () => {
  const actual = await vi.importActual('../../services/pm5Scan');
  return {
    ...actual,
    checkScanPrerequisites: (...a) => scan.check(...a),
    startPM5Scan: (...a) => scan.start(...a),
    connectToChosenPM5: (...a) => scan.connectChosen(...a),
  };
});
vi.mock('../../utils/sentry.js', () => ({ captureError: vi.fn() }));

import { usePM5 } from '../usePM5';
import { LAST_PM5_ID_KEY } from '../../utils/pm5LastUsed.js';
import { SIM_PRESETS } from '../../live-erg/sim/simPresets.js';
import { isRestState, isWorkingState } from '../../services/pm5Bluetooth';

const CHARS = {
  generalStatus: { id: '0031' },
  additionalStatus1: { id: '0032' },
  additionalStatus2: { id: '0033' },
  workoutSummary: { id: '0039' },
};

// A 0031 sample from a working, moving flywheel.
const WORKING = {
  elapsedTime: 10,
  distance: 50,
  workoutType: 0,
  workoutState: 1,
  rowingState: 1,
};

// A connected device whose gatt.disconnect() is real enough for
// disconnectPM5, and which can fire gattserverdisconnected to every listener.
function fakeDevice(id) {
  const listeners = [];
  return {
    id,
    gatt: {
      connected: true,
      disconnect: vi.fn(function () {
        this.connected = false;
      }),
    },
    addEventListener: vi.fn((type, fn) => listeners.push({ type, fn })),
    dispatch(type) {
      listeners.filter((l) => l.type === type).forEach((l) => l.fn());
    },
  };
}

let onSighting;

async function advance(ms) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

// Connect through one of the two real paths and return the live device.
// Web: the browser chooser (connectToPM5). Android: the list, then a tap.
const PATHS = {
  web: {
    native: false,
    async connect(hook, device) {
      web.connect.mockResolvedValueOnce({ device, chars: CHARS, errors: {} });
      await act(async () => {
        await hook.result.current.connect();
      });
    },
  },
  native: {
    native: true,
    async connect(hook, device, { tap = true } = {}) {
      scan.connectChosen.mockResolvedValueOnce({
        device,
        chars: CHARS,
        errors: {},
      });
      await act(async () => {
        await hook.result.current.connect();
      });
      act(() => onSighting({ deviceId: device.id, name: 'PM5 430' }));
      if (tap) {
        await act(async () => {
          await hook.result.current.choose(device.id);
        });
      }
      await advance(0);
    },
  },
};

beforeEach(() => {
  vi.useFakeTimers();
  window.localStorage.clear();
  platform.native = false;
  Object.keys(subs).forEach((k) => delete subs[k]);
  web.connect.mockReset();
  spy.disconnectPM5.mockReset();
  ble.permissions.mockReset().mockResolvedValue({});
  scan.check.mockReset().mockResolvedValue({ locationOff: false });
  scan.start.mockReset().mockImplementation(async (fn) => {
    onSighting = fn;
    return vi.fn();
  });
  scan.connectChosen.mockReset();
});
afterEach(() => {
  vi.useRealTimers();
});

describe.each(['web', 'native'])('usePM5 disconnect() on %s', (name) => {
  const path = PATHS[name];
  beforeEach(() => {
    platform.native = path.native;
  });

  it('AC4: releases the live device, goes idle with no metrics, and a late packet changes nothing', async () => {
    const hook = renderHook(() => usePM5());
    const device = fakeDevice('pm5-a');
    await path.connect(hook, device);
    expect(hook.result.current.status).toBe('connected');
    act(() => subs['0031'](WORKING));
    expect(hook.result.current.status).toBe('rowing');
    expect(hook.result.current.metrics).not.toBeNull();

    act(() => hook.result.current.disconnect());
    expect(spy.disconnectPM5).toHaveBeenCalledTimes(1);
    expect(spy.disconnectPM5).toHaveBeenCalledWith(device);
    expect(device.gatt.disconnect).toHaveBeenCalledTimes(1);
    expect(hook.result.current.status).toBe('idle');
    expect(hook.result.current.metrics).toBeNull();

    // A packet and the disconnect event still in flight from that link.
    act(() => subs['0031']({ ...WORKING, elapsedTime: 11, distance: 55 }));
    expect(hook.result.current.status).toBe('idle');
    expect(hook.result.current.metrics).toBeNull();
    act(() => device.dispatch('gattserverdisconnected'));
    expect(hook.result.current.status).toBe('idle');
    expect(hook.result.current.metrics).toBeNull();
    hook.unmount();
  });

  it('AC5: Connect works again with no reload, and the last-used PM5 is kept', async () => {
    const hook = renderHook(() => usePM5());
    await path.connect(hook, fakeDevice('pm5-a'));
    act(() => subs['0031'](WORKING));
    act(() => hook.result.current.disconnect());
    expect(hook.result.current.error).toBeNull();
    expect(hook.result.current.errorCode).toBeNull();
    expect(hook.result.current.monitors).toEqual([]);
    expect(window.localStorage.getItem(LAST_PM5_ID_KEY)).toBe('pm5-a');

    const second = fakeDevice('pm5-a');
    // On Android the remembered PM5 is chosen with no tap (#771).
    await path.connect(hook, second, { tap: false });
    expect(hook.result.current.status).toBe('connected');
    act(() => subs['0031'](WORKING));
    expect(hook.result.current.status).toBe('rowing');
    expect(spy.disconnectPM5).toHaveBeenCalledTimes(1);
    expect(second.gatt.disconnect).not.toHaveBeenCalled();
    expect(window.localStorage.getItem(LAST_PM5_ID_KEY)).toBe('pm5-a');
    hook.unmount();
  });
});

describe('usePM5 disconnect() clears what Connect would trip on', () => {
  it('AC5: an error set while connected is cleared on Android', async () => {
    platform.native = true;
    let fail;
    ble.permissions.mockReturnValue(
      new Promise((_resolve, reject) => {
        fail = reject;
      })
    );
    const hook = renderHook(() => usePM5());
    await PATHS.native.connect(hook, fakeDevice('pm5-a'));
    await act(async () => {
      fail(new Error('Bluetooth permission denied'));
    });
    expect(hook.result.current.error).toBe('Bluetooth permission denied');
    act(() => hook.result.current.disconnect());
    expect(hook.result.current.error).toBeNull();
    expect(hook.result.current.errorCode).toBeNull();
    expect(hook.result.current.status).toBe('idle');
    hook.unmount();
  });
});

describe('usePM5 disconnect() on the simulated PM5', () => {
  it('AC6: stops its timer mid-piece and nothing arrives after', async () => {
    const hook = renderHook(() => usePM5());
    await act(async () => {
      await hook.result.current.connect({
        simulated: SIM_PRESETS.find((p) => p.id === 'p3'),
      });
    });
    await advance(8000);
    expect(hook.result.current.status).toBe('rowing');
    expect(vi.getTimerCount()).toBeGreaterThan(0);

    act(() => hook.result.current.disconnect());
    expect(spy.disconnectPM5).toHaveBeenCalledTimes(1);
    expect(spy.disconnectPM5.mock.calls[0][0].id).toBe('simulated');
    expect(vi.getTimerCount()).toBe(0);
    await advance(20000);
    expect(hook.result.current.status).toBe('idle');
    expect(hook.result.current.metrics).toBeNull();
    expect(hook.result.current.summary).toBeNull();
    hook.unmount();
  });
});

describe('usePM5 disconnect() clears a coded error and a listed PM5', () => {
  it('AC5: errorCode and the list, both set first, are cleared on Android', async () => {
    platform.native = true;
    const hook = renderHook(() => usePM5());
    await act(async () => {
      await hook.result.current.connect();
    });
    act(() => onSighting({ deviceId: 'pm5-a', name: 'PM5 430' }));
    const failed = new Error('PM5 did not answer');
    failed.code = 'PM5_TEST_FAILED';
    scan.connectChosen.mockRejectedValueOnce(failed);
    await act(async () => {
      await hook.result.current.choose('pm5-a');
    });
    await advance(0);
    // Seeded: a coded error and a non-empty list, as after a failed tap.
    expect(hook.result.current.errorCode).toBe('PM5_TEST_FAILED');
    expect(hook.result.current.error).toBe('PM5 did not answer');
    expect(hook.result.current.monitors.map((m) => m.id)).toEqual(['pm5-a']);

    act(() => hook.result.current.disconnect());
    expect(hook.result.current.errorCode).toBeNull();
    expect(hook.result.current.error).toBeNull();
    expect(hook.result.current.monitors).toEqual([]);
    expect(hook.result.current.status).toBe('idle');
    hook.unmount();
  });
});

// What the view's mid-piece question reads (#967 fix round): in an interval
// rest and a Just Row pause the real hook reports 'connected', with a
// workoutState that is a rest or working state.
describe('usePM5 mid-piece rests and pauses read connected', () => {
  it.each([
    ['p1', 'an interval rest', isRestState],
    ['p2', 'a Just Row pause', isWorkingState],
  ])(
    '%s: %s is connected with a piece under way',
    async (id, _what, isState) => {
      const hook = renderHook(() => usePM5());
      await act(async () => {
        await hook.result.current.connect({
          simulated: SIM_PRESETS.find((p) => p.id === id),
        });
      });
      let sawRowing = false;
      let found = null;
      for (let s = 0; s < 600 && !found; s += 1) {
        await advance(500);
        const { status, metrics } = hook.result.current;
        if (status === 'rowing') sawRowing = true;
        else if (sawRowing && status === 'connected') found = metrics;
      }
      expect(found).not.toBeNull();
      expect(isState(found.workoutState)).toBe(true);
      expect(found.rowingState).toBe(0);
      expect(found.distance).toBeGreaterThan(0);
      if (id === 'p1') {
        let sawIntervalRest = found.workoutState === 3;
        for (let s = 0; s < 40 && !sawIntervalRest; s += 1) {
          await advance(500);
          const { status, metrics } = hook.result.current;
          if (status === 'connected' && metrics?.workoutState === 3) {
            sawIntervalRest = true;
          }
        }
        expect(sawIntervalRest).toBe(true);
      }
      hook.unmount();
    }
  );
});
