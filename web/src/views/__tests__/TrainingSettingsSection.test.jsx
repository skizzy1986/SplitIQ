import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { i18n } from '@lingui/core';

const training = vi.hoisted(() => ({ settings: null }));
vi.mock('../../hooks/useTrainingSettings.js', () => ({
  useTrainingSettings: () => training.settings,
  useUpdateTrainingSettings: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));

// A fake client: anchors answer .select().is(), vitals answer
// .select().not().order().limit(). Every read and call is counted.
const db = vi.hoisted(() => ({
  anchors: [],
  vitals: [],
  reads: [],
  rpc: null,
}));
vi.mock('../../supabaseClient.js', () => ({
  supabase: {
    from: (table) => {
      const chain = {
        select: (cols) => {
          db.reads.push(`${table}:${cols}`);
          return chain;
        },
        is: () => Promise.resolve({ data: db.anchors, error: null }),
        not: () => chain,
        order: () => chain,
        limit: () => Promise.resolve({ data: db.vitals, error: null }),
      };
      return chain;
    },
    rpc: (...args) => db.rpc(...args),
  },
}));

import TrainingSettingsSection from '../TrainingSettingsSection.jsx';
import { localIsoDate } from '../../utils/trainingSettings.js';

const day = (back) => {
  const d = new Date();
  d.setDate(d.getDate() - back);
  return localIsoDate(d);
};
const anchor = (key, value, source = 'manual', id = `id-${key}`) => ({
  id,
  key,
  value: String(value),
  status: 'unvalidated',
  source,
  valid_from: '2026-11-20',
});

const threeReadings = () =>
  [0, 1, 2].map((b) => ({ date: day(b), rhr_bpm: 50 + b }));

function renderSection() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const invalidate = vi.spyOn(client, 'invalidateQueries');
  const view = render(
    <QueryClientProvider client={client}>
      <TrainingSettingsSection />
    </QueryClientProvider>
  );
  return { invalidate, ...view };
}

const thisYear = new Date().getFullYear();

beforeEach(() => {
  training.settings = {
    loaded: true,
    available: true,
    hrPath: 'strap',
    birthYear: thisYear - 40, // Nes: round(211 − 25.6) = 185
  };
  db.anchors = [];
  db.vitals = [];
  db.reads = [];
  db.rpc = vi
    .fn()
    .mockResolvedValue({ data: { status: 'saved' }, error: null });
});

