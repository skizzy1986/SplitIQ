import { describe, it, expect, vi } from 'vitest';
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
