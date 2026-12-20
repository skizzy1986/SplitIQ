import { describe, expect, it, vi } from 'vitest';
import { i18n } from '@lingui/core';
import { I18nProvider } from '@lingui/react';
import { messages as viewsEs } from '../../locales/views/es.po';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('../../supabaseClient.js', () => ({
  supabase: {
    from: () => ({
      select: () => ({
        is: () =>
          Promise.resolve({
            data: [{ key: 'rowing_cp', value: '240' }],
            error: null,
          }),
      }),
    }),
  },
}));

import LiveErgSession, { LiveErgSessionView } from '../LiveErgSession.jsx';
import { loadLiveErgSession } from '../loadLiveErgSession.js';

function memory() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  };
}

const plan = {
  type: 'int',
  ints: [
    { work: 1000, unit: 'm', rest: 120, watts: 210, rate: 24 },
    { work: 1000, unit: 'm', rest: 0, watts: 185, rate: 22 },
  ],
  reps: 2,
};

function sample(elapsedTime, distance, workoutState, watts = 191) {
  return {
    elapsedTime,
    distance,
    workoutState,
    rowingState: 1,
    strokeRate: 23,
    pace500: 12000,
    watts,
  };
}

describe('LiveErgSession', () => {
  it('shows the builder before the first stroke, with the placeholder note', () => {
    render(<LiveErgSessionView storage={memory()} />);
    expect(screen.getByTestId('live-erg-session')).toHaveAttribute(
      'data-phase',
      'ready'
    );
    expect(
      screen.getByRole('heading', { name: 'Live session' })
    ).toBeInTheDocument();
    expect(screen.getByTestId('live-erg-interval-builder')).toBeInTheDocument();
    expect(
      screen.getByText(/200 W critical power placeholder/)
    ).toBeInTheDocument();
  });

  it('follows PM5 samples into work, with band word and arrow, then rest', () => {
    const store = memory();
    store.setItem('splitiq.liveErg.workout', JSON.stringify(plan));
    const { rerender } = render(
      <LiveErgSessionView
        storage={store}
        status="rowing"
        metrics={sample(0, 0, 5)}
      />
    );
    rerender(
      <LiveErgSessionView
        storage={store}
        status="rowing"
        metrics={sample(90, 430, 5)}
      />
    );
    expect(screen.getByTestId('live-erg-session')).toHaveAttribute(
      'data-phase',
      'work'
    );
    const band = screen.getByTestId('live-erg-band');
    // 191 W against 210 W: 14 W under the band edge, as in v10.
    expect(band).toHaveAttribute('data-band', 'under');
    expect(band).toHaveTextContent('\u25bc 14 W under 210 W');
    expect(screen.getByText(/phone only/)).toBeInTheDocument();
    expect(screen.getByTestId('live-erg-split-table')).toBeInTheDocument();

    rerender(
      <LiveErgSessionView
        storage={store}
        status="connected"
        metrics={sample(91, 430, 3)}
      />
    );
    expect(screen.getByTestId('live-erg-session')).toHaveAttribute(
      'data-phase',
      'rest'
    );
    expect(
      screen.getByText(/next: Interval 2 · 185 W · 22 spm/)
    ).toBeInTheDocument();
  });

  it('hands End back to ErgLiveView', async () => {
    const onEnd = vi.fn();
    render(
      <LiveErgSessionView storage={memory()} status="connected" onEnd={onEnd} />
    );
    await userEvent.click(screen.getByRole('button', { name: 'End piece' }));
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it('saves builder edits so a reconnect keeps the plan', async () => {
    const store = memory();
    render(<LiveErgSessionView storage={store} status="connected" />);
    await userEvent.click(
      screen.getByRole('button', { name: '+ Add interval' })
    );
    expect(
      JSON.parse(store.getItem('splitiq.liveErg.workout')).ints
    ).toHaveLength(5);
  });

  it('reads CP from the anchors and loads through the lazy seam', async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={client}>
        <LiveErgSession storage={memory()} />
      </QueryClientProvider>
    );
    expect(
      await screen.findByRole('heading', { name: 'Live session' })
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.queryByText(/placeholder/)).not.toBeInTheDocument()
    );
    const mod = await loadLiveErgSession();
    expect(mod.default).toBe(LiveErgSession);
  });
});

