import { describe, it, expect, beforeEach, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';

// Mock connect + subscribe so the real hook logic and the real parsers run
// against synthetic packets instead of hardware.
let subscriptions = {};
let failSubscribe = new Set();
// Per-characteristic promises that hold a subscribe() open until resolved.
let subscribeGates = {};
const connectToPM5Mock = vi.fn();
const disconnectPM5Mock = vi.fn();

vi.mock('../../services/pm5Bluetooth', async () => {
  const actual = await vi.importActual('../../services/pm5Bluetooth');
  return {
    ...actual,
    connectToPM5: (...args) => connectToPM5Mock(...args),
    subscribe: async (char, parser, callback) => {
      if (failSubscribe.has(char.id)) {
        throw new Error(`startNotifications failed for ${char.id}`);
      }
      subscriptions[char.id] = { parser, callback };
      if (subscribeGates[char.id]) await subscribeGates[char.id];
    },
    disconnectPM5: (...args) => disconnectPM5Mock(...args),
  };
});

vi.mock('../../utils/sentry.js', () => ({ captureError: vi.fn() }));

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => false },
}));

vi.mock('@capacitor/app', () => ({
  App: { addListener: vi.fn() },
}));

import { usePM5 } from '../usePM5';
import { captureError } from '../../utils/sentry.js';

const fakeDevice = { addEventListener: vi.fn(), gatt: { connected: true } };

const ALL_CHARS = {
  generalStatus: { id: '0031' },
  additionalStatus1: { id: '0032' },
  additionalStatus2: { id: '0033' },
  workoutSummary: { id: '0039' },
};

// ---------------------------------------------------------------------------
// Synthetic packets at the PM5 offsets
// ---------------------------------------------------------------------------
function set3ByteLE(view, n, value) {
  view.setUint8(n, value & 0xff);
  view.setUint8(n + 1, (value >> 8) & 0xff);
  view.setUint8(n + 2, (value >> 16) & 0xff);
}

function general({ t = 0, dist = 0, state = 1, rowing = 1 } = {}) {
  const v = new DataView(new ArrayBuffer(19));
  set3ByteLE(v, 0, Math.round(t * 100));
  set3ByteLE(v, 3, Math.round(dist * 10));
  v.setUint8(8, state);
  v.setUint8(9, rowing);
  return v;
}

function add1({ t = 0, spm = 24, pace = 12000, avgPace = 0 } = {}) {
  const v = new DataView(new ArrayBuffer(17));
  set3ByteLE(v, 0, Math.round(t * 100));
  v.setUint8(5, spm);
  v.setUint16(7, pace, true);
  v.setUint16(9, avgPace, true);
  return v;
}

function add2({ t = 0, power = 0, calories = 0 } = {}) {
  const v = new DataView(new ArrayBuffer(20));
  set3ByteLE(v, 0, Math.round(t * 100));
  v.setUint16(4, power, true);
  v.setUint16(6, calories, true);
  return v;
}

function rowSummary({ t = 0, dist = 0, spm = 0 } = {}) {
  const v = new DataView(new ArrayBuffer(20));
  set3ByteLE(v, 4, Math.round(t * 100));
  set3ByteLE(v, 7, Math.round(dist * 10));
  v.setUint8(10, spm);
  return v;
}

// Run the real parser the hook registered, then its callback.
function emit(id, dv) {
  act(() => {
    const { parser, callback } = subscriptions[id];
    const parsed = parser(dv);
    if (parsed !== null) callback(parsed);
  });
}

// One working stroke sample with fresh 0032/0033 alongside.
function rowStroke({ t, dist, pace = 12000, spm = 24, avgPace, power, cal }) {
  emit('0032', add1({ t, spm, pace, avgPace }));
  emit('0033', add2({ t, power, calories: cal }));
  emit('0031', general({ t, dist, state: 1, rowing: 1 }));
}

