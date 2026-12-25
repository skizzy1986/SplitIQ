import React, { useState } from 'react';
import { createFakeCsafePM5 } from '../../../test/fakeCsafePM5.js';
let fake;
function openFakeControl() {
  let reply;
  const rx = {
    addEventListener: (_event, fn) => {
      reply = fn;
    },
    removeEventListener: () => {
      reply = null;
    },
    startNotifications: async () => {},
    stopNotifications: async () => {},
  };
  fake.transport.onChunk((bytes) =>
    reply?.({
      target: {
        value: new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength),
      },
    })
  );
  const tx = { writeValueWithResponse: (bytes) => fake.transport.write(bytes) };
  return { getCharacteristic: async (id) => (id.includes('0021') ? tx : rx) };
}
import { it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  act,
  fireEvent,
  render,
  screen,
  within,
  waitFor,
} from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import userEvent from '@testing-library/user-event';

// Exercise the real mobile shell and PM5 provider with a mocked native boundary.
const listeners = vi.hoisted(() => ({}));
const scan = vi.hoisted(() => ({ onSighting: null }));
const subs = vi.hoisted(() => ({}));
const registrations = vi.hoisted(() => ({}));
const deviceEvents = vi.hoisted(() => ({}));
const insertMock = vi.hoisted(() => vi.fn());
const queueMock = vi.hoisted(() => vi.fn());
const authMock = vi.hoisted(() => vi.fn());
const ble = vi.hoisted(() => ({
  requestPermissions: vi.fn(),
  getConnectedDevices: vi.fn(),
  disconnect: vi.fn(),
}));
const disconnectPM5Mock = vi.hoisted(() => vi.fn());

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => true, getPlatform: () => 'android' },
}));
vi.mock('@capacitor/app', () => ({
  App: {
    addListener: (event, fn) => {
      listeners[event] = fn;
      return Promise.resolve({ remove: () => {} });
    },
    minimizeApp: vi.fn(),
  },
}));
vi.mock('@capgo/capacitor-bluetooth-low-energy', () => ({
  BluetoothLowEnergy: ble,
}));
vi.mock('../../../services/pm5Scan', async () => {
  const actual = await vi.importActual('../../../services/pm5Scan');
  return {
    ...actual,
    checkScanPrerequisites: async () => ({ locationOff: false }),
    startPM5Scan: async (fn) => {
      scan.onSighting = fn;
      return () => {};
    },
    connectToChosenPM5: async (id) => ({
      device: {
        id,
        gatt: {
          connected: true,
          getPrimaryService: async () => openFakeControl(),
        },
        addEventListener: (name, callback) => {
          deviceEvents[name] = callback;
        },
      },
      chars: { generalStatus: { id: '0031' }, workoutSummary: { id: '0039' } },
      errors: {},
    }),
  };
});
vi.mock('../../../services/pm5Bluetooth', async () => {
  const actual = await vi.importActual('../../../services/pm5Bluetooth');
  return {
    ...actual,
    subscribe: async (char, _parser, cb) => {
      registrations[char.id] = (registrations[char.id] ?? 0) + 1;
      subs[char.id] = cb;
    },
    disconnectPM5: (...args) => disconnectPM5Mock(...args),
  };
});
vi.mock('../../../utils/sentry.js', () => ({ captureError: vi.fn() }));
vi.mock('../../../supabaseClient', () => ({
  supabase: {
    auth: { getUser: (...args) => authMock(...args) },
    from: () => ({ insert: (...args) => insertMock(...args) }),
  },
}));
vi.mock('../../../hooks/useOfflineQueue', () => ({
  useOfflineQueue: () => ({ addToQueue: queueMock, pending: 0 }),
}));

