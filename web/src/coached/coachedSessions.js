import { derivePaceZones } from '../constants/trainingConfig.js';

const PLACEHOLDER_CP = 200;

// Data-only coached session definitions and beat manifests (#983).
// No fixed watt numbers: targets always derive from CP via midZoneWatts.
// Numeric planner rates: 19, 25, 29 spm (Gate 2 clarification 3).
const c = (stem) => ({ pack: 'coached', stem });
const rep = (n, work, rest, zone, rate) =>
  Array.from({ length: n }, (_, i) => ({
    work,
    unit: 's',
    rest: i + 1 < n ? rest : 0,
    zone,
    rate,
  }));
const mkBeats = (id, rows) =>
  rows.map(([k, anchor, stems, ni, dur]) => ({
    id: `${id}_${k}`,
    anchor,
    clips: stems.map(c),
    ...(ni ? { namesInterval: true } : {}),
    ...(dur ? { durationS: dur } : {}),
  }));
const rb = (k, iv, a, lead, stem) => [
  k,
  { interval: iv, phase: 'rest', ...a },
  [lead, stem],
  1,
  6,
];

const DEFS = [
  [
    'steady',
    'Steady 3 × 12',
    '3 × 12:00 · 1:00 rest',
    '38 min',
    'UT2',
    '18–20 spm',
    rep(3, 720, 60, 'UT2', 19),
    [
      ['intro', { event: 'ready' }, ['cs_steady_intro-1']],
      [
        'i1_mid',
        { interval: 1, phase: 'work', atS: 180 },
        ['cs_steady_i1_mid-1'],
      ],
      rb('r1', 1, { afterRestCueS: 2 }, 'iv_n-2', 'cs_steady_rest-1'),
      rb('r2', 2, { afterRestCueS: 2 }, 'iv_last-1', 'cs_steady_last_rest-1'),
      [
        'i3_mid',
        { interval: 3, phase: 'work', atS: 180 },
        ['cs_steady_i3_mid-1'],
        1,
      ],
    ],
  ],
  [
    'threshold',
    'Threshold 4 × 8',
    '4 × 8:00 · 2:00 rest',
    '38 min',
    'TR',
    '24–26 spm',
    rep(4, 480, 120, 'TR', 25),
    [
      ['intro', { event: 'ready' }, ['cs_threshold_intro-1']],
      [
        'i1_mid',
        { interval: 1, phase: 'work', atS: 120 },
        ['cs_threshold_i1_mid-1'],
      ],
      rb('r1', 1, { atS: 45 }, 'iv_n-2', 'cs_threshold_rest-1'),
      rb('r2', 2, { atS: 45 }, 'iv_n-3', 'cs_threshold_rest-1'),
      rb('r3', 3, { atS: 45 }, 'iv_last-1', 'cs_threshold_last_rest-1'),
      [
        'i4_late',
        { interval: 4, phase: 'work', atS: 360 },
        ['cs_threshold_i4_late-1'],
        1,
      ],
    ],
  ],
  [
    'hard',
    'Hard 6 × 3',
    '6 × 3:00 · 3:00 rest',
    '33 min',
    'AN',
    '28–30 spm',
    rep(6, 180, 180, 'AN', 29),
    [
      ['intro', { event: 'ready' }, ['cs_hard_intro-1']],
      rb('r1', 1, { atS: 60 }, 'iv_n-2', 'cs_hard_rest-1'),
      rb('r2', 2, { atS: 60 }, 'iv_n-3', 'cs_hard_rest-1'),
      rb('r3', 3, { atS: 60 }, 'iv_n-4', 'cs_hard_late_rest-1'),
      rb('r4', 4, { atS: 60 }, 'iv_n-5', 'cs_hard_late_rest-1'),
      rb('r5', 5, { atS: 60 }, 'iv_last-1', 'cs_hard_last_rest-1'),
    ],
  ],
  [
    'stepdown',
    'Step-down 1000/750/500/250',
    '1,000 / 750 / 500 / 250 m · 2:00 rest',
    '~16 min',
    'UT1–AN',
    '22–28 spm',
    [
      { work: 1000, unit: 'm', rest: 120, zone: 'UT1', rate: 22 },
      { work: 750, unit: 'm', rest: 120, zone: 'AT', rate: 24 },
      { work: 500, unit: 'm', rest: 120, zone: 'TR', rate: 26 },
      { work: 250, unit: 'm', rest: 0, zone: 'AN', rate: 28 },
    ],
    [
      ['intro', { event: 'ready' }, ['cs_stepdown_intro-1']],
      [
        '1000_mid',
        { interval: 1, phase: 'work', atM: 500 },
        ['cs_stepdown_1000_mid-1'],
      ],
      rb('r1', 1, { atS: 45 }, 'iv_n-2', 'cs_stepdown_r1-1'),
      [
        '750_mid',
        { interval: 2, phase: 'work', atM: 375 },
        ['cs_stepdown_750_mid-1'],
      ],
      rb('r2', 2, { atS: 45 }, 'iv_n-3', 'cs_stepdown_r2-1'),
      rb('r3', 3, { atS: 45 }, 'iv_last-1', 'cs_stepdown_r3-1'),
    ],
  ],
];

export const COACHED_SESSIONS = DEFS.map(
  ([
    id,
    name,
    structure,
    durationLabel,
    zoneLabel,
    rateRangeLabel,
    intervals,
    rows,
  ]) => ({
    id,
    name,
    structure,
    durationLabel,
    zoneLabel,
    rateRangeLabel,
    intervals,
    manifest: {
      id,
      kind: 'coached',
      intervalCount: intervals.length,
      beats: mkBeats(id, rows),
    },
  })
);

export const coachedSessionById = (id) =>
  COACHED_SESSIONS.find((s) => s.id === id) ?? null;

export const coachedVoiceFolder = (v) => (v === 'encouraging' ? 'enc' : 'dry');

export function buildCoachedWorkout(sessionId, cp = null) {
  const s = coachedSessionById(sessionId);
  if (!s) return null;
  const n = Number(cp);
  const bands = derivePaceZones(
    Number.isFinite(n) && n > 0 ? n : PLACEHOLDER_CP
  );
  return {
    type: 'int',
    ints: s.intervals.map((iv) => {
      const b = bands.find((x) => x.zone === iv.zone);
      return {
        work: iv.work,
        unit: iv.unit,
        rest: iv.rest,
        watts: b ? Math.round((b.wattsLow + b.wattsHigh) / 2) : null,
        rate: iv.rate,
      };
    }),
  };
}

export const planSignatureOf = (w) =>
  w?.type === 'int' && Array.isArray(w.ints)
    ? JSON.stringify(
        w.ints.map((iv) => [iv.work, iv.unit, iv.rest ?? 0, iv.role ?? 'work'])
      )
    : null;

export const isMaterialPlanChange = (sig, w) =>
  Boolean(sig) && planSignatureOf(w) !== sig;