async function connectedHook(chars = ALL_CHARS, errors = undefined) {
  const rendered = renderHook(() => usePM5());
  connectToPM5Mock.mockResolvedValue({ device: fakeDevice, chars, errors });
  await act(async () => {
    await rendered.result.current.connect();
  });
  return rendered;
}

beforeEach(() => {
  subscriptions = {};
  failSubscribe = new Set();
  subscribeGates = {};
  connectToPM5Mock.mockReset();
  disconnectPM5Mock.mockReset();
  captureError.mockReset();
});

describe('usePM5 live samples', () => {
  it('pushes a merged sample and reports rowing while working with the flywheel moving', async () => {
    const { result } = await connectedHook();
    expect(result.current.status).toBe('connected');

    rowStroke({ t: 10, dist: 50.3, cal: 5 });

    expect(result.current.status).toBe('rowing');
    expect(result.current.metrics).toEqual(
      expect.objectContaining({
        elapsedTime: 10,
        distance: 50.3,
        strokeRate: 24,
        pace500: 12000,
        paceStr: '2:00.0',
        watts: 203,
        calories: 5,
      })
    );

    act(() => result.current.finish());
    expect(result.current.summary).toEqual({
      distance: 50,
      elapsedTime: 10,
      elapsedStr: '00:10',
      avgWatts: 203,
      avgPace: 12000,
      avgSpm: 24,
      maxWatts: 203,
      calories: 5,
    });
  });

  it('a Just Row stop (working, rowing state 0) pushes nothing and reads connected', async () => {
    const { result } = await connectedHook();
    rowStroke({ t: 10, dist: 50 });

    emit('0032', add1({ t: 12, pace: 10000 }));
    emit('0031', general({ t: 12, dist: 60, state: 1, rowing: 0 }));

    expect(result.current.status).toBe('connected');
    expect(result.current.metrics.distance).toBe(60);
    expect(result.current.metrics.watts).toBe(350);

    act(() => result.current.finish());
    // The 350 W reading during the stop was never pushed.
    expect(result.current.summary.maxWatts).toBe(203);
  });

  it.each([3, 8])('rest state %i pushes nothing', async (state) => {
    const { result } = await connectedHook();
    rowStroke({ t: 10, dist: 50 });

    emit('0032', add1({ t: 12, pace: 10000 }));
    emit('0031', general({ t: 12, dist: 60, state, rowing: 1 }));
    expect(result.current.status).toBe('connected');

    act(() => result.current.finish());
    expect(result.current.summary.maxWatts).toBe(203);
  });
});

