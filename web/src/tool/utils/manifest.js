import { checkBuffer, checkManifest } from '../../anatomy/utils/manifest.js';

// The shell's binding of the shared manifest check (anatomy/utils/manifest.js):
// the movement's timeline kind, in one bin.

/**
 * Structural checks a broken or mismatched download would fail. Returns the
 * number of arrays checked; throws with the first problem found.
 */
export function validateManifest(manifest, buffer, kind) {
  const names = checkManifest(manifest, kind);
  if (buffer) checkBuffer(manifest, buffer);
  return names.length;
}
