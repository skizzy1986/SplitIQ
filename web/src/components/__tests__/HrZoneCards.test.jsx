import { describe, it, expect, vi } from 'vitest';
import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { HR_ZONE_COPY } from '../../constants/hrZoneCopy.js';
import { deriveHrZones } from '../../utils/hrZones.js';
import BpmForm from '../BpmForm.jsx';
import HrZoneTable from '../HrZoneTable.jsx';
import MaxHrCard from '../MaxHrCard.jsx';
import RestingHrCard from '../RestingHrCard.jsx';

const copy = HR_ZONE_COPY.en;
const noop = () => Promise.resolve({ ok: true });

describe('heart-rate zone cards (#819 S5)', () => {
  it('the table has headed rows and no colour per zone', () => {
    const { zones } = deriveHrZones({ maxHr: 200, restingHr: 50 });
    render(<HrZoneTable copy={copy} zones={zones} />);
    expect(screen.getAllByRole('rowheader').map((c) => c.textContent)).toEqual([
      'UT3',
      'UT2',
      'UT1',
      'AT',
      'TR',
    ]);
    expect(screen.getByText('178 and above')).toBeInTheDocument();
    for (const row of screen.getAllByRole('row')) {
      expect(row.getAttribute('style') ?? '').not.toMatch(/background/);
    }
  });

  it('the maximum card says when nothing is set', () => {
    render(
      <MaxHrCard
        copy={copy}
        max={{ bpm: null, basis: 'missing' }}
        onSave={noop}
      />
    );
    expect(screen.getByText('Not set yet.')).toBeInTheDocument();
    expect(screen.queryByText(/Estimated/)).toBeNull();
  });

  it('does not offer a median that falls outside 30–100', () => {
    render(
      <RestingHrCard
        copy={copy}
        live={{ bpm: null, basis: 'typed', hasRow: false }}
        readings={{ count: 3, median: null }}
        onLogReading={noop}
        onSaveMedian={noop}
        onSaveTyped={noop}
      />
    );
    expect(screen.getByText(/outside 30 to 100 bpm/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Use / })).toBeNull();
  });

  it('offers the median only when no resting value is set', () => {
    render(
      <RestingHrCard
        copy={copy}
        live={{ bpm: null, basis: 'missing', hasRow: false }}
        readings={{ count: 3, median: 52 }}
        onLogReading={noop}
        onSaveMedian={noop}
        onSaveTyped={noop}
      />
    );
    expect(
      screen.getByRole('button', {
        name: 'Use 52 bpm, the middle of your last three readings',
      })
    ).toBeInTheDocument();
  });

  it('does not offer the median it already holds', () => {
    render(
      <RestingHrCard
        copy={copy}
        live={{ bpm: 52, basis: 'onboarding', hasRow: true }}
        readings={{ count: 3, median: 52 }}
        onLogReading={noop}
        onSaveMedian={noop}
        onSaveTyped={noop}
      />
    );
    expect(screen.queryByRole('button', { name: /^Use / })).toBeNull();
    expect(screen.getByText('52 bpm')).toBeInTheDocument();
  });

  it('does not offer the median once a resting value exists', () => {
    render(
      <RestingHrCard
        copy={copy}
        live={{ bpm: 48, basis: 'typed', hasRow: true }}
        readings={{ count: 3, median: 52 }}
        onLogReading={noop}
        onSaveMedian={noop}
        onSaveTyped={noop}
      />
    );
    expect(screen.queryByRole('button', { name: /^Use / })).toBeNull();
    expect(screen.getByText('48 bpm')).toBeInTheDocument();
  });

  it('says a locked value was not changed, and keeps what was typed', async () => {
    const onSave = vi.fn().mockResolvedValue({ ok: false, cause: 'locked' });
    render(
      <BpmForm
        id="t"
        copy={copy}
        label="Max"
        min={120}
        max={220}
        invalid={copy.maxInvalid}
        onSave={onSave}
      />
    );
    const field = screen.getByLabelText('Max');
    fireEvent.change(field, { target: { value: '190' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(
      await screen.findByText('This value is locked, so it was not changed.')
    ).toBeInTheDocument();
    expect(onSave).toHaveBeenCalledWith('190');
    expect(field.value).toBe('190');
  });

  it('the field can take focus from its label', () => {
    render(
      <BpmForm id="f" copy={copy} label="Resting" invalid="x" onSave={noop} />
    );
    const field = screen.getByLabelText('Resting');
    field.focus();
    expect(document.activeElement).toBe(field);
  });

  it('puts the accepted range on the number field', () => {
    const { rerender } = render(
      <BpmForm
        id="rest"
        copy={copy}
        label="Resting"
        min={30}
        max={100}
        invalid="x"
        onSave={noop}
      />
    );
    const resting = screen.getByLabelText('Resting');
    expect(resting).toHaveAttribute('type', 'number');
    expect(resting).toHaveAttribute('min', '30');
    expect(resting).toHaveAttribute('max', '100');

    rerender(
      <BpmForm
        id="max"
        copy={copy}
        label="Max"
        min={120}
        max={220}
        invalid="x"
        onSave={noop}
      />
    );
    const max = screen.getByLabelText('Max');
    expect(max).toHaveAttribute('min', '120');
    expect(max).toHaveAttribute('max', '220');
  });

  it('does not offer the median when a live row exists without a whole-number value', () => {
    render(
      <RestingHrCard
        copy={copy}
        live={{ bpm: null, basis: 'typed', hasRow: true }}
        readings={{ count: 3, median: 52 }}
        onLogReading={noop}
        onSaveMedian={noop}
        onSaveTyped={noop}
      />
    );
    expect(screen.queryByRole('button', { name: /^Use / })).toBeNull();
  });

  it('the resting and maximum cards set the accepted range on their fields', () => {
    render(
      <RestingHrCard
        copy={copy}
        live={{ bpm: null, basis: 'missing', hasRow: false }}
        readings={{ count: 0, median: null }}
        onLogReading={noop}
        onSaveMedian={noop}
        onSaveTyped={noop}
      />
    );
    const reading = screen.getByLabelText(
      "This morning's resting heart rate (bpm)"
    );
    const typed = screen.getByLabelText(
      'Or type a resting heart rate you know (bpm)'
    );
    for (const field of [reading, typed]) {
      expect(field).toHaveAttribute('type', 'number');
      expect(field).toHaveAttribute('min', '30');
      expect(field).toHaveAttribute('max', '100');
    }

    render(
      <MaxHrCard
        copy={copy}
        max={{ bpm: null, basis: 'missing' }}
        onSave={noop}
      />
    );
    const max = screen.getByLabelText('A maximum heart rate you know (bpm)');
    expect(max).toHaveAttribute('type', 'number');
    expect(max).toHaveAttribute('min', '120');
    expect(max).toHaveAttribute('max', '220');
  });
});
