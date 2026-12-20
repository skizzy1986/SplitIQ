// Pure workout and interval model ported from the v10 prototype (js1.js,
// js3.js). Zones come from derivePaceZones / classifyZone / timeInZones —
// this file does not keep a second zone table.
import { derivePaceZones } from '../constants/trainingConfig.js';
import {
  classifyZone,
  formatPace,
  pace500ToWatts,
  wattsToPace500,
} from '../utils/pace.js';
import { timeInZones } from '../utils/sessionAnalysis.js';

export const BAND_W = 5;
// v10 keeps a 2 W latch past the ±5 W band so the badge does not flicker on
// the edge. The under/over figure is the gap from the band edge, not the target.
export const BAND_LATCH_W = 2;
export const MAX_INTERVALS = 50;
export const MIN_SPLIT_S = 20;
export const MAX_SPLIT_S = 5400; // 1:30:00
export const MAX_WORK_TIME_S = 3599; // 59:59
export const MIN_DIST_M = 100;
export const MAX_REST_S = 595; // 9:55
export const PLACEHOLDER_CP_W = 200;
export const DEFAULT_REST_S = 120;
export const RATE_MIN = 16;
export const RATE_MAX = 44;
export const SEGMENT_ROLES = ['warmup', 'work', 'cooldown'];
export const WARMUP_DURATIONS_S = [0, 300, 600];
export const COOLDOWN_DURATIONS_S = [0, 300, 600];
export const DEFAULT_WARMUP_REST_S = 60;
export const DEFAULT_WARMUP_RATE = 18;

export function segmentRole(segment) {
  if (segment?.role === 'warmup' || segment?.role === 'cooldown') {
    return segment.role;
  }
  return 'work';
}

export function isWorkSegment(segment) {
  return segmentRole(segment) === 'work';
}

export const INTERVAL_STEPS = {
  workM: 250,
  workS: 30,
  rest: 15,
  watts: 5,
  rate: 1,
};

export const TERMS = {
  rowing: {
    spm: 'spm',
    spmCol: 'SPM',
    rate: 'Rate',
    split: 'Split',
    splitPace: '/500m',
    splitAvg: 'Split avg',
    drag: 'Drag factor',
    rest: 'Rest',
    easy: 'Easy row',
    interval: 'Interval',
    intervals: 'Intervals',
    piece: 'Piece',
    stroke: 'Stroke',
    watts: 'Watts',
  },
  plain: {
    spm: 'strokes/min',
    spmCol: 'S/MIN',
    rate: 'Rate',
    split: 'Split',
    splitPace: 'pace /500 m',
    splitAvg: 'Split avg',
    drag: 'Resistance',
    rest: 'Rest',
    easy: 'Easy row',
    interval: 'Interval',
    intervals: 'Intervals',
    piece: 'Workout',
    stroke: 'Stroke',
    watts: 'Watts',
  },
};

export function term(key, mode = 'rowing') {
  return (TERMS[mode] || TERMS.rowing)[key] || key;
}

export { classifyZone, formatPace, pace500ToWatts, wattsToPace500 };

