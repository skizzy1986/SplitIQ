import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';

// The simulated PM5 (#909) through the real hook: real subscribe, real
// parsers, real merge, real finish. Only the ways a real PM5 is reached are
// mocked, to prove a simulated connect never touches them.
const platform = vi.hoisted(() => ({ native: false }));
const real = vi.hoisted(() => ({
  connect: vi.fn(),
  scanCheck: vi.fn(),
  scanStart: vi.fn(),
  chosen: vi.fn(),
}));
const app = vi.hoisted(() => ({ listeners: {} }));
// A sim whose 0031 cannot be subscribed, to reach connect()'s catch.
const sim = vi.hoisted(() => ({ broken: false, loadFails: false }));
vi.mock('../../live-erg/sim/simPM5.js', async () => {
  const actual = await vi.importActual('../../live-erg/sim/simPM5.js');
  return {
    ...actual,
    connectSimulatedPM5: (preset) => {
      if (sim.loadFails)
        throw new Error('Failed to fetch dynamically imported module');
      const out = actual.connectSimulatedPM5(preset);
      if (!sim.broken) return out;
      out.chars.generalStatus.startNotifications = () =>
        Promise.reject(new Error('sim 0031 failed'));
      return out;
    },
  };
});

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => platform.native },
}));
vi.mock('@capacitor/app', () => ({
  App: {
    addListener: vi.fn((event, fn) => {
      app.listeners[event] = fn;
      return Promise.resolve({ remove: vi.fn() });
    }),
  },
}));
vi.mock('@capgo/capacitor-bluetooth-low-energy', () => ({
  BluetoothLowEnergy: { requestPermissions: vi.fn(() => Promise.resolve({})) },
}));
vi.mock('../../services/pm5Bluetooth', async () => {
  const actual = await vi.importActual('../../services/pm5Bluetooth');
  return { ...actual, connectToPM5: (...a) => real.connect(...a) };
});
vi.mock('../../services/pm5Scan', async () => {
  const actual = await vi.importActual('../../services/pm5Scan');
  return {
    ...actual,
    checkScanPrerequisites: (...a) => real.scanCheck(...a),
    startPM5Scan: (...a) => real.scanStart(...a),
    connectToChosenPM5: (...a) => real.chosen(...a),
  };
});
vi.mock('../../utils/sentry.js', () => ({ captureError: vi.fn() }));

import { usePM5 } from '../usePM5';
import { LAST_PM5_ID_KEY } from '../../utils/pm5LastUsed.js';
import { SIM_PRESETS } from '../../live-erg/sim/simPresets.js';
import { connectSimulatedPM5 } from '../../live-erg/sim/simPM5.js';
import { captureError } from '../../utils/sentry.js';

const preset = (id) => SIM_PRESETS.find((p) => p.id === id);

async function simConnect(id, hook = renderHook(() => usePM5())) {
  await act(async () => {
    await hook.result.current.connect({ simulated: preset(id) });
  });
  return hook;
}