// Today's start buttons, as MobileToday calls them: "Pick a workout" and
// "Tweak" ("Plan intervals" with the v10 screen on).
vi.mock('../../../views/mobile/MobileToday.jsx', () => ({
  default: ({ onStartSession }) => (
    <>
      <p>TODAY</p>
      <button type="button" onClick={() => onStartSession('pick')}>
        Pick a workout
      </button>
      <button type="button" onClick={() => onStartSession('tweak')}>
        Tweak
      </button>
    </>
  ),
}));
vi.mock('../../../views/mobile/MobileProgress.jsx', () => ({
  default: () => <p>PROGRESS</p>,
}));
vi.mock('../../../views/mobile/MobileRecovery.jsx', () => ({
  default: () => <p>BODY</p>,
}));
vi.mock('../../../views/mobile/MobileSettings.jsx', () => ({
  default: () => <p>SETTINGS</p>,
}));
vi.mock('../../../StrengthLogger.jsx', () => ({ default: () => null }));
vi.mock('../../../hooks/useSessions.js', () => ({
  useSessions: () => ({ data: [] }),
}));
vi.mock('../../../hooks/useEasyBand.js', () => ({ useEasyBand: () => null }));
import MobileApp from '../../../views/mobile/MobileApp.jsx';
import ErgLiveView from '../../../views/ErgLiveView.jsx';
import PM5Provider from '../../../hooks/PM5Provider.jsx';
import { usePM5 } from '../../../hooks/usePM5.js';
import { writeLiveErgFlag } from '../../../live-erg/liveErgFlag.js';
import { writeLastPm5Id } from '../../../utils/pm5LastUsed.js';

const tab = (name) => screen.getByRole('button', { name: new RegExp(name) });
beforeEach(() => {
  Object.keys(subs).forEach((k) => delete subs[k]);
  Object.keys(registrations).forEach((k) => delete registrations[k]);
  Object.keys(deviceEvents).forEach((k) => delete deviceEvents[k]);
  insertMock.mockReset().mockResolvedValue({ error: null });
  queueMock.mockReset();
  authMock.mockReset().mockResolvedValue({ data: { user: { id: 'user-1' } } });
  window.location.hash = '';
  window.localStorage.clear();
  // Last-used auto-choose (#771) connects on the first sighting.
  writeLastPm5Id('AA');
  Object.keys(listeners).forEach((k) => delete listeners[k]);
  ble.requestPermissions.mockReset().mockResolvedValue({});
  ble.getConnectedDevices.mockReset().mockResolvedValue({ devices: [] });
  ble.disconnect.mockReset().mockResolvedValue();
  disconnectPM5Mock.mockReset();
});
afterEach(() => {
  window.location.hash = '';
  Object.defineProperty(navigator, 'onLine', {
    value: true,
    configurable: true,
  });
});

const SLOW = { timeout: 5000 };

function withClient(ui) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return <QueryClientProvider client={client}>{ui}</QueryClientProvider>;
}

// After a Connect tap: the last-used PM5 is sighted and auto-chosen.
async function sightPM5() {
  await act(async () => {
    scan.onSighting({ deviceId: 'AA', name: 'PM5 1 Row' });
  });
}

async function openPlanner(user) {
  writeLiveErgFlag(true);
  render(withClient(<MobileApp />));
  await user.click(tab('^Train'));
  await user.click(
    await screen.findByRole('button', { name: /Plan a session/ }, SLOW)
  );
  return screen.findByTestId('live-erg-planner', {}, SLOW);
}