export function formatDuration(seconds) {
  const s = Math.max(0, Math.floor(Number(seconds) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const x = s % 60;
  if (h) {
    return `${h}:${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')}`;
  }
  return `${m}:${String(x).padStart(2, '0')}`;
}

export function formatMetres(metres) {
  return Math.round(metres).toLocaleString('en-AU');
}

export function formatDeltaW(delta) {
  if (!Number.isFinite(delta) || delta === 0) return '0';
  if (delta > 0) return `+${delta}`;
  return `\u2212${Math.abs(delta)}`;
}

export function midZoneWatts(cp, zone = 'UT2') {
  const n = Number(cp);
  if (!Number.isFinite(n) || n <= 0) return null;
  const bands = derivePaceZones(n);
  const band = bands.find((b) => b.zone === zone);
  if (!band) return null;
  return Math.round((band.wattsLow + band.wattsHigh) / 2);
}

export function resolvedCp(cp) {
  const n = Number(cp);
  if (Number.isFinite(n) && n > 0) return { cp: n, placeholder: false };
  return { cp: PLACEHOLDER_CP_W, placeholder: true };
}

export function defaultInterval(partial = {}, cp = null) {
  const { cp: wattsCp } = resolvedCp(cp);
  const watts =
    partial.watts != null
      ? partial.watts
      : (midZoneWatts(wattsCp, partial.zone || 'UT2') ??
        midZoneWatts(PLACEHOLDER_CP_W, 'UT2'));
  const role = segmentRole(partial);
  return {
    work: partial.work ?? 1000,
    unit: partial.unit || 'm',
    rest: partial.rest ?? DEFAULT_REST_S,
    watts,
    rate: partial.rate ?? 22,
    ...(role !== 'work' ? { role } : {}),
  };
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

export function intervalsOf(workout) {
  if (!workout || workout.type !== 'int') return [];
  if (workout.ints && workout.ints.length)
    return workout.ints.map((iv) => ({ ...iv }));
  const n = workout.reps || 4;
  const seed = defaultInterval(workout);
  const list = Array.from({ length: n }, () => ({ ...seed }));
  if (list.length) list[list.length - 1].rest = 0;
  return list;
}

export function withIntervals(workout, ints) {
  const next = { ...workout, type: 'int', ints: ints.map((iv) => ({ ...iv })) };
  next.reps = next.ints.length;
  return next;
}

export function currentInterval(workout, intervalNo) {
  const list = intervalsOf(workout);
  if (!list.length) return null;
  const i = Math.min(Math.max((intervalNo || 1) - 1, 0), list.length - 1);
  return list[i];
}

// Role and 1-based work-interval numbering for a segment in a list.
// Warm-up and cool-down segments are never numbered as work intervals.
export function segmentMeta(list, index) {
  const iv = list[index];
  const role = segmentRole(iv);
  const workTotal = list.filter(isWorkSegment).length;
  if (role !== 'work') {
    return { role, workNo: null, workTotal };
  }
  let workNo = 0;
  for (let i = 0; i <= index && i < list.length; i += 1) {
    if (isWorkSegment(list[i])) workNo += 1;
  }
  return { role: 'work', workNo, workTotal };
}

export function warmupDurationOf(workout) {
  const wu = intervalsOf(workout).find((iv) => segmentRole(iv) === 'warmup');
  return wu && wu.unit === 's' ? wu.work : 0;
}

export function cooldownDurationOf(workout) {
  const cd = intervalsOf(workout).find((iv) => segmentRole(iv) === 'cooldown');
  return cd && cd.unit === 's' ? cd.work : 0;
}

export function setWarmup(workout, seconds) {
  const list = intervalsOf(workout);
  const without = list.filter((iv) => segmentRole(iv) !== 'warmup');
  if (!(seconds > 0)) return withIntervals(workout, without);
  if (without.length >= MAX_INTERVALS) return withIntervals(workout, list);
  const wu = defaultInterval(
    {
      role: 'warmup',
      work: seconds,
      unit: 's',
      rest: DEFAULT_WARMUP_REST_S,
      rate: DEFAULT_WARMUP_RATE,
      zone: 'UT2',
    },
    workout?.cp
  );
  return withIntervals(workout, [wu, ...without]);
}

export function setCooldown(workout, seconds) {
  const list = intervalsOf(workout);
  const without = list.filter((iv) => segmentRole(iv) !== 'cooldown');
  if (!(seconds > 0)) return withIntervals(workout, without);
  if (without.length >= MAX_INTERVALS) return withIntervals(workout, list);
  const cd = defaultInterval(
    {
      role: 'cooldown',
      work: seconds,
      unit: 's',
      rest: 0,
      rate: DEFAULT_WARMUP_RATE,
      zone: 'UT2',
    },
    workout?.cp
  );
  return withIntervals(workout, [...without, cd]);
}

export function intervalBand(interval) {
  if (!interval || interval.watts == null) return null;
  return {
    lo: interval.watts - BAND_W,
    hi: interval.watts + BAND_W,
    target: interval.watts,
    rate: interval.rate,
  };
}

export function bandForInterval(workout, intervalNo) {
  if (!workout) return null;
  if (workout.type === 'int') {
    return intervalBand(currentInterval(workout, intervalNo));
  }
  if (!workout.zone) return null;
  const { cp } = resolvedCp(workout.cp);
  const bands = derivePaceZones(cp);
  const band = bands.find((b) => b.zone === workout.zone);
  if (!band) return null;
  return {
    lo: band.wattsLow,
    hi: band.wattsHigh,
    target: Math.round((band.wattsLow + band.wattsHigh) / 2),
    zone: workout.zone,
  };
}

export function classifyBand(watts, band) {
  if (!band) {
    return {
      dir: 'none',
      x: 0,
      arrow: '',
      word: 'No target set',
      label: 'No target set',
    };
  }
  const w = Math.round(watts);
  if (w < band.lo - BAND_LATCH_W) {
    const x = band.lo - w;
    const word = 'under';
    const label =
      band.target != null
        ? `\u25bc ${x} W under ${band.target} W`
        : `\u25bc ${x} W under band`;
    return { dir: 'under', x, arrow: '\u25bc', word, label };
  }
  if (w > band.hi + BAND_LATCH_W) {
    const x = w - band.hi;
    const word = 'over';
    const label =
      band.target != null
        ? `\u25b2 ${x} W over ${band.target} W`
        : `\u25b2 ${x} W over band`;
    return { dir: 'over', x, arrow: '\u25b2', word, label };
  }
  const label =
    band.target != null
      ? `In band \u00b7 ${band.target} W`
      : `In band \u00b7 ${band.zone} ${band.lo}\u2013${band.hi} W`;
  return { dir: 'in', x: 0, arrow: '', word: 'In band', label };
}

export function planCount(workout) {
  if (!workout) return null;
  if (workout.type === 'time' || workout.type === 'dist') {
    return Math.ceil(workout.total / workout.split);
  }
  if (workout.type === 'int') return intervalsOf(workout).length;
  return null;
}

export function planLength(workout, index) {
  if (workout.type === 'time') {
    return {
      unit: 's',
      value: Math.min(workout.split, workout.total - index * workout.split),
      text: formatDuration(
        Math.min(workout.split, workout.total - index * workout.split)
      ),
    };
  }
  if (workout.type === 'dist') {
    const value = Math.min(
      workout.split,
      workout.total - index * workout.split
    );
    return { unit: 'm', value, text: `${formatMetres(value)} m` };
  }
  if (workout.type === 'int') {
    const iv = intervalsOf(workout)[index] || defaultInterval(workout);
    if (iv.unit === 'm') {
      return { unit: 'm', value: iv.work, text: `${formatMetres(iv.work)} m` };
    }
    return { unit: 's', value: iv.work, text: formatDuration(iv.work) };
  }
  return {
    unit: 's',
    value: workout.split,
    text: formatDuration(workout.split),
  };
}

export function workoutTitle(workout, mode = 'rowing') {
  if (workout.type === 'time') {
    return `${formatDuration(workout.total)} \u00b7 ${formatDuration(workout.split)} splits`;
  }
  if (workout.type === 'dist') {
    return `${formatMetres(workout.total)} m \u00b7 ${formatMetres(workout.split)} m splits`;
  }
  if (workout.type === 'int') {
    const list = intervalsOf(workout);
    if (!list.length) return term('intervals', mode);
    const workSame = list.every(
      (x) => x.work === list[0].work && x.unit === list[0].unit
    );
    const restSame =
      list.length === 1 ||
      list.slice(0, -1).every((x) => x.rest === list[0].rest);
    if (workSame && restSame) {
      const work =
        list[0].unit === 'm'
          ? `${formatMetres(list[0].work)} m`
          : formatDuration(list[0].work);
      return `${list.length} \u00d7 ${work} \u00b7 ${formatDuration(list[0].rest)} rest`;
    }
    return `${list.length} variable ${term('intervals', mode).toLowerCase()}`;
  }
  return `Just Row \u00b7 ${formatDuration(workout.split)} splits`;
}

export function validateWorkout(workout) {
  const errors = [];
  if (workout.type === 'time') {
    if (workout.split < MIN_SPLIT_S) {
      errors.push('Splits must be at least 0:20 on the PM5.');
    }
    if (workout.split > MAX_SPLIT_S) {
      errors.push('Splits max out at 1:30:00 on the PM5.');
    }
    if (workout.split > workout.total) {
      errors.push('A split can\u2019t be longer than the piece.');
    }
    const n = planCount(workout);
    if (n > MAX_INTERVALS) {
      const minSplit = Math.ceil(workout.total / MAX_INTERVALS / 5) * 5;
      errors.push(
        `That\u2019s ${n} splits. The PM5 takes ${MAX_INTERVALS} at most, so make splits at least ${formatDuration(minSplit)}.`
      );
    }
  }
  if (workout.type === 'dist') {
    if (workout.split < MIN_DIST_M) {
      errors.push('Splits must be at least 100 m.');
    }
    if (workout.split > workout.total) {
      errors.push('A split can\u2019t be longer than the piece.');
    }
    const n = planCount(workout);
    if (n > MAX_INTERVALS) {
      errors.push(
        `That\u2019s ${n} splits; the PM5 takes ${MAX_INTERVALS} at most.`
      );
    }
  }
  if (workout.type === 'int') {
    const list = intervalsOf(workout);
    if (list.length > MAX_INTERVALS) {
      errors.push(
        `That\u2019s ${list.length} intervals. The PM5 takes ${MAX_INTERVALS} at most.`
      );
    }
    if (!list.length) errors.push('Add at least one interval.');
    list.forEach((iv, i) => {
      const n = i + 1;
      if (
        iv.unit === 's' &&
        (iv.work < MIN_SPLIT_S || iv.work > MAX_WORK_TIME_S)
      ) {
        errors.push(`Interval ${n}: timed work must be 0:20 to 59:59.`);
      }
      if (iv.unit === 'm' && iv.work < MIN_DIST_M) {
        errors.push(`Interval ${n}: distance work starts at 100 m.`);
      }
      if (iv.rest > MAX_REST_S) {
        errors.push(`Interval ${n}: rest maxes out at 9:55 on the PM5.`);
      }
    });
  }
  return errors;
}

export function addInterval(workout, interval) {
  const list = intervalsOf(workout);
  if (list.length >= MAX_INTERVALS) return withIntervals(workout, list);
  const next = list.map((iv) => ({ ...iv }));
  const cdIndex = next.findIndex((iv) => segmentRole(iv) === 'cooldown');
  const insertAt = cdIndex === -1 ? next.length : cdIndex;
  let lastWorkIdx = -1;
  for (let i = insertAt - 1; i >= 0; i -= 1) {
    if (isWorkSegment(next[i])) {
      lastWorkIdx = i;
      break;
    }
  }
  const lastWork = lastWorkIdx >= 0 ? next[lastWorkIdx] : null;
  if (lastWork && lastWork.rest === 0) {
    next[lastWorkIdx].rest = DEFAULT_REST_S;
  }
  const added = {
    ...(interval || (lastWork ? { ...lastWork } : defaultInterval(workout))),
  };
  if (segmentRole(added) !== 'work') delete added.role;
  added.rest = 0;
  next.splice(insertAt, 0, added);
  return withIntervals(workout, next);
}

export function removeInterval(workout, index) {
  const list = intervalsOf(workout);
  if (list.length <= 1 || index < 0 || index >= list.length) {
    return withIntervals(workout, list);
  }
  if (isWorkSegment(list[index]) && list.filter(isWorkSegment).length <= 1) {
    return withIntervals(workout, list);
  }
  return withIntervals(
    workout,
    list.filter((_, i) => i !== index)
  );
}

export function moveInterval(workout, index, delta) {
  const list = intervalsOf(workout);
  const j = index + delta;
  if (j < 0 || j >= list.length) return withIntervals(workout, list);
  // Warm-up stays first, cool-down stays last; work intervals reorder only
  // among work intervals.
  if (!isWorkSegment(list[index]) || !isWorkSegment(list[j])) {
    return withIntervals(workout, list);
  }
  const next = list.map((iv) => ({ ...iv }));
  const tmp = next[index];
  next[index] = next[j];
  next[j] = tmp;
  return withIntervals(workout, next);
}

export function updateInterval(workout, index, patch) {
  const list = intervalsOf(workout);
  if (index < 0 || index >= list.length) return withIntervals(workout, list);
  const next = list.map((iv, i) =>
    i === index ? { ...iv, ...patch } : { ...iv }
  );
  return withIntervals(workout, next);
}

export function setIntervalUnit(workout, index, unit) {
  if (unit !== 'm' && unit !== 's')
    return withIntervals(workout, intervalsOf(workout));
  const list = intervalsOf(workout);
  const iv = list[index];
  if (!iv || iv.unit === unit) return withIntervals(workout, list);
  return updateInterval(workout, index, {
    unit,
    work: unit === 'm' ? 1000 : 480,
  });
}

function clamp(n, min, max) {
  return Math.max(min, Math.min(max, n));
}

export function stepIntervalField(workout, index, field, delta) {
  const list = intervalsOf(workout);
  const iv = list[index];
  if (!iv) return withIntervals(workout, list);
  const min = {
    work: iv.unit === 'm' ? MIN_DIST_M : MIN_SPLIT_S,
    rest: 0,
    watts: 50,
    rate: RATE_MIN,
  }[field];
  const max = {
    work: iv.unit === 'm' ? 99999 : MAX_WORK_TIME_S,
    rest: MAX_REST_S,
    watts: 800,
    rate: RATE_MAX,
  }[field];
  if (min == null) return withIntervals(workout, list);
  return updateInterval(workout, index, {
    [field]: clamp(iv[field] + delta, min, max),
  });
}

export function createWorkout(partial = {}, cp = null) {
  const base = {
    type: 'time',
    total: 1800,
    split: 180,
    reps: 4,
    work: 1000,
    unit: 'm',
    rest: DEFAULT_REST_S,
    zone: 'UT2',
    name: '',
    cp,
  };
  const workout = { ...base, ...clone(partial) };
  if (workout.cp == null) workout.cp = cp;
  if (workout.type === 'int') {
    const ints =
      workout.ints && workout.ints.length
        ? workout.ints.map((iv) => defaultInterval(iv, workout.cp))
        : intervalsOf(workout);
    return withIntervals(workout, ints);
  }
  return workout;
}

export function currentSplitFrom({
  splitTime = 0,
  metres = 0,
  n,
  splits = [],
  pace,
  watts,
  spm,
  hr,
  role,
}) {
  const t = splitTime;
  const d = metres;
  const p = d > 1 ? (t / d) * 500 : pace;
  return {
    n: n ?? splits.length + 1,
    time: t,
    m: d,
    pace: p,
    w: d > 1 ? pace500ToWatts(p) : watts,
    spm,
    hr,
    ...(role ? { role } : {}),
  };
}

export function totalsFrom(splits, current, phase) {
  const done = (splits || []).filter(isWorkSegment);
  const all =
    phase === 'work' && current && current.time > 0 && isWorkSegment(current)
      ? done.concat([current])
      : done;
  const time = all.reduce((a, x) => a + x.time, 0);
  const m = all.reduce((a, x) => a + x.m, 0);
  const pace = m > 0 ? (time / m) * 500 : 0;
  // Average HR over the splits that carry a reading only: the PM5 path leaves
  // hr null (#651), and null * time is 0, which printed a measured-looking 0.
  const withHr = all.filter((x) => Number.isFinite(x.hr));
  const hrTime = withHr.reduce((a, x) => a + x.time, 0);
  return {
    time,
    m,
    pace,
    w: pace ? pace500ToWatts(pace) : 0,
    spm: time ? all.reduce((a, x) => a + x.spm * x.time, 0) / time : 0,
    hr: hrTime ? withHr.reduce((a, x) => a + x.hr * x.time, 0) / hrTime : null,
    rest: done.reduce((a, x) => a + (x.rest || 0), 0),
    n: 'All',
  };
}

export const SPLIT_COLUMNS = {
  watts: ['#', 'Time', 'Metres', 'W', '/500m', 'SPM', 'HR', '\u0394W'],
  pace: ['#', 'Time', 'Metres', '/500m', 'W', 'SPM', 'HR', '\u0394W'],
};

export function splitColumnLabels(units = 'watts', mode = 'rowing') {
  const headers = {
    Time: 'TIME',
    Metres: 'METRES',
    '\u0394W': '\u0394W',
    SPM: term('spmCol', mode),
  };
  return (SPLIT_COLUMNS[units] || SPLIT_COLUMNS.watts).map((col) => ({
    id: col,
    label: headers[col] || col,
  }));
}

// The PM5 path leaves heart rate unread (#651), so a missing figure shows a
// dash rather than a 0 that reads as measured.
function roundOrDash(value) {
  return value == null || !Number.isFinite(value)
    ? '\u2014'
    : Math.round(value);
}

export function splitRowCells(row, kind, prev) {
  const cells = {
    '#': row.n,
    Time: formatDuration(row.time),
    Metres: formatMetres(row.m),
    '/500m': formatPace(
      row.pace == null || !Number.isFinite(row.pace) || row.pace > 600
        ? null
        : row.pace
    ),
    W: roundOrDash(row.w),
    SPM: roundOrDash(row.spm),
    HR: roundOrDash(row.hr),
    '\u0394W':
      prev && Number.isFinite(row.w) && Number.isFinite(prev.w)
        ? formatDeltaW(Math.round(row.w - prev.w))
        : '\u2014',
  };
  if (kind === 'sum') {
    cells['#'] = 'All';
    cells['\u0394W'] = '';
  }
  return cells;
}

export function shapeSplitTable({
  workout,
  splits = [],
  current,
  phase,
  units = 'watts',
  summary = false,
  skip = 0,
  terms = 'rowing',
  labels = {},
} = {}) {
  const wuLabel = labels.wu || 'WU';
  const cdLabel = labels.cd || 'CD';
  const planList = workout?.type === 'int' ? intervalsOf(workout) : [];
  const planned = planCount(workout);
  const showRest = workout && workout.type === 'int' && summary;
  const columns = (SPLIT_COLUMNS[units] || SPLIT_COLUMNS.watts).filter(
    (col) => !showRest || col !== '\u0394W'
  );
  const headers = splitColumnLabels(units, terms).filter((h) =>
    columns.includes(h.id)
  );
  if (showRest) headers.push({ id: 'REST', label: 'REST' });

  const rows = [];
  const totals = totalsFrom(splits, current, phase);
  if (totals.time > 0) {
    const cells = splitRowCells(totals, 'sum');
    rows.push({
      kind: 'sum',
      cells,
      rest: showRest ? formatDuration(totals.rest) : null,
    });
  }
  const pending = [];
  let lastWorkSplit = null;
  let workNo = 0;
  splits.forEach((s) => {
    const role = segmentRole(s);
    const isWork = role === 'work';
    if (isWork) workNo += 1;
    pending.push({
      kind: 'split',
      row: s,
      role,
      workNo: isWork ? workNo : null,
      prev: isWork ? lastWorkSplit : null,
    });
    if (isWork) lastWorkSplit = s;
  });
  if (phase === 'work' && !summary && current) {
    const role = segmentRole(current);
    const isWork = role === 'work';
    if (isWork) workNo += 1;
    pending.push({
      kind: 'now',
      row: current,
      role,
      workNo: isWork ? workNo : null,
      prev: isWork ? lastWorkSplit : null,
    });
  }
  if (!summary && planned) {
    for (let i = pending.length; i < planned; i += 1) {
      pending.push({ kind: 'plan', plan: i });
    }
  }

  pending.forEach((item, i) => {
    if (item.kind === 'split' && i < skip) return;
    if (item.kind === 'plan') {
      const iv = planList[item.plan] || null;
      const role = segmentRole(iv);
      const badge =
        role === 'warmup'
          ? wuLabel
          : role === 'cooldown'
            ? cdLabel
            : planList.length
              ? segmentMeta(planList, item.plan).workNo
              : item.plan + 1;
      const cells = {
        '#': badge,
        Time: '\u00b7',
        Metres: '\u00b7',
        '/500m': '\u00b7',
        W: '\u00b7',
        SPM: '\u00b7',
        HR: '\u00b7',
        '\u0394W': '\u00b7',
      };
      const len = planLength(workout, item.plan);
      if (workout.type === 'dist' || (iv && iv.unit === 'm')) {
        cells.Metres = String(len.text).replace(' m', '');
      } else {
        cells.Time = len.text;
      }
      rows.push({
        kind: 'plan',
        role,
        cells,
        rest: null,
        intervalIndex: item.plan,
      });
      return;
    }
    const cells = splitRowCells(item.row, '', item.prev);
    if (item.role === 'warmup') cells['#'] = wuLabel;
    else if (item.role === 'cooldown') cells['#'] = cdLabel;
    else if (item.workNo != null) cells['#'] = item.workNo;
    if (item.kind === 'now') cells['#'] = `\u25b8${cells['#']}`;
    rows.push({
      kind: item.kind,
      role: item.role,
      cells,
      rest:
        showRest && item.row.rest != null
          ? formatDuration(item.row.rest)
          : null,
      band:
        item.row.w != null && workout
          ? classifyBand(
              item.row.w,
              bandForInterval(
                workout,
                item.kind === 'now'
                  ? (current && current.n) || splits.length + 1
                  : item.row.n
              )
            )
          : null,
    });
  });

  return { columns, headers, rows, showRest };
}

// Adapter so timeInZones can be called from simple [{ watts, dt }] samples.
export function samplesToSeries(samples) {
  const n = samples.length + 1;
  return {
    n,
    live: samples.map(() => true).concat([false]),
    dt: samples.map((s) => s.dt).concat([0]),
    channels: { watts: samples.map((s) => s.watts).concat([null]) },
  };
}

export function zoneTimeFromSamples(samples, cp) {
  if (!Number.isFinite(cp) || cp <= 0) return null;
  return timeInZones(samplesToSeries(samples), derivePaceZones(cp));
}

export const RAMP_BAND_W = 10;
export const EFFORT_CP_MIN = 50;
export const EFFORT_CP_MAX = 100;
export const EFFORT_CP_DEFAULT = 63;

export function effortWattsForCp(cp, effortPct = EFFORT_CP_DEFAULT) {
  const { cp: effCp } = resolvedCp(cp);
  const raw = Number(effortPct);
  const pct = clamp(
    Number.isFinite(raw) ? Math.round(raw) : EFFORT_CP_DEFAULT,
    EFFORT_CP_MIN,
    EFFORT_CP_MAX
  );
  return Math.round(effCp * (pct / 100));
}

// Progressive linear watt guide ramp for warm-up (70% -> 95% of main target)
// and cool-down (85% -> 55% of main target) with a forgiving ±10 W guide band
// (#1000 Gate 2 decision 4). Returns null for main work segments.
export function rampBandForSegment(
  segment,
  progressFraction,
  mainTargetWatts,
  cp = null
) {
  const role = segmentRole(segment);
  if (role !== 'warmup' && role !== 'cooldown') return null;
  const { cp: effCp } = resolvedCp(cp);
  const mainW =
    Number.isFinite(mainTargetWatts) && mainTargetWatts > 0
      ? mainTargetWatts
      : (segment?.watts ?? effortWattsForCp(effCp));
  const p = clamp(
    Number.isFinite(progressFraction) ? progressFraction : 0,
    0,
    1
  );
  if (role === 'warmup') {
    const startW = Math.max(Math.round(effCp * 0.4), Math.round(mainW * 0.7));
    const endW = Math.round(mainW * 0.95);
    const target = Math.round(startW + (endW - startW) * p);
    return {
      lo: target - RAMP_BAND_W,
      hi: target + RAMP_BAND_W,
      target,
      startW,
      endW,
      isRamp: true,
      phase: 'warmup',
      rate: segment?.rate ?? DEFAULT_WARMUP_RATE,
    };
  }
  const startW = Math.round(mainW * 0.85);
  const endW = Math.max(Math.round(effCp * 0.35), Math.round(mainW * 0.55));
  const target = Math.round(startW + (endW - startW) * p);
  return {
    lo: target - RAMP_BAND_W,
    hi: target + RAMP_BAND_W,
    target,
    startW,
    endW,
    isRamp: true,
    phase: 'cooldown',
    rate: segment?.rate ?? DEFAULT_WARMUP_RATE,
  };
}
