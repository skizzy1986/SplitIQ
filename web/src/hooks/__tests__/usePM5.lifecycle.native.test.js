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

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => true },
}));
vi.mock('@capacitor/app', () => ({
  App: {
    addListener: vi.fn(() => Promise.resolve({ remove: vi.fn() })),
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
    subscribe: vi.fn(async () => {}),
    disconnectPM5: (...args) => disconnectPM5Mock(...args),
  };
});
vi.mock('../../utils/sentry.js', () => ({ captureError: vi.fn() }));

import { usePM5 } from '../usePM5';
import PM5Provider from '../PM5Provider.jsx';
import { writeLastPm5Id } from '../../utils/pm5LastUsed.js';

const CHARS = {
  generalStatus: { id: '0031' },
  additionalStatus1: { id: '0032' },
  additionalStatus2: { id: '0033' },
  workoutSummary: { id: '0039' },
};

let onSighting;

function device(id = 'AA') {
  return { id, gatt: { connected: true }, addEventListener: vi.fn() };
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

describe('usePM5 on Android: unmount closes the link (#882 AC2)', () => {
  it('unmounting while connected closes the device and the native link', async () => {
    const { result, unmount } = renderHook(() => usePM5());
    await connectTo(result);
    expect(result.current.status).toBe('connected');
    const linked = disconnectPM5Mock.mock.calls.length;
    ble.disconnect.mockClear();

    unmount();

    expect(disconnectPM5Mock).toHaveBeenCalledTimes(linked + 1);
    expect(disconnectPM5Mock.mock.lastCall[0].id).toBe('AA');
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
    act(() => result.current.reset());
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
    view.unmount();
    expect(ble.disconnect).toHaveBeenCalledWith({ deviceId: 'AA' });
  });
});
