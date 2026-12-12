import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import userEvent from '@testing-library/user-event';

// #882 on the phone: the real shell, the real PM5Provider and the real usePM5,
// with only pm5Scan, the plugin, the PM5 link and Supabase mocked. The first
// suites use a stand-in live screen that wires the real SessionExitBar the way
// ErgLiveView does; `view.real` switches to the real ErgLiveView.
const listeners = vi.hoisted(() => ({}));
const scan = vi.hoisted(() => ({ onSighting: null }));
const view = vi.hoisted(() => ({ real: false }));
const subs = vi.hoisted(() => ({}));
const insertMock = vi.hoisted(() => vi.fn());
const queueMock = vi.hoisted(() => vi.fn());
const ble = vi.hoisted(() => ({
  requestPermissions: vi.fn(),
  getConnectedDevices: vi.fn(),
  disconnect: vi.fn(),
}));
const disconnectPM5Mock = vi.hoisted(() => vi.fn());

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => true },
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
      device: { id, gatt: { connected: true }, addEventListener: () => {} },
      chars: { generalStatus: { id: '0031' } },
      errors: {},
    }),
  };
});
vi.mock('../../../services/pm5Bluetooth', async () => {
  const actual = await vi.importActual('../../../services/pm5Bluetooth');
  return {
    ...actual,
    subscribe: async (char, _parser, cb) => {
      subs[char.id] = cb;
    },
    disconnectPM5: (...args) => disconnectPM5Mock(...args),
  };
});
vi.mock('../../../utils/sentry.js', () => ({ captureError: vi.fn() }));
vi.mock('../../../supabaseClient', () => ({
  supabase: {
    auth: { getUser: async () => ({ data: { user: { id: 'user-1' } } }) },
    from: () => ({ insert: (...args) => insertMock(...args) }),
  },
}));
vi.mock('../../../hooks/useOfflineQueue', () => ({
  useOfflineQueue: () => ({ addToQueue: queueMock, pending: 0 }),
}));

