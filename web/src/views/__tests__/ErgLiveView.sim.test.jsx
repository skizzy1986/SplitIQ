import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

// The simulated PM5 on ErgLiveView (#909): labelled, never saved. usePM5 is
// mocked to a finished simulated piece; supabase and the offline queue are
// spies, so "never saved" is a count of zero calls, not an absent button.
let pm5State;
const db = vi.hoisted(() => ({ insert: vi.fn(), getUser: vi.fn() }));
const queue = vi.hoisted(() => ({ addToQueue: vi.fn() }));

vi.mock('../../supabaseClient', () => ({
  supabase: {
    auth: { getUser: (...a) => db.getUser(...a) },
    from: () => ({ insert: (...a) => db.insert(...a) }),
  },
}));
vi.mock('../../hooks/usePM5', () => ({ usePM5: () => pm5State }));
vi.mock('../../hooks/useOfflineQueue', () => ({
  useOfflineQueue: () => ({ addToQueue: queue.addToQueue, pending: 0 }),
}));

import ErgLiveView from '../ErgLiveView.jsx';
import { LIVE_ERG_FLAG_KEY } from '../../live-erg/liveErgFlag.js';
import { SIM_PRESETS } from '../../live-erg/sim/simPresets.js';

const SUMMARY = {
  distance: 500,
  elapsedTime: 115,
  elapsedStr: '01:55',
  avgPace: 11500,
  avgWatts: 230,
  avgSpm: 26,
  calories: 20,
  maxWatts: 240,
};

function renderView() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <ErgLiveView />
    </QueryClientProvider>
  );
}

// SummaryScreen's onSave is ErgLiveView's saveSession. With the Save button
// gone it has no caller, so reach it through the rendered tree to prove the
// early return holds on its own.
function saveSessionOf(node) {
  const key = Object.keys(node).find((k) => k.startsWith('__reactFiber$'));
  for (let f = node[key]; f; f = f.return) {
    if (typeof f.memoizedProps?.onSave === 'function') {
      return f.memoizedProps.onSave;
    }
  }
  throw new Error('no onSave above this node');
}

beforeEach(() => {
  db.insert.mockReset().mockResolvedValue({ error: null });
  db.getUser.mockReset().mockResolvedValue({ data: { user: { id: 'u1' } } });
  queue.addToQueue.mockReset();
  window.localStorage.removeItem(LIVE_ERG_FLAG_KEY);
  pm5State = {
    status: 'finished',
    metrics: null,
    summary: SUMMARY,
    error: null,
    errorCode: null,
    simulated: true,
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
  };
});
afterEach(() => {
  window.localStorage.removeItem(LIVE_ERG_FLAG_KEY);
});

describe('ErgLiveView with the simulated PM5', () => {
  it('labels the summary SIMULATED, not saved, with no Save button', () => {
    renderView();
    expect(screen.getByTestId('sim-summary')).toHaveTextContent(
      'SIMULATED · not saved'
    );
    expect(screen.queryByText('SAVE SESSION')).toBeNull();
    expect(screen.getByText('DISCARD')).toBeVisible();
  });

  it('makes no insert and no addToQueue call even when saveSession is called directly', async () => {
    for (const online of [true, false]) {
      vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(online);
      const { unmount } = renderView();
      const save = saveSessionOf(screen.getByTestId('sim-summary'));
      await act(async () => {
        await save({ srpe: 5, notes: '' });
      });
      unmount();
    }
    expect(db.getUser).not.toHaveBeenCalled();
    expect(db.insert).not.toHaveBeenCalled();
    expect(queue.addToQueue).not.toHaveBeenCalled();
  });

  it('a real piece still saves: the control for the test above', async () => {
    pm5State = { ...pm5State, simulated: false };
    vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(true);
    renderView();
    expect(screen.queryByTestId('sim-summary')).toBeNull();
    await act(async () => {
      fireEvent.click(screen.getByText('SAVE SESSION'));
    });
    expect(db.insert).toHaveBeenCalledTimes(1);
  });

  it('Done closes a simulated summary, beside Discard (AC10)', () => {
    renderView();
    const done = screen.getByRole('button', { name: 'DONE' });
    expect(done).toBeVisible();
    expect(screen.getByRole('button', { name: 'DISCARD' })).toBeVisible();
    fireEvent.click(done);
    expect(pm5State.reset).toHaveBeenCalledTimes(1);
    expect(db.insert).not.toHaveBeenCalled();
    expect(queue.addToQueue).not.toHaveBeenCalled();
  });

  it('a real unsaved summary still offers Save, not Done', () => {
    pm5State = { ...pm5State, simulated: false };
    renderView();
    expect(screen.getByText('SAVE SESSION')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'DONE' })).toBeNull();
  });

  it('Discard throws the simulated piece away', () => {
    renderView();
    fireEvent.click(screen.getByText('DISCARD'));
    expect(pm5State.reset).toHaveBeenCalledTimes(1);
  });

  it('badges the v10 live screen while a simulated piece is rowing', async () => {
    window.localStorage.setItem(LIVE_ERG_FLAG_KEY, 'v10');
    pm5State = {
      ...pm5State,
      status: 'rowing',
      summary: null,
      metrics: {
        elapsedTime: 10,
        distance: 40,
        workoutState: 5,
        rowingState: 1,
        strokeRate: 24,
        pace500: 12000,
        paceStr: '2:00.0',
        watts: 203,
        elapsedStr: '00:10',
        calories: 1,
      },
    };
    renderView();
    expect(await screen.findByTestId('live-erg-session')).toBeVisible();
    expect(await screen.findByTestId('sim-badge')).toHaveTextContent(
      'Simulated'
    );
  });

  it('leaves the real live screen unbadged', async () => {
    window.localStorage.setItem(LIVE_ERG_FLAG_KEY, 'v10');
    pm5State = {
      ...pm5State,
      simulated: false,
      status: 'connected',
      summary: null,
    };
    renderView();
    fireEvent.click(await screen.findByRole('button', { name: 'Start' }));
    expect(await screen.findByTestId('live-erg-session')).toBeVisible();
    await act(async () => {});
    expect(screen.queryByTestId('sim-badge')).toBeNull();
  });

  it('a preset tap on the planner starts the session and connects simulated', async () => {
    window.localStorage.setItem(LIVE_ERG_FLAG_KEY, 'v10');
    pm5State = {
      ...pm5State,
      simulated: false,
      status: 'idle',
      summary: null,
    };
    renderView();
    fireEvent.click(
      await screen.findByRole('button', { name: /Smoke run, 250 m/ })
    );
    expect(pm5State.connect).toHaveBeenCalledTimes(1);
    expect(pm5State.connect).toHaveBeenCalledWith({
      simulated: SIM_PRESETS[4],
    });
  });
});