async function advance(ms) {
  await act(async () => {
    vi.advanceTimersByTime(ms);
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  platform.native = false;
  app.listeners = {};
  Object.values(real).forEach((f) => f.mockReset());
  captureError.mockReset();
  window.localStorage.removeItem(LAST_PM5_ID_KEY);
});
afterEach(() => {
  vi.useRealTimers();
});

describe.each([
  ['web', false],
  ['Android', true],
])('usePM5 connect({ simulated }) on %s', (_name, native) => {
  beforeEach(() => {
    platform.native = native;
  });

  it('connects with no chooser, scan or PM5 list, and reports simulated', async () => {
    const hook = await simConnect('p3');
    expect(hook.result.current.status).toBe('connected');
    expect(hook.result.current.simulated).toBe(true);
    expect(real.connect).not.toHaveBeenCalled();
    expect(real.scanCheck).not.toHaveBeenCalled();
    expect(real.scanStart).not.toHaveBeenCalled();
    expect(real.chosen).not.toHaveBeenCalled();
    hook.unmount();
  });

  it('P3 goes connected, rowing, then finished through workoutEnd and the 0039 refine', async () => {
    const hook = await simConnect('p3');
    await advance(4000);
    expect(hook.result.current.status).toBe('connected');
    await advance(3000);
    expect(hook.result.current.status).toBe('rowing');
    expect(hook.result.current.metrics.watts).toBeGreaterThanOrEqual(226);
    expect(hook.result.current.metrics.watts).toBeLessThanOrEqual(234);
    await advance(125 * 1000);
    expect(hook.result.current.status).toBe('finished');
    expect(hook.result.current.summary).toMatchObject({
      distance: 500,
      avgSpm: 26,
      elapsedStr: '01:55',
    });
    hook.unmount();
  });

  it('never writes the last-used PM5 id', async () => {
    const hook = await simConnect('p3');
    await advance(10000);
    expect(window.localStorage.getItem(LAST_PM5_ID_KEY)).toBeNull();
    hook.unmount();
  });
});

describe('usePM5 simulated pieces', () => {
  it('P1 rows three intervals and the summary covers all 3,000 m', async () => {
    const hook = await simConnect('p1');
    await advance(1000 * 1000);
    expect(hook.result.current.status).toBe('finished');
    expect(hook.result.current.summary.distance).toBe(3000);
    hook.unmount();
  });

  it('P2’s pause reads connected, not rowing, until strokes resume', async () => {
    const hook = await simConnect('p2');
    await advance(5000 + 80 * 1000);
    expect(hook.result.current.status).toBe('rowing');
    await advance(15 * 1000);
    expect(hook.result.current.status).toBe('connected');
    expect(hook.result.current.metrics.rowingState).toBe(0);
    // The pause is 90-105 s into the piece; strokes are back after it.
    await advance(12 * 1000);
    expect(hook.result.current.status).toBe('rowing');
    hook.unmount();
  });

  it('P4: END builds the summary from what was seen, and later packets leave it alone', async () => {
    const hook = await simConnect('p4');
    await advance(5000 + 120 * 1000);
    act(() => hook.result.current.finish());
    const summary = hook.result.current.summary;
    expect(hook.result.current.status).toBe('finished');
    expect(summary.distance).toBeGreaterThan(400);
    expect(summary.distance).toBeLessThan(2000);
    await advance(30 * 1000);
    expect(hook.result.current.summary).toBe(summary);
    expect(hook.result.current.status).toBe('finished');
    hook.unmount();
  });

  it('disconnect and reset stop the sim timer: nothing arrives after', async () => {
    for (const how of ['disconnect', 'reset']) {
      const hook = await simConnect('p4');
      await advance(10000);
      act(() => hook.result.current[how]());
      expect(vi.getTimerCount()).toBe(0);
      await advance(10000);
      expect(hook.result.current.metrics).toBeNull();
      hook.unmount();
    }
  });

  it('unmount stops the sim timer', async () => {
    const hook = await simConnect('p4');
    await advance(10000);
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    hook.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('app pause on Android disconnects the sim to idle and stops its timer', async () => {
    platform.native = true;
    const hook = await simConnect('p4');
    await advance(10000);
    await act(async () => {
      app.listeners.pause();
    });
    expect(hook.result.current.status).toBe('idle');
    expect(vi.getTimerCount()).toBe(0);
    hook.unmount();
  });

  it('a real connect afterwards stops the sim and works as before', async () => {
    const hook = await simConnect('p4');
    await advance(10000);
    const realPm5 = connectSimulatedPM5(preset('p3'));
    realPm5.device.id = 'real-pm5';
    real.connect.mockResolvedValue(realPm5);
    await act(async () => {
      await hook.result.current.connect();
    });
    expect(real.connect).toHaveBeenCalledTimes(1);
    expect(hook.result.current.simulated).toBe(false);
    expect(window.localStorage.getItem(LAST_PM5_ID_KEY)).toBe('real-pm5');
    // Only the real link's timer is left.
    expect(vi.getTimerCount()).toBe(1);
    hook.unmount();
    realPm5.device.gatt.disconnect();
  });

  it('a sim that cannot load shows the connect error, reports nothing, and a real PM5 still connects', async () => {
    sim.loadFails = true;
    const hook = renderHook(() => usePM5());
    await act(async () => {
      await hook.result.current.connect({ simulated: preset('p3') });
    });
    sim.loadFails = false;
    expect(hook.result.current.status).toBe('error');
    expect(hook.result.current.error).toMatch(/dynamically imported module/);
    expect(captureError).not.toHaveBeenCalled();
    const realPm5 = connectSimulatedPM5(preset('p3'));
    realPm5.device.id = 'real-pm5';
    real.connect.mockResolvedValue(realPm5);
    await act(async () => {
      await hook.result.current.connect();
    });
    expect(hook.result.current.status).toBe('connected');
    hook.unmount();
    realPm5.device.gatt.disconnect();
  });

  it('a sim that fails after the link is up reports as pm5Sim, never pm5Bluetooth', async () => {
    sim.broken = true;
    const hook = renderHook(() => usePM5());
    await act(async () => {
      await hook.result.current.connect({ simulated: preset('p3') });
    });
    sim.broken = false;
    expect(hook.result.current.status).toBe('error');
    expect(captureError).toHaveBeenCalledTimes(1);
    expect(captureError.mock.calls[0][1]).toEqual({ source: 'pm5Sim' });
    expect(vi.getTimerCount()).toBe(0);
    hook.unmount();
  });
});

describe('the sim stays out of the first-load graph', () => {
  // A static import of the sim would put it on phone first load, which the
  // spec forbids (AC13). Every file that reaches it must use import().
  it.each([
    'src/hooks/usePM5.js',
    'src/views/ErgLiveView.jsx',
    'src/views/mobile/MobileSettings.jsx',
    'src/live-erg/LiveErgSession.jsx',
  ])(
    '%s has no static import of simPM5, simScript, simPresets or the picker',
    (file) => {
      const src = readFileSync(file, 'utf8');
      expect(src).not.toMatch(
        /^import[^;]*from\s+['"][^'"]*sim\/(simPM5|simScript|simPresets|SimPresetPicker)[^'"]*['"]/m
      );
    }
  );
});