// Today's start buttons, as MobileToday calls them: "Pick a workout" and
// "Tweak" ("Plan intervals" with the v10 screen on).
vi.mock('../MobileToday.jsx', () => ({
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
vi.mock('../MobileProgress.jsx', () => ({ default: () => <p>PROGRESS</p> }));
vi.mock('../MobileRecovery.jsx', () => ({ default: () => <p>BODY</p> }));
vi.mock('../MobileSettings.jsx', () => ({ default: () => <p>SETTINGS</p> }));
vi.mock('../../../StrengthLogger.jsx', () => ({ default: () => null }));
vi.mock('../../../hooks/useSessions.js', () => ({
  useSessions: () => ({ data: [] }),
}));
vi.mock('../../../hooks/useEasyBand.js', () => ({ useEasyBand: () => null }));
// ErgLiveView:952-972 on main: the exit bar asks first while connected or
// rowing, and Leave disconnects before leaving.
vi.mock('../../ErgLiveView.jsx', async () => {
  const { default: RealErgLiveView } = await vi.importActual(
    '../../ErgLiveView.jsx'
  );
  const { usePM5 } = await import('../../../hooks/usePM5');
  const { default: SessionExitBar } =
    await import('../../../components/mobile/SessionExitBar.jsx');
  return {
    default: (props) =>
      view.real ? <RealErgLiveView {...props} /> : <LiveStandIn {...props} />,
  };
  function LiveStandIn({ onExit }) {
    const pm5 = usePM5();
    const confirm =
      pm5.status === 'connected' || pm5.status === 'rowing'
        ? 'Leave now? The PM5 disconnects.'
        : null;
    return (
      <>
        <SessionExitBar
          confirm={confirm}
          onExit={() => {
            pm5.disconnect();
            onExit();
          }}
        />
        <p>ERG LIVE {pm5.status}</p>
        <button type="button" onClick={() => pm5.connect()}>
          Connect
        </button>
      </>
    );
  }
});

import MobileApp from '../MobileApp.jsx';
import ErgLiveView from '../../ErgLiveView.jsx';
import PM5Provider from '../../../hooks/PM5Provider.jsx';
import { writeLiveErgFlag } from '../../../live-erg/liveErgFlag.js';
import { writeLastPm5Id } from '../../../utils/pm5LastUsed.js';

const tab = (name) => screen.getByRole('button', { name: new RegExp(name) });
const back = () => act(() => listeners.backButton?.());

async function connectedSession(user) {
  render(<MobileApp />);
  await user.click(tab('Train'));
  await user.click(await screen.findByRole('button', { name: /Erg session/ }));
  // The first visit loads the provider's chunk; give it more than 1 s.
  await user.click(
    await screen.findByRole('button', { name: 'Connect' }, { timeout: 5000 })
  );
  await act(async () => {
    scan.onSighting({ deviceId: 'AA', name: 'PM5 1 Row' });
  });
  expect(
    await screen.findByText('ERG LIVE connected', {}, { timeout: 5000 })
  ).toBeInTheDocument();
}

beforeEach(() => {
  view.real = false;
  Object.keys(subs).forEach((k) => delete subs[k]);
  insertMock.mockReset().mockResolvedValue({ error: null });
  queueMock.mockReset();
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
});

describe('the PM5 link survives screen changes (#882 AC1)', () => {
  it('Body and back, Settings and back: still connected, nothing closed', async () => {
    const user = userEvent.setup();
    await connectedSession(user);

    await user.click(tab('Body'));
    expect(await screen.findByText('BODY')).toBeInTheDocument();
    await user.click(tab('Train'));
    expect(await screen.findByText('ERG LIVE connected')).toBeInTheDocument();

    act(() => {
      window.location.hash = '#/settings';
      window.dispatchEvent(new window.Event('hashchange'));
    });
    expect(await screen.findByText('SETTINGS')).toBeInTheDocument();
    await user.click(tab('Train'));
    expect(await screen.findByText('ERG LIVE connected')).toBeInTheDocument();

    expect(disconnectPM5Mock).not.toHaveBeenCalled();
    expect(ble.disconnect).not.toHaveBeenCalled();
  });
});

describe('the tab bar mid-piece (#882 AC5)', () => {
  it('is there while connected in a live session', async () => {
    const user = userEvent.setup();
    await connectedSession(user);
    for (const name of ['Today', 'Train', 'Progress', 'Body'])
      expect(tab(`^${name}`)).toBeVisible();
  });
});

describe('Android back in a live session (#882 AC3)', () => {
  it('asks first while connected; Stay keeps the link, Leave closes it', async () => {
    const user = userEvent.setup();
    await connectedSession(user);

    back();
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
    expect(screen.getByText('ERG LIVE connected')).toBeInTheDocument();
    expect(disconnectPM5Mock).not.toHaveBeenCalled();

    // Back with the question open is Stay.
    back();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(screen.getByText('ERG LIVE connected')).toBeInTheDocument();
    expect(disconnectPM5Mock).not.toHaveBeenCalled();

    back();
    await user.click(screen.getByRole('button', { name: 'Leave' }));
    expect(disconnectPM5Mock).toHaveBeenCalledTimes(1);
    expect(disconnectPM5Mock.mock.calls[0][0].id).toBe('AA');
    expect(screen.queryByText(/ERG LIVE/)).toBeNull();
    expect(screen.getByRole('button', { name: /Erg session/ })).toBeVisible();
  });

  it('leaves at once from the Connect screen, with nothing to ask', async () => {
    const user = userEvent.setup();
    render(<MobileApp />);
    await user.click(tab('Train'));
    await user.click(
      await screen.findByRole('button', { name: /Erg session/ })
    );
    expect(await screen.findByText('ERG LIVE idle')).toBeInTheDocument();

    back();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(screen.queryByText(/ERG LIVE/)).toBeNull();
    expect(screen.getByRole('button', { name: /Erg session/ })).toBeVisible();
  });
});

// ── The real ErgLiveView (#882 fix round: CR-1/RC-1/TRA-6, CR-2/RC-2/TRA-1,
// TRA-3, TRA-4) ──────────────────────────────────────────────────────────
const WORKING = {
  elapsedTime: 10,
  distance: 50,
  workoutType: 0,
  workoutState: 1,
  rowingState: 1,
};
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

async function row() {
  await act(async () => {
    subs['0031'](WORKING);
  });
  expect(await screen.findByText('ROWING')).toBeInTheDocument();
}

async function openRealErg(user) {
  view.real = true;
  render(withClient(<MobileApp />));
  await user.click(tab('^Train'));
  await user.click(await screen.findByRole('button', { name: /Erg session/ }));
}

async function rowingOnRealErg(user) {
  await openRealErg(user);
  await user.click(
    await screen.findByRole('button', { name: 'CONNECT TO PM5' }, SLOW)
  );
  await sightPM5();
  await row();
}

async function unsavedSummary(user) {
  await rowingOnRealErg(user);
  await user.click(screen.getByRole('button', { name: 'END' }));
  expect(
    await screen.findByRole('button', { name: 'SAVE SESSION' })
  ).toBeInTheDocument();
}

describe('the real live screen keeps its state across tabs', () => {
  it('a saved piece cannot be saved again after a tab trip (CR-2)', async () => {
    const user = userEvent.setup();
    await unsavedSummary(user);
    await user.click(screen.getByRole('button', { name: 'SAVE SESSION' }));
    expect(await screen.findByText('DONE')).toBeInTheDocument();
    expect(insertMock).toHaveBeenCalledTimes(1);

    await user.click(tab('Progress'));
    expect(await screen.findByText('PROGRESS')).toBeInTheDocument();
    await user.click(tab('^Train'));

    expect(screen.getByText('DONE')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'SAVE SESSION' })).toBeNull();
    expect(insertMock).toHaveBeenCalledTimes(1);
  });

  it('even a remounted live screen shows Done and cannot insert twice (CR-2)', async () => {
    view.real = true;
    const user = userEvent.setup();
    const tree = (shown) =>
      withClient(
        <PM5Provider>
          {shown ? <ErgLiveView onExit={() => {}} /> : null}
        </PM5Provider>
      );
    const page = render(tree(true));
    await user.click(
      await screen.findByRole('button', { name: 'CONNECT TO PM5' }, SLOW)
    );
    await sightPM5();
    await row();
    await user.click(screen.getByRole('button', { name: 'END' }));
    await user.click(
      await screen.findByRole('button', { name: 'SAVE SESSION' })
    );
    expect(await screen.findByText('DONE')).toBeInTheDocument();

    page.rerender(tree(false));
    page.rerender(tree(true));

    expect(await screen.findByText('DONE')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'SAVE SESSION' })).toBeNull();
    expect(insertMock).toHaveBeenCalledTimes(1);
  });

  it('the v10 live session is the same screen after a tab trip (CR-1)', async () => {
    writeLiveErgFlag(true);
    const user = userEvent.setup();
    await openRealErg(user);
    const connect = await screen.findByTestId('live-erg-connect', {}, SLOW);
    await user.click(within(connect).getByRole('button'));
    await sightPM5();
    await user.click(await screen.findByRole('button', { name: 'Start' }));
    const session = await screen.findByTestId('live-erg-session', {}, SLOW);

    await user.click(tab('Body'));
    expect(await screen.findByText('BODY')).toBeInTheDocument();
    expect(session).not.toBeVisible();
    await user.click(tab('^Train'));

    // The same node: neither ErgLiveView nor LiveErgSession remounted.
    expect(screen.getByTestId('live-erg-session')).toBe(session);
    expect(session).toBeVisible();
    expect(screen.queryByTestId('live-erg-planner')).toBeNull();
    expect(disconnectPM5Mock).not.toHaveBeenCalled();
  });
});

