import { CylinderGeometry, Group, Mesh, MeshStandardMaterial } from 'three';

// Imports and functions only: nothing three-made at module scope. A static
// import is evaluated before createAnatomyScene.js turns colour management
// off, and a colour made then would be converted as sRGB.

/**
 * The barbell, on its frame. `spec` is the movement config's `equipment.bar`
 * (lengths in metres, `frame` the pose frame it rides); its offset from that
 * frame (meta.bar.c) and its extracted shaft radius (meta.bar.r) come from
 * the manifest, which must then carry meta.bar.
 *
 * Built into `ctx.group`, the scene's equipment group. Every geometry and
 * the material go on the scene's lists, so its teardown releases them.
 * @returns {{ paint(palette): void }} sets the bar's colour (palette.bar).
 */
export function buildBarbell(
  spec,
  { meta, matrixFor, movers, geometries, materials, group, shadows }
) {
  if (!meta.bar) throw new Error('equipment.bar needs manifest meta.bar');
  const barMat = new MeshStandardMaterial({
    metalness: spec.metalness,
    roughness: spec.roughness,
  });
  materials.push(barMat);

  // meta.bar.c is in the frame's rest space.
  const bar = new Group();
  bar.matrixAutoUpdate = false;
  movers.push({ mesh: bar, m: matrixFor(spec.frame) });
  const barInner = new Group();
  barInner.position.set(...meta.bar.c);
  bar.add(barInner);
  const cylinder = (r, len) => {
    const g = new CylinderGeometry(r, r, len, spec.segments);
    g.rotateX(Math.PI / 2);
    geometries.push(g);
    return g;
  };
  const shaft = new Mesh(
    cylinder(meta.bar.r ?? spec.radius, spec.length),
    barMat
  );
  barInner.add(shaft);
  const plateGeo = cylinder(spec.plateRadius, spec.plateWidth);
  const sleeveGeo = cylinder(spec.sleeveRadius, spec.sleeveLength);
  for (const side of [-1, 1]) {
    const plate = new Mesh(plateGeo, barMat);
    plate.position.z = side * spec.plateOffset;
    const sleeve = new Mesh(sleeveGeo, barMat);
    sleeve.position.z = side * (spec.length / 2 - spec.sleeveLength / 2);
    barInner.add(plate, sleeve);
  }
  barInner.traverse((o) => {
    o.castShadow = shadows;
  });
  group.add(bar);

  return {
    paint(p) {
      barMat.color.setRGB(...p.bar);
    },
  };
}
