// What counts as an array in a manifest, and the element types an array may
// have. Apart from arrays.js so the manifest check, which runs before the
// model is downloaded, does not pull the typed-array reader in with it.

export const DTYPES = {
  '<i2': Int16Array,
  '|u1': Uint8Array,
  '<u2': Uint16Array,
  '<u4': Uint32Array,
  '<f4': Float32Array,
  '|i1': Int8Array,
};

/** The Python writer's predicate (core/repack.py): an object with o and t. */
export const isArrayEntry = (e) =>
  !!e && typeof e === 'object' && 'o' in e && 't' in e;

export function arrayEntries(manifest) {
  return Object.entries(manifest).filter(([, e]) => isArrayEntry(e));
}