describe('Settings > Training heart-rate zones (#819 S5)', () => {
  it('shows nothing about zones, and reads nothing, off the strap path', async () => {
    for (const hrPath of ['rpe', null]) {
      training.settings = { ...training.settings, hrPath };
      const view = renderSection();
      expect(screen.queryByText('Your heart-rate zones')).toBeNull();
      expect(screen.queryByText('Resting heart rate')).toBeNull();
      view.unmount();
    }
    expect(db.reads).toEqual([]);
  });

  it('reads only date and rhr_bpm from vitals', async () => {
    renderSection();
    await screen.findByText('Your heart-rate zones');
    expect(db.reads).toContain('vitals:date, rhr_bpm');
  });

  it('H12: without a resting anchor it asks for one and shows no table', async () => {
    renderSection();
    expect(
      await screen.findByText('Add your resting heart rate to see your zones.')
    ).toBeInTheDocument();
    expect(screen.queryByRole('table')).toBeNull();
    // The estimate is shown, and labelled as one.
    expect(screen.getByText('185 bpm')).toBeInTheDocument();
    expect(
      screen.getByText('Estimated from your year of birth')
    ).toBeInTheDocument();
  });

  it('asks for a year of birth or a known maximum when there is neither', async () => {
    training.settings = { ...training.settings, birthYear: null };
    db.anchors = [anchor('resting_hr', 60, 'onboarding')];
    renderSection();
    expect(
      await screen.findByText(
        'Add your year of birth, or a maximum heart rate you know, to see your zones.'
      )
    ).toBeInTheDocument();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('H10: with both, the table gives the worked bands', async () => {
    db.anchors = [anchor('resting_hr', 60, 'onboarding')];
    renderSection();
    const table = await screen.findByRole('table');
    const rows = [...table.querySelectorAll('tbody tr')].map((tr) =>
      [...tr.children].slice(0, 2).map((c) => c.textContent)
    );
    expect(rows).toEqual([
      ['UT3', 'below 134'],
      ['UT2', '134–143'],
      ['UT1', '144–153'],
      ['AT', '154–166'],
      ['TR', '167 and above'],
    ]);
    expect(
      screen.getByText(/If you cannot speak in full sentences, ease off/)
    ).toBeInTheDocument();
    expect(
      screen.getByText('Heart-rate zones are a guide, not medical advice.')
    ).toBeInTheDocument();
    expect(screen.getByText('From your three morning readings')).toBeVisible();
  });

  it('a typed maximum replaces the estimate', async () => {
    db.anchors = [anchor('resting_hr', 60), anchor('max_hr', 190)];
    renderSection();
    const table = await screen.findByRole('table');
    expect(table.textContent).toContain('137–147');
    expect(screen.getByText('190 bpm')).toBeInTheDocument();
    expect(screen.getAllByText('Typed in by you')).toHaveLength(2);
    expect(screen.queryByText('Estimated from your year of birth')).toBeNull();
  });

  it('counts readings, then offers the median on one tap', async () => {
    db.vitals = [
      { date: day(0), rhr_bpm: 52 },
      { date: day(1), rhr_bpm: 55 },
    ];
    const first = renderSection();
    expect(
      await screen.findByText('2 of 3 readings in the last 14 days.')
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Use / })).toBeNull();
    first.unmount();

    db.vitals.push({ date: day(3), rhr_bpm: 49 });
    const { invalidate } = renderSection();
    const use = await screen.findByRole('button', {
      name: 'Use 52 bpm, the middle of your last three readings',
    });
    // Nothing is saved until the tap.
    expect(db.rpc).not.toHaveBeenCalled();
    fireEvent.click(use);
    await waitFor(() => expect(db.rpc).toHaveBeenCalledTimes(1));
    expect(db.rpc.mock.calls[0]).toEqual([
      'save_my_hr_anchor',
      expect.objectContaining({
        p_key: 'resting_hr',
        p_bpm: 52,
        p_source: 'onboarding',
        p_status: 'provisional',
        p_reason: 'onboarding',
        p_provenance: { method: 'median_of_3' },
        p_expected_live_id: null,
      }),
    ]);
    await waitFor(() =>
      expect(invalidate).toHaveBeenCalledWith({ queryKey: ['anchors'] })
    );
    expect(await screen.findByText('Saved.')).toBeInTheDocument();
  });

  it("saves this morning's reading and refreshes the readings", async () => {
    const { invalidate } = renderSection();
    const field = await screen.findByLabelText(
      "This morning's resting heart rate (bpm)"
    );
    fireEvent.change(field, { target: { value: '55' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save reading' }));
    expect(await screen.findByText('Reading saved.')).toBeInTheDocument();
    expect(db.rpc).toHaveBeenCalledWith('log_my_resting_hr', {
      p_date: localIsoDate(),
      p_bpm: 55,
    });
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: ['restingReadings'],
    });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['vitals'] });
    expect(field.value).toBe('');
  });

  it('refuses an out-of-range typed number without a call', async () => {
    renderSection();
    const field = await screen.findByLabelText(
      'Or type a resting heart rate you know (bpm)'
    );
    fireEvent.change(field, { target: { value: '120' } });
    fireEvent.submit(field.closest('form'));
    expect(
      await screen.findByText('Enter a whole number from 30 to 100.')
    ).toBeInTheDocument();
    expect(db.rpc).not.toHaveBeenCalled();
  });

  it('says so when another device saved first, and names the live row', async () => {
    db.anchors = [anchor('max_hr', 190, 'manual', 'live-max')];
    db.rpc = vi
      .fn()
      .mockResolvedValue({ data: { status: 'stale' }, error: null });
    renderSection();
    const field = await screen.findByLabelText(
      'A maximum heart rate you know (bpm)'
    );
    fireEvent.change(field, { target: { value: '195' } });
    fireEvent.submit(field.closest('form'));
    expect(
      await screen.findByText(
        'This changed on another device. Check the value and save again.'
      )
    ).toBeInTheDocument();
    expect(db.rpc.mock.calls[0][1]).toMatchObject({
      p_key: 'max_hr',
      p_bpm: 195,
      p_expected_live_id: 'live-max',
    });
  });

  it('every control is at least 44 px tall', async () => {
    db.vitals = [0, 1, 2].map((b) => ({ date: day(b), rhr_bpm: 50 + b }));
    renderSection();
    await screen.findByRole('button', { name: /^Use / });
    const controls = [
      ...screen.getAllByRole('button'),
      ...screen.getAllByRole('spinbutton'),
    ].filter(
      (el) => el.closest('form, div') && !/strap|path/i.test(el.textContent)
    );
    expect(controls.length).toBeGreaterThan(5);
    for (const el of controls) expect(el.style.minHeight).toBe('44px');
  });

  it('does not offer the median when a live resting anchor already exists', async () => {
    db.anchors = [anchor('resting_hr', 48)];
    db.vitals = threeReadings();
    renderSection();
    await screen.findByText('Resting heart rate');
    expect(screen.getByText('48 bpm')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Use / })).toBeNull();
  });

  it('does not offer the median when the live anchor came from an earlier median', async () => {
    db.anchors = [anchor('resting_hr', 52, 'onboarding')];
    db.vitals = threeReadings().map((r) => ({ ...r, rhr_bpm: r.rhr_bpm + 5 }));
    renderSection();
    await screen.findByText('Resting heart rate');
    expect(screen.getByText('From your three morning readings')).toBeVisible();
    expect(screen.queryByRole('button', { name: /^Use / })).toBeNull();
  });

  it("hides the median after a stale answer, once the other device's row is refetched", async () => {
    db.vitals = threeReadings();
    db.rpc = vi.fn().mockImplementation(async () => {
      db.anchors = [anchor('resting_hr', 47, 'manual', 'other-device')];
      return { data: { status: 'stale' }, error: null };
    });
    const { invalidate } = renderSection();
    const use = await screen.findByRole('button', { name: /^Use 51 bpm/ });
    fireEvent.click(use);
    expect(
      await screen.findByText(
        'This changed on another device. Check the value and save again.'
      )
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(invalidate).toHaveBeenCalledWith({ queryKey: ['anchors'] })
    );
    await waitFor(() => expect(screen.getByText('47 bpm')).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: /^Use / })).toBeNull();
  });

  it('hides the median after a successful save once the new row is refetched', async () => {
    db.vitals = threeReadings();
    db.rpc = vi.fn().mockImplementation(async () => {
      db.anchors = [anchor('resting_hr', 51, 'onboarding', 'new-id')];
      return { data: { status: 'saved' }, error: null };
    });
    renderSection();
    fireEvent.click(await screen.findByRole('button', { name: /^Use 51 bpm/ }));
    expect(await screen.findByText('Saved.')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText('51 bpm')).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: /^Use / })).toBeNull();
  });

  it('does not offer the median when the live row is not a whole number', async () => {
    db.anchors = [anchor('resting_hr', '52.5')];
    db.vitals = threeReadings();
    renderSection();
    await screen.findByText('Resting heart rate');
    expect(screen.queryByRole('button', { name: /^Use / })).toBeNull();
  });

  it('reads in Spanish for es-CO', async () => {
    i18n.load('es-CO', {});
    i18n.activate('es-CO');
    db.anchors = [anchor('resting_hr', 60)];
    renderSection();
    expect(
      await screen.findByText('Tus zonas de frecuencia cardiaca')
    ).toBeInTheDocument();
    expect(screen.getByRole('table').textContent).toContain('menos de 134');
    expect(screen.getByText('185 lpm')).toBeInTheDocument();
    // The estimate is labelled as one in Spanish too.
    expect(
      screen.getByText('Estimada con tu año de nacimiento')
    ).toBeInTheDocument();
  });
});