describe('LiveErgSession, provider-held splitTracker (#981)', () => {
  it('preserves splits, intervalNo, base and phase across unmount/remount and resets when splitTracker clears', () => {
    const store = memory();
    store.setItem('splitiq.liveErg.workout', JSON.stringify(plan));
    let sharedTracker = null;
    const setSharedTracker = vi.fn((next) => {
      sharedTracker = next;
    });

    const m0 = sample(0, 0, 5);
    const m1 = sample(210, 1000, 5);
    const mRest = sample(211, 1000, 3);

    const { rerender, unmount } = render(
      <LiveErgSessionView
        storage={store}
        status="rowing"
        metrics={m0}
        splitTracker={sharedTracker}
        setSplitTracker={setSharedTracker}
      />
    );
    rerender(
      <LiveErgSessionView
        storage={store}
        status="rowing"
        metrics={m1}
        splitTracker={sharedTracker}
        setSplitTracker={setSharedTracker}
      />
    );
    rerender(
      <LiveErgSessionView
        storage={store}
        status="connected"
        metrics={mRest}
        splitTracker={sharedTracker}
        setSplitTracker={setSharedTracker}
      />
    );

    expect(sharedTracker.splits).toHaveLength(1);
    expect(sharedTracker.splits[0].m).toBe(1000);
    expect(sharedTracker.intervalNo).toBe(2);
    expect(sharedTracker.phase).toBe('rest');

    // Unmount and remount with the provider-held tracker and the same last sample.
    const beforeRemount = sharedTracker;
    unmount();
    setSharedTracker.mockClear();

    const remounted = render(
      <LiveErgSessionView
        storage={store}
        status="connected"
        metrics={mRest}
        splitTracker={sharedTracker}
        setSplitTracker={setSharedTracker}
      />
    );
    expect(screen.getByTestId('live-erg-session')).toHaveAttribute(
      'data-phase',
      'rest'
    );
    const splitTable = screen.getByTestId('live-erg-split-table');
    expect(splitTable).toBeVisible();
    const doneRows = splitTable.querySelectorAll('tr[data-kind="split"]');
    expect(doneRows).toHaveLength(1);
    expect(doneRows[0]).toHaveTextContent('3:30');
    expect(sharedTracker.splits).toHaveLength(1);
    // The already-tracked last sample must not be re-tracked on remount.
    expect(setSharedTracker).toHaveBeenCalledTimes(1);
    expect(setSharedTracker.mock.calls[0][0]).toBe(beforeRemount);

    // Clearing splitTracker to null (new piece / disconnect / reset) resets the
    // session back to ready with no stale splits.
    sharedTracker = null;
    remounted.rerender(
      <LiveErgSessionView
        storage={store}
        status="connected"
        metrics={null}
        splitTracker={sharedTracker}
        setSplitTracker={setSharedTracker}
      />
    );
    expect(screen.getByTestId('live-erg-session')).toHaveAttribute(
      'data-phase',
      'ready'
    );
    expect(screen.queryByTestId('live-erg-split-table')).toBeNull();
  });
});

