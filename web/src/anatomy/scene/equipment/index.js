import { buildBarbell } from './barbell.js';

// The equipment the scene can build, by the key a movement config uses for
// it in `equipment`. One builder per kind; a new implement is a new module
// registered here, not new code in the scene. Imports and functions only:
// nothing three-made at module scope (see barbell.js).
const BUILDERS = { bar: buildBarbell };

/**
 * Builds each implement of `equipment` (`{ [kind]: spec } | null`), in key
 * order, into the scene through `ctx`: `{ meta, matrixFor, movers,
 * geometries, materials, group, shadows }`, the scene's own lists and its
 * equipment group. A kind with no builder is refused; a kind given no spec
 * is skipped, as `{ bar: null }` always was.
 * @returns {{ paint(palette): void }[]} one part per implement built.
 */
export function buildEquipment(equipment, ctx) {
  const parts = [];
  for (const [kind, spec] of Object.entries(equipment ?? {})) {
    if (!Object.hasOwn(BUILDERS, kind))
      throw new Error(`Unknown equipment "${kind}".`);
    if (spec != null) parts.push(BUILDERS[kind](spec, ctx));
  }
  return parts;
}
