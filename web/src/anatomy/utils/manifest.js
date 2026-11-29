// The structural check a movement's manifest passes before its buffer is
// read, and its buffer after. A broken or mismatched download fails here,
// with a message, rather than as a garbled model.
//
// The rules are the Python writer's and reader's (pipeline core/datafile.py):
// an array entry is an object with `o` and `t`, and must also carry `n`. This
// module holds the rules every manifest shares and the one-bin form, which is
// all a one-bin movement needs before its first paint. A manifest that locks
// several bins is checked by manifestBins.js, a cyclic timeline by
// manifestCycle.js. Each movement's binding says which timeline it reads, and
// the manifest must agree.
import { DTYPES, arrayEntries } from './entries.js';

const isCount = (v) => Number.isInteger(v) && v >= 0;

const end = (e) => e.o + e.n * DTYPES[e.t].BYTES_PER_ELEMENT;

/**
 * The rules every manifest shares. Throws with the first problem found.
 * @param {object} manifest the parsed manifest
 * @param {'rep'|'cycle'} kind the timeline the movement reads
 * @returns {[string, object][]} the array entries
 */
export function checkEntries(manifest, kind) {
  if (!manifest || typeof manifest !== 'object') {
    throw new Error('The manifest is not an object.');
  }
  const meta = manifest.meta;
  if (!meta || !Array.isArray(meta.S) || !Array.isArray(meta.readout)) {
    throw new Error('The manifest has no usable meta.');
  }
  if (meta.readout.length !== meta.S.length) {
    throw new Error('The manifest readout does not match its depth samples.');
  }
  const timeline = meta.timeline ?? 'rep';
  if (timeline !== kind) {
    throw new Error(`The manifest is a ${timeline} timeline, not ${kind}.`);
  }
  const entries = arrayEntries(manifest);
  if (!entries.length) throw new Error('The manifest lists no arrays.');
  for (const [name, e] of entries) {
    if (!('n' in e)) throw new Error(`Array "${name}" has no n.`);
    if (!isCount(e.o) || !isCount(e.n)) {
      throw new Error(
        `Array "${name}" has a negative or non-integer offset or count.`
      );
    }
    if (!Object.hasOwn(DTYPES, e.t)) {
      throw new Error(`Array "${name}" has unknown dtype ${e.t}.`);
    }
    if (e.o % DTYPES[e.t].BYTES_PER_ELEMENT !== 0) {
      throw new Error(`Array "${name}" is misaligned for ${e.t}.`);
    }
  }
  return entries;
}

/**
 * The shared rules, then the one-bin form: no bins lock, and no entry that
 * names a bin. Throws with the first problem found.
 * @param {object} manifest the parsed manifest
 * @param {'rep'|'cycle'} kind the timeline the movement reads
 * @returns {string[]} the array entries' names
 */
export function checkManifest(manifest, kind) {
  const entries = checkEntries(manifest, kind);
  if ('bins' in manifest) throw new Error('The manifest locks its bins.');
  const binned = entries.find(([, e]) => 'b' in e);
  if (binned) {
    throw new Error(
      `Array "${binned[0]}" names bin "${binned[1].b}", but the manifest has no bins lock.`
    );
  }
  return entries.map(([name]) => name);
}

/**
 * Every entry fits the one decompressed buffer. After checkManifest.
 * @param {object} manifest a manifest without a bins lock
 * @param {ArrayBuffer} buffer
 */
export function checkBuffer(manifest, buffer) {
  if ('bins' in manifest) {
    throw new Error('The manifest locks its bins.');
  }
  for (const [name, e] of arrayEntries(manifest)) {
    if (end(e) > buffer.byteLength) {
      throw new Error(`Array "${name}" runs past the end of the data.`);
    }
  }
}
