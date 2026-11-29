// What a cyclic timeline (a repeating stroke, not a rep) adds to the manifest
// check. Apart from manifest.js so a rep movement does not carry it.
//
// The contract (docs/onboarding/NEW_MOVEMENT.md): meta.S is an even grid whose
// last sample repeats the first, so the last interval interpolates back to
// the start. meta.stroke.events places named events around the cycle, and
// each entry of meta.stroke.rates says at what fraction of the period the
// cycle reaches the events it times. A cycle manifest declares its mesh sets.
// That the arrays themselves close is the pipeline's to prove, not checked
// here.
import { checkManifest } from './manifest.js';
import { checkLocked } from './manifestBins.js';

const isPlainObject = (v) =>
  v !== null && typeof v === 'object' && !Array.isArray(v);

const GRID_TOLERANCE = 1e-9;

function checkRate(rate, index, previous, events) {
  if (!isPlainObject(rate) || !Number.isFinite(rate.spm) || rate.spm <= 0) {
    throw new Error(`Stroke rate ${index} has no usable spm.`);
  }
  const { spm, at } = rate;
  if (previous !== null && spm <= previous) {
    throw new Error(`Stroke rates must ascend: ${spm} follows ${previous}.`);
  }
  if (!isPlainObject(at)) {
    throw new Error(`Stroke rate ${spm} has no event times (at).`);
  }
  for (const [id, f] of Object.entries(at)) {
    if (!Object.hasOwn(events, id)) {
      throw new Error(
        `Stroke rate ${spm} times "${id}", which is not a stroke event.`
      );
    }
    if (typeof f !== 'number' || !(f > 0 && f < 1)) {
      throw new Error(
        `Stroke rate ${spm} times "${id}" at ${f}, outside (0, 1).`
      );
    }
  }
  // The knots from (0, 0) to (1, 1) must rise in time and in position, or
  // the cycle would stall or run backwards somewhere in the period.
  let time = 0;
  let position = 0;
  for (const [id, f] of Object.entries(at).sort((a, b) => a[1] - b[1])) {
    if (!(f > time && events[id] > position)) {
      throw new Error(
        `Stroke rate ${spm} does not move forward through "${id}".`
      );
    }
    time = f;
    position = events[id];
  }
  return spm;
}

/**
 * The cycle's own rules. Call after the shared rules have passed. Throws with
 * the first problem found.
 * @param {object} manifest a manifest whose meta.timeline is 'cycle'
 */
export function checkCycle(manifest) {
  const { stroke, S, muscles } = manifest.meta;
  if (!isPlainObject(stroke)) {
    throw new Error('The manifest has no stroke timeline (meta.stroke).');
  }
  const ns = S.length;
  if (ns < 3) {
    throw new Error(
      `The cycle needs at least three samples, the last repeating the first (meta.S has ${ns}).`
    );
  }
  for (let i = 0; i < ns; i++) {
    if (
      typeof S[i] !== 'number' ||
      !(Math.abs(S[i] - i / (ns - 1)) <= GRID_TOLERANCE)
    ) {
      throw new Error(`Cycle sample ${i} is ${S[i]}, not ${i}/${ns - 1}.`);
    }
  }

  const { events, rates } = stroke;
  if (!isPlainObject(events) || !Object.keys(events).length) {
    throw new Error('The stroke has no events (meta.stroke.events).');
  }
  for (const [id, u] of Object.entries(events)) {
    if (typeof u !== 'number' || !(u >= 0 && u < 1)) {
      throw new Error(
        `Stroke event "${id}" is not a cycle position in [0, 1).`
      );
    }
  }
  if (!Array.isArray(rates) || !rates.length) {
    throw new Error('The stroke lists no rates (meta.stroke.rates).');
  }
  let previous = null;
  rates.forEach((rate, index) => {
    previous = checkRate(rate, index, previous, events);
  });

  if (!Array.isArray(muscles)) {
    throw new Error('The manifest has no muscles (meta.muscles).');
  }
  muscles.forEach((muscle, i) => {
    const act = muscle?.act;
    // No act, or a null one, is no estimate: how a tendon is written.
    if (act == null) return;
    if (!Array.isArray(act) || act.length !== 1 || !Array.isArray(act[0])) {
      throw new Error(`Muscle ${i} does not have one activation series.`);
    }
    const series = act[0];
    if (series.length !== ns) {
      throw new Error(
        `Muscle ${i} has ${series.length} activation samples, the cycle has ${ns}.`
      );
    }
    if (series[ns - 1] !== series[0]) {
      throw new Error(`Muscle ${i}'s activation does not close.`);
    }
  });

  // Without meta.sets the runtime takes its default table, which is the
  // squat's four sets. checkSets (manifestSets.js) checks what is declared.
  if (manifest.meta.sets === undefined) {
    throw new Error('A cycle manifest must declare its sets (meta.sets).');
  }
}

/**
 * The one call a cycle movement's binding makes before the download: the
 * shared rules in the form the manifest takes (locked bins, or one bin), then
 * the cycle's own.
 * @param {object} manifest the parsed manifest
 * @returns {string[]} the array entries' names
 */
export function checkCycleManifest(manifest) {
  const names =
    manifest && typeof manifest === 'object' && 'bins' in manifest
      ? checkLocked(manifest, 'cycle')
      : checkManifest(manifest, 'cycle');
  checkCycle(manifest);
  return names;
}