describe('LiveErgSession warm-up and cool-down labels (#784 Slice 1)', () => {
  const wuCdPlan = {
    type: 'int',
    ints: [
      { role: 'warmup', work: 300, unit: 's', rest: 60, watts: 125, rate: 18 },
      { work: 500, unit: 'm', rest: 60, watts: 200, rate: 24 },
      { role: 'cooldown', work: 300, unit: 's', rest: 0, watts: 125, rate: 18 },
    ],
    reps: 3,
  };

  it('labels active warm-up and cool-down clearly instead of numbering them as work intervals', () => {
    const store = memory();
    store.setItem('splitiq.liveErg.workout', JSON.stringify(wuCdPlan));
    const { rerender } = render(
      <LiveErgSessionView
        storage={store}
        status="rowing"
        metrics={sample(0, 0, 4, 125)}
      />
    );
    rerender(
      <LiveErgSessionView
        storage={store}
        status="rowing"
        metrics={sample(120, 450, 4, 125)}
      />
    );
    const wuLabel = screen.getByTestId('live-erg-segment-label');
    expect(wuLabel).toHaveAttribute('data-role', 'warmup');
    expect(wuLabel).toHaveTextContent(/^Warm-up ·/);
    expect(wuLabel).not.toHaveTextContent(/Interval 1/);

    // Rest after warm-up -> next is Interval 1 (not Interval 2).
    rerender(
      <LiveErgSessionView
        storage={store}
        status="connected"
        metrics={sample(300, 1100, 3, 0)}
      />
    );
    expect(screen.getByText(/Rest · next: Interval 1/)).toBeInTheDocument();

    // Active work 1 -> Interval 1 (not Interval 2).
    rerender(
      <LiveErgSessionView
        storage={store}
        status="rowing"
        metrics={sample(0, 0, 5, 200)}
      />
    );
    rerender(
      <LiveErgSessionView
        storage={store}
        status="rowing"
        metrics={sample(60, 250, 5, 200)}
      />
    );
    const workLabel = screen.getByTestId('live-erg-segment-label');
    expect(workLabel).toHaveAttribute('data-role', 'work');
    expect(workLabel).toHaveTextContent(/^Interval 1 ·/);

    // Rest before cool-down -> names Cool-down, not Interval 3.
    rerender(
      <LiveErgSessionView
        storage={store}
        status="connected"
        metrics={sample(120, 500, 3, 0)}
      />
    );
    expect(screen.getByText(/Rest · Cool-down/)).toBeInTheDocument();

    // Active cool-down -> Cool-down (not Interval 3).
    rerender(
      <LiveErgSessionView
        storage={store}
        status="rowing"
        metrics={sample(0, 0, 4, 125)}
      />
    );
    rerender(
      <LiveErgSessionView
        storage={store}
        status="rowing"
        metrics={sample(60, 220, 4, 125)}
      />
    );
    const cdLabel = screen.getByTestId('live-erg-segment-label');
    expect(cdLabel).toHaveAttribute('data-role', 'cooldown');
    expect(cdLabel).toHaveTextContent(/^Cool-down ·/);
    expect(cdLabel).not.toHaveTextContent(/Interval/);
  });

  it('renders Spanish warm-up/cool-down strings from the views catalog via Lingui', () => {
    const store = memory();
    store.setItem('splitiq.liveErg.workout', JSON.stringify(wuCdPlan));
    const prev = i18n.locale;
    i18n.load('es', viewsEs);
    i18n.activate('es');
    let unmount;
    try {
      const view = render(
        <I18nProvider i18n={i18n}>
          <LiveErgSessionView storage={store} />
        </I18nProvider>
      );
      unmount = view.unmount;
      expect(
        screen.getByRole('group', { name: 'Calentamiento' })
      ).toBeInTheDocument();
      expect(
        screen.getByRole('group', { name: 'Enfriamiento' })
      ).toBeInTheDocument();

      view.rerender(
        <I18nProvider i18n={i18n}>
          <LiveErgSessionView
            storage={store}
            status="rowing"
            metrics={sample(60, 220, 4, 125)}
          />
        </I18nProvider>
      );
      expect(screen.getByTestId('live-erg-segment-label')).toHaveTextContent(
        /^Calentamiento ·/
      );
      const table = screen.getByTestId('live-erg-split-table');
      expect(table).toHaveTextContent('▸CAL');
      expect(table).toHaveTextContent('ENF');
    } finally {
      if (unmount) unmount();
      i18n.activate(prev || 'en');
    }
  });
});

it('removes the send panel when a work sample arrives during a send', async () => {
  const store = memory();
  store.setItem('splitiq.liveErg.workout', JSON.stringify(plan));
  let resolve;
  const send = vi.fn(
    () =>
      new Promise((done) => {
        resolve = done;
      })
  );
  const pm5Send = { send, blocked: null, hasSent: false, isSent: () => false };
  const { rerender } = render(
    <LiveErgSessionView storage={store} pm5Send={pm5Send} />
  );
  await userEvent.click(screen.getByRole('button', { name: 'Send to PM5' }));
  expect(screen.getByText(/Sending to the PM5/)).toBeInTheDocument();
  rerender(
    <LiveErgSessionView
      storage={store}
      pm5Send={pm5Send}
      metrics={sample(1, 2, 5)}
    />
  );
  expect(screen.queryByText(/Sending to the PM5/)).not.toBeInTheDocument();
  expect(screen.getByTestId('live-erg-session')).toHaveAttribute(
    'data-phase',
    'work'
  );
  resolve({ ok: true });
});