describe('usePM5 end of piece', () => {
  it('an end state after work builds the summary from 0033 power/calories and 0032 average pace', async () => {
    const { result } = await connectedHook();
    rowStroke({ t: 599.5, dist: 2498, avgPace: 12100, power: 195, cal: 30 });
    emit('0031', general({ t: 600, dist: 2500.6, state: 10, rowing: 0 }));

    expect(result.current.status).toBe('finished');
    expect(result.current.summary).toEqual({
      distance: 2501,
      elapsedTime: 600,
      elapsedStr: '10:00',
      avgWatts: 195,
      avgPace: 12100,
      avgSpm: 24,
      maxWatts: 203,
      calories: 30,
    });
  });

  it('terminate (state 11) counts as an end', async () => {
    const { result } = await connectedHook();
    rowStroke({ t: 10, dist: 50 });
    emit('0031', general({ t: 11, dist: 52, state: 11, rowing: 0 }));
    expect(result.current.status).toBe('finished');
  });

  it('an end state as the first packet, with no work seen, builds nothing', async () => {
    const { result } = await connectedHook();
    emit('0031', general({ t: 600, dist: 2500, state: 12, rowing: 0 }));
    expect(result.current.summary).toBeNull();
    expect(result.current.status).toBe('connected');
  });

  it('state 10 then 0039 builds once and refines only the fields 0039 carries', async () => {
    const { result } = await connectedHook();
    rowStroke({ t: 599.5, dist: 2498, avgPace: 12100, power: 195, cal: 30 });
    emit('0031', general({ t: 600, dist: 2500.6, state: 10, rowing: 0 }));
    const built = result.current.summary;

    emit('0039', rowSummary({ t: 601.2, dist: 2502, spm: 25 }));

    expect(result.current.status).toBe('finished');
    expect(result.current.summary).toEqual({
      ...built,
      distance: 2502,
      elapsedTime: 601.2,
      elapsedStr: '10:01',
      avgSpm: 25,
    });
    expect(result.current.summary.avgWatts).toBe(195);
    expect(result.current.summary.maxWatts).toBe(203);
    expect(result.current.summary.calories).toBe(30);
  });

  it('0039 alone after work ends the piece', async () => {
    const { result } = await connectedHook();
    rowStroke({ t: 300, dist: 1250 });
    emit('0039', rowSummary({ t: 600, dist: 2500, spm: 26 }));

    expect(result.current.status).toBe('finished');
    expect(result.current.summary.distance).toBe(2500);
    expect(result.current.summary.elapsedTime).toBe(600);
    expect(result.current.summary.avgSpm).toBe(26);
  });

  it('ignores a 0039 that arrives before any work', async () => {
    const { result } = await connectedHook();
    emit('0039', rowSummary({ t: 1800, dist: 7000, spm: 20 }));
    expect(result.current.summary).toBeNull();

    rowStroke({ t: 10, dist: 50 });
    emit('0031', general({ t: 11, dist: 52, state: 10, rowing: 0 }));
    expect(result.current.summary.distance).toBe(52);
  });

  it('repeated end packets do not build a second summary', async () => {
    const { result } = await connectedHook();
    rowStroke({ t: 10, dist: 50 });
    emit('0031', general({ t: 11, dist: 52, state: 10, rowing: 0 }));
    const first = result.current.summary;

    emit('0031', general({ t: 12, dist: 53, state: 10, rowing: 0 }));
    emit('0031', general({ t: 13, dist: 54, state: 12, rowing: 0 }));

    expect(result.current.summary).toBe(first);
    expect(result.current.status).toBe('finished');
  });

  it('an end packet after a manual finish() is a no-op', async () => {
    const { result } = await connectedHook();
    rowStroke({ t: 10, dist: 50 });
    act(() => result.current.finish());
    const first = result.current.summary;

    emit('0031', general({ t: 11, dist: 52, state: 10, rowing: 0 }));
    expect(result.current.summary).toBe(first);
    expect(result.current.summary.distance).toBe(50);
  });

  it('a zeroed idle packet after the work does not wipe the distance and time at END', async () => {
    const { result } = await connectedHook();
    rowStroke({ t: 600, dist: 2500 });
    // The PM5 drops back to waitToBegin with its counters zeroed.
    emit('0031', general({ t: 0, dist: 0, state: 0, rowing: 0 }));
    expect(result.current.status).toBe('connected');

    act(() => result.current.finish());
    expect(result.current.summary.distance).toBe(2500);
    expect(result.current.summary.elapsedTime).toBe(600);
    expect(result.current.summary.elapsedStr).toBe('10:00');
  });

  it('a 0039 from the next piece does not overwrite a built summary', async () => {
    const { result } = await connectedHook();
    rowStroke({ t: 599.5, dist: 2498 });
    emit('0031', general({ t: 600, dist: 2500, state: 10, rowing: 0 }));
    const built = result.current.summary;

    // Next piece: rearm, row a short one, its 0039 lands.
    emit('0031', general({ t: 0, dist: 0, state: 13, rowing: 0 }));
    emit('0039', rowSummary({ t: 60, dist: 250, spm: 30 }));

    expect(result.current.summary).toBe(built);
    expect(result.current.summary.distance).toBe(2500);
  });

  it('a 0039 ending within REFINE_MARGIN_S before the piece still refines', async () => {
    const { result } = await connectedHook();
    rowStroke({ t: 599.5, dist: 2498 });
    emit('0031', general({ t: 600, dist: 2500, state: 10, rowing: 0 }));

    emit('0039', rowSummary({ t: 598.5, dist: 2499.4, spm: 25 }));
    expect(result.current.summary.distance).toBe(2499);
    expect(result.current.summary.elapsedTime).toBe(598.5);
  });
});

