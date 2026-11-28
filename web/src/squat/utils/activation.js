import { ACT_BANDS } from '../constants/activationBands.js';
import { SQUAT_MOVEMENT } from '../../movements/squat/movement.js';

// act is a list of series of 0–255 bytes, one byte per stored sample: two for
// a rep (before the turn, and from it), one for a cycle.
const lerpAt = (arr, x) => {
  const i0 = Math.max(0, Math.min(arr.length - 2, Math.floor(x)));
  const u = Math.min(1, Math.max(0, x - i0));
  return arr[i0] + (arr[i0 + 1] - arr[i0]) * u;
};

const seriesOf = (m, series) => (m?.act ? m.act[series] : null);

/** One 0–1 weight per muscle at position `x` along `series`. Tendons read 0. */
export function activationAt(muscles, x, series = 0) {
  const out = new Float32Array(muscles.length);
  for (let i = 0; i < muscles.length; i++) {
    const a = seriesOf(muscles[i], series);
    if (!a || a.length < 2) continue;
    const clamped = x < 0 ? 0 : x > 1 ? 1 : x;
    out[i] = lerpAt(a, clamped * (a.length - 1)) / 255;
  }
  return out;
}

/** The single 0–1 weight for one muscle, or null where there is no estimate. */
export function activationOf(muscle, x, series = 0) {
  const a = seriesOf(muscle, series);
  if (!a || a.length < 2) return null;
  const clamped = x < 0 ? 0 : x > 1 ? 1 : x;
  return lerpAt(a, clamped * (a.length - 1)) / 255;
}

/** The band a 0–1 weight falls in; null for no estimate. */
export function bandOf(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  const v = value < 0 ? 0 : value > 1 ? 1 : value;
  return ACT_BANDS.find((b) => v < b.max) ?? ACT_BANDS[ACT_BANDS.length - 1];
}

/**
 * The hardest the muscle works anywhere in the movement, and in which series:
 * `where` is that series' entry in `names`, the movement's own words for its
 * series. Without it a coach reading a muscle at 10% depth sees "Low" and
 * concludes it does not matter, when it is the hardest worker at the bottom.
 */
export function peakBandOf(muscle, names = SQUAT_MOVEMENT.timeline.directions) {
  if (!Array.isArray(muscle?.act)) return null;
  let best = -1;
  let at = 0;
  muscle.act.forEach((series, k) => {
    for (const v of series ?? []) {
      if (v > best) {
        best = v;
        at = k;
      }
    }
  });
  if (best < 0) return null;
  const band = bandOf(best / 255);
  return { id: band.id, name: band.name, where: names[at] };
}
