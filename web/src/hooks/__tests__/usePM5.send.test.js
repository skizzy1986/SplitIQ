import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { createFakeCsafePM5 } from '../../test/fakeCsafePM5.js';
import { buildSendPlan } from '../../services/csafe/workoutProgram.js';

const mocks = vi.hoisted(() => ({
  connect: vi.fn(),
  subscribe: vi.fn(),
  disconnect: vi.fn(),
  capture: vi.fn(),
  native: false,
  scan: vi.fn(),
  chosen: vi.fn(),
  pause: null,
}));
vi.mock('../../services/pm5Bluetooth', async () => ({
  ...(await vi.importActual('../../services/pm5Bluetooth')),
  connectToPM5: mocks.connect,
  subscribe: mocks.subscribe,
  disconnectPM5: mocks.disconnect,
}));
vi.mock('../../utils/sentry.js', () => ({ captureError: mocks.capture }));
vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => mocks.native },
}));
vi.mock('@capacitor/app', () => ({
  App: {
    addListener: vi.fn((name, fn) => {
      if (name === 'pause') mocks.pause = fn;
      return Promise.resolve({ remove: vi.fn() });
    }),
  },
}));
vi.mock('@capgo/capacitor-bluetooth-low-energy', () => ({
  BluetoothLowEnergy: {
    requestPermissions: vi.fn().mockResolvedValue(),
    getConnectedDevices: vi.fn().mockResolvedValue({ devices: [] }),
    disconnect: vi.fn().mockResolvedValue(),
  },
}));
vi.mock('../../services/pm5Scan', async () => ({
  ...(await vi.importActual('../../services/pm5Scan')),
  checkScanPrerequisites: vi.fn().mockResolvedValue({ locationOff: false }),
  startPM5Scan: mocks.scan,
  connectToChosenPM5: mocks.chosen,
}));

import { usePM5 } from '../usePM5.js';

const workout = () => ({
  type: 'int',
  ints: [
    { role: 'warmup', work: 60, unit: 's', rest: 0, watts: null, rate: 20 },
    { role: 'work', work: 500, unit: 'm', rest: 30, watts: 200, rate: 24 },
    { role: 'cooldown', work: 60, unit: 's', rest: 0, watts: null, rate: 18 },
  ],
});
const chars = {
  generalStatus: { id: '31' },
  additionalStatus1: { id: '32' },
  additionalStatus2: { id: '33' },
  workoutSummary: { id: '39' },
};
let sample, disconnectEvent, fake, device, start, stop, from;
function deferred() {
  let resolve, reject;
  const promise = new Promise((r, fail) => {
    resolve = r;
    reject = fail;
  });
  return { promise, resolve, reject };
}
beforeEach(() => {
  vi.clearAllMocks();
  mocks.native = false;
  window.localStorage.clear();
  fake = createFakeCsafePM5();
  let listener;
  from = {
    addEventListener: vi.fn((_event, fn) => {
      listener = fn;
    }),
    removeEventListener: vi.fn(() => {
      listener = null;
    }),
    startNotifications: (start = vi.fn().mockResolvedValue()),
    stopNotifications: (stop = vi.fn().mockResolvedValue()),
  };
  fake.transport.onChunk((bytes) =>
    listener?.({
      target: {
        value: new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength),
      },
    })
  );
  const to = { writeValueWithResponse: (bytes) => fake.transport.write(bytes) };
  const service = {
    getCharacteristic: vi.fn(async (uuid) =>
      uuid.includes('0021') ? to : from
    ),
  };
  device = {
    id: 'private-device-name',
    addEventListener: vi.fn((_event, fn) => {
      disconnectEvent = fn;
    }),
    gatt: {
      connected: true,
      getPrimaryService: vi.fn().mockResolvedValue(service),
    },
  };
  mocks.connect.mockResolvedValue({ device, chars });
  mocks.chosen.mockResolvedValue({ device, chars });
  mocks.scan.mockImplementation(async (callback) => {
    mocks.sighting = callback;
    return vi.fn();
  });
  mocks.subscribe.mockImplementation(async (char, _parser, cb) => {
    if (char.id === '31') sample = cb;
  });
});
async function connected() {
  const hook = renderHook(() => usePM5());
  await act(async () => {
    await hook.result.current.connect();
  });
  return hook;
}
async function send(result, plan = workout()) {
  let outcome;
  await act(async () => {
    outcome = await result.current.sendWorkout(plan);
  });
  return outcome;
}