describe('the provider loads only on the first Train visit (TRA-3)', () => {
  it('app open on Today starts no PM5 connection; Train starts one', async () => {
    const user = userEvent.setup();
    render(<MobileApp />);
    expect(screen.getByText('TODAY')).toBeInTheDocument();
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(ble.requestPermissions).not.toHaveBeenCalled();

    await user.click(tab('^Train'));
    await vi.waitFor(
      () => expect(ble.requestPermissions).toHaveBeenCalledTimes(1),
      SLOW
    );
  });
});

describe('Android back on the real live screen (TRA-4)', () => {
  it('asks first from a connected v10 planner', async () => {
    writeLiveErgFlag(true);
    const user = userEvent.setup();
    await openRealErg(user);
    const connect = await screen.findByTestId('live-erg-connect', {}, SLOW);
    await user.click(within(connect).getByRole('button'));
    await sightPM5();
    expect(await screen.findByText('PM5 connected')).toBeInTheDocument();

    back();
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
    expect(screen.getByTestId('live-erg-planner')).toBeInTheDocument();
    expect(disconnectPM5Mock).not.toHaveBeenCalled();
  });

  it('asks first while rowing; Leave disconnects', async () => {
    const user = userEvent.setup();
    await rowingOnRealErg(user);

    back();
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
    expect(screen.getByText('ROWING')).toBeInTheDocument();
    expect(disconnectPM5Mock).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Leave' }));
    expect(disconnectPM5Mock).toHaveBeenCalledTimes(1);
  });

  it('asks first with an unsaved summary, and Stay keeps it', async () => {
    const user = userEvent.setup();
    await unsavedSummary(user);

    back();
    expect(
      screen.getByText('Leave without saving this piece?')
    ).toBeInTheDocument();
    back();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(
      screen.getByRole('button', { name: 'SAVE SESSION' })
    ).toBeInTheDocument();
    expect(insertMock).not.toHaveBeenCalled();
  });
});

