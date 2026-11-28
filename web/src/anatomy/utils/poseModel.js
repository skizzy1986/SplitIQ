import { viewArray } from './arrays.js';
import { dequantise } from './dequantise.js';
import { depthIndex } from './depth.js';
import { frameAt, staticMatrices } from './frames.js';
import { createCurves, curvesAt, skinCurveSet } from './curveSkin.js';
import { blendTrunk } from './lbs.js';
import { checkInfluences, dualQuats, skinDualQuat } from './dq.js';
import { resolveSets } from './sets.js';

const shapeError = (what) =>
  new Error(`Anatomy data shape mismatch: ${what} does not match meta.S.`);

const CURVE_BINDING = ['c1', 'c2', 'w', 's1', 's2', 'l1', 'l2'];

/**
 * The posing model, independent of any renderer: give it a pose position (a
 * rep's depth, a cycle's position), and it writes the body frames and every
 * deforming vertex into buffers it owns.
 *
 * It poses whatever mesh sets the manifest has (sets.js), each one way:
 * curve-skinned, a two-frame blend, or dual quaternions. A rigid set has
 * nothing to pose here: it rides a frame. `data` is what viewArray reads:
 * the one buffer, or the buffers by bin id when the manifest locks its bins.
 *
 * Everything is allocated here, once. poseAt() allocates nothing, so a slider
 * drag does not feed the garbage collector. The scene copies `frames` into
 * object matrices and points its dynamic geometry at each set's `pos`.
 */
export function createPoser(manifest, data) {
  const meta = manifest.meta;
  const ns = meta.S.length;
  const frameNames = meta.frames;
  const nf = frameNames.length;
  const A = (name) => viewArray(manifest, data, name);

  const fr = A('frames');
  if (fr.length !== ns * nf * 7) throw shapeError('frames');
  const plans = resolveSets(manifest);
  const has = (deform) => plans.some((p) => p.deform === deform);

  let curves;
  let cvPos;
  let cvQuat;
  if (has('curve')) {
    cvPos = A('cv_pos');
    cvQuat = A('cv_quat');
    const points = meta.curves.reduce((n, c) => n + c.n, 0) * ns;
    if (cvPos.length !== points * 3 || cvQuat.length !== points * 4) {
      throw shapeError('the curve arrays');
    }
    if (meta.curves.some((c) => c.sig.length !== ns)) {
      throw shapeError('a curve sig table');
    }
    curves = createCurves(meta.curves, ns);
  }

  // What each set is posed from, beside its plan: `work[i]` belongs to
  // `sets[i]`. A rigid set has neither a buffer nor anything to pose from.
  const work = plans.map((p) => {
    const of = (key) => A(`${p.name}_${key}`);
    if (p.deform === 'rigid') return null;
    if (p.deform === 'curve') {
      return Object.fromEntries(CURVE_BINDING.map((key) => [key, of(key)]));
    }
    const w = {
      rest: dequantise(of('pos'), p.c, p.s),
      slots: p.frames.map((n) => {
        const j = frameNames.indexOf(n);
        if (j < 0)
          throw new Error(`${p.frameError} ${n} is not in meta.frames.`);
        return j;
      }),
    };
    if (p.deform === 'blend2') {
      w.i0 = of('i0');
      w.w = of('w');
    } else {
      w.bi = of('bi');
      w.bw = of('bw');
      checkInfluences(p.name, w.bi, w.bw, p.frames.length, p.nv);
    }
    return w;
  });

  const frames = new Float32Array(nf * 16);
  const staticMats = staticMatrices(meta.static);
  const sets = plans.map((p, i) => ({
    ...p,
    pos: work[i] && new Float32Array(p.nv * 3),
  }));
  // Dual quaternions blend each frame's interpolated position and
  // quaternion in float64, so only a manifest with such a set pays for them.
  const pq = has('dqs') ? new Float64Array(nf * 7) : undefined;
  const dq = pq && new Float64Array(nf * 8);
  const slotOf = Object.fromEntries(frameNames.map((n, j) => [n, j]));

  /**
   * Poses the frames, then every deforming set whose layer is not switched
   * off in `show` ({ [layer]: false }); a hidden set's buffer keeps the pose
   * it had. Returns the sample indices and blend.
   */
  function poseAt(x, show) {
    const d = depthIndex(x, ns);
    frameAt(frames, fr, nf, d.i0, d.i1, d.t, pq);
    let curved = false;
    let dualled = false;
    for (let i = 0; i < sets.length; i++) {
      const s = sets[i];
      const w = work[i];
      if (!w || show?.[s.layer] === false) continue;
      if (s.deform === 'curve') {
        if (!curved) curvesAt(curves, cvPos, cvQuat, d.i0, d.i1, d.t);
        curved = true;
        skinCurveSet(s.pos, w, curves, meta.LQ, s.nv);
      } else if (s.deform === 'blend2') {
        blendTrunk(s.pos, w.rest, w.i0, w.w, frames, w.slots, s.nv);
      } else {
        if (!dualled) dualQuats(dq, pq, nf);
        dualled = true;
        skinDualQuat(s.pos, w.rest, w.bi, w.bw, w.slots, dq, s.nv);
      }
    }
    return d;
  }

  /** The current matrix for a frame name, or a '@static' one. A live view. */
  function matrixFor(name) {
    if (name[0] === '@') {
      const m = staticMats[name];
      if (!m) throw new Error(`No static transform ${name}.`);
      return m;
    }
    const j = slotOf[name];
    if (j === undefined) throw new Error(`No frame ${name}.`);
    return frames.subarray(j * 16, j * 16 + 16);
  }

  // The sets named `cm` and `lb`, as the squat's posing fixture reads them.
  const cm = sets.find((s) => s.name === 'cm');
  const lb = sets.find((s) => s.name === 'lb');

  return {
    ns,
    frameNames,
    frames,
    staticMats,
    sets,
    cmPos: cm?.pos,
    lbPos: lb?.pos,
    cmCount: cm?.nv,
    lbCount: lb?.nv,
    poseAt,
    matrixFor,
    curves,
  };
}