it.each(['leave', 'end'])(
  'retains recorded work and offers recovery actions: %s',
  async (action) => {
    fake = createFakeCsafePM5();
    const user = userEvent.setup();
    await openPlanner(user);
    await user.click(
      within(await screen.findByTestId('live-erg-connect', {}, SLOW)).getByRole(
        'button'
      )
    );
    await sightPM5();
    await user.click(
      await screen.findByRole('button', { name: 'Start' }, SLOW)
    );
    await act(async () => {
      subs['0031']({
        elapsedTime: 2,
        distance: 8,
        workoutType: 8,
        workoutState: 5,
        rowingState: 1,
      });
      subs['0031']({
        elapsedTime: 120,
        distance: 500,
        workoutType: 8,
        workoutState: 5,
        rowingState: 1,
      });
      subs['0031']({
        elapsedTime: 120,
        distance: 500,
        workoutType: 8,
        workoutState: 3,
        rowingState: 0,
      });
      listeners.pause();
      deviceEvents.gattserverdisconnected();
    });
    expect(screen.getByText('PM5 disconnected.')).toBeVisible();
    expect(screen.getByText(/Last recorded/)).toHaveTextContent('500 m');
    expect(screen.getByRole('list')).toHaveTextContent('500 m');
    await user.click(screen.getByRole('button', { name: /Back to Train/ }));
    await user.click(screen.getByRole('button', { name: 'Stay' }));
    expect(screen.getByText('PM5 disconnected.')).toBeVisible();
    if (action === 'leave') {
      await user.click(screen.getByRole('button', { name: /Back to Train/ }));
      await user.click(screen.getByRole('button', { name: 'Leave' }));
      expect(screen.queryByText('PM5 disconnected.')).toBeNull();
    } else {
      await user.click(
        screen.getByRole('button', { name: 'End recorded piece' })
      );
      expect(screen.getByText('INCOMPLETE SESSION')).toBeVisible();
      expect(screen.getByText('SAVE SESSION')).toBeVisible();
    }
    expect(insertMock).not.toHaveBeenCalled();
    expect(queueMock).not.toHaveBeenCalled();
  },
  20000
);

it.each(['pending', 'failed'])(
  'keeps the submitted summary and inputs on remount and retry: %s',
  async (mode) => {
    Object.defineProperty(navigator, 'onLine', {
      value: false,
      configurable: true,
    });
    fake = createFakeCsafePM5();
    let resolveAuth;
    if (mode === 'pending')
      authMock.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveAuth = resolve;
          })
      );
    queueMock
      .mockImplementationOnce(() => mode !== 'failed')
      .mockReturnValue(true);
    let pm5;
    function Harness() {
      const [visible, setVisible] = useState(true);
      pm5 = usePM5();
      return (
        <>
          <button onClick={() => setVisible((v) => !v)}>Toggle screen</button>
          {visible && <ErgLiveView />}
        </>
      );
    }
    render(
      withClient(
        <PM5Provider>
          <Harness />
        </PM5Provider>
      )
    );
    await act(async () => {
      await pm5.connect();
    });
    await sightPM5();
    await act(async () => {
      await pm5.choose('AA');
    });
    act(() => {
      subs['0031']({
        elapsedTime: 10,
        distance: 40,
        workoutType: 8,
        workoutState: 5,
        rowingState: 1,
      });
      pm5.finish();
    });
    const notes = screen.getByPlaceholderText(/How did it feel/);
    fireEvent.change(notes, { target: { value: 'first attempt notes' } });
    fireEvent.click(screen.getByRole('button', { name: /^7 —/ }));
    fireEvent.click(screen.getByText('SAVE SESSION'));
    if (mode === 'failed') await screen.findByText(/SAVE FAILED/);
    expect(screen.getByPlaceholderText(/How did it feel/)).toBeDisabled();
    expect(screen.getByRole('button', { name: /^8 —/ })).toBeDisabled();
    fireEvent.change(notes, { target: { value: 'new notes' } });
    act(() => subs['0039']({ elapsedTime: 20, distance: 100 }));
    fireEvent.click(screen.getByText('Toggle screen'));
    fireEvent.click(screen.getByText('Toggle screen'));
    expect(screen.getByPlaceholderText(/How did it feel/)).toHaveValue(
      'first attempt notes'
    );
    expect(screen.getByRole('button', { name: /^7 —/ })).toBeDisabled();
    expect(screen.getByText('40')).toBeVisible();
    if (mode === 'pending') {
      await act(async () => {
        resolveAuth({ data: { user: { id: 'user-1' } } });
      });
    } else {
      fireEvent.click(screen.getByText('SAVE SESSION'));
    }
    await waitFor(() =>
      expect(screen.getByText(/SAVED LOCALLY/)).toBeVisible()
    );
    expect(queueMock.mock.lastCall[0]).toMatchObject({
      distance_m: 40,
      srpe: 7,
      exercises: [{ name: 'Notes', notes: 'first attempt notes' }],
    });
  }
);