describe('usePM5 connect ordering', () => {
  it.each([false, true])(
    'retains work after primary startup rejection on browser (ended: %s)',
    async (ended) => {
      let rejectStart;
      subscribeGates = {
        '0031': new Promise((_, reject) => {
          rejectStart = reject;
        }),
      };
      const { result } = renderHook(() => usePM5());
      connectToPM5Mock.mockResolvedValue({
        device: fakeDevice,
        chars: ALL_CHARS,
      });
      let pending;
      await act(async () => {
        pending = result.current.connect();
        await vi.waitFor(() => expect(subscriptions['0031']).toBeDefined());
      });
      emit('0031', general({ t: 120, dist: 500 }));
      if (ended)
        emit('0031', general({ t: 120, dist: 500, state: 10, rowing: 0 }));
      await act(async () => {
        rejectStart(new Error('startup failed'));
        await pending;
      });
      expect(disconnectPM5Mock).toHaveBeenCalledWith(fakeDevice);
      if (!ended) {
        expect(result.current.lifecycle).toBe('recovery');
        act(() => result.current.finish());
      }
      expect(result.current.summary).toMatchObject({
        elapsedTime: 120,
        distance: 500,
      });
      emit('0031', general({ t: 121, dist: 504 }));
      expect(result.current.summary).toMatchObject({
        elapsedTime: 120,
        distance: 500,
      });
    }
  );
  it('a rowing packet that lands while optional subscriptions are pending is not overwritten', async () => {
    let release;
    subscribeGates = {
      '0032': new Promise((resolve) => {
        release = resolve;
      }),
    };
    const { result } = renderHook(() => usePM5());
    connectToPM5Mock.mockResolvedValue({
      device: fakeDevice,
      chars: ALL_CHARS,
    });

    let pending;
    await act(async () => {
      pending = result.current.connect();
      await vi.waitFor(() => expect(subscriptions['0032']).toBeDefined());
    });
    expect(result.current.status).toBe('connecting');

    emit('0031', general({ t: 1, dist: 3, state: 1, rowing: 1 }));
    expect(result.current.status).toBe('rowing');

    await act(async () => {
      release();
      await pending;
    });
    expect(result.current.status).toBe('rowing');
  });
});

