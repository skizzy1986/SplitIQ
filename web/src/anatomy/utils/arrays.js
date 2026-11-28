// The typed-array reader for the manifest that indexes a decompressed anatomy
// buffer. Every array entry is { o: byte offset, n: element count, t: numpy
// dtype code, shape? }; everything else (meta, st_meta, sa_meta) is plain
// data. Movement-neutral: the squat tool's own structural contract lives in
// squat/utils. What counts as an entry lives in entries.js.
import { DTYPES, isArrayEntry } from './entries.js';

export { DTYPES, arrayEntries, isArrayEntry } from './entries.js';

/** A typed view onto `buffer` — no copy. Throws on a bad dtype or bounds. */
export function viewArray(manifest, buffer, name) {
  const e = manifest[name];
  if (!isArrayEntry(e) || !('n' in e)) {
    throw new Error(`No array "${name}" in the manifest.`);
  }
  const T = DTYPES[e.t];
  if (!T) throw new Error(`Array "${name}" has unknown dtype ${e.t}.`);
  if (e.o % T.BYTES_PER_ELEMENT !== 0) {
    throw new Error(`Array "${name}" is misaligned for ${e.t}.`);
  }
  if (e.o + e.n * T.BYTES_PER_ELEMENT > buffer.byteLength) {
    throw new Error(`Array "${name}" runs past the end of the data.`);
  }
  return new T(buffer, e.o, e.n);
}
