import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

// LogSessionForm (rendered by LogView) imports the supabase client and uses a
// react-query mutation, so mock the client and wrap in a QueryClientProvider.
vi.mock('../../supabaseClient.js', () => ({
  supabase: {
    auth: { getUser: vi.fn() },
    from: () => ({ insert: vi.fn() }),
  },
}));

// The rate-later flag comes from the same availability signal as S3 to S5.
const settings = { available: false };
vi.mock('../../hooks/useTrainingSettings.js', () => ({
  useTrainingSettings: () => settings,
}));

// Concept2 Logbook push (#1002 AC2): the hooks are stubbed so a test sets the
// connection and the push rows.
const concept2 = vi.hoisted(() => ({
  connection: { isConnected: false, needsReconnect: false },
  pushes: new Map(),
  enabledSeen: [],
}));
vi.mock('../../hooks/useConcept2Connection.js', () => ({
  useConcept2Connection: ({ enabled }) => {
    concept2.enabledSeen.push(enabled);
    return enabled
      ? concept2.connection
      : { isConnected: false, needsReconnect: false };
  },
}));
vi.mock('../../hooks/useConcept2Pushes.js', () => ({
  useConcept2Pushes: ({ enabled }) => ({
    pushes: enabled ? concept2.pushes : new Map(),
  }),
}));
vi.mock('../../hooks/useConcept2Push.js', () => ({
  useConcept2Push: () => ({ mutate: vi.fn(), isPending: false }),
}));

import LogView from '../LogView.jsx';
import { RPE_COPY } from '../../constants/rpeCopy.js';

function renderWithClient(ui) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>{ui}</QueryClientProvider>
  );
}

describe('LogView', () => {
  it('renders the session-log intro, sRPE reference, and logged entries', () => {
    const logDisplaySessions = [
      { type: 'strength', label: 'Upper A', date: '6/9' },
    ];
    renderWithClient(
      <LogView
        logDisplaySessions={logDisplaySessions}
        isWide={false}
        onSaved={vi.fn()}
      />
    );
    expect(screen.getByText(/SESSION LOG:/i)).toBeInTheDocument();
    expect(screen.getByText(/sRPE SCALE/i)).toBeInTheDocument();
    expect(screen.getByText('Upper A')).toBeInTheDocument();
  });

  it('AC13 renders every display entry, cancelled included', () => {
    const logDisplaySessions = [
      { type: 'strength', label: 'Upper A', date: '6/9', status: 'completed' },
      {
        type: 'erg',
        _isErg: true,
        label: 'CP RETEST — 1min + 4min max (rested, fed)',
        date: '7/5/26',
        status: 'cancelled',
      },
    ];
    renderWithClient(
      <LogView
        logDisplaySessions={logDisplaySessions}
        isWide={false}
        onSaved={vi.fn()}
      />
    );
    expect(screen.getByText('Upper A')).toBeInTheDocument();
    expect(screen.getByText(/CP RETEST/)).toBeInTheDocument();
    expect(screen.getByText('CANCELLED')).toBeInTheDocument();
  });

  describe('rate later (#819 S6)', () => {
    const rows = [
      {
        type: 'strength',
        label: 'Upper A',
        date: '6/9',
        status: 'completed',
        _id: 1,
      },
      {
        type: 'strength',
        label: 'Lower B',
        date: '6/10',
        status: 'planned',
        _id: 2,
      },
    ];
    const addRpe = () =>
      screen.queryByRole('button', { name: RPE_COPY.en.addRpe });
    const show = () =>
      renderWithClient(
        <LogView logDisplaySessions={rows} isWide={false} onSaved={vi.fn()} />
      );

    it('passes availability down: an unrated completed row offers "Add RPE"', () => {
      settings.available = true;
      show();
      expect(addRpe()).toBeNull();
      fireEvent.click(screen.getByText('Upper A'));
      expect(addRpe()).toBeInTheDocument();
      fireEvent.click(screen.getByText('Lower B'));
      expect(
        screen.getAllByRole('button', { name: RPE_COPY.en.addRpe })
      ).toHaveLength(1);
    });

    it('shows nothing on load, and nothing at all without 027', () => {
      settings.available = false;
      show();
      fireEvent.click(screen.getByText('Upper A'));
      expect(addRpe()).toBeNull();
      expect(screen.queryByRole('radio', { name: /Effort/ })).toBeNull();
    });
  });
});

describe('LogView — Concept2 push (#1002 AC2)', () => {
  const live = {
    type: 'erg',
    _isErg: true,
    _id: 41,
    label: 'Live 5k',
    date: '12/20/26',
    status: 'logged',
    source: 'bluetooth',
    distance_m: 5000,
    duration: '20:31',
  };
  afterEach(() => {
    vi.unstubAllEnvs();
    concept2.connection = { isConnected: false, needsReconnect: false };
    concept2.pushes = new Map();
    concept2.enabledSeen.length = 0;
  });

  it('gives a connected user the push state of each entry', async () => {
    vi.stubEnv('VITE_CONCEPT2_ENABLED', 'true');
    concept2.connection = { isConnected: true, needsReconnect: false };
    concept2.pushes = new Map([[41, { session_id: 41, status: 'sent' }]]);
    renderWithClient(
      <LogView logDisplaySessions={[live]} isWide={false} onSaved={vi.fn()} />
    );
    fireEvent.click(screen.getByText('Live 5k'));
    expect(await screen.findByText('Sent')).toBeInTheDocument();
  });

  it('offers Send to Concept2 on an eligible entry that has not been sent', async () => {
    vi.stubEnv('VITE_CONCEPT2_ENABLED', 'true');
    concept2.connection = { isConnected: true, needsReconnect: false };
    renderWithClient(
      <LogView logDisplaySessions={[live]} isWide={false} onSaved={vi.fn()} />
    );
    fireEvent.click(screen.getByText('Live 5k'));
    expect(
      await screen.findByRole('button', { name: 'Send to Concept2' })
    ).toBeEnabled();
    expect(screen.getByText('Not sent')).toBeInTheDocument();
  });

  it('reads nothing and shows nothing with the flag off', async () => {
    renderWithClient(
      <LogView logDisplaySessions={[live]} isWide={false} onSaved={vi.fn()} />
    );
    expect(concept2.enabledSeen.every((e) => e === false)).toBe(true);
    fireEvent.click(screen.getByText('Live 5k'));
    await new Promise((r) => setTimeout(r, 0));
    expect(
      screen.queryByRole('button', { name: 'Send to Concept2' })
    ).toBeNull();
  });
});