describe('usePM5 missing characteristics', () => {
  it('without 0032/0033 samples carry nulls, connect still succeeds and the gap is reported', async () => {
    const { result } = await connectedHook({
      ...ALL_CHARS,
      additionalStatus1: null,
      additionalStatus2: null,
    });
    expect(result.current.status).toBe('connected');
    expect(captureError).toHaveBeenCalledWith(expect.any(Error), {
      source: 'pm5Bluetooth',
      char: '0032',
    });
    expect(captureError).toHaveBeenCalledWith(expect.any(Error), {
      source: 'pm5Bluetooth',
      char: '0033',
    });

    emit('0031', general({ t: 10, dist: 50, state: 1, rowing: 1 }));
    expect(result.current.status).toBe('rowing');
    expect(result.current.metrics.strokeRate).toBeNull();
    expect(result.current.metrics.pace500).toBeNull();
    expect(result.current.metrics.watts).toBeNull();
    expect(result.current.metrics.calories).toBeNull();

    act(() => result.current.finish());
    expect(result.current.summary).toEqual({
      distance: 50,
      elapsedTime: 10,
      elapsedStr: '00:10',
      avgWatts: 0,
      avgPace: 0,
      avgSpm: 0,
      maxWatts: 0,
      calories: 0,
    });
  });

  it('without 0033 avgWatts falls back to the 0032 average pace', async () => {
    const { result } = await connectedHook({
      ...ALL_CHARS,
      additionalStatus2: null,
    });
    emit('0032', add1({ t: 10, avgPace: 12000 }));
    emit('0031', general({ t: 10, dist: 50, state: 1, rowing: 1 }));
    emit('0031', general({ t: 11, dist: 52, state: 10, rowing: 0 }));

    expect(result.current.summary.avgWatts).toBe(203);
    expect(result.current.summary.calories).toBe(0);
  });

  it('reports a missing optional characteristic without device details', async () => {
    const original = new Error('NotFoundError: private device AA');
    await connectedHook(
      { ...ALL_CHARS, additionalStatus2: null },
      {
        additionalStatus1: null,
        additionalStatus2: original,
        workoutSummary: null,
      }
    );
    expect(captureError).toHaveBeenCalledWith(expect.any(Error), {
      source: 'pm5Bluetooth',
      char: '0033',
    });
    expect(captureError.mock.calls[0][0].message).not.toContain(
      'private device'
    );
  });

  it('a failed optional subscription is reported and connect carries on', async () => {
    failSubscribe = new Set(['0039']);
    const { result } = await connectedHook();
    expect(result.current.status).toBe('connected');
    expect(captureError).toHaveBeenCalledWith(expect.any(Error), {
      source: 'pm5Bluetooth',
      char: '0039',
    });
  });

  it('a missing 0031 characteristic is an error', async () => {
    const { result } = renderHook(() => usePM5());
    connectToPM5Mock.mockRejectedValue(new Error('NotFoundError: 0031'));
    await act(async () => {
      await result.current.connect();
    });
    expect(result.current.status).toBe('error');
    expect(result.current.error).toBe('NotFoundError: 0031');
    // No link was made, so nothing to report or close (e.g. chooser dismissed).
    expect(captureError).not.toHaveBeenCalled();
    expect(disconnectPM5Mock).not.toHaveBeenCalled();
  });

  it('a failed 0031 subscription is an error, is reported and closes the link', async () => {
    failSubscribe = new Set(['0031']);
    const { result } = await connectedHook();
    expect(result.current.status).toBe('error');
    expect(result.current.error).toBe('startNotifications failed for 0031');
    expect(captureError).toHaveBeenCalledWith(expect.any(Error), {
      source: 'pm5Bluetooth',
    });
    expect(captureError.mock.calls[0][0].message).toBe(
      'PM5 connection setup failed'
    );
    expect(disconnectPM5Mock).toHaveBeenCalledWith(fakeDevice);
  });
});

describe('usePM5 finish() — manual END rescue', () => {
  it('builds the summary from what has been seen instead of discarding the session', async () => {
    const { result } = await connectedHook();
    rowStroke({ t: 300, dist: 1250, pace: 12500 });
    rowStroke({ t: 600, dist: 2600, pace: 11500 });
    expect(result.current.status).toBe('rowing');

    act(() => result.current.finish());

    expect(result.current.status).toBe('finished');
    expect(result.current.summary).toEqual({
      distance: 2600,
      elapsedTime: 600,
      elapsedStr: '10:00',
      avgWatts: 203,
      avgPace: 12000,
      avgSpm: 24,
      maxWatts: 230,
      calories: 0,
    });
  });

  it('null-safes a finish with no metrics ever received (PM5 dead before first packet)', async () => {
    const { result } = await connectedHook();

    act(() => result.current.finish());

    expect(result.current.status).toBe('finished');
    expect(result.current.summary).toEqual({
      distance: 0,
      elapsedTime: 0,
      elapsedStr: '00:00',
      avgWatts: 0,
      avgPace: 0,
      avgSpm: 0,
      maxWatts: 0,
      calories: 0,
    });
  });

  it('reset() clears the summary and disconnects', async () => {
    const { result } = await connectedHook();
    rowStroke({ t: 10, dist: 50 });
    act(() => result.current.finish());
    expect(result.current.summary).not.toBeNull();

    act(() => result.current.reset());

    expect(result.current.summary).toBeNull();
    expect(result.current.status).toBe('idle');
    expect(disconnectPM5Mock).toHaveBeenCalled();
  });

  it('a fresh connect starts a new piece', async () => {
    const { result } = await connectedHook();
    rowStroke({ t: 10, dist: 50 });
    act(() => result.current.finish());

    await act(async () => {
      await result.current.connect();
    });
    expect(result.current.summary).toBeNull();
    rowStroke({ t: 5, dist: 20 });
    emit('0031', general({ t: 6, dist: 22, state: 10, rowing: 0 }));
    expect(result.current.summary.distance).toBe(22);
  });
});

