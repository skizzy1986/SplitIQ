import { describe, it, expect } from 'vitest';
import {
  defaultChip,
  isoOf,
  modalityOf,
  plannedToday,
  todayIso,
  upNext,
  weekDays,
} from '../trainPlan.js';

const TODAY = '2026-12-02';
let nextId = 1;
const row = (iso, type = 'Z2 Aerobic', status = 'planned', extra = {}) => ({
  id: nextId++,
  date_iso: iso,
  type,
  label: `${type} ${iso}`,
  status,
  ...extra,
});

describe('modalityOf (#869 §1, as changed 7 Dec)', () => {
  it.each([
    ['erg', 'erg'],
    ['Erg', 'erg'],
    ['row', 'erg'],
    ['Z2 Aerobic', 'erg'],
    ['Threshold', 'erg'],
    ['VO₂ Intervals', 'erg'],
    ['Sharpener', 'erg'],
    ['Upper Strength', 'strength'],
    ['Lower Strength', 'strength'],
    ['strength', 'strength'],
    ['Rest', 'rest'],
    ['Test', 'test'],
    ['Combined', 'strength'],
    ['combined', 'strength'],
    ['Cycling', 'other'],
    ['bike', 'other'],
    ['Bike', 'other'],
    ['ride', 'other'],
    ['mobility', 'rest'],
    ['Mobility', 'rest'],
    ['Kayak tempo', 'erg'],
    ['', 'erg'],
    [null, 'erg'],
    [undefined, 'erg'],
  ])('%s is %s', (type, want) => {
    expect(modalityOf(type)).toBe(want);
  });
});

describe('isoOf and todayIso', () => {
  it('prefers date_iso and falls back to the M/D/YY text', () => {
    expect(isoOf({ date_iso: '2026-12-03', date: '1/1/26' })).toBe(
      '2026-12-03'
    );
    expect(isoOf({ date_iso: null, date: '12/3/26' })).toBe('2026-12-03');
    expect(isoOf({ date: 'not a date' })).toBe('');
    expect(isoOf(null)).toBe('');
  });

  it('reads the local calendar day, in Perth even when CI runs in UTC', () => {
    expect(todayIso(new Date(2026, 11, 2, 23, 59))).toBe('2026-12-02');
    expect(todayIso(new Date(2026, 11, 3, 0, 1))).toBe('2026-12-03');
    // Pin the zone, so a UTC day can't pass on a UTC runner: 16:30Z on
    // 2 Dec is 00:30 on 3 Dec in Perth (UTC+8, no DST).
    const tz = globalThis.process.env.TZ;
    globalThis.process.env.TZ = 'Australia/Perth';
    try {
      expect(todayIso(new Date(Date.UTC(2026, 11, 2, 16, 30)))).toBe(
        '2026-12-03'
      );
      expect(todayIso(new Date(Date.UTC(2026, 11, 2, 15, 59)))).toBe(
        '2026-12-02'
      );
    } finally {
      if (tz === undefined) delete globalThis.process.env.TZ;
      else globalThis.process.env.TZ = tz;
    }
  });
});

describe('upNext', () => {
  it('lists the next n planned sessions from today, today included, in date order', () => {
    const rows = [
      row('2026-12-09'),
      row('2026-12-02', 'Upper Strength'),
      row('2026-12-01'), // yesterday: gone
      row('2026-12-04', 'Rest'),
      row('2026-12-03', 'Test'),
    ];
    expect(upNext(rows, TODAY).map((r) => [r.iso, r.type])).toEqual([
      ['2026-12-02', 'Upper Strength'],
      ['2026-12-03', 'Test'],
      ['2026-12-04', 'Rest'],
    ]);
    expect(upNext(rows, TODAY, 1)).toHaveLength(1);
    expect(upNext(rows, TODAY, 10)).toHaveLength(4);
  });

  it('keeps only planned rows', () => {
    const rows = [
      row('2026-12-02', 'erg', 'completed'),
      row('2026-12-02', 'erg', 'logged'),
      row('2026-12-03', 'erg', 'cancelled'),
      row('2026-12-03', 'erg', 'actual'),
      row('2026-12-05', 'erg', 'planned'),
    ];
    expect(upNext(rows, TODAY).map((r) => r.iso)).toEqual(['2026-12-05']);
  });

  it('reads the text date when date_iso is missing, and drops an unreadable one', () => {
    const rows = [
      { id: 1, date: '12/4/26', type: 'erg', status: 'planned' },
      { id: 2, date: 'soon', type: 'erg', status: 'planned' },
      { id: 3, date_iso: '2026-12-03', type: 'erg', status: 'planned' },
    ];
    expect(upNext(rows, TODAY).map((r) => r.id)).toEqual([3, 1]);
  });

  it('crosses a month and a year end', () => {
    const rows = [
      row('2027-01-02'),
      row('2026-12-31'),
      { id: 99, date: '1/1/27', type: 'erg', status: 'planned' },
    ];
    expect(upNext(rows, '2026-12-30').map((r) => r.iso)).toEqual([
      '2026-12-31',
      '2027-01-01',
      '2027-01-02',
    ]);
  });

  it('orders two sessions on one day by id, and copes with no rows', () => {
    const a = row('2026-12-03');
    const b = row('2026-12-03');
    expect(upNext([b, a], TODAY).map((r) => r.id)).toEqual([a.id, b.id]);
    expect(upNext(undefined, TODAY)).toEqual([]);
    expect(upNext([], TODAY)).toEqual([]);
  });
});

