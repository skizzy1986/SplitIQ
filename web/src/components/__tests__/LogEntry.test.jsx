import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  act,
  render,
  screen,
  fireEvent,
  waitFor,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

// The rate-later prompt (#819 S6) calls rate_my_session through the client.
const rpcMock = vi.fn();
vi.mock('../../supabaseClient.js', () => ({
  supabase: { rpc: (...a) => rpcMock(...a) },
}));
vi.mock('../../utils/sentry.js', () => ({ captureError: vi.fn() }));

import LogEntry from '../LogEntry.jsx';
import { THEME } from '../../constants/theme.js';
import { RPE_COPY } from '../../constants/rpeCopy.js';

describe('LogEntry', () => {
  it('renders a completed erg session and expands to the metric grid', () => {
    const entry = {
      type: 'erg',
      _isErg: true,
      label: 'UT2 60min',
      date: '6/19',
      duration: '60min',
      srpe: 6,
      distance_m: 12000,
      avg_watts: 150,
      avg_hr: 140,
      coachNote: 'steady aerobic',
    };
    render(<LogEntry entry={entry} done />);
    expect(screen.getByText('UT2 60min')).toBeInTheDocument();
    expect(screen.getByText('✓ DONE')).toBeInTheDocument();
    expect(screen.getByText(/sRPE 6/)).toBeInTheDocument();
    expect(screen.getByText(/150W/)).toBeInTheDocument();

    fireEvent.click(screen.getByText('UT2 60min'));
    expect(screen.getByText('AVG WATTS')).toBeInTheDocument();
    expect(screen.getByText(/steady aerobic/)).toBeInTheDocument();
  });

  it('renders a strength session with PRs and an exercise table', () => {
    const entry = {
      type: 'strength',
      label: 'Upper 1',
      date: '6/18',
      prs: 2,
      exercises: [
        { name: 'Bench', weight: '80kg', volume: '2400', e1rm: '95', pr: true },
      ],
    };
    render(<LogEntry entry={entry} />);
    expect(screen.getByText(/🏆 2/)).toBeInTheDocument();

    fireEvent.click(screen.getByText('Upper 1'));
    expect(screen.getByText('Exercise')).toBeInTheDocument();
    expect(screen.getByText(/Bench/)).toBeInTheDocument();
    expect(screen.getByText('80kg')).toBeInTheDocument();
  });

  it('renders a planned erg prescription', () => {
    const entry = {
      type: 'erg',
      _isErg: true,
      label: 'AT 4x4',
      date: '6/21',
      status: 'planned',
    };
    render(<LogEntry entry={entry} />);
    expect(screen.getByText('PLANNED')).toBeInTheDocument();

    fireEvent.click(screen.getByText('AT 4x4'));
    expect(screen.getByText(/Prescription/)).toBeInTheDocument();
  });

  it('AC12 renders a cancelled erg session as cancelled, not as a data gap', () => {
    const entry = {
      type: 'erg',
      _isErg: true,
      label: 'CP RETEST — 1min + 4min max (rested, fed)',
      date: '7/5/26',
      status: 'cancelled',
    };
    render(<LogEntry entry={entry} />);
    expect(screen.getByText('CANCELLED')).toBeInTheDocument();
    expect(screen.queryByText('PLANNED')).not.toBeInTheDocument();
    expect(screen.queryByText('✓ DONE')).not.toBeInTheDocument();

    fireEvent.click(screen.getByText(/CP RETEST/));
    expect(screen.getByText(/was not completed/)).toBeInTheDocument();
    expect(
      screen.queryByText('No metrics logged for this session.')
    ).not.toBeInTheDocument();
  });

  it('AC12b renders a cancelled NON-erg session as cancelled, not as "Session · <duration>"', () => {
    // 21 of the 32 live cancelled rows are strength or cycling, all carrying a
    // duration and no exercises — they render through the !isErg fallback, a
    // different branch from AC12's. Unpatched it read "Session · 45min" under a
    // CANCELLED chip: an affirmative claim about a session that did not happen.
    const entry = {
      type: 'Lower Strength',
      label: 'Lower B — RDL-led',
      date: '7/13/26',
      duration: '45min',
      status: 'cancelled',
    };
    render(<LogEntry entry={entry} />);
    expect(screen.getByText('CANCELLED')).toBeInTheDocument();

    fireEvent.click(screen.getByText(/Lower B/));
    expect(screen.getByText(/was not completed/)).toBeInTheDocument();
    expect(screen.queryByText('Session · 45min')).not.toBeInTheDocument();
    expect(screen.queryByText('Session logged.')).not.toBeInTheDocument();
  });

  it('renders a non-erg session with no exercise table', () => {
    const entry = {
      type: 'bike',
      label: 'Z2 spin',
      date: '6/17',
      duration: '45min',
    };
    render(<LogEntry entry={entry} />);
    fireEvent.click(screen.getByText('Z2 spin'));
    expect(screen.getByText(/Session · 45min/)).toBeInTheDocument();
  });

  it('opens and closes from the keyboard', async () => {
    const user = userEvent.setup();
    render(
      <LogEntry
        entry={{
          type: 'erg',
          _isErg: true,
          label: 'UT2 60min',
          date: '6/19',
          distance_m: 12000,
          avg_watts: 150,
        }}
      />
    );
    const row = screen.getByRole('button', { name: /UT2 60min/ });
    expect(row).toHaveAttribute('aria-expanded', 'false');
    act(() => {
      row.focus();
    });
    expect(row).toHaveFocus();
    expect(row.style.boxShadow).toBe(`inset 0 0 0 2px ${THEME.accent}`);
    await user.keyboard('{Enter}');
    expect(row).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('AVG WATTS')).toBeInTheDocument();
    await user.keyboard(' ');
    expect(row).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('AVG WATTS')).not.toBeInTheDocument();
    fireEvent.blur(row);
    expect(row.style.boxShadow).toBe('');
  });
});

