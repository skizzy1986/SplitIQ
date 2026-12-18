import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { Capacitor } from '@capacitor/core';

const easyBandMock = vi.fn(() => null);
vi.mock('../../hooks/useEasyBand.js', () => ({
  useEasyBand: () => easyBandMock(),
}));

import PlanView from '../PlanView.jsx';
import { selectSessionLog } from '../../utils/sessionLog.js';
import { todayIso, upNext } from '../../utils/trainPlan.js';

function isoPlus(baseIso, days) {
  const [y, m, d] = baseIso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

function isoToMDY(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return `${m}/${d}/${String(y).slice(-2)}`;
}

beforeEach(() => {
  easyBandMock.mockReturnValue(null);
  vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(false);
});

describe('PlanView', () => {
  it('shows the empty-plan cue when there are no upcoming planned sessions, with banner and Log a session gone', () => {
    render(
      <PlanView
        plannedSessions={[]}
        sessions={[]}
        loggedKeys={new Set()}
        isWide={false}
      />
    );
    expect(screen.queryByText(/THE PLAN/i)).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Log a session/i })
    ).not.toBeInTheDocument();
    expect(screen.getByTestId('empty-plan-cue')).toBeInTheDocument();
    expect(
      screen.getByText(
        /Easy base work is steady rowing you could keep going for a long time./i
      )
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        /Keep the effort easy enough to speak in full sentences./i
      )
    ).toBeInTheDocument();
    const strip = screen.getByRole('list', { name: 'THIS WEEK' });
    expect(within(strip).getAllByRole('listitem')).toHaveLength(7);
  });

  it('shows the bpm band in the empty-plan cue when useEasyBand returns a band', () => {
    easyBandMock.mockReturnValue({ low: 132, high: 146 });
    render(
      <PlanView
        plannedSessions={[]}
        sessions={[]}
        loggedKeys={new Set()}
        isWide={true}
      />
    );
    expect(
      screen.getByText('Keep your heart rate between 132 and 146 bpm.')
    ).toBeInTheDocument();
  });

  it('lists future planned sessions and hides the empty state', () => {
    const plannedSessions = [
      // Far-future date so it always sorts after "today".
      { type: 'erg', label: 'UT2 60min', date: '12/31/99', status: 'planned' },
    ];
    render(
      <PlanView
        plannedSessions={plannedSessions}
        sessions={plannedSessions}
        loggedKeys={new Set()}
        isWide={true}
      />
    );
    expect(screen.queryByText(/THE PLAN/i)).not.toBeInTheDocument();
    expect(screen.queryByTestId('empty-plan-cue')).not.toBeInTheDocument();
    expect(screen.getByText('UT2 60min')).toBeInTheDocument();
  });

  it('AC10 does not mark a planned session done when only a cancelled row exists', () => {
    // The hook's loggedKeys is built from the COUNTED set, so a cancelled
    // session contributes no key — the prescription stays outstanding.
    const plannedSessions = [
      { type: 'erg', label: 'UT2 60min', date: '12/31/99', status: 'planned' },
    ];
    const { unmount } = render(
      <PlanView
        plannedSessions={plannedSessions}
        loggedKeys={new Set()}
        isWide={false}
      />
    );
    expect(screen.queryByText('✓ DONE')).not.toBeInTheDocument();
    unmount();

    // Contrast case — with the key present the card marks done.
    render(
      <PlanView
        plannedSessions={plannedSessions}
        loggedKeys={new Set(['12/31/99|erg'])}
        isWide={false}
      />
    );
    expect(screen.getByText('✓ DONE')).toBeInTheDocument();
  });

  it('caps Up next at 3 planned sessions and matches the phone same-day order via _id', () => {
    const today = todayIso();
    const d0 = isoToMDY(today);
    const d1 = isoToMDY(isoPlus(today, 1));
    const rawRows = [
      {
        id: 20,
        type: 'Strength',
        label: 'Upper B',
        date: d0,
        status: 'planned',
      },
      { id: 10, type: 'Erg', label: 'Steady A', date: d0, status: 'planned' },
      { id: 30, type: 'Erg', label: 'Tempo C', date: d1, status: 'planned' },
      {
        id: 40,
        type: 'Strength',
        label: 'Fourth D',
        date: d1,
        status: 'planned',
      },
    ];
    const { plannedSessions, loggedKeys } = selectSessionLog(rawRows);
    const phoneOrder = upNext(rawRows, today, 3).map((r) => r.label);
    expect(phoneOrder).toEqual(['Steady A', 'Upper B', 'Tempo C']);

    render(
      <PlanView
        plannedSessions={plannedSessions}
        sessions={rawRows}
        loggedKeys={loggedKeys}
        isWide={true}
      />
    );
    expect(screen.getByText('Steady A')).toBeInTheDocument();
    expect(screen.getByText('Upper B')).toBeInTheDocument();
    expect(screen.getByText('Tempo C')).toBeInTheDocument();
    expect(screen.queryByText('Fourth D')).not.toBeInTheDocument();

    const steady = screen.getByText('Steady A');
    const upper = screen.getByText('Upper B');
    const tempo = screen.getByText('Tempo C');
    expect(steady.compareDocumentPosition(upper) & 0x04).toBeTruthy();
    expect(upper.compareDocumentPosition(tempo) & 0x04).toBeTruthy();
  });

  it('marks the week strip from raw sessions: done on completed day, planned on planned day, including Test rows (known gap: Test is dropped from desktop Up next)', () => {
    const today = todayIso();
    const tomorrow = isoPlus(today, 1);
    const rawRows = [
      {
        id: 1,
        type: 'Erg',
        label: 'Morning UT2',
        date: isoToMDY(today),
        date_iso: today,
        status: 'logged',
      },
      {
        id: 2,
        type: 'Test',
        label: '2k CP Test',
        date: isoToMDY(tomorrow),
        date_iso: tomorrow,
        status: 'planned',
      },
    ];
    const { plannedSessions, loggedKeys } = selectSessionLog(rawRows);
    render(
      <PlanView
        plannedSessions={plannedSessions}
        sessions={rawRows}
        loggedKeys={loggedKeys}
        isWide={true}
      />
    );
    const strip = screen.getByRole('list', { name: 'THIS WEEK' });
    const days = within(strip).getAllByRole('listitem');
    expect(days[0]).toHaveAttribute('data-mark', 'done');
    expect(days[1]).toHaveAttribute('data-mark', 'planned');
    expect(days[2]).toHaveAttribute('data-mark', 'none');
    // Known gap (Gate 2 delta decision 6): selectSessionLog drops Test rows,
    // so the planned Test marks the strip but does not appear in Up next.
    expect(screen.queryByText('2k CP Test')).not.toBeInTheDocument();
    expect(screen.getByTestId('empty-plan-cue')).toBeInTheDocument();
  });

  it('fires onStartErg and onStartStrength from the Start rail and renders the Tools link on web', () => {
    const onStartErg = vi.fn();
    const onStartStrength = vi.fn();
    render(
      <PlanView
        plannedSessions={[]}
        sessions={[]}
        loggedKeys={new Set()}
        isWide={true}
        onStartErg={onStartErg}
        onStartStrength={onStartStrength}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /Erg session/i }));
    expect(onStartErg).toHaveBeenCalledTimes(1);
    expect(onStartStrength).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: /Strength session/i }));
    expect(onStartErg).toHaveBeenCalledTimes(1);
    expect(onStartStrength).toHaveBeenCalledTimes(1);

    const squatLink = screen.getByRole('link', { name: /Squat/i });
    expect(squatLink).toHaveAttribute('href', '/squat');
    expect(
      screen.getByText('Modelled reference, not a measurement of you')
    ).toBeInTheDocument();
  });

  it('hides the Tools row on native Capacitor', () => {
    vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(true);
    render(
      <PlanView
        plannedSessions={[]}
        sessions={[]}
        loggedKeys={new Set()}
        isWide={true}
      />
    );
    expect(screen.queryByRole('link', { name: /Squat/i })).toBeNull();
  });

  it('shows loading and error states in place of the strip, Up next and cue while keeping the Start rail and Tools', () => {
    const { rerender } = render(
      <PlanView
        plannedSessions={[]}
        sessions={[]}
        loggedKeys={new Set()}
        dbStatus="loading"
        isWide={true}
      />
    );
    expect(screen.getByText('Loading sessions…')).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'THIS WEEK' })).toBeNull();
    expect(screen.queryByTestId('empty-plan-cue')).toBeNull();
    expect(
      screen.getByRole('button', { name: /Erg session/i })
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Squat/i })).toBeInTheDocument();

    rerender(
      <PlanView
        plannedSessions={[]}
        sessions={[]}
        loggedKeys={new Set()}
        dbStatus="error"
        isWide={true}
      />
    );
    expect(
      screen.getByText('Sessions could not be loaded.')
    ).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'THIS WEEK' })).toBeNull();
    expect(
      screen.getByRole('button', { name: /Erg session/i })
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Squat/i })).toBeInTheDocument();
  });

  it('keeps cached rows on screen when dbStatus is error and rows are present', () => {
    const today = todayIso();
    const tomorrow = isoPlus(today, 1);
    const cached = [
      {
        type: 'Erg',
        label: 'Cached UT2',
        date: isoToMDY(tomorrow),
        date_iso: tomorrow,
        status: 'planned',
      },
    ];
    render(
      <PlanView
        plannedSessions={cached}
        sessions={cached}
        loggedKeys={new Set()}
        dbStatus="error"
        isWide={true}
      />
    );
    expect(
      screen.queryByText('Sessions could not be loaded.')
    ).not.toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'THIS WEEK' })).toBeInTheDocument();
    expect(screen.getByText('Cached UT2')).toBeInTheDocument();
  });

  it('uses a two-column grid when isWide is true and stacks when isWide is false (< 900 px)', () => {
    const { rerender } = render(
      <PlanView
        plannedSessions={[]}
        sessions={[]}
        loggedKeys={new Set()}
        isWide={true}
      />
    );
    expect(screen.getByTestId('plan-layout').style.display).toBe('grid');

    rerender(
      <PlanView
        plannedSessions={[]}
        sessions={[]}
        loggedKeys={new Set()}
        isWide={false}
      />
    );
    const stacked = screen.getByTestId('plan-layout');
    expect(stacked.style.display).toBe('flex');
    expect(stacked.style.flexDirection).toBe('column');
  });
});