// ── Fix round 2 (#964 at a43d741: CR-1/RC-1, TRA N1, F4, S1, S2) ──────────
async function v10LiveSession(user) {
  writeLiveErgFlag(true);
  await openRealErg(user);
  const connect = await screen.findByTestId('live-erg-connect', {}, SLOW);
  await user.click(within(connect).getByRole('button'));
  await sightPM5();
  await user.click(await screen.findByRole('button', { name: 'Start' }));
  return screen.findByTestId('live-erg-session', {}, SLOW);
}

async function openPlanner(user) {
  writeLiveErgFlag(true);
  view.real = true;
  render(withClient(<MobileApp />));
  await user.click(tab('^Train'));
  await user.click(
    await screen.findByRole('button', { name: /Plan a session/ })
  );
  return screen.findByTestId('live-erg-planner', {}, SLOW);
}

describe("Today's start buttons keep an open session (CR-1 / RC-1)", () => {
  it('"Pick a workout" mid-session goes back to the same v10 session', async () => {
    const user = userEvent.setup();
    const session = await v10LiveSession(user);

    await user.click(tab('Today'));
    await user.click(screen.getByRole('button', { name: 'Pick a workout' }));

    expect(screen.getByTestId('live-erg-session')).toBe(session);
    expect(session).toBeVisible();
    expect(screen.queryByRole('button', { name: /Erg session/ })).toBeNull();
    expect(disconnectPM5Mock).not.toHaveBeenCalled();
  });

  it('"Tweak" (v10 off) while rowing goes back to the same piece', async () => {
    const user = userEvent.setup();
    await rowingOnRealErg(user);
    const end = screen.getByRole('button', { name: 'END' });

    await user.click(tab('Today'));
    await user.click(screen.getByRole('button', { name: 'Tweak' }));

    expect(screen.getByRole('button', { name: 'END' })).toBe(end);
    expect(end).toBeVisible();
    expect(screen.getByText('ROWING')).toBeVisible();
    expect(screen.queryByRole('button', { name: /Erg session/ })).toBeNull();
    expect(disconnectPM5Mock).not.toHaveBeenCalled();
  });
});