describe('usePM5 connect errors (AC-T2)', () => {
  it('keeps a string code from pm5Bluetooth next to the message', async () => {
    const err = new Error('Web Bluetooth is not supported');
    err.code = 'PM5_UNSUPPORTED';
    connectToPM5Mock.mockRejectedValue(err);
    const { result } = renderHook(() => usePM5());
    await act(async () => {
      await result.current.connect();
    });
    expect(result.current.status).toBe('error');
    expect(result.current.error).toBe('Web Bluetooth is not supported');
    expect(result.current.errorCode).toBe('PM5_UNSUPPORTED');

    await act(async () => {
      result.current.reset();
    });
    expect(result.current.errorCode).toBeNull();
  });

  it("ignores a DOMException's numeric legacy code", async () => {
    connectToPM5Mock.mockRejectedValue(
      new globalThis.DOMException(
        'User cancelled the requestDevice() chooser.',
        'NotFoundError'
      )
    );
    const { result } = renderHook(() => usePM5());
    await act(async () => {
      await result.current.connect();
    });
    expect(result.current.error).toBe(
      'User cancelled the requestDevice() chooser.'
    );
    expect(result.current.errorCode).toBeNull();
  });
});

describe('usePM5 24-bit sentinel and underflow guard (#980)', () => {
  function rawGeneral({ rawT = 0, rawDist = 0, state = 1, rowing = 1 } = {}) {
    const v = new DataView(new ArrayBuffer(19));
    set3ByteLE(v, 0, rawT);
    set3ByteLE(v, 3, rawDist);
    v.setUint8(8, state);
    v.setUint8(9, rowing);
    return v;
  }

  function rawRowSummary({ rawT = 0, rawDist = 0, spm = 0 } = {}) {
    const v = new DataView(new ArrayBuffer(20));
    set3ByteLE(v, 4, rawT);
    set3ByteLE(v, 7, rawDist);
    v.setUint8(10, spm);
    return v;
  }

  it('0039 with 0xFFFFFF distance on initial finish preserves live-sample distance', async () => {
    const { result } = await connectedHook();
    rowStroke({ t: 239.5, dist: 806 });
    emit('0039', rawRowSummary({ rawT: 24000, rawDist: 0xffffff, spm: 22 }));

    expect(result.current.status).toBe('finished');
    expect(result.current.summary.distance).toBe(806);
    expect(result.current.summary.elapsedTime).toBe(240);
    expect(result.current.summary.elapsedStr).toBe('04:00');
    expect(result.current.summary.avgSpm).toBe(22);
  });

  it('0039 with 0xFFFFFF distance on late refine keeps live distance and refines valid fields', async () => {
    const { result } = await connectedHook();
    rowStroke({ t: 239.5, dist: 806, spm: 21 });
    emit('0031', general({ t: 239.5, dist: 806, state: 10, rowing: 0 }));
    expect(result.current.status).toBe('finished');
    expect(result.current.summary.distance).toBe(806);

    emit('0039', rawRowSummary({ rawT: 24000, rawDist: 0xffffff, spm: 22 }));

    expect(result.current.summary.distance).toBe(806);
    expect(result.current.summary.elapsedTime).toBe(240);
    expect(result.current.summary.elapsedStr).toBe('04:00');
    expect(result.current.summary.avgSpm).toBe(22);
  });

  it('ignores a corrupt 0031 with 0xFFFFFF distance or elapsedTime without corrupting metrics or summary', async () => {
    const { result } = await connectedHook();
    rowStroke({ t: 120, dist: 450 });
    expect(result.current.metrics.distance).toBe(450);

    emit('0031', rawGeneral({ rawT: 12050, rawDist: 0xffffff }));
    emit('0031', rawGeneral({ rawT: 0xffffff, rawDist: 4520 }));

    expect(result.current.metrics.distance).toBe(450);
    expect(result.current.metrics.elapsedTime).toBe(120);

    emit('0031', general({ t: 121, dist: 454, state: 10, rowing: 0 }));
    expect(result.current.summary.distance).toBe(454);
    expect(result.current.summary.elapsedTime).toBe(121);
  });

  it('ignores corrupt 0032 and 0033 packets with 0xFFFFFF elapsedTime', async () => {
    const { result } = await connectedHook();
    rowStroke({ t: 60, dist: 250, spm: 24, pace: 12000, power: 200, cal: 15 });

    const badAdd1 = new DataView(new ArrayBuffer(17));
    set3ByteLE(badAdd1, 0, 0xffffff);
    badAdd1.setUint8(5, 99);
    badAdd1.setUint16(7, 5000, true);
    emit('0032', badAdd1);

    const badAdd2 = new DataView(new ArrayBuffer(20));
    set3ByteLE(badAdd2, 0, 0xffffff);
    badAdd2.setUint16(4, 999, true);
    badAdd2.setUint16(6, 999, true);
    emit('0033', badAdd2);

    emit('0031', general({ t: 60.5, dist: 252, state: 1, rowing: 1 }));
    expect(result.current.metrics.strokeRate).toBe(24);
    expect(result.current.metrics.calories).toBe(15);
  });

  it('0039 with elapsedTime: null on initial finish preserves live-sample elapsedTime (never coerces to 0)', async () => {
    const { result } = await connectedHook();
    rowStroke({ t: 240, dist: 805 });
    emit('0039', rawRowSummary({ rawT: 0xffffff, rawDist: 8060, spm: 22 }));

    expect(result.current.status).toBe('finished');
    expect(result.current.summary.elapsedTime).toBe(240);
    expect(result.current.summary.elapsedStr).toBe('04:00');
    expect(result.current.summary.distance).toBe(806);
    expect(result.current.summary.avgSpm).toBe(22);
  });

  it('late 0039 with elapsedTime: null is ignored even when ref.elapsedTime <= REFINE_MARGIN_S', async () => {
    const { result } = await connectedHook();
    // Short piece (1.5 s <= REFINE_MARGIN_S of 2 s): without an explicit
    // elapsedTime != null guard, JS coerces null < (1.5 - 2) -> 0 < -0.5 -> false
    // and would overwrite the built summary.
    rowStroke({ t: 1.5, dist: 8, spm: 24 });
    emit('0031', general({ t: 1.5, dist: 8, state: 10, rowing: 0 }));
    const built = result.current.summary;
    expect(built.distance).toBe(8);
    expect(built.elapsedTime).toBe(1.5);

    emit('0039', rawRowSummary({ rawT: 0xffffff, rawDist: 9990, spm: 35 }));

    expect(result.current.summary).toBe(built);
    expect(result.current.summary.distance).toBe(8);
    expect(result.current.summary.elapsedTime).toBe(1.5);
    expect(result.current.summary.avgSpm).toBe(24);
  });
});

