// A manifest's mesh sets as one list, in build order: what the manifest
// declares in meta.sets, or the default table for one that declares none.
// The poser and the scene both read this list, so the order the sets are
// posed, built and coloured in cannot drift apart.
//
// It does not validate: a movement that declares sets has passed checkSets
// (manifestSets.js) before its data was downloaded.

// The sets of a manifest with no meta.sets: curve-skinned `cm`, the trunk's
// two-frame blend `lb`, and the rigid `st` and `sa` on the thorax, all muscle.
const defaults = (manifest) => ({
  cm: { deform: 'curve', mirror: true, nv: manifest.meta.cm_nv },
  lb: { deform: 'blend2', mirror: true, ...manifest.meta.lbs },
  st: { deform: 'rigid', mirror: true, frame: 'thorax', ...manifest.st_meta },
  sa: { deform: 'rigid', mirror: false, frame: 'thorax', ...manifest.sa_meta },
});

/**
 * @returns {{name, deform, layer, mirror, nv, frame, frames, c, s, tw,
 *   frameError}[]} `tw` is whether the set has tendon weights (a `_tw`
 *   array); `frameError` leads the message for a frame the data lacks.
 */
export function resolveSets(manifest) {
  const declared = manifest.meta.sets;
  return Object.entries(declared ?? defaults(manifest)).map(([name, set]) => ({
    name,
    deform: set.deform,
    layer: set.layer ?? 'muscles',
    mirror: set.mirror,
    nv: set.nv,
    frame: set.frame ?? null,
    frames: set.frames ?? null,
    c: set.c ?? null,
    s: set.s ?? null,
    tw: `${name}_tw` in manifest,
    frameError: declared ? `Set "${name}" frame` : 'Trunk frame',
  }));
}
