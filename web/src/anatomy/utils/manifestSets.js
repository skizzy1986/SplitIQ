// The check on a manifest's declared mesh sets (meta.sets), run by a movement
// that declares them before its data is downloaded. sets.js then reads the
// declaration without checking it again. A manifest with no meta.sets takes
// the runtime's default table and has nothing to check here.
//
// A set is posed one way and never by one kind and then another: rigid on one
// frame, blend2 between two neighbours of a frame chain, curve along the
// muscle-path curves, or dqs by dual-quaternion blending of up to four frames.
import { isArrayEntry } from './entries.js';

const isPlainObject = (v) =>
  v !== null && typeof v === 'object' && !Array.isArray(v);

// A number-like key would be reordered by JSON object order, and the name
// prefixes the set's arrays.
const NAME = /^[a-z][a-z0-9]*$/;
const DEFORMS = ['rigid', 'blend2', 'curve', 'dqs'];
const LAYERS = ['muscles', 'skin', 'clothes'];
const MAX_INFLUENCE_FRAMES = 256;

// [array suffix, dtype, elements per vertex], by deform kind.
const ARRAYS = {
  rigid: [['pos', '<i2', 3]],
  blend2: [
    ['pos', '<i2', 3],
    ['i0', '|u1', 1],
    ['w', '|u1', 1],
  ],
  dqs: [
    ['pos', '<i2', 3],
    ['bi', '|u1', 4],
    ['bw', '|u1', 4],
  ],
  curve: [
    ['c1', '|u1', 1],
    ['c2', '|u1', 1],
    ['w', '|u1', 1],
    ['s1', '<u2', 1],
    ['s2', '<u2', 1],
    ['l1', '<i2', 3],
    ['l2', '<i2', 3],
  ],
};

const isFrameList = (frames, least, most) =>
  Array.isArray(frames) &&
  frames.length >= least &&
  frames.length <= most &&
  frames.every((f) => typeof f === 'string');

function checkFrames(name, set, meta) {
  const known = meta.frames ?? [];
  let frames;
  if (set.deform === 'rigid') {
    if (typeof set.frame !== 'string') {
      throw new Error(`Set "${name}" needs a frame.`);
    }
    frames = [set.frame];
  } else if (set.deform === 'curve') {
    frames = [];
  } else {
    const least = set.deform === 'blend2' ? 2 : 1;
    const most = set.deform === 'blend2' ? Infinity : MAX_INFLUENCE_FRAMES;
    if (!isFrameList(set.frames, least, most)) {
      throw new Error(`Set "${name}" needs frames.`);
    }
    frames = set.frames;
  }
  for (const frame of frames) {
    const fixed =
      set.deform === 'rigid' &&
      frame[0] === '@' &&
      Object.hasOwn(meta.static ?? {}, frame.slice(1));
    if (!fixed && !known.includes(frame)) {
      throw new Error(`Set "${name}" frame ${frame} is not in meta.frames.`);
    }
  }
}

function checkArrays(name, set, manifest) {
  const wanted = [...ARRAYS[set.deform]];
  if (set.layer === 'muscles') wanted.push(['mid', '|u1', 1]);
  if (`${name}_tw` in manifest) wanted.push(['tw', '|u1', 1]);
  for (const [key, t, per] of wanted) {
    const e = manifest[`${name}_${key}`];
    const count = set.nv * per;
    if (!isArrayEntry(e) || e.t !== t || e.n !== count) {
      throw new Error(
        `Set "${name}" needs array "${name}_${key}" as ${count} × ${t}.`
      );
    }
  }
  const idx = manifest[`${name}_idx`];
  if (
    !isArrayEntry(idx) ||
    (idx.t !== '<u2' && idx.t !== '<u4') ||
    !Number.isInteger(idx.n) ||
    idx.n % 3 !== 0
  ) {
    throw new Error(
      `Set "${name}" needs array "${name}_idx" as whole triangles of <u2 or <u4.`
    );
  }
}

/**
 * Throws with the first problem found in meta.sets; does nothing when the
 * manifest declares no sets.
 * @param {object} manifest a manifest that has passed the shared rules
 */
export function checkSets(manifest) {
  const meta = manifest.meta;
  if (meta.sets === undefined) return;
  if (!isPlainObject(meta.sets)) {
    throw new Error('meta.sets is not an object.');
  }
  for (const [name, set] of Object.entries(meta.sets)) {
    if (!NAME.test(name)) {
      throw new Error(`Set "${name}" has a name its arrays cannot use.`);
    }
    if (!DEFORMS.includes(set?.deform)) {
      throw new Error(`Set "${name}" has unknown deform ${set?.deform}.`);
    }
    if (!LAYERS.includes(set.layer)) {
      throw new Error(`Set "${name}" has unknown layer ${set.layer}.`);
    }
    if (!Number.isInteger(set.nv) || set.nv <= 0) {
      throw new Error(`Set "${name}" has no vertex count (nv).`);
    }
    // A set that left the flag out would be drawn on one side, silently.
    if (typeof set.mirror !== 'boolean') {
      throw new Error(`Set "${name}" needs mirror true or false.`);
    }
    checkFrames(name, set, meta);
    if (set.deform !== 'curve') {
      const { c, s } = set;
      if (
        !Array.isArray(c) ||
        c.length !== 3 ||
        !c.every(Number.isFinite) ||
        !Number.isFinite(s)
      ) {
        throw new Error(`Set "${name}" has no quantisation (c, s).`);
      }
    }
    checkArrays(name, set, manifest);
    if (
      set.deform === 'curve' &&
      (!Array.isArray(meta.curves) ||
        !Number.isFinite(meta.LQ) ||
        !isArrayEntry(manifest.cv_pos) ||
        !isArrayEntry(manifest.cv_quat))
    ) {
      throw new Error(
        `Set "${name}" is curve-skinned, but the manifest has no curve table.`
      );
    }
  }
}
