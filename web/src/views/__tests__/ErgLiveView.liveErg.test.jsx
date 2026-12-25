import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

// The v10 live screen behind its beta opt-in (#768). Connecting, the PM5
// list, the summary and saving stay ErgLiveView's own either way.
let pm5State;
const finishMock = vi.fn();
const loader = vi.hoisted(() => ({ fail: false }));

vi.mock('../../live-erg/loadLiveErgSession.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    loadLiveErgSession: () =>
      loader.fail
        ? Promise.reject(new Error('load failed'))
        : actual.loadLiveErgSession(),
  };
});

vi.mock('../../supabaseClient', () => ({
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
vi.mock('../../hooks/usePM5', () => ({ usePM5: () => pm5State }));
vi.mock('../../hooks/useOfflineQueue', () => ({
  useOfflineQueue: () => ({ addToQueue: vi.fn(), pending: 0 }),
}));

import ErgLiveView from '../ErgLiveView.jsx';
import { LIVE_ERG_FLAG_KEY } from '../../live-erg/liveErgFlag.js';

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

const SAMPLE = {
  elapsedTime: 0,
  distance: 0,
  workoutState: 1,
  rowingState: 1,
  strokeRate: 22,
  pace500: 12000,
  paceStr: '2:00.0',
  watts: 203,
  elapsedStr: '0:00',
  calories: 0,
};

beforeEach(() => {
  loader.fail = false;
  finishMock.mockReset();
  window.localStorage.removeItem(LIVE_ERG_FLAG_KEY);
  pm5State = {
    status: 'rowing',
    metrics: SAMPLE,
    summary: null,
    error: null,
    connect: vi.fn(),
    reset: vi.fn(),
    finish: finishMock,
    disconnect: vi.fn(),
    monitors: [],
    scanPhase: 'searching',
    connectingId: null,
    locationOff: false,
    errorCode: null,
    choose: vi.fn(),
    retryScan: vi.fn(),
    cancelScan: vi.fn(),
  };
});

afterEach(() => {
  window.localStorage.removeItem(LIVE_ERG_FLAG_KEY);
});

describe('ErgLiveView v10 opt-in', () => {
  it('does not open a link when preparation fails and allows a retry', async () => {
    window.localStorage.setItem(LIVE_ERG_FLAG_KEY, 'v10');
    pm5State = {
      ...pm5State,
      status: 'idle',
      metrics: null,
      installTracker: vi.fn(),
    };
    loader.fail = true;
    renderView();
    fireEvent.click(
      await screen.findByRole(
        'button',
        { name: 'Connect to PM5' },
        { timeout: 5000 }
      )
    );
    expect(
      await screen.findByText('Could not prepare the session. Try again.')
    ).toBeVisible();
    expect(pm5State.connect).not.toHaveBeenCalled();
    loader.fail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Connect to PM5' }));
    await waitFor(() => expect(pm5State.connect).toHaveBeenCalledOnce());
    expect(pm5State.installTracker).toHaveBeenCalledOnce();
  });
  it('keeps today’s rowing screen when the opt-in is off', () => {
    renderView();
    expect(screen.getByText('END')).toBeInTheDocument();
    expect(screen.queryByTestId('live-erg-session')).not.toBeInTheDocument();
  });

  it('swaps in the lazy v10 screen mid-piece when the opt-in is on', async () => {
    window.localStorage.setItem(LIVE_ERG_FLAG_KEY, 'v10');
    renderView();
    expect(await screen.findByTestId('live-erg-session')).toBeInTheDocument();
    expect(screen.queryByText('END')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'End piece' }));
    expect(finishMock).toHaveBeenCalledTimes(1);
  });

  it('puts the PM5 list on the planner, not a standalone page, with the opt-in on', async () => {
    window.localStorage.setItem(LIVE_ERG_FLAG_KEY, 'v10');
    pm5State = { ...pm5State, status: 'choosing', metrics: null };
    renderView();
    expect(
      await screen.findByTestId('live-erg-planner', {}, { timeout: 5000 })
    ).toBeVisible();
    expect(screen.getByText('Choose your PM5')).toBeVisible();
    expect(screen.getByTestId('live-erg-interval-builder')).toBeVisible();
    expect(screen.queryByTestId('live-erg-session')).not.toBeInTheDocument();
    expect(screen.queryByText('C2 CONNECT')).toBeNull();
  });

  it('opens the planner, not the standalone connect page, while idle', async () => {
    window.localStorage.setItem(LIVE_ERG_FLAG_KEY, 'v10');
    pm5State = { ...pm5State, status: 'idle', metrics: null };
    renderView();
    expect(await screen.findByTestId('live-erg-planner')).toBeVisible();
    expect(
      screen.getByRole('button', { name: 'Connect to PM5' })
    ).toBeVisible();
    expect(screen.queryByText('CONNECT TO PM5')).toBeNull();
    expect(screen.queryByText('C2 CONNECT')).toBeNull();
    expect(screen.getByRole('button', { name: 'Start' })).toBeDisabled();
  });

  it('Start on the planner opens the live screen once the PM5 is connected', async () => {
    window.localStorage.setItem(LIVE_ERG_FLAG_KEY, 'v10');
    pm5State = { ...pm5State, status: 'connected', metrics: null };
    renderView();
    expect(await screen.findByTestId('live-erg-planner')).toBeVisible();
    expect(screen.getByText('PM5 connected')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Start' }));
    expect(await screen.findByTestId('live-erg-session')).toBeVisible();
    expect(
      screen.getByText(/Your saved plan is loaded|Build your intervals here/)
    ).toBeVisible();
    expect(screen.queryByTestId('live-erg-planner')).toBeNull();
  });

  it('passes send to the v10 ready card but not the legacy screen', async () => {
    const sendWorkout = vi.fn().mockResolvedValue({ ok: true });
    pm5State = {
      ...pm5State,
      status: 'connected',
      metrics: null,
      sendWorkout,
      sendBlock: null,
      isSent: () => false,
      hasSent: false,
    };
    window.localStorage.setItem(LIVE_ERG_FLAG_KEY, 'v10');
    const view = renderView();
    expect(await screen.findByTestId('live-erg-planner')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Start' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Send to PM5' }));
    expect(sendWorkout).toHaveBeenCalledTimes(1);
    view.unmount();
    window.localStorage.removeItem(LIVE_ERG_FLAG_KEY);
    pm5State = { ...pm5State, status: 'rowing', metrics: SAMPLE };
    renderView();
    expect(
      screen.queryByRole('button', { name: 'Send to PM5' })
    ).not.toBeInTheDocument();
  });

  it('advances to the live screen if rowing starts before Start is tapped', async () => {
    window.localStorage.setItem(LIVE_ERG_FLAG_KEY, 'v10');
    pm5State = { ...pm5State, status: 'rowing', metrics: SAMPLE };
    renderView();
    expect(await screen.findByTestId('live-erg-session')).toBeVisible();
    expect(screen.queryByTestId('live-erg-planner')).toBeNull();
  });

  it('still uses the standalone connect page when the opt-in is off', () => {
    pm5State = { ...pm5State, status: 'idle', metrics: null };
    renderView();
    expect(screen.getByText('CONNECT TO PM5')).toBeInTheDocument();
    expect(screen.queryByTestId('live-erg-planner')).toBeNull();
  });

  it('leaves the summary screen alone with the opt-in on', () => {
    window.localStorage.setItem(LIVE_ERG_FLAG_KEY, 'v10');
    pm5State = {
      ...pm5State,
      status: 'finished',
      summary: {
        distance: 5000,
        elapsedTime: 1200,
        elapsedStr: '20:00',
        avgWatts: 180,
        avgPace: 12000,
        avgSpm: 24,
        maxWatts: 220,
        calories: 250,
      },
    };
    renderView();
    expect(screen.getByText('SAVE SESSION')).toBeInTheDocument();
    expect(screen.queryByTestId('live-erg-session')).not.toBeInTheDocument();
    expect(screen.queryByTestId('live-erg-planner')).not.toBeInTheDocument();
  });
});

