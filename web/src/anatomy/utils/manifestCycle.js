// What a cyclic timeline (a repeating stroke, not a rep) adds to the manifest
// check. Apart from manifest.js so a rep movement does not carry it.
import { checkManifest } from './manifest.js';
import { checkLocked } from './manifestBins.js';

const isPlainObject = (v) =>
  v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * The cycle's own rules. Call after the shared rules have passed. Throws with
 * the first problem found.
 * @param {object} manifest a manifest whose meta.timeline is 'cycle'
 */
export function checkCycle(manifest) {
  if (!isPlainObject(manifest.meta.stroke)) {
    throw new Error('The manifest has no stroke timeline (meta.stroke).');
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