describe('LogEntry — the link to a session page', () => {
  const erg = {
    type: 'Z2 Aerobic',
    _isErg: true,
    _id: 314,
    label: 'UT2 60min',
    date: '6/19/26',
    duration: '60min',
    status: 'completed',
    avg_watts: 150,
  };

  it('is a real link, named with the session label, on a completed erg row', () => {
    render(<LogEntry entry={erg} />);
    const link = screen.getByRole('link', {
      name: 'Open the session page for UT2 60min',
    });
    expect(link).toHaveAttribute('href', '#/session/314');
    expect(link).toHaveAttribute('data-session-link', '314');
    expect(link.style.minHeight).toBe('44px');
    expect(link.style.minWidth).toBe('44px');
  });

  it('opens on a completed ride, and from a raw row id (ErgView rows)', () => {
    render(
      <LogEntry
        entry={{ ...erg, _isErg: false, _isCycling: true, label: 'Spin' }}
      />
    );
    expect(screen.getByRole('link', { name: /Spin/ })).toHaveAttribute(
      'href',
      '#/session/314'
    );
    render(
      <LogEntry entry={{ ...erg, _id: undefined, id: 77, label: 'Raw' }} />
    );
    expect(screen.getByRole('link', { name: /Raw/ })).toHaveAttribute(
      'href',
      '#/session/77'
    );
  });

  it('does not also toggle the row when clicked', () => {
    render(<LogEntry entry={erg} />);
    fireEvent.click(screen.getByRole('link'));
    expect(screen.queryByText('AVG WATTS')).toBeNull();
  });

  it('is absent on planned, cancelled, strength and id-less rows', () => {
    for (const entry of [
      { ...erg, status: 'planned' },
      { ...erg, status: 'cancelled' },
      { ...erg, _isErg: false, type: 'Combined', exercises: [] },
      { ...erg, _id: undefined },
    ]) {
      const { unmount } = render(<LogEntry entry={entry} />);
      expect(screen.queryByRole('link')).toBeNull();
      unmount();
    }
  });
});