it.each([false, true])(
  '1661 source on simulated Android. Send plan first %s. In-app tabs and Capacitor pause during rest',
  async (sendFirst) => {
    fake = createFakeCsafePM5({ chunkSize: 4 });
    const user = userEvent.setup();
    const plan = {
      type: 'int',
      ints: [180, 180, 180, 0].map((rest) => ({
        unit: 'm',
        work: 1000,
        rest,
        watts: 250,
        rate: 22,
      })),
    };
    window.localStorage.setItem(
      'splitiq.liveErg.workout',
      JSON.stringify(plan)
    );
    const planner = await openPlanner(user);
    expect(planner).toBeVisible();
    await user.click(
      within(await screen.findByTestId('live-erg-connect', {}, SLOW)).getByRole(
        'button'
      )
    );
    await sightPM5();
    await user.click(
      await screen.findByRole('button', { name: 'Start' }, SLOW)
    );
    const live = await screen.findByTestId('live-erg-session', {}, SLOW);
    const feed = async (elapsedTime, distance, workoutState, rowingState) =>
      act(async () => {
        subs['0031']({
          elapsedTime,
          distance,
          workoutState,
          rowingState,
          workoutType: 8,
          strokeState: 0,
        });
      });
    const send = await screen.findByRole(
      'button',
      { name: 'Send to PM5' },
      SLOW
    );
    const registeredBefore = { ...registrations };
    expect(send).toBeEnabled();
    expect(fake.written).toHaveLength(0);
    if (sendFirst) {
      await user.click(send);
      expect(
        await screen.findByText(/Sent to the PM5/i, {}, SLOW)
      ).toBeVisible();
      expect(fake.written).toHaveLength(12);
    }
    await feed(2, 8, 5, 1);
    await feed(120, 500, 5, 1);
    await feed(240, 1000, 5, 1);
    await feed(240, 1000, 3, 0);
    expect(live).toHaveAttribute('data-phase', 'rest');
    expect(live).toHaveTextContent(/next: Interval 2/);
    const table = screen.getByTestId('live-erg-split-table');
    expect(table).toHaveTextContent(/4:00/);
    const before = table.textContent;
    for (const destination of ['Body', 'Today', 'Progress']) {
      await user.click(tab('^' + destination));
      expect(live).not.toBeVisible();
      await user.click(tab('^Train'));
      expect(screen.getByTestId('live-erg-session')).toBe(live);
      expect(live).toHaveAttribute('data-phase', 'rest');
      expect(screen.getByTestId('live-erg-split-table').textContent).toBe(
        before
      );
    }
    expect(disconnectPM5Mock).not.toHaveBeenCalled();
    expect(registrations).toEqual(registeredBefore);
    const saved = window.localStorage.getItem('splitiq.liveErg.workout');
    expect(saved).toBeTruthy();
    expect(listeners.pause).toBeTypeOf('function');
    ble.getConnectedDevices.mockResolvedValue({
      devices: [{ deviceId: 'AA' }],
    });
    await act(async () => {
      listeners.pause();
    });
    await act(async () => {
      listeners.resume?.();
    });
    expect(disconnectPM5Mock).not.toHaveBeenCalled();
    expect(registrations).toEqual(registeredBefore);
    expect(screen.getByTestId('live-erg-session')).toBe(live);
    expect(screen.getByTestId('live-erg-split-table').textContent).toBe(before);
    expect(insertMock).not.toHaveBeenCalled();
    expect(queueMock).not.toHaveBeenCalled();
    await feed(241, 1004, 5, 1);
    expect(screen.getByTestId('live-erg-segment-label')).toHaveTextContent(
      'Interval 2'
    );
    expect(screen.getByTestId('live-erg-split-table')).toHaveTextContent(
      '4:00'
    );
    expect(fake.written).toHaveLength(sendFirst ? 12 : 0);
  },
  40000
);