// The state query succeeds, then the first program frame gets a reply while
// its GATT write remains pending. This exercises the real queue's teardown.
function holdProgramWrite() {
  const gate = deferred();
  const write = fake.transport.write;
  fake.transport.write = (bytes) => {
    const firstProgramFrame = fake.written.length === 1;
    const reply = write(bytes);
    return firstProgramFrame ? reply.then(() => gate.promise) : reply;
  };
  return gate;
}

describe('usePM5 CSAFE send', () => {
  it('blocks until all subscriptions resolve, even after the first sample', async () => {
    const gate = deferred();
    mocks.subscribe.mockImplementation(async (char, _parser, cb) => {
      if (char.id === '31') {
        sample = cb;
        cb({ workoutState: 0 });
      }
      if (char.id === '39') await gate.promise;
    });
    const hook = renderHook(() => usePM5());
    let connecting;
    act(() => {
      connecting = hook.result.current.connect();
    });
    await waitFor(() => expect(hook.result.current.metrics).not.toBeNull());
    expect(hook.result.current.sendBlock).toBe('connecting');
    expect((await send(hook.result)).code).toBe('connecting');
    await act(async () => {
      gate.resolve();
      await connecting;
    });
    expect(hook.result.current.sendBlock).toBeNull();
  });
  it('sends role-tagged intervals through real S1, reuses the channel and compares sent bytes', async () => {
    const { result } = await connected();
    expect((await send(result)).ok).toBe(true);
    expect(fake.written.slice(1, -1)).toEqual(
      buildSendPlan(workout()).frames.map((frame) => frame.bytes)
    );
    expect(result.current.hasSent).toBe(true);
    expect(result.current.isSent(workout())).toBe(true);
    const rateOnly = workout();
    rateOnly.ints[1].rate = 30;
    expect(result.current.isSent(rateOnly)).toBe(true);
    const changed = workout();
    changed.ints[1].work = 600;
    expect(result.current.isSent(changed)).toBe(false);
    expect((await send(result, changed)).ok).toBe(true);
    expect(device.gatt.getPrimaryService).toHaveBeenCalledTimes(1);
    expect(start).toHaveBeenCalledTimes(1);
    expect(fake.written.length).toBeGreaterThan(6);
  });
  it('keeps recording after a failed send and captures only safe context', async () => {
    const { result } = await connected();
    act(() => sample({ workoutState: 0, elapsedTime: 1 }));
    fake.failNext('write-reject');
    const failure = await send(result);
    expect(failure).toMatchObject({ ok: false, code: 'write-failed' });
    expect(result.current.status).toBe('connected');
    act(() => sample({ workoutState: 0, elapsedTime: 2 }));
    expect(result.current.metrics.elapsedTime).toBe(2);
    const capture = mocks.capture.mock.calls.at(-1);
    expect(capture[1]).toMatchObject({
      source: 'pm5Send',
      code: 'write-failed',
      step: 'check-state',
      platform: 'web',
      type: 'int',
    });
    expect(JSON.stringify(capture)).not.toContain('private-device-name');
    expect(JSON.stringify(capture)).not.toContain('500');
  });
  it('disables simulated and running PM5s without opening control', async () => {
    device.id = 'simulated';
    const { result } = await connected();
    expect((await send(result)).code).toBe('simulated');
    expect(device.gatt.getPrimaryService).not.toHaveBeenCalled();
    act(() => result.current.disconnect());
    device.id = 'real';
    await act(async () => result.current.connect());
    act(() => sample({ workoutState: 3 }));
    expect(result.current.sendBlock).toBe('workout-running');
    expect((await send(result)).code).toBe('workout-running');
    expect(device.gatt.getPrimaryService).not.toHaveBeenCalled();
  });

  it('does not send after a piece finishes or the underlying link goes down', async () => {
    const { result } = await connected();
    act(() => result.current.finish());
    expect(result.current.sendBlock).toBe('not-connected');
    expect((await send(result)).code).toBe('not-connected');
    await act(async () => result.current.connect());
    device.gatt.connected = false;
    expect((await send(result)).code).toBe('not-connected');
    expect(device.gatt.getPrimaryService).not.toHaveBeenCalled();
  });

  it.each([
    ['write-reject', 'write-failed'],
    ['write-hang', 'write-timeout'],
    ['no-reply', 'reply-timeout'],
    ['bad-checksum', 'bad-checksum'],
    ['malformed', 'bad-reply'],
    ['echo-mismatch', 'echo-mismatch'],
    ['reject', 'rejected'],
    ['bad', 'bad-frame'],
    ['not-ready', 'not-ready'],
  ])('preserves recording after %s (%s)', async (kind, code) => {
    const { result } = await connected();
    act(() => sample({ workoutState: 0, elapsedTime: 1 }));
    if (kind === 'malformed') {
      fake.transport.write = () => {
        fake.notify([0xf1, 0xf2]);
        return Promise.resolve();
      };
    } else {
      // Status bits on the first reply refer to a previous batch.
      if (['reject', 'bad', 'not-ready'].includes(kind))
        fake.failNext(undefined);
      fake.failNext(kind);
    }
    const outcome = await send(result);
    expect(outcome).toMatchObject({ ok: false, code });
    expect(result.current.status).toBe('connected');
    expect(device.gatt.connected).toBe(true);
    expect(mocks.disconnect).not.toHaveBeenCalled();
    expect(mocks.subscribe).toHaveBeenCalledTimes(4);
    act(() => sample({ workoutState: 0, elapsedTime: 2 }));
    expect(result.current.metrics.elapsedTime).toBe(2);
    expect(mocks.capture).toHaveBeenCalledOnce();
    const [error, context] = mocks.capture.mock.calls[0];
    expect(context).toMatchObject({ source: 'pm5Send', code });
    expect(error.cause).toBeUndefined();
    expect(JSON.stringify([error.message, context, outcome])).not.toContain(
      'private-device-name'
    );
    expect(JSON.stringify([error.message, context, outcome])).not.toContain(
      '500'
    );
  });
  it('cancels a subscribing channel on disconnect and disposes a late subscription', async () => {
    const gate = deferred();
    start.mockReturnValue(gate.promise);
    const { result } = await connected();
    let pending;
    act(() => {
      pending = result.current.sendWorkout(workout());
    });
    await waitFor(() => expect(start).toHaveBeenCalled());
    expect(result.current.sendBlock).toBe('sending');
    expect((await send(result)).code).toBe('busy');
    act(() => disconnectEvent());
    let outcome;
    await act(async () => {
      outcome = await pending;
    });
    expect(outcome.code).toBe('disconnected');
    await act(async () => {
      gate.resolve();
      await Promise.resolve();
    });
    expect(stop).toHaveBeenCalled();
    expect(fake.written).toHaveLength(0);
    expect(mocks.capture).not.toHaveBeenCalled();
  });
  it('forgets a successful send on reconnect', async () => {
    const { result } = await connected();
    expect((await send(result)).ok).toBe(true);
    act(() => result.current.disconnect());
    await act(async () => result.current.connect());
    expect(result.current.hasSent).toBe(false);
    expect(result.current.isSent(workout())).toBe(false);
  });

  it('opens the native chosen monitor and closes its send on pause', async () => {
    mocks.native = true;
    const { result } = renderHook(() => usePM5());
    await act(async () => result.current.connect());
    act(() => mocks.sighting({ deviceId: device.id, name: 'PM5' }));
    await act(async () => result.current.choose(device.id));
    expect(result.current.sendBlock).toBeNull();
    const gate = deferred();
    start.mockReturnValue(gate.promise);
    let pending;
    act(() => {
      pending = result.current.sendWorkout(workout());
    });
    await waitFor(() => expect(start).toHaveBeenCalled());
    act(() => mocks.pause());
    let outcome;
    await act(async () => {
      outcome = await pending;
    });
    expect(outcome.code).toBe('disconnected');
    await act(async () => {
      gate.resolve();
      await Promise.resolve();
    });
    expect(stop).toHaveBeenCalled();
    expect(fake.written).toHaveLength(0);
  });

  it.each(['pause', 'unmount'])(
    'cancels an in-flight native program write on %s',
    async (teardown) => {
      mocks.native = true;
      const hook = renderHook(() => usePM5());
      await act(async () => hook.result.current.connect());
      act(() => mocks.sighting({ deviceId: device.id, name: 'PM5' }));
      await act(async () => hook.result.current.choose(device.id));
      const gate = holdProgramWrite();
      let pending;
      act(() => {
        pending = hook.result.current.sendWorkout(workout());
      });
      await waitFor(() => expect(fake.written).toHaveLength(2));
      const listener = from.addEventListener.mock.calls[0][1];
      act(() => {
        if (teardown === 'pause') mocks.pause();
        else hook.unmount();
      });
      let outcome;
      await act(async () => {
        outcome = await pending;
      });
      expect(outcome.code).toBe('disconnected');
      expect(from.removeEventListener).toHaveBeenCalledWith(
        'characteristicvaluechanged',
        listener
      );
      expect(stop).toHaveBeenCalled();
      await act(async () => {
        gate.resolve();
        await new Promise((r) => setTimeout(r, 100));
      });
      expect(fake.written).toHaveLength(2);
      expect(mocks.capture).not.toHaveBeenCalled();
    }
  );

  it.each(['resolve', 'reject'])(
    'ignores an old program write that settles with %s after a new plan is sent',
    async (settlement) => {
      const { result } = await connected();
      const gate = holdProgramWrite();
      let oldSend;
      act(() => {
        oldSend = result.current.sendWorkout(workout());
      });
      await waitFor(() => expect(fake.written).toHaveLength(2));
      await act(async () => {
        await new Promise((r) => setTimeout(r, 20));
      });
      act(() => result.current.disconnect());
      expect((await oldSend).code).toBe('disconnected');
      await act(async () => result.current.connect());
      const newPlan = workout();
      newPlan.ints[1].work = 600;
      expect((await send(result, newPlan)).ok).toBe(true);
      expect(result.current.isSent(newPlan)).toBe(true);
      const writes = fake.written.length;
      await act(async () => {
        if (settlement === 'resolve') gate.resolve();
        else gate.reject(new Error('private-device-name 500'));
        await new Promise((r) => setTimeout(r, 100));
      });
      expect(fake.written).toHaveLength(writes);
      expect(result.current.hasSent).toBe(true);
      expect(result.current.isSent(newPlan)).toBe(true);
      expect(result.current.isSent(workout())).toBe(false);
      expect(mocks.capture).not.toHaveBeenCalled();
    }
  );

  it('captures only the allowlisted program failure context', async () => {
    const { result } = await connected();
    const plan = workout();
    const program = buildSendPlan(plan);
    fake.failNext(undefined);
    fake.failNext('write-reject');
    expect(await send(result, plan)).toMatchObject({
      code: 'write-failed',
      step: 'write-program',
    });
    expect(mocks.capture).toHaveBeenCalledOnce();
    const [error, context] = mocks.capture.mock.calls[0];
    expect(context).toEqual({
      source: 'pm5Send',
      step: 'write-program',
      code: 'write-failed',
      frame: 1,
      frames: program.frames.length,
      interval: program.frames[0].intervals[0],
      intervals: plan.ints.length,
      state: 0,
      ids: program.frames[0].expect.ids,
      platform: 'web',
      type: 'int',
    });
    expect(error.message).toBe('PM5 send write-failed at write-program');
    expect(error.cause).toBeUndefined();
    expect(JSON.stringify([error.message, context])).not.toContain(
      'private-device-name'
    );
    expect(JSON.stringify([error.message, context])).not.toContain('500');
  });

  it('disposes an open that finishes after unmount and never sends', async () => {
    const gate = deferred();
    const service = await device.gatt.getPrimaryService();
    device.gatt.getPrimaryService.mockReturnValue(gate.promise);
    const hook = await connected();
    let pending;
    act(() => {
      pending = hook.result.current.sendWorkout(workout());
    });
    await waitFor(() =>
      expect(device.gatt.getPrimaryService).toHaveBeenCalledTimes(2)
    );
    hook.unmount();
    expect((await pending).code).toBe('disconnected');
    await act(async () => {
      gate.resolve(service);
      await Promise.resolve();
    });
    expect(start).not.toHaveBeenCalled();
    expect(fake.written).toHaveLength(0);
  });

  it('sends the tapped snapshot even if the plan is edited while opening', async () => {
    const gate = deferred();
    start.mockReturnValue(gate.promise);
    const { result } = await connected();
    const plan = workout();
    let pending;
    act(() => {
      pending = result.current.sendWorkout(plan);
    });
    await waitFor(() => expect(start).toHaveBeenCalled());
    plan.ints[1].work = 600;
    let outcome;
    await act(async () => {
      gate.resolve();
      outcome = await pending;
    });
    expect(outcome.ok).toBe(true);
    expect(result.current.hasSent).toBe(true);
    expect(result.current.isSent(plan)).toBe(false);
    expect(result.current.isSent(workout())).toBe(true);
  });

  it('reports open and subscribe failures without losing recording, and retries a subscription', async () => {
    const { result } = await connected();
    device.gatt.getPrimaryService.mockRejectedValueOnce(
      new Error('private-device-name')
    );
    expect(await send(result)).toMatchObject({
      code: 'no-control-service',
      retryable: false,
    });
    start.mockRejectedValueOnce(new Error('private-device-name'));
    expect(await send(result)).toMatchObject({
      code: 'subscribe-failed',
      retryable: true,
    });
    expect((await send(result)).ok).toBe(true);
    act(() => sample({ workoutState: 0, elapsedTime: 42 }));
    expect(result.current.metrics.elapsedTime).toBe(42);
    expect(JSON.stringify(mocks.capture.mock.calls)).not.toContain(
      'private-device-name'
    );
  });

  it('closes a stalled write on disconnect and permits a new connection to send', async () => {
    const { result } = await connected();
    fake.failNext('write-hang');
    let pending;
    act(() => {
      pending = result.current.sendWorkout(workout());
    });
    await waitFor(() => expect(fake.written.length).toBe(1));
    act(() => result.current.disconnect());
    let outcome;
    await act(async () => {
      outcome = await pending;
    });
    expect(outcome.code).toBe('disconnected');
    expect(mocks.capture).not.toHaveBeenCalled();
    await act(async () => result.current.connect());
    expect((await send(result)).ok).toBe(true);
    expect(result.current.hasSent).toBe(true);
  });

  it('cleans up a late subscription before opening the same device again', async () => {
    const gate = deferred();
    start.mockReturnValueOnce(gate.promise);
    const { result } = await connected();
    let first;
    act(() => {
      first = result.current.sendWorkout(workout());
    });
    await waitFor(() => expect(start).toHaveBeenCalledTimes(1));
    act(() => result.current.disconnect());
    expect((await first).code).toBe('disconnected');
    await act(async () => result.current.connect());
    let second;
    act(() => {
      second = result.current.sendWorkout(workout());
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(start).toHaveBeenCalledTimes(1);
    let outcome;
    await act(async () => {
      gate.resolve();
      outcome = await second;
    });
    expect(outcome.ok).toBe(true);
    expect(start).toHaveBeenCalledTimes(2);
    expect(result.current.hasSent).toBe(true);
  });

  it.each(['bad-checksum', 'echo-mismatch'])(
    'keeps the stream after %s',
    async (kind) => {
      const { result } = await connected();
      fake.failNext(kind);
      expect((await send(result)).code).toBe(kind);
      act(() => sample({ workoutState: 0, elapsedTime: 12 }));
      expect(result.current.metrics.elapsedTime).toBe(12);
      expect(result.current.status).toBe('connected');
      expect(mocks.capture).toHaveBeenCalledOnce();
    }
  );

  it('rejects invalid numbers before opening control', async () => {
    const { result } = await connected();
    const plan = workout();
    plan.ints[1].watts = NaN;
    expect(await send(result, plan)).toMatchObject({
      code: 'invalid-workout',
      step: 'validate',
    });
    expect(device.gatt.getPrimaryService).not.toHaveBeenCalled();
    expect(mocks.capture).not.toHaveBeenCalled();
  });

  it('stops the program if the stream starts a piece during sending', async () => {
    const { result } = await connected();
    let outcome;
    await act(async () => {
      outcome = await result.current.sendWorkout(workout(), {
        onProgress: () => sample({ workoutState: 3, elapsedTime: 5 }),
      });
    });
    expect(outcome).toMatchObject({ code: 'state-changed', state: 3 });
    expect(result.current.metrics.elapsedTime).toBe(5);
    expect(result.current.sendBlock).toBe('workout-running');
    expect(mocks.capture).not.toHaveBeenCalled();
  });

  it.each([
    [10, 'pm5-finishing', false],
    [14, 'unknown-state', true],
  ])(
    'reports query state %i and keeps recording',
    async (state, code, captured) => {
      const { result } = await connected();
      fake.setWorkoutState(state);
      expect(await send(result)).toMatchObject({ code, state });
      act(() => sample({ workoutState: 0, elapsedTime: 9 }));
      expect(result.current.metrics.elapsedTime).toBe(9);
      expect(mocks.capture).toHaveBeenCalledTimes(captured ? 1 : 0);
    }
  );
});
