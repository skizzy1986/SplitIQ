import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '../../../i18n/views.js';

vi.mock('../../../supabaseClient', () => ({
  supabase: {
    auth: { getUser: () => Promise.resolve({ data: { user: null } }) },
    from: () => ({
      insert: () => Promise.resolve({ error: null }),
      select: () => ({
        is: () => Promise.resolve({ data: [], error: null }),
      }),
    }),
  },
}));
vi.mock('../../../hooks/useOfflineQueue', () => ({
  useOfflineQueue: () => ({ addToQueue: vi.fn(), pending: 0 }),
}));
const makePM5State = () => ({
  status: 'idle',
  metrics: null,
  summary: null,
  error: null,
  errorCode: null,
  connect: vi.fn(),
  reset: vi.fn(),
  finish: vi.fn(),
  disconnect: vi.fn(),
  monitors: [],
  scanPhase: 'searching',
  connectingId: null,
  locationOff: false,
  choose: vi.fn(),
  retryScan: vi.fn(),
  cancelScan: vi.fn(),
  sendWorkout: vi.fn().mockResolvedValue({ ok: true }),
  sendBlock: null,
  isSent: vi.fn(() => false),
  hasSent: false,
});
let pm5State = makePM5State();
vi.mock('../../../hooks/usePM5', () => ({ usePM5: () => pm5State }));
vi.mock('../../../StrengthLogger.jsx', () => ({
  default: () => <p>STRENGTH LOGGER</p>,
}));
vi.mock('../../../hooks/useSessions.js', () => ({
  useSessions: () => ({ data: [] }),
}));
vi.mock('../../../hooks/useAnchors.js', () => ({
  useAnchors: () => ({ cp: 240 }),
}));
// Train's empty-plan cue reads training settings and anchors (#869).
vi.mock('../../../hooks/useEasyBand.js', () => ({ useEasyBand: () => null }));

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import MobileTrain from '../MobileTrain.jsx';
import {
  LIVE_ERG_FLAG_KEY,
  LIVE_ERG_FLAG_ON,
  LIVE_ERG_WORKOUT_KEY,
} from '../../../live-erg/liveErgFlag.js';

const SLOW = { timeout: 5000 };

function renderTrain(props) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MobileTrain {...props} />
    </QueryClientProvider>
  );
}

beforeEach(() => {
  window.localStorage.clear();
  pm5State = makePM5State();
});
afterEach(() => window.localStorage.clear());

describe('Train: plan before connecting (#774)', () => {
  it('has no Plan a session entry while the v10 live screen is off', () => {
    renderTrain({ mode: null, onMode: () => {} });
    expect(screen.getByRole('button', { name: /Erg session/ })).toBeVisible();
    expect(screen.queryByRole('button', { name: /Plan a session/ })).toBeNull();
  });

  it('offers it once the live screen is on, next to Erg, and it opens the planner', async () => {
    window.localStorage.setItem(LIVE_ERG_FLAG_KEY, LIVE_ERG_FLAG_ON);
    const user = userEvent.setup();
    const onMode = vi.fn();
    renderTrain({ mode: null, onMode });
    const labels = screen
      .getAllByRole('button')
      .map((b) => b.textContent)
      .filter((t) => /session/i.test(t));
    expect(labels[0]).toMatch(/Erg session/);
    expect(labels[1]).toMatch(/Plan a session/);
    await user.click(screen.getByRole('button', { name: /Plan a session/ }));
    expect(onMode).toHaveBeenCalledWith('plan');
    // #869: Strength has its own chip, and its start is the only one there.
    await user.click(screen.getByRole('button', { name: 'Strength' }));
    expect(
      screen
        .getAllByRole('button')
        .map((b) => b.textContent)
        .filter((t) => /session/i.test(t))
    ).toEqual([expect.stringMatching(/Strength session/)]);
  });

  it('plan mode shows the builder with Connect to PM5, and Start opens the live screen once connected', async () => {
    window.localStorage.setItem(LIVE_ERG_FLAG_KEY, LIVE_ERG_FLAG_ON);
    const user = userEvent.setup();
    const onMode = vi.fn();
    const { unmount } = renderTrain({ mode: 'plan', onMode });
    expect(
      await screen.findByTestId('live-erg-planner', {}, SLOW)
    ).toBeVisible();
    expect(
      screen.getByRole('button', { name: 'Connect to PM5' })
    ).toBeVisible();
    expect(screen.getByRole('button', { name: 'Start' })).toBeDisabled();
    expect(screen.queryByText('C2 CONNECT')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Send to PM5' })).toBeNull();
    expect(pm5State.sendWorkout).not.toHaveBeenCalled();

    await user.click(
      screen.getAllByRole('button', { name: 'Remove interval' })[0]
    );
    const savedWorkout = JSON.parse(
      window.localStorage.getItem(LIVE_ERG_WORKOUT_KEY)
    );
    expect(savedWorkout).toMatchObject({ type: 'int' });
    expect(savedWorkout.ints).toHaveLength(3);
    unmount();

    pm5State = { ...pm5State, status: 'connected' };
    renderTrain({ mode: 'plan', onMode });
    expect(
      await screen.findByTestId('live-erg-planner', {}, SLOW)
    ).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Start' }));
    expect(
      await screen.findByTestId('live-erg-session', {}, SLOW)
    ).toBeVisible();
    expect(screen.queryByTestId('live-erg-planner')).toBeNull();
    expect(pm5State.sendWorkout).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Send to PM5' }));
    expect(pm5State.sendWorkout).toHaveBeenCalledTimes(1);
    expect(pm5State.sendWorkout).toHaveBeenCalledWith(savedWorkout, {
      onProgress: expect.any(Function),
    });
    expect(onMode).not.toHaveBeenCalled();
  });
});
