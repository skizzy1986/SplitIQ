import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

// #958: the Disconnect button in ErgLiveView's top row, on the classic and
// v10 shells, with and without the phone's Back bar (onExit). usePM5 is a
// stand-in whose disconnect() goes idle, as the real one does.
let pm5State;
const insertMock = vi.fn(() => Promise.resolve({ error: null }));

vi.mock('../../supabaseClient', () => ({
  supabase: {
    auth: { getUser: () => Promise.resolve({ data: { user: null } }) },
    from: () => ({
      insert: (...a) => insertMock(...a),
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

import { i18n } from '@lingui/core';
import { messages as en } from '../../locales/en.po';
import { messages as es } from '../../locales/es.po';
import { messages as viewsEn } from '../../locales/views/en.po';
import { messages as viewsEs } from '../../locales/views/es.po';
import ErgLiveView from '../ErgLiveView.jsx';
import { LIVE_ERG_FLAG_KEY } from '../../live-erg/liveErgFlag.js';

const SAMPLE = {
  elapsedTime: 30,
  distance: 120,
  workoutState: 1,
  rowingState: 1,
  strokeRate: 22,
  pace500: 12000,
  paceStr: '2:00.0',
  watts: 203,
  elapsedStr: '0:30',
  calories: 3,
};
// Connected before a piece starts: the PM5 is waiting to begin.
const WAITING = {
  ...SAMPLE,
  elapsedTime: 0,
  distance: 0,
  workoutState: 0,
  rowingState: 0,
  watts: 0,
  elapsedStr: '0:00',
};
// Mid-piece states usePM5 reports as 'connected' (#967 fix round).
const REST = {
  ...SAMPLE,
  elapsedTime: 245,
  distance: 1000,
  workoutState: 9,
  rowingState: 0,
};
const PAUSE = {
  ...SAMPLE,
  elapsedTime: 90,
  distance: 360,
  workoutState: 1,
  rowingState: 0,
};
const SUMMARY = {
  distance: 500,
  elapsedTime: 115,
  elapsedStr: '01:55',
  avgPace: 11500,
  avgWatts: 230,
  avgSpm: 26,
  calories: 30,
};

const STATUSES = [
  'idle',
  'choosing',
  'connecting',
  'connected',
  'rowing',
  'finished',
  'error',
];
const SHELLS = ['classic', 'v10'];
const EXITS = ['with onExit', 'without onExit'];

let client;
let onExit;
function view(exit) {
  return (
    <QueryClientProvider client={client}>
      <ErgLiveView onExit={exit === 'with onExit' ? onExit : undefined} />
    </QueryClientProvider>
  );
}

function setStatus(status, metrics) {
  pm5State = {
    ...pm5State,
    status,
    metrics:
      metrics ??
      (status === 'connected' ? WAITING : status === 'rowing' ? SAMPLE : null),
    summary: status === 'finished' ? SUMMARY : null,
    error: status === 'error' ? 'GATT operation failed' : null,
  };
}

// Waits for the screen the status leads to, including the v10 lazy chunks.
async function settle(shell, status) {
  if (status === 'finished') {
    await screen.findByText('SESSION COMPLETE');
  } else if (shell === 'v10') {
    await screen.findByTestId(
      status === 'rowing' ? 'live-erg-session' : 'live-erg-planner'
    );
  } else if (status === 'connected' || status === 'rowing') {
    await screen.findByText('END');
  } else if (status === 'choosing') {
    await screen.findByText('Choose your PM5');
  } else {
    await screen.findByText('C2 CONNECT');
  }
}

const disconnectButton = () =>
  screen.queryByRole('button', { name: 'Disconnect' });

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  onExit = vi.fn();
  insertMock.mockClear();
  window.localStorage.removeItem(LIVE_ERG_FLAG_KEY);
  pm5State = {
    status: 'idle',
    metrics: null,
    summary: null,
    error: null,
    errorCode: null,
    connect: vi.fn(),
    reset: vi.fn(),
    finish: vi.fn(),
    disconnect: vi.fn(() => setStatus('idle')),
    simulated: false,
    saved: null,
    markSaved: vi.fn(),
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

// AC1: 7 statuses x 2 shells x 2 onExit variants = 28 rows, each counted.
const examined = new Set();
afterAll(() => {
  expect(examined.size).toBe(28);
});

describe.each(SHELLS)('ErgLiveView Disconnect (%s)', (shell) => {
  beforeEach(() => {
    if (shell === 'v10') window.localStorage.setItem(LIVE_ERG_FLAG_KEY, 'v10');
  });

  describe.each(EXITS)('%s', (exit) => {
    it.each(STATUSES)(
      'AC1: shown only while connected or rowing (%s)',
      async (status) => {
        setStatus(status);
        render(view(exit));
        await settle(shell, status);
        const live = status === 'connected' || status === 'rowing';
        if (live) {
          const button = disconnectButton();
          expect(button).toBeVisible();
          // AC8: at least 44 px high.
          expect(parseInt(button.style.minHeight, 10)).toBeGreaterThanOrEqual(
            44
          );
        } else {
          expect(disconnectButton()).toBeNull();
        }
        examined.add(shell + '|' + exit + '|' + status);
      }
    );

    it('AC2: while connected it disconnects once, with no prompt, back to Connect', async () => {
      setStatus('connected');
      const { rerender } = render(view(exit));
      await settle(shell, 'connected');
      fireEvent.click(disconnectButton());
      expect(screen.queryByRole('alertdialog')).toBeNull();
      expect(pm5State.disconnect).toHaveBeenCalledTimes(1);
      expect(pm5State.reset).not.toHaveBeenCalled();
      expect(onExit).not.toHaveBeenCalled();
      rerender(view(exit));
      await settle(shell, 'idle');
      expect(disconnectButton()).toBeNull();
    });

    it('AC3: while rowing it asks first; Stay changes nothing; Disconnect discards the piece', async () => {
      setStatus('rowing');
      const { rerender } = render(view(exit));
      await settle(shell, 'rowing');
      fireEvent.click(disconnectButton());
      const dialog = screen.getByRole('alertdialog');
      expect(dialog).toHaveTextContent(
        'Disconnect now? This piece is not saved.'
      );
      expect(pm5State.disconnect).not.toHaveBeenCalled();

      fireEvent.click(within(dialog).getByRole('button', { name: 'Stay' }));
      expect(screen.queryByRole('alertdialog')).toBeNull();
      expect(pm5State.disconnect).not.toHaveBeenCalled();
      expect(pm5State.finish).not.toHaveBeenCalled();
      expect(pm5State.reset).not.toHaveBeenCalled();
      await settle(shell, 'rowing');

      fireEvent.click(disconnectButton());
      fireEvent.click(
        within(screen.getByRole('alertdialog')).getByRole('button', {
          name: 'Disconnect',
        })
      );
      expect(pm5State.disconnect).toHaveBeenCalledTimes(1);
      expect(pm5State.finish).not.toHaveBeenCalled();
      expect(pm5State.reset).not.toHaveBeenCalled();
      expect(onExit).not.toHaveBeenCalled();
      rerender(view(exit));
      await settle(shell, 'idle');
      expect(screen.queryByText('SESSION COMPLETE')).toBeNull();
      expect(screen.queryByRole('alertdialog')).toBeNull();
      expect(insertMock).not.toHaveBeenCalled();
    });
  });
});

describe('ErgLiveView Disconnect by keyboard', () => {
  it('AC8: reachable by Tab and works with Enter while connected', async () => {
    const user = userEvent.setup();
    setStatus('connected');
    render(view('without onExit'));
    await settle('classic', 'connected');
    await user.tab();
    expect(disconnectButton()).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(pm5State.disconnect).toHaveBeenCalledTimes(1);
  });

  it('AC8: while rowing, Space asks and Tab reaches Stay, then Disconnect', async () => {
    const user = userEvent.setup();
    setStatus('rowing');
    render(view('without onExit'));
    await settle('classic', 'rowing');
    await user.tab();
    expect(disconnectButton()).toHaveFocus();
    await user.keyboard(' ');
    const dialog = screen.getByRole('alertdialog');
    await user.tab();
    expect(within(dialog).getByRole('button', { name: 'Stay' })).toHaveFocus();
    await user.tab();
    expect(
      within(dialog).getByRole('button', { name: 'Disconnect' })
    ).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(pm5State.disconnect).toHaveBeenCalledTimes(1);
    expect(pm5State.finish).not.toHaveBeenCalled();
  });
});

describe.each(SHELLS)(
  'ErgLiveView Disconnect mid-piece while connected (%s)',
  (shell) => {
    beforeEach(() => {
      if (shell === 'v10')
        window.localStorage.setItem(LIVE_ERG_FLAG_KEY, 'v10');
    });

    describe.each(EXITS)('%s', (exit) => {
      it.each([
        ['an interval rest', REST],
        ['a Just Row pause', PAUSE],
      ])(
        'asks first in %s; Stay changes nothing; Disconnect discards',
        async (_what, metrics) => {
          setStatus('connected', metrics);
          render(view(exit));
          // On v10 a piece can be rowed without tapping Start, so a rest
          // reached that way still shows the planner.
          if (shell === 'v10') await screen.findByTestId('live-erg-planner');
          else await screen.findByText('END');
          fireEvent.click(disconnectButton());
          const dialog = screen.getByRole('alertdialog');
          expect(dialog).toHaveTextContent(
            'Disconnect now? This piece is not saved.'
          );
          expect(pm5State.disconnect).not.toHaveBeenCalled();
          fireEvent.click(within(dialog).getByRole('button', { name: 'Stay' }));
          expect(screen.queryByRole('alertdialog')).toBeNull();
          expect(pm5State.disconnect).not.toHaveBeenCalled();
          fireEvent.click(disconnectButton());
          fireEvent.click(
            within(screen.getByRole('alertdialog')).getByRole('button', {
              name: 'Disconnect',
            })
          );
          expect(pm5State.disconnect).toHaveBeenCalledTimes(1);
          expect(pm5State.finish).not.toHaveBeenCalled();
          expect(pm5State.reset).not.toHaveBeenCalled();
        }
      );
    });
  }
);

describe('ErgLiveView Disconnect on v10 after Start (CR-2, TRA F1)', () => {
  beforeEach(() => {
    window.localStorage.setItem(LIVE_ERG_FLAG_KEY, 'v10');
  });

  async function started(status, metrics) {
    setStatus('connected');
    const utils = render(view('without onExit'));
    await screen.findByTestId('live-erg-planner');
    fireEvent.click(screen.getByRole('button', { name: 'Start' }));
    setStatus(status, metrics);
    utils.rerender(view('without onExit'));
    await screen.findByTestId('live-erg-session');
    return utils;
  }

  it('connected after Start: Disconnect goes back to the planner, not C2 CONNECT', async () => {
    const { rerender } = await started('connected');
    fireEvent.click(disconnectButton());
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(pm5State.disconnect).toHaveBeenCalledTimes(1);
    rerender(view('without onExit'));
    expect(await screen.findByTestId('live-erg-planner')).toBeInTheDocument();
    expect(screen.queryByText('C2 CONNECT')).toBeNull();
  });

  it('rowing after Start: a confirmed Disconnect goes back to the planner', async () => {
    const { rerender } = await started('rowing');
    fireEvent.click(disconnectButton());
    fireEvent.click(
      within(screen.getByRole('alertdialog')).getByRole('button', {
        name: 'Disconnect',
      })
    );
    expect(pm5State.disconnect).toHaveBeenCalledTimes(1);
    rerender(view('without onExit'));
    expect(await screen.findByTestId('live-erg-planner')).toBeInTheDocument();
    expect(screen.queryByText('C2 CONNECT')).toBeNull();
  });

  it('rowing after Start: Stay keeps the live screen through the next rest', async () => {
    const { rerender } = await started('rowing');
    fireEvent.click(disconnectButton());
    fireEvent.click(
      within(screen.getByRole('alertdialog')).getByRole('button', {
        name: 'Stay',
      })
    );
    setStatus('connected', REST);
    rerender(view('without onExit'));
    expect(await screen.findByTestId('live-erg-session')).toBeInTheDocument();
    expect(screen.queryByTestId('live-erg-planner')).toBeNull();
    expect(pm5State.disconnect).not.toHaveBeenCalled();
  });
});

describe('ErgLiveView Disconnect question closes itself (TRA F2)', () => {
  it('a question left open when the piece ends does not come back on the next connection', async () => {
    setStatus('rowing');
    const { rerender } = render(view('without onExit'));
    await settle('classic', 'rowing');
    fireEvent.click(disconnectButton());
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
    setStatus('finished');
    rerender(view('without onExit'));
    await settle('classic', 'finished');
    expect(screen.queryByRole('alertdialog')).toBeNull();
    setStatus('connected');
    rerender(view('without onExit'));
    await settle('classic', 'connected');
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(pm5State.disconnect).not.toHaveBeenCalled();
  });
});

describe('ErgLiveView Disconnect in Spanish (AC8, TRA F3)', () => {
  afterEach(() => {
    i18n.load('en', { ...en, ...viewsEn });
    i18n.activate('en');
  });

  it('shows Desconectar, the Spanish question and Quedarse', async () => {
    i18n.load('es', { ...en, ...viewsEn, ...es, ...viewsEs });
    i18n.activate('es');
    setStatus('rowing');
    render(view('without onExit'));
    await screen.findByText('TERMINAR');
    fireEvent.click(screen.getByRole('button', { name: 'Desconectar' }));
    const dialog = screen.getByRole('alertdialog');
    expect(dialog).toHaveTextContent(
      '¿Desconectar ahora? Esta sesión no se guarda.'
    );
    expect(
      within(dialog).getByRole('button', { name: 'Quedarse' })
    ).toBeInTheDocument();
    expect(
      within(dialog).getByRole('button', { name: 'Desconectar' })
    ).toBeInTheDocument();
  });
});
