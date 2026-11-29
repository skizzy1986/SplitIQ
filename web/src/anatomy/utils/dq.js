// Dual-quaternion skinning (SKINNING.md §12): the pipeline's core/dqs.py,
// written in the web's conventions. Quaternions are xyzw.
//
// Each frame becomes a dual quaternion: real part r = q, dual part
// d = ½ (p, 0) ⊗ q. A vertex blends up to four of them and is moved by the
// result. An influence is the frame itself: no inverse bind, no scale and no
// rest pose, because a set's rest positions are stored in the space its
// frames map from. The result is in scene space.
//
// The pivot is slot 0, never searched for. Storage puts the largest weight
// first and breaks ties to the lower frame index, which is the frame argmax
// picks on the dense weights core/dqs.py is given. Any other rule draws a
// different body wherever weights tie.

/**
 * `pq` (nf·7: position, quaternion per frame) → `out` (nf·8: real, dual).
 * From the interpolated position and quaternion, never from the 4×4, whose
 * Float32 elements would cost the precision the fixture holds this to.
 */
export function dualQuats(out, pq, nf) {
  for (let j = 0; j < nf; j++) {
    const a = j * 7;
    const o = j * 8;
    const px = pq[a];
    const py = pq[a + 1];
    const pz = pq[a + 2];
    const x = pq[a + 3];
    const y = pq[a + 4];
    const z = pq[a + 5];
    const w = pq[a + 6];
    out[o] = x;
    out[o + 1] = y;
    out[o + 2] = z;
    out[o + 3] = w;
    out[o + 4] = 0.5 * (px * w + py * z - pz * y);
    out[o + 5] = 0.5 * (-px * z + py * w + pz * x);
    out[o + 6] = 0.5 * (px * y - py * x + pz * w);
    out[o + 7] = -0.5 * (px * x + py * y + pz * z);
  }
  return out;
}

/**
 * Every vertex of one set into `out` (scene space, the stored side).
 * `bi`/`bw` are four slots per vertex: an index into the set's frame list
 * and a weight out of 255. `slots[j]` is where the set's frame j sits in
 * `dq`. Allocates nothing.
 */
export function skinDualQuat(out, rest, bi, bw, slots, dq, count) {
  for (let i = 0; i < count; i++) {
    const s4 = i * 4;
    const pv = slots[bi[s4]] * 8;
    const px = dq[pv];
    const py = dq[pv + 1];
    const pz = dq[pv + 2];
    const pw = dq[pv + 3];
    let rx = 0;
    let ry = 0;
    let rz = 0;
    let rw = 0;
    let dx = 0;
    let dy = 0;
    let dz = 0;
    let dw = 0;
    for (let k = 0; k < 4; k++) {
      const wk = bw[s4 + k];
      if (!wk) continue;
      const o = slots[bi[s4 + k]] * 8;
      // q and −q are one rotation: each influence joins the pivot's
      // hemisphere. A dot of exactly 0 keeps its sign, as in core/dqs.py.
      const dot = px * dq[o] + py * dq[o + 1] + pz * dq[o + 2] + pw * dq[o + 3];
      const f = (dot < 0 ? -wk : wk) / 255;
      rx += f * dq[o];
      ry += f * dq[o + 1];
      rz += f * dq[o + 2];
      rw += f * dq[o + 3];
      dx += f * dq[o + 4];
      dy += f * dq[o + 5];
      dz += f * dq[o + 6];
      dw += f * dq[o + 7];
    }
    // Both parts are divided by the real part's norm.
    const n = 1 / Math.sqrt(rx * rx + ry * ry + rz * rz + rw * rw);
    rx *= n;
    ry *= n;
    rz *= n;
    rw *= n;
    dx *= n;
    dy *= n;
    dz *= n;
    dw *= n;
    const i3 = i * 3;
    const vx = rest[i3];
    const vy = rest[i3 + 1];
    const vz = rest[i3 + 2];
    const tx = 2 * (ry * vz - rz * vy);
    const ty = 2 * (rz * vx - rx * vz);
    const tz = 2 * (rx * vy - ry * vx);
    // Rotate by the real part, then add the translation 2 (D ⊗ R*).
    out[i3] =
      vx +
      rw * tx +
      (ry * tz - rz * ty) +
      2 * (-dw * rx + dx * rw - dy * rz + dz * ry);
    out[i3 + 1] =
      vy +
      rw * ty +
      (rz * tx - rx * tz) +
      2 * (-dw * ry + dx * rz + dy * rw - dz * rx);
    out[i3 + 2] =
      vz +
      rw * tz +
      (rx * ty - ry * tx) +
      2 * (-dw * rz - dx * ry + dy * rx + dz * rw);
  }
  return out;
}

/**
 * Once per set, at build: every slot names one of the set's frames, and each
 * vertex's weights sum to 255. skinDualQuat then reads without checking.
 */
export function checkInfluences(name, bi, bw, frameCount, count) {
  for (let i = 0; i < count; i++) {
    let sum = 0;
    for (let k = i * 4; k < i * 4 + 4; k++) {
      if (bi[k] >= frameCount) {
        throw new Error(
          `Set "${name}" vertex ${i} names influence ${bi[k]}, past its ${frameCount} frames.`
        );
      }
      sum += bw[k];
    }
    if (sum !== 255) {
      throw new Error(
        `Set "${name}" vertex ${i} has weights summing to ${sum}, not 255.`
      );
    }
  }
}
