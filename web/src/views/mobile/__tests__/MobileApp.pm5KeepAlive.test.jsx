import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

// #882 on the phone: the real shell, the real PM5Provider and the real usePM5,
// with only pm5Scan, the plugin and the PM5 link mocked. The live screen is a
// stand-in that wires the real SessionExitBar the way ErgLiveView does.
const listeners = vi.hoisted(() => ({}));
const scan = vi.hoisted(() => ({ onSighting: null }));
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
    subscribe: async () => {},
    disconnectPM5: (...args) => disconnectPM5Mock(...args),
  };
});
vi.mock('../../../utils/sentry.js', () => ({ captureError: vi.fn() }));

vi.mock('../MobileToday.jsx', () => ({ default: () => <p>TODAY</p> }));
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
  const { usePM5 } = await import('../../../hooks/usePM5');
  const { default: SessionExitBar } =
    await import('../../../components/mobile/SessionExitBar.jsx');
  return {
    default: function LiveStandIn({ onExit }) {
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
    },
  };
});

import MobileApp from '../MobileApp.jsx';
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