describe('ErgLiveView v10 rest/pause mount stability and split persistence (#981)', () => {
  const plan = {
    type: 'int',
    ints: [
      { work: 500, unit: 'm', rest: 120, watts: 210, rate: 24 },
      { work: 500, unit: 'm', rest: 0, watts: 200, rate: 24 },
    ],
    reps: 2,
  };

  function sample(elapsedTime, distance, workoutState, rowingState = 1) {
    return {
      elapsedTime,
      distance,
      workoutState,
      rowingState,
      strokeRate: 24,
      pace500: 12000,
      paceStr: '2:00.0',
      watts: 203,
      elapsedStr: '0:00',
      calories: 0,
    };
  }

  afterEach(() => {
    window.localStorage.removeItem('splitiq.liveErg.workout');
  });

  it('AC1: keeps LiveErgSession mounted and preserves splits when status drops to connected during rest or pause without tapping Start', async () => {
    window.localStorage.setItem(LIVE_ERG_FLAG_KEY, 'v10');
    window.localStorage.setItem(
      'splitiq.liveErg.workout',
      JSON.stringify(plan)
    );
    let savedTracker = null;
    pm5State = {
      ...pm5State,
      status: 'rowing',
      pieceActive: true,
      metrics: sample(0, 0, 5, 1),
      splitTracker: savedTracker,
      setSplitTracker: (next) => {
        savedTracker = next;
      },
    };
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const { rerender } = render(
      <QueryClientProvider client={client}>
        <ErgLiveView />
      </QueryClientProvider>
    );
    expect(await screen.findByTestId('live-erg-session')).toBeVisible();

    // Complete interval 1 on the PM5, then enter rest (status -> 'connected',
    // pieceActive remains true).
    pm5State = {
      ...pm5State,
      status: 'rowing',
      pieceActive: true,
      metrics: sample(105, 500, 5, 1),
      splitTracker: savedTracker,
    };
    rerender(
      <QueryClientProvider client={client}>
        <ErgLiveView />
      </QueryClientProvider>
    );

    // PM5 enters interval rest (status drops from 'rowing' to 'connected').
    pm5State = {
      ...pm5State,
      status: 'connected',
      pieceActive: true,
      metrics: sample(106, 500, 3, 0),
      splitTracker: savedTracker,
    };
    rerender(
      <QueryClientProvider client={client}>
        <ErgLiveView />
      </QueryClientProvider>
    );
    expect(screen.getByTestId('live-erg-session')).toBeVisible();
    expect(screen.queryByTestId('live-erg-planner')).toBeNull();
    expect(screen.getByTestId('live-erg-split-table')).toBeVisible();
    expect(savedTracker?.splits).toHaveLength(1);
    expect(savedTracker?.splits[0].m).toBe(500);

    // Just Row pause (workoutState: 1, rowingState: 0, status: 'connected').
    pm5State = {
      ...pm5State,
      status: 'connected',
      pieceActive: true,
      metrics: sample(110, 500, 1, 0),
      splitTracker: savedTracker,
    };
    rerender(
      <QueryClientProvider client={client}>
        <ErgLiveView />
      </QueryClientProvider>
    );
    expect(screen.getByTestId('live-erg-session')).toBeVisible();
    expect(screen.queryByTestId('live-erg-planner')).toBeNull();
  });

  it('AC2: unmounting and remounting ErgLiveView mid-piece restores LiveErgSession and accumulated splits from provider state', async () => {
    window.localStorage.setItem(LIVE_ERG_FLAG_KEY, 'v10');
    window.localStorage.setItem(
      'splitiq.liveErg.workout',
      JSON.stringify(plan)
    );
    let savedTracker = null;
    const setSplitTracker = (next) => {
      savedTracker = next;
    };
    const m0 = sample(0, 0, 5, 1);
    const m1 = sample(105, 500, 5, 1);
    const mRest = sample(106, 500, 3, 0);

    pm5State = {
      ...pm5State,
      status: 'rowing',
      pieceActive: true,
      metrics: m0,
      splitTracker: savedTracker,
      setSplitTracker,
    };
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const { rerender, unmount } = render(
      <QueryClientProvider client={client}>
        <ErgLiveView />
      </QueryClientProvider>
    );
    expect(await screen.findByTestId('live-erg-session')).toBeVisible();

    pm5State = { ...pm5State, metrics: m1, splitTracker: savedTracker };
    rerender(
      <QueryClientProvider client={client}>
        <ErgLiveView />
      </QueryClientProvider>
    );
    pm5State = {
      ...pm5State,
      status: 'connected',
      metrics: mRest,
      splitTracker: savedTracker,
    };
    rerender(
      <QueryClientProvider client={client}>
        <ErgLiveView />
      </QueryClientProvider>
    );
    expect(savedTracker?.splits).toHaveLength(1);
    expect(savedTracker?.intervalNo).toBe(2);
    expect(savedTracker?.phase).toBe('rest');

    // Simulate switching away to another tab (unmounts ErgLiveView while
    // PM5Provider retains pieceActive and splitTracker).
    unmount();

    // Return to Live tab while still in rest (status === 'connected').
    pm5State = {
      ...pm5State,
      status: 'connected',
      pieceActive: true,
      metrics: mRest,
      splitTracker: savedTracker,
      setSplitTracker,
    };
    render(
      <QueryClientProvider client={client}>
        <ErgLiveView />
      </QueryClientProvider>
    );
    const session = await screen.findByTestId('live-erg-session');
    expect(session).toBeVisible();
    expect(session).toHaveAttribute('data-phase', 'rest');
    expect(screen.queryByTestId('live-erg-planner')).toBeNull();
    const splitTable = screen.getByTestId('live-erg-split-table');
    expect(splitTable).toBeVisible();
    const doneRows = splitTable.querySelectorAll('tr[data-kind="split"]');
    expect(doneRows).toHaveLength(1);
    expect(doneRows[0]).toHaveTextContent('1:45');
    expect(savedTracker?.splits).toHaveLength(1);
  });

  it('AC3: returns to planner when pieceActive is false while connected before a new piece', async () => {
    window.localStorage.setItem(LIVE_ERG_FLAG_KEY, 'v10');
    pm5State = {
      ...pm5State,
      status: 'connected',
      pieceActive: false,
      metrics: null,
      splitTracker: null,
    };
    renderView();
    expect(await screen.findByTestId('live-erg-planner')).toBeVisible();
    expect(screen.queryByTestId('live-erg-session')).toBeNull();
  });
});