describe('plannedToday', () => {
  it("finds today's planned session of one sport only", () => {
    const rows = [
      row('2026-12-02', 'Upper Strength'),
      row('2026-12-02', 'Threshold'),
      row('2026-12-03', 'Sharpener'),
      row('2026-12-02', 'erg', 'completed'),
    ];
    expect(plannedToday(rows, TODAY, 'erg').type).toBe('Threshold');
    expect(plannedToday(rows, TODAY, 'strength').type).toBe('Upper Strength');
    expect(plannedToday(rows, TODAY, 'rest')).toBeNull();
    expect(plannedToday([], TODAY, 'erg')).toBeNull();
  });

  it('does not offer a bike or mobility session as the Erg start', () => {
    const rows = [row(TODAY, 'bike'), row(TODAY, 'mobility')];
    expect(plannedToday(rows, TODAY, 'erg')).toBeNull();
    expect(plannedToday(rows, TODAY, 'rest').type).toBe('mobility');
    expect(plannedToday(rows, TODAY, 'other').type).toBe('bike');
  });

  it('offers a Combined strength day on the Strength chip', () => {
    const rows = [row(TODAY, 'Combined')];
    expect(plannedToday(rows, TODAY, 'strength').type).toBe('Combined');
    expect(plannedToday(rows, TODAY, 'other')).toBeNull();
  });
});

describe('weekDays', () => {
  it('is seven days from today with a mark each', () => {
    const rows = [
      row('2026-12-02', 'erg', 'completed'),
      row('2026-12-02', 'erg', 'planned'),
      row('2026-12-03', 'Rest'),
      row('2026-12-05', 'erg', 'cancelled'),
      row('2026-12-08', 'erg', 'logged'),
      row('2026-12-09'), // day 8: outside the strip
      row('2026-12-01', 'erg', 'actual'), // yesterday: outside
    ];
    expect(weekDays(rows, TODAY)).toEqual([
      { iso: '2026-12-02', mark: 'done' },
      { iso: '2026-12-03', mark: 'planned' },
      { iso: '2026-12-04', mark: 'none' },
      { iso: '2026-12-05', mark: 'none' },
      { iso: '2026-12-06', mark: 'none' },
      { iso: '2026-12-07', mark: 'none' },
      { iso: '2026-12-08', mark: 'done' },
    ]);
  });

  it('crosses a year end and reads text dates', () => {
    const days = weekDays(
      [{ id: 1, date: '1/2/27', type: 'erg', status: 'planned' }],
      '2026-12-29'
    );
    expect(days.map((d) => d.iso)).toEqual([
      '2026-12-29',
      '2026-12-30',
      '2026-12-31',
      '2027-01-01',
      '2027-01-02',
      '2027-01-03',
      '2027-01-04',
    ]);
    expect(days[4].mark).toBe('planned');
    expect(weekDays(undefined, TODAY)).toHaveLength(7);
  });
});

describe('defaultChip', () => {
  it("is Strength only when today's first planned session is strength", () => {
    expect(defaultChip([row(TODAY, 'Lower Strength')], TODAY)).toBe('strength');
    expect(defaultChip([row(TODAY, 'Threshold')], TODAY)).toBe('erg');
    expect(defaultChip([row(TODAY, 'Rest')], TODAY)).toBe('erg');
    expect(defaultChip([row(TODAY, 'Combined')], TODAY)).toBe('strength');
    expect(defaultChip([row(TODAY, 'bike')], TODAY)).toBe('erg');
    expect(defaultChip([row(TODAY, 'mobility')], TODAY)).toBe('erg');
    expect(defaultChip([row('2026-12-03', 'Upper Strength')], TODAY)).toBe(
      'erg'
    );
    expect(
      defaultChip([row(TODAY, 'Upper Strength', 'completed')], TODAY)
    ).toBe('erg');
    expect(defaultChip([], TODAY)).toBe('erg');
    expect(defaultChip(undefined, TODAY)).toBe('erg');
  });
});
