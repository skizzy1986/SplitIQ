// The typed-array reader for the manifest that indexes decompressed anatomy
// data. Every array entry is { o: byte offset, n: element count, t: numpy
// dtype code, shape?, b? }; everything else (meta, st_meta, sa_meta) is plain
// data. Movement-neutral: the squat tool's own structural contract lives in
// squat/utils. What counts as an entry lives in entries.js.
import { DTYPES, isArrayEntry } from './entries.js';

export { DTYPES, arrayEntries, isArrayEntry } from './entries.js';

/**
 * A typed view onto the data — no copy. Throws on a bad entry or bounds.
 *
 * The manifest decides what `data` is, never the value's own type: without a
 * `bins` key it is the one decompressed ArrayBuffer; with one it is the
 * buffers by bin id, and `o` is the offset within the entry's own bin.
 */
export function viewArray(manifest, data, name) {
  const e = manifest[name];
  if (!isArrayEntry(e)) throw new Error(`No array "${name}" in the manifest.`);
  if (!('n' in e)) throw new Error(`Array "${name}" has no n.`);
  // Own keys only: `DTYPES.constructor` is a function, not a dtype.
  if (!Object.hasOwn(DTYPES, e.t)) {
    throw new Error(`Array "${name}" has unknown dtype ${e.t}.`);
  }
  const T = DTYPES[e.t];
  if (e.o % T.BYTES_PER_ELEMENT !== 0) {
    throw new Error(`Array "${name}" is misaligned for ${e.t}.`);
  }
  let buffer = data;
  let where = 'the data';
  if ('bins' in manifest) {
    if (!('b' in e)) throw new Error(`Array "${name}" has no bin.`);
    buffer = data[e.b];
    if (!buffer) {
      throw new Error(`Bin "${e.b}" was not given for array "${name}".`);
    }
    where = `bin "${e.b}"`;
  }
  if (e.o + e.n * T.BYTES_PER_ELEMENT > buffer.byteLength) {
    throw new Error(`Array "${name}" runs past the end of ${where}.`);
  }
  return new T(buffer, e.o, e.n);
}
