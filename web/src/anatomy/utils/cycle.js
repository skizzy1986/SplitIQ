// A repeating movement as a timeline: one frame every `dt` seconds round a
// cycle that never ends, each with a cycle position `u` ∈ [0, 1) and an
// integer phase code `ph`. The counterpart of rep.js, and as movement-neutral:
// it knows event ids and phase codes, not their names.
//
// The data says where each event sits round the cycle (stroke.events) and, per
// rate, at what fraction of the period the cycle reaches the events that rate
// times (stroke.rates[].at). Time maps to position by straight lines through
// those knots, from (0, 0) to (1, 1), so a rate's drive share is simply where
// its finish is timed. The period is 60 / spm; nothing else about a rate is
// stored. It owns the timeline only: no reducer, hook, rate control or URL.

const FRAME_SECONDS = 0.02;
// Float noise must not push a value that sits on a boundary to the wrong side.
const EPSILON = 1e-9;

const isPlainObject = (v) =>
  v !== null && typeof v === 'object' && !Array.isArray(v);
const mod1 = (x) => x - Math.floor(x);

// The (time fraction, cycle position) knots for a listed rate, or null when
// the rate is not listed or the knots do not rise in both columns.
function knotsFor(stroke, spm) {
  if (!isPlainObject(stroke) || !isPlainObject(stroke.events)) return null;
  if (!Array.isArray(stroke.rates)) return null;
  const rate = stroke.rates.find((r) => r?.spm === spm);
  if (!rate || !isPlainObject(rate.at)) return null;
  const knots = [[0, 0]];
  for (const [id, f] of Object.entries(rate.at)) {
    knots.push([f, stroke.events[id]]);
  }
  knots.sort((a, b) => a[0] - b[0]);
  knots.push([1, 1]);
  for (let i = 1; i < knots.length; i++) {
    if (!(knots[i][0] > knots[i - 1][0]) || !(knots[i][1] > knots[i - 1][1])) {
      return null;
    }
  }
  return knots;
}

// Straight-line interpolation through the knots, from column `from` to
// column `to`: 0 → 1 maps time to position, 1 → 0 position back to time.
function interpolate(knots, x, from, to) {
  let i = 1;
  while (i < knots.length - 1 && x >= knots[i][from]) i++;
  const a = knots[i - 1];
  const b = knots[i];
  return a[to] + ((b[to] - a[to]) * (x - a[from])) / (b[from] - a[from]);
}

/**
 * Null unless the stroke can be played at `spm` with these phases: the rate is
 * listed and moves forward through its timed events; every phase's `from` and
 * `to` are stroke events; each phase ends where the next begins, the last
 * closing on the first, and together they go round the cycle exactly once;
 * and every phase is long enough to own the frame at its start.
 *
 * The frames fill the period exactly: `frames` is the period at 0.02 s a
 * frame, rounded, and `dt` is the period over that. `starts[code]` is the
 * first frame at or after the phase's start time. `knots` is frameNear's.
 */
export function cycleInfo(stroke, phases, spm) {
  if (!Array.isArray(phases) || !phases.length) return null;
  if (!Number.isFinite(spm) || spm <= 0) return null;
  const knots = knotsFor(stroke, spm);
  if (!knots) return null;
  const count = phases.length;
  const from = [];
  let covered = 0;
  for (let c = 0; c < count; c++) {
    const a = stroke.events[phases[c]?.from];
    const b = stroke.events[phases[c]?.to];
    if (typeof a !== 'number' || typeof b !== 'number') return null;
    if (phases[c].to !== phases[(c + 1) % count]?.from) return null;
    from.push(a);
    // One phase alone starts and ends on the same event: the whole cycle.
    covered += count === 1 ? 1 : mod1(b - a);
  }
  if (!(Math.abs(covered - 1) <= EPSILON)) return null;

  const period = 60 / spm;
  const frames = Math.max(2, Math.round(period / FRAME_SECONDS));
  const u = new Array(frames);
  const ph = new Array(frames);
  for (let k = 0; k < frames; k++) {
    u[k] = interpolate(knots, k / frames, 0, 1);
    // The phase whose start the cycle passed most recently.
    let best = 2;
    for (let c = 0; c < count; c++) {
      const since = mod1(u[k] - from[c] + EPSILON);
      if (since < best) {
        best = since;
        ph[k] = c;
      }
    }
  }
  const starts = [];
  for (let c = 0; c < count; c++) {
    const at = interpolate(knots, from[c], 1, 0) * frames;
    // A start in the last frame's interval wraps to frame 0, which another
    // phase owns. Adding `frames` first also keeps a start at 0 from being −0.
    const k = (Math.ceil(at - EPSILON) + frames) % frames;
    if (ph[k] !== c) return null;
    starts.push(k);
  }
  return {
    spm,
    period,
    dt: period / frames,
    frames,
    last: frames - 1,
    u,
    ph,
    starts,
    knots,
  };
}

/** Any frame count, in either direction, onto the cycle's own frames. */
export const wrapFrame = (info, n) =>
  Number.isFinite(n)
    ? ((Math.round(n) % info.frames) + info.frames) % info.frames
    : 0;

// The epsilon keeps a time written as toFixed(2) landing on its own frame
// when float noise puts it a hair under the half-way point, as in rep.js.
export const frameAt = (info, t) => wrapFrame(info, t / info.dt + EPSILON);

export const timeAt = (info, frame) => frame * info.dt;

/** The frame nearest in time to cycle position `u`: what a rate change keeps. */
export const frameNear = (info, u) =>
  wrapFrame(info, interpolate(info.knots, mod1(u), 1, 0) * info.frames);
