import { describe, it, expect } from 'vitest';
import { calcTrainingLoad, sessionLoad } from '../trainingLoad.js';
import { computeReadiness } from '../recoveryAnalytics.js';
import { SRPE_GUIDE, derivePaceZones } from '../../constants/trainingConfig.js';

// #819 S6 (spec criterion 11, H 44): capturing RPE changes what is stored,
// never how it is scored. These outputs are pinned as they were on main
// (256d28d) before S6, so a rating saved through the new scale or the
// rate-later prompt scores exactly as a rating saved before it.
describe('RPE capture moves no load maths (#819 S6)', () => {
  it('sessionLoad scores ratings, an unrated session and a 0 as before', () => {
    const base = { type: 'Strength', duration_min: 60 };
    expect(
      [1, 3, 5, 6, 10].map((srpe) => sessionLoad({ ...base, srpe }))
    ).toEqual([10, 30, 50, 60, 100]);
    expect(sessionLoad({ ...base, srpe: null })).toBe(0);
    expect(sessionLoad({ ...base, srpe: 0 })).toBe(0);
    expect(sessionLoad({ type: 'Erg', duration_min: 45, srpe: 4 })).toBe(30);
    expect(
      sessionLoad(
        { type: 'Erg', duration_min: 60, srpe: null, avg_watts: 180 },
        { cp: 200 }
      )
    ).toBe(81);
    expect(sessionLoad({ type: 'Strength', srpe: 7 })).toBeNull();
  });

  it('CTL, ATL and TSB over a fixed week are unchanged', () => {
    const series = calcTrainingLoad(
      [
        { date: '2026-11-01', tss: 60 },
        { date: '2026-11-03', tss: 30 },
        { date: '2026-11-05', tss: 100 },
      ],
      '2026-11-07'
    );
    expect(series.map(({ ctl, atl, tsb }) => [ctl, atl, tsb]))
      .toMatchInlineSnapshot(`
      [
        [
          1.4,
          8,
          -6.6,
        ],
        [
          1.4,
          6.9,
          -5.5,
        ],
        [
          2.1,
          10,
          -7.9,
        ],
        [
          2,
          8.7,
          -6.7,
        ],
        [
          4.3,
          20.8,
          -16.5,
        ],
        [
          4.2,
          18.1,
          -13.8,
        ],
        [
          4.1,
          15.6,
          -11.5,
        ],
      ]
    `);
  });

  it('readiness from a fixed reading is unchanged', () => {
    expect(
      computeReadiness(
        { rhr: 56, hrv: 44, sleep: 6.5 },
        { rhrBaseline: 52, hrvBaseline: 50, sleepTarget: 8 },
        -26
      )
    ).toMatchInlineSnapshot(`
      {
        "color": "var(--color-critical)",
        "partial": false,
        "score": 58,
        "status": "FATIGUED",
      }
    `);
  });

  it('SRPE_GUIDE and derivePaceZones(200) are unchanged', () => {
    expect(SRPE_GUIDE).toMatchInlineSnapshot(`
      [
        {
          "anchor": "Could do all day. Full conversation, nose-breathing.",
          "color": "var(--color-neutral)",
          "label": "Very easy",
          "range": "1-2",
          "zone": "Recovery",
        },
        {
          "anchor": "Full conversation = 3. Comfortable, sustainable for hours.",
          "color": "var(--color-accent)",
          "label": "Easy (UT2)",
          "range": "3-4",
          "zone": "UT2",
        },
        {
          "anchor": "Talking in sentences but aware of breathing. Working but controlled.",
          "color": "var(--color-positive)",
          "label": "Steady (UT1)",
          "range": "5-6",
          "zone": "UT1",
        },
        {
          "anchor": "Short phrases only. Genuinely taxing. Threshold/AT.",
          "color": "var(--color-caution)",
          "label": "Hard (threshold)",
          "range": "7-8",
          "zone": "AT/TR",
        },
        {
          "anchor": "Words impossible. All-out. Race/test efforts only.",
          "color": "var(--color-critical)",
          "label": "Max",
          "range": "9-10",
          "zone": "Sprint",
        },
      ]
    `);
    expect(derivePaceZones(200)).toMatchInlineSnapshot(`
      [
        {
          "color": "var(--color-zone-recovery)",
          "paceCeil": 300,
          "paceFloor": 147.08163638961494,
          "wattsHigh": 110,
          "wattsLow": 0,
          "zone": "Recovery",
        },
        {
          "color": "var(--color-accent)",
          "paceCeil": 147.08163638961494,
          "paceFloor": 135.72088082974534,
          "wattsHigh": 140,
          "wattsLow": 110,
          "zone": "UT2",
        },
        {
          "color": "var(--color-positive)",
          "paceCeil": 135.72088082974534,
          "paceFloor": 129.8123525462776,
          "wattsHigh": 160,
          "wattsLow": 140,
          "zone": "UT1",
        },
        {
          "color": "var(--color-caution)",
          "paceCeil": 129.8123525462776,
          "paceFloor": 124.81453978697513,
          "wattsHigh": 180,
          "wattsLow": 160,
          "zone": "AT",
        },
        {
          "color": "var(--color-warning)",
          "paceCeil": 124.81453978697513,
          "paceFloor": 118.56311014966876,
          "wattsHigh": 210,
          "wattsLow": 180,
          "zone": "TR",
        },
        {
          "color": "var(--color-critical)",
          "paceCeil": 118.56311014966876,
          "paceFloor": 110.41588696342492,
          "wattsHigh": 260,
          "wattsLow": 210,
          "zone": "AN",
        },
      ]
    `);
  });
});