describe('the save record is cleared for the next piece (TRA N1)', () => {
  it('after Save, Done and Leave, a new piece offers SAVE SESSION again', async () => {
    const user = userEvent.setup();
    await unsavedSummary(user);
    await user.click(screen.getByRole('button', { name: 'SAVE SESSION' }));
    await user.click(await screen.findByRole('button', { name: 'DONE' }));

    // Done ends the piece, so back leaves with nothing to ask.
    back();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    await user.click(
      await screen.findByRole('button', { name: /Erg session/ })
    );
    await user.click(
      await screen.findByRole('button', { name: 'CONNECT TO PM5' }, SLOW)
    );
    await sightPM5();
    await row();
    await user.click(screen.getByRole('button', { name: 'END' }));

    expect(
      await screen.findByRole('button', { name: 'SAVE SESSION' })
    ).toBeInTheDocument();
    expect(insertMock).toHaveBeenCalledTimes(1);
  });
});

describe('a queued (offline) save is not offered again (TRA S1)', () => {
  it('even a remounted live screen shows Done and queues once', async () => {
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    try {
      view.real = true;
      const user = userEvent.setup();
      const tree = (shown) =>
        withClient(
          <PM5Provider>
            {shown ? <ErgLiveView onExit={() => {}} /> : null}
          </PM5Provider>
        );
      const page = render(tree(true));
      await user.click(
        await screen.findByRole('button', { name: 'CONNECT TO PM5' }, SLOW)
      );
      await sightPM5();
      await row();
      await user.click(screen.getByRole('button', { name: 'END' }));
      await user.click(
        await screen.findByRole('button', { name: 'SAVE SESSION' })
      );
      expect(await screen.findByText('DONE')).toBeInTheDocument();
      expect(queueMock).toHaveBeenCalledTimes(1);

      page.rerender(tree(false));
      page.rerender(tree(true));

      expect(await screen.findByText('DONE')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'SAVE SESSION' })).toBeNull();
      expect(queueMock).toHaveBeenCalledTimes(1);
      expect(insertMock).not.toHaveBeenCalled();
    } finally {
      online.mockRestore();
    }
  });
});

describe('plan mode (TRA F4, S2)', () => {
  it('Android back from a connected planner (Plan a session) asks first', async () => {
    const user = userEvent.setup();
    const planner = await openPlanner(user);
    await user.click(
      within(await screen.findByTestId('live-erg-connect', {}, SLOW)).getByRole(
        'button'
      )
    );
    await sightPM5();
    expect(await screen.findByText('PM5 connected')).toBeInTheDocument();

    back();
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
    expect(screen.getByTestId('live-erg-planner')).toBe(planner);
    expect(disconnectPM5Mock).not.toHaveBeenCalled();
  });

  it("Android back from a connected planner opened from Today's Plan intervals asks first", async () => {
    writeLiveErgFlag(true);
    view.real = true;
    const user = userEvent.setup();
    render(withClient(<MobileApp />));
    await user.click(screen.getByRole('button', { name: 'Tweak' }));
    const connect = await screen.findByTestId('live-erg-connect', {}, SLOW);
    await user.click(within(connect).getByRole('button'));
    await sightPM5();
    expect(await screen.findByText('PM5 connected')).toBeInTheDocument();

    back();
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
    expect(screen.getByTestId('live-erg-planner')).toBeInTheDocument();
    expect(screen.queryByText('TODAY')).toBeNull();
    expect(disconnectPM5Mock).not.toHaveBeenCalled();
  });

  it('the planner is the same screen after a tab trip', async () => {
    const user = userEvent.setup();
    const planner = await openPlanner(user);

    await user.click(tab('Body'));
    expect(await screen.findByText('BODY')).toBeInTheDocument();
    expect(planner).not.toBeVisible();
    await user.click(tab('^Train'));

    expect(screen.getByTestId('live-erg-planner')).toBe(planner);
    expect(planner).toBeVisible();
  });
});