describe('LogEntry — rate a session later (#819 S6)', () => {
  const copy = RPE_COPY.en;
  const base = {
    type: 'strength',
    label: 'Lower 2',
    date: '11/28',
    status: 'completed',
    srpe: null,
    _id: 77,
  };
  let client;
  const show = (entry, canRate = true) =>
    render(
      <QueryClientProvider client={client}>
        <LogEntry entry={entry} canRate={canRate} />
      </QueryClientProvider>
    );
  const expand = (label = 'Lower 2') =>
    fireEvent.click(screen.getByText(label));
  const addRpe = () => screen.queryByRole('button', { name: copy.addRpe });

  beforeEach(() => {
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    rpcMock.mockReset();
    rpcMock.mockResolvedValue({ data: { status: 'saved' }, error: null });
  });

  it.each(['completed', 'actual', 'logged'])(
    'offers "Add RPE" on an expanded, unrated %s row',
    (status) => {
      show({ ...base, status });
      expect(addRpe()).toBeNull();
      expand();
      expect(addRpe()).toBeInTheDocument();
      expect(parseInt(addRpe().style.minHeight, 10)).toBeGreaterThanOrEqual(44);
    }
  );

  it('treats a stored 0 (rest) as unrated', () => {
    show({ ...base, srpe: 0 });
    expand();
    expect(addRpe()).toBeInTheDocument();
  });

  it.each([
    ['planned', { status: 'planned' }],
    ['cancelled', { status: 'cancelled' }],
    ['no status', { status: null }],
    ['already rated', { srpe: 4 }],
    ['rated 1', { srpe: 1 }],
    ['without an id', { _id: undefined }],
  ])('never offers it on a %s row', (_name, change) => {
    show({ ...base, ...change });
    expand();
    expect(addRpe()).toBeNull();
  });

  it('never offers it without availability, the default', () => {
    render(
      <QueryClientProvider client={client}>
        <LogEntry entry={base} />
      </QueryClientProvider>
    );
    expand();
    expect(addRpe()).toBeNull();
  });

  it('shows no count, badge or prompt until the row is opened', () => {
    show(base);
    expect(screen.queryByRole('radio')).toBeNull();
    expect(screen.queryByText(/unrated|\d+ to rate|%/i)).toBeNull();
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it('opens the prompt in place, saves, and says so', async () => {
    show(base);
    expand();
    fireEvent.click(addRpe());
    fireEvent.click(await screen.findByRole('radio', { name: 'Effort 6' }));
    fireEvent.click(screen.getByRole('button', { name: copy.save }));
    expect(await screen.findByRole('status')).toHaveTextContent(copy.saved);
    expect(rpcMock).toHaveBeenCalledWith('rate_my_session', {
      p_id: 77,
      p_srpe: 6,
      p_avg_hr: null,
    });
    expect(addRpe()).toBeNull();
    expect(screen.queryByRole('radio')).toBeNull();
  });

  it('says the imported heart rate was kept on a linked session', async () => {
    rpcMock
      .mockResolvedValueOnce({ data: { status: 'linked' }, error: null })
      .mockResolvedValueOnce({ data: { status: 'saved' }, error: null });
    show(base);
    expand();
    fireEvent.click(addRpe());
    fireEvent.click(await screen.findByRole('radio', { name: 'Effort 5' }));
    fireEvent.change(screen.getByLabelText(copy.hrLabel), {
      target: { value: '150' },
    });
    fireEvent.click(screen.getByRole('button', { name: copy.save }));
    expect(await screen.findByRole('status')).toHaveTextContent(copy.hrKept);
  });

  it('"Not now" closes the prompt and writes nothing', async () => {
    show(base);
    expand();
    fireEvent.click(addRpe());
    fireEvent.click(await screen.findByRole('button', { name: copy.notNow }));
    await waitFor(() => expect(addRpe()).toBeInTheDocument());
    expect(screen.queryByRole('radio')).toBeNull();
    expect(rpcMock).not.toHaveBeenCalled();
  });
});

it('never offers it when the caller says rating is unavailable', () => {
  const client = new QueryClient();
  render(
    <QueryClientProvider client={client}>
      <LogEntry
        entry={{ label: 'Row 1', date: '11/28', status: 'completed', _id: 5 }}
        canRate={false}
      />
    </QueryClientProvider>
  );
  fireEvent.click(screen.getByText('Row 1'));
  expect(screen.queryByRole('button', { name: RPE_COPY.en.addRpe })).toBeNull();
});

// The Concept2 Logbook push (#1002 AC2): the Log hands LogEntry the control
// as a slot, shown in the expanded body of an erg entry only.
describe('LogEntry — Concept2 slot', () => {
  const live = {
    label: 'Live 5k',
    date: '12/20/26',
    type: 'erg',
    _isErg: true,
    _id: 41,
    status: 'logged',
  };
  const slot = <div data-testid="c2-slot" />;

  it('shows the slot once an erg entry is expanded', () => {
    render(<LogEntry entry={live} concept2={slot} />);
    expect(screen.queryByTestId('c2-slot')).toBeNull();
    fireEvent.click(screen.getByText('Live 5k'));
    expect(screen.getByTestId('c2-slot')).toBeInTheDocument();
  });

  it('shows nothing without the slot', () => {
    render(<LogEntry entry={live} />);
    fireEvent.click(screen.getByText('Live 5k'));
    expect(screen.queryByTestId('c2-slot')).toBeNull();
  });

  it('never shows the slot on a strength entry', () => {
    render(
      <LogEntry
        entry={{ ...live, label: 'Lift', type: 'strength', _isErg: false }}
        concept2={slot}
      />
    );
    fireEvent.click(screen.getByText('Lift'));
    expect(screen.queryByTestId('c2-slot')).toBeNull();
  });
});