describe('usePM5, pieceActive and splitTracker lifecycle (#981)', () => {
  it('latches pieceActive on first work sample and keeps it true across flywheel pauses and PM5 rests', async () => {
    const { result } = await connectedHook();
    expect(result.current.pieceActive).toBe(false);
    expect(result.current.splitTracker).toBeNull();

    // First work sample latches pieceActive true.
    rowStroke({ t: 10, dist: 45, spm: 24 });
    expect(result.current.status).toBe('rowing');
    expect(result.current.pieceActive).toBe(true);

    // Just Row flywheel pause (workoutState: 1, rowingState: 0) drops status
    // to 'connected', but pieceActive stays true.
    emit('0031', general({ t: 15, dist: 50, state: 1, rowing: 0 }));
    expect(result.current.status).toBe('connected');
    expect(result.current.pieceActive).toBe(true);

    // PM5 interval rest states (3, 4, 6, 7, 8, 9) drop status to 'connected',
    // and pieceActive stays true through every rest state.
    for (const restState of [3, 4, 6, 7, 8, 9]) {
      emit('0031', general({ t: 20, dist: 50, state: restState, rowing: 0 }));
      expect(result.current.status).toBe('connected');
      expect(result.current.pieceActive).toBe(true);
    }
  });

  it('clears pieceActive on finishPiece while preserving splitTracker until reset/disconnect/connect', async () => {
    const { result } = await connectedHook();
    rowStroke({ t: 60, dist: 250, spm: 24 });
    const fakeTracker = { phase: 'work', splits: [{ n: 1 }], intervalNo: 2 };
    act(() => {
      result.current.setSplitTracker(fakeTracker);
    });
    expect(result.current.pieceActive).toBe(true);
    expect(result.current.splitTracker).toBe(fakeTracker);

    act(() => {
      result.current.finish();
    });
    expect(result.current.status).toBe('finished');
    expect(result.current.pieceActive).toBe(false);
    expect(result.current.splitTracker).toBe(fakeTracker);
  });

  it('clears pieceActive and splitTracker on disconnect, reset, new connect, and gattserverdisconnected', async () => {
    // disconnect()
    const h1 = await connectedHook();
    rowStroke({ t: 30, dist: 120, spm: 22 });
    act(() => {
      h1.result.current.setSplitTracker({ phase: 'work', splits: [{ n: 1 }] });
    });
    expect(h1.result.current.pieceActive).toBe(true);
    expect(h1.result.current.splitTracker).not.toBeNull();

    act(() => {
      h1.result.current.disconnect();
    });
    expect(h1.result.current.pieceActive).toBe(false);
    expect(h1.result.current.splitTracker).toBeNull();

    // reset()
    await act(async () => {
      await h1.result.current.connect();
    });
    rowStroke({ t: 30, dist: 120, spm: 22 });
    act(() => {
      h1.result.current.setSplitTracker({ phase: 'work', splits: [{ n: 1 }] });
    });
    expect(h1.result.current.pieceActive).toBe(true);
    act(() => {
      h1.result.current.reset();
    });
    expect(h1.result.current.pieceActive).toBe(false);
    expect(h1.result.current.splitTracker).toBeNull();

    // connect() for a new piece
    await act(async () => {
      await h1.result.current.connect();
    });
    rowStroke({ t: 30, dist: 120, spm: 22 });
    act(() => {
      h1.result.current.setSplitTracker({ phase: 'work', splits: [{ n: 1 }] });
    });
    expect(h1.result.current.pieceActive).toBe(true);
    await act(async () => {
      await h1.result.current.connect();
    });
    expect(h1.result.current.pieceActive).toBe(false);
    expect(h1.result.current.splitTracker).toBeNull();

    // unexpected gattserverdisconnected
    rowStroke({ t: 30, dist: 120, spm: 22 });
    act(() => {
      h1.result.current.setSplitTracker({ phase: 'work', splits: [{ n: 1 }] });
    });
    expect(h1.result.current.pieceActive).toBe(true);
    const onDrop = fakeDevice.addEventListener.mock.calls
      .filter(([ev]) => ev === 'gattserverdisconnected')
      .at(-1)[1];
    act(() => {
      onDrop();
    });
    expect(h1.result.current.status).toBe('idle');
    expect(h1.result.current.pieceActive).toBe(false);
    expect(h1.result.current.splitTracker).toBeNull();
  });
});
