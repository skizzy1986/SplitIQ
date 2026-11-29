// The several-bin form of a manifest (pipeline core/datafile.py): every entry
// names its bin in `b`, and a `bins` lock pins each bin's raw size and
// sha256. Apart from manifest.js so a one-bin movement does not carry it.
import { DTYPES, arrayEntries } from './entries.js';
import { checkEntries } from './manifest.js';

const isPlainObject = (v) =>
  v !== null && typeof v === 'object' && !Array.isArray(v);
const isCount = (v) => Number.isInteger(v) && v >= 0;
const SHA256 = /^[0-9a-f]{64}$/;

const end = (e) => e.o + e.n * DTYPES[e.t].BYTES_PER_ELEMENT;

// The ids of a well-formed lock: distinct non-empty string ids, a raw byte
// count and a sha256 for each. The sha's typeof is not redundant:
// RegExp.test stringifies its argument, so ['<64 hex>'] passes the regex.
function lockedIds(bins) {
  if (!Array.isArray(bins)) throw new Error('The bins lock is malformed.');
  const ids = new Set();
  for (const bin of bins) {
    if (
      !isPlainObject(bin) ||
      typeof bin.id !== 'string' ||
      !bin.id ||
      !isCount(bin.rawBytes) ||
      typeof bin.rawSha256 !== 'string' ||
      !SHA256.test(bin.rawSha256)
    ) {
      throw new Error('The bins lock is malformed.');
    }
    if (ids.has(bin.id)) {
      throw new Error(`The bins lock repeats bin "${bin.id}".`);
    }
    ids.add(bin.id);
  }
  return ids;
}

/**
 * The shared rules, then the locked form: a well-formed lock, and every entry
 * in a bin the lock lists. Throws with the first problem found.
 * @param {object} manifest the parsed manifest
 * @param {'rep'|'cycle'} kind the timeline the movement reads
 * @returns {string[]} the array entries' names
 */
export function checkLocked(manifest, kind) {
  const entries = checkEntries(manifest, kind);
  if (!('bins' in manifest)) {
    throw new Error('The manifest has no bins lock.');
  }
  const ids = lockedIds(manifest.bins);
  for (const [name, e] of entries) {
    if (!('b' in e)) throw new Error(`Array "${name}" has no bin.`);
    if (!ids.has(e.b)) {
      throw new Error(
        `Array "${name}" names bin "${e.b}", which the bins lock does not list.`
      );
    }
  }
  return entries.map(([name]) => name);
}

/**
 * Each locked bin's buffer is the size the lock pins, and every entry fits
 * its own bin. After checkLocked. Sizes, not sha256: the committed files'
 * hashes are pinned in Vitest, and hashing here would read every byte again
 * and need a secure context.
 * @param {object} manifest a manifest with a bins lock
 * @param {Record<string, ArrayBuffer>} buffers by bin id
 */
export function checkBuffers(manifest, buffers) {
  if (!('bins' in manifest)) {
    throw new Error(
      'The manifest has no bins lock: check it with checkBuffer.'
    );
  }
  const given = Object.keys(buffers).sort();
  const locked = manifest.bins.map((bin) => bin.id).sort();
  if (
    given.length !== locked.length ||
    given.some((id, i) => id !== locked[i])
  ) {
    throw new Error(
      `Bins given [${given.join(', ')}], the manifest locks [${locked.join(', ')}].`
    );
  }
  for (const { id, rawBytes } of manifest.bins) {
    const bytes = buffers[id].byteLength;
    if (bytes !== rawBytes) {
      throw new Error(
        `Bin "${id}" is ${bytes} bytes, the lock says ${rawBytes}.`
      );
    }
  }
  for (const [name, e] of arrayEntries(manifest)) {
    if (end(e) > buffers[e.b].byteLength) {
      throw new Error(`Array "${name}" runs past the end of bin "${e.b}".`);
    }
  }
}
