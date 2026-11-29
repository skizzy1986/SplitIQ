import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import {
  BufferAttribute,
  BufferGeometry,
  DynamicDrawUsage,
  Material,
} from 'three';
import { createAnatomyScene } from '../createAnatomyScene.js';
import { bodyPalette, scenePalette } from '../../utils/sceneColours.js';
import { createPoser } from '../../utils/poseModel.js';
import { fromOffset } from '../../utils/cameraMath.js';
import { sceneStyle } from '../../constants/sceneStyle.js';
import { DATA_ASSET } from '../../../squat/constants/dataAsset.js';
import { SQUAT_MOVEMENT } from '../../../movements/squat/movement.js';
import { BARBELL } from '../../../squat/constants/barbell.js';

// The scene built from data and config (#757): mesh sets from the
// manifest's declarations (or the squat's default table), a manifest that
// locks its bins, four layers, a stage, and equipment through its registry.
// The same seam as createAnatomyScene.test.js: jsdom has no WebGL, so only
// the renderer is a recorder and the rest of three is real.
const fake = vi.hoisted(() => ({ renderers: [] }));
vi.mock('three', async (importOriginal) => {
  const actual = await importOriginal();
  class FakeRenderer {
    constructor({ canvas }) {
      this.domElement = canvas;
      this.shadowMap = { enabled: false };
      this.setPixelRatio = vi.fn();
      this.setClearAlpha = vi.fn();
      this.setSize = vi.fn();
      this.render = vi.fn();
      this.dispose = vi.fn();
      this.forceContextLoss = vi.fn();
      fake.renderers.push(this);
    }
  }
  return { ...actual, WebGLRenderer: FakeRenderer };
});

const ROOT = process.cwd();
const ASSETS = join(ROOT, 'src/squat/assets');
const squat = JSON.parse(
  readFileSync(join(ASSETS, DATA_ASSET.manifest.file), 'utf8')
);
const squatRaw = gunzipSync(readFileSync(join(ASSETS, DATA_ASSET.bin.file)));
const squatBuffer = squatRaw.buffer.slice(
  squatRaw.byteOffset,
  squatRaw.byteOffset + squatRaw.byteLength
);

// The cycle fixture the pipeline writes (utils/__tests__/fixtures/cycle):
// two bins, no `thorax` frame, one set of each deform kind, and skin and
// clothes sets.
const CYCLE = join(ROOT, 'src/anatomy/utils/__tests__/fixtures/cycle');
const cycle = JSON.parse(
  readFileSync(join(CYCLE, 'cycle-manifest.json'), 'utf8')
);
const cycleBuffers = () =>
  Object.fromEntries(
    cycle.bins.map(({ id }) => {
      const b = gunzipSync(readFileSync(join(CYCLE, `cycle-${id}.bin`)));
      return [id, b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)];
    })
  );
// What a cycle movement's palette adds for its skin and clothes layers.
const BODY = bodyPalette('dark');
const clone = (v) => JSON.parse(JSON.stringify(v));

let container;
let drive;
beforeEach(() => {
  fake.renderers.length = 0;
  container = document.createElement('div');
  document.body.appendChild(container);
  const q = [];
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
    q.push(cb);
    return q.length;
  });
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});
  drive = () => {
    for (const cb of q.splice(0)) cb(0);
  };
});
afterEach(() => {
  container.remove();
  vi.restoreAllMocks();
});

const build = (extra = {}) =>
  createAnatomyScene({
    container,
    manifest: squat,
    buffer: squatBuffer,
    palette: scenePalette('dark'),
    style: sceneStyle('dark'),
    ...extra,
  });

// The scene the renderer was last handed.
const drawnScene = () => fake.renderers[0].render.mock.calls.at(-1)[0];
const meshes = (root) => {
  const out = [];
  root.traverse((o) => o.isMesh && out.push(o));
  return out;
};
// sideR, sideL, axial, equipment, body.
const groupsOf = (scene) => scene.children.filter((o) => o.isGroup);

const buildCycle = (extra = {}) =>
  build({
    manifest: cycle,
    buffer: undefined,
    buffers: cycleBuffers(),
    palette: { ...scenePalette('dark'), ...BODY },
    ...extra,
  });

const sha = (a) =>
  createHash('sha256')
    .update(new Uint8Array(a.buffer, a.byteOffset, a.byteLength))
    .digest('hex');
// The drawn graph in traversal order: enough to tell two scenes apart by
// anything they draw (the full record is sceneGraph.characterisation).
const graphOf = (scene) => {
  scene.updateMatrixWorld(true);
  const order = [];
  scene.traverse((o) => order.push(o));
  return order.map((o) => ({
    type: o.type,
    parent: order.indexOf(o.parent),
    visible: o.visible,
    matrixWorld: [...o.matrixWorld.elements],
    material: o.material && [o.material.type, o.material.color.toArray()],
    buffers:
      o.geometry &&
      Object.entries(o.geometry.attributes).map(([k, a]) => [k, sha(a.array)]),
  }));
};
const colourAttrs = (spy) =>
  spy.mock.calls.filter(([name]) => name === 'color');

// The squat's default table (sets.js), declared in its own manifest.
const DEFAULT_TABLE = {
  cm: { deform: 'curve', layer: 'muscles', mirror: true, nv: squat.meta.cm_nv },
  lb: { deform: 'blend2', layer: 'muscles', mirror: true, ...squat.meta.lbs },
  st: {
    deform: 'rigid',
    layer: 'muscles',
    mirror: true,
    frame: 'thorax',
    ...squat.st_meta,
  },
  sa: {
    deform: 'rigid',
    layer: 'muscles',
    mirror: false,
    frame: 'thorax',
    ...squat.sa_meta,
  },
};

// A refusal must leave nothing behind: no canvas, the context given back.
const expectRefused = (extra, message, run = build) => {
  expect(() => run(extra)).toThrow(message);
  expect(container.childElementCount).toBe(0);
  for (const r of fake.renderers) {
    expect(r.forceContextLoss).toHaveBeenCalledTimes(1);
  }
};

// A refusal thrown once geometry and materials exist must release every one
// of them. Every geometry sets its position attribute and every material
// its values as it is made, so those calls' `this` is what was built
// (Vitest mock.contexts, Context7 /vitest-dev/vitest, docs/api/mock.md).
const expectReleased = (extra, message, run = build) => {
  const madeGeo = vi.spyOn(BufferGeometry.prototype, 'setAttribute');
  const madeMat = vi.spyOn(Material.prototype, 'setValues');
  const freedGeo = vi.spyOn(BufferGeometry.prototype, 'dispose');
  const freedMat = vi.spyOn(Material.prototype, 'dispose');
  expectRefused(extra, message, run);
  const geometries = new Set(madeGeo.mock.contexts);
  const materials = new Set(madeMat.mock.contexts);
  // The sets and bones were built before the refusal.
  expect(geometries.size).toBeGreaterThan(5);
  expect(materials.size).toBeGreaterThanOrEqual(3);
  const freedG = new Set(freedGeo.mock.contexts);
  const freedM = new Set(freedMat.mock.contexts);
  expect([...geometries].filter((g) => !freedG.has(g))).toEqual([]);
  expect([...materials].filter((m) => !freedM.has(m))).toEqual([]);
};

// Lights, materials, ground and colour buffers: everything a palette paints.
function painted() {
  const scene = drawnScene();
  const out = { lights: [], materials: [], colours: [] };
  scene.traverse((o) => {
    if (o.isLight) {
      out.lights.push([
        o.color.toArray(),
        o.groundColor?.toArray(),
        o.intensity,
      ]);
    }
    if (o.isMesh) {
      out.materials.push([
        o.material.type,
        o.material.color.toArray(),
        o.material.opacity,
      ]);
      const c = o.geometry.attributes.color;
      if (c) out.colours.push([c.version, [...c.array]]);
    }
  });
  return out;
}

describe('equipment through the registry', () => {
  it.each([
    ['{}', {}],
    ['null', null],
  ])('builds nothing for %s, and keeps the empty equipment group', (_, eq) => {
    const ctl = build({ equipment: eq });
    drive();
    const groups = groupsOf(drawnScene());
    expect(groups).toHaveLength(5);
    expect(groups[3].children).toEqual([]);
    ctl.dispose();
  });

  it("builds the config's bar in the equipment group, and paints it from the palette", () => {
    const ctl = build({ equipment: SQUAT_MOVEMENT.equipment });
    drive();
    const bar = meshes(groupsOf(drawnScene())[3]);
    expect(bar).toHaveLength(5);
    expect(bar[0].material.color.toArray()).toEqual(scenePalette('dark').bar);
    ctl.setPalette(scenePalette('light'), sceneStyle('light'));
    expect(bar[0].material.color.toArray()).toEqual(scenePalette('light').bar);
    ctl.dispose();
  });

  it('skips a kind given no spec', () => {
    const ctl = build({ equipment: { bar: null } });
    drive();
    expect(groupsOf(drawnScene())[3].children).toEqual([]);
    ctl.dispose();
  });

  it('refuses an unregistered kind, and leaves nothing behind', () => {
    expectRefused({ equipment: { erg: {} } }, 'Unknown equipment "erg".');
    // Not a key every object inherits, either.
    expectRefused(
      { equipment: { constructor: {} } },
      'Unknown equipment "constructor".'
    );
  });

  it('refuses a bar the manifest cannot place, and leaves nothing behind', () => {
    const { bar: _bar, ...meta } = squat.meta;
    expectRefused(
      { manifest: { ...squat, meta }, equipment: SQUAT_MOVEMENT.equipment },
      'equipment.bar needs manifest meta.bar'
    );
  });

  // Both are refused after the bones and sets are built.
  it('releases every geometry and material it built before refusing an unknown kind', () => {
    expectReleased({ equipment: { erg: {} } }, 'Unknown equipment "erg".');
  });

  it('releases every geometry and material it built before refusing a bar with no meta.bar', () => {
    const { bar: _bar, ...meta } = squat.meta;
    expectReleased(
      { manifest: { ...squat, meta }, equipment: SQUAT_MOVEMENT.equipment },
      'equipment.bar needs manifest meta.bar'
    );
  });
});

describe('mesh sets', () => {
  it('builds the same scene from the default table declared in the manifest as from none', () => {
    const graphs = [
      squat,
      { ...squat, meta: { ...squat.meta, sets: DEFAULT_TABLE } },
    ].map((manifest) => {
      const ctl = build({ manifest, equipment: SQUAT_MOVEMENT.equipment });
      const out = [0, 0.5].map((S) => {
        ctl.setDepth(S);
        drive();
        return graphOf(drawnScene());
      });
      ctl.dispose();
      fake.renderers.length = 0;
      return out;
    });
    expect(graphs[1]).toEqual(graphs[0]);
  });

  it('builds a manifest with no thorax frame and only cm and lb declared: two colour sets (#441)', () => {
    const rename = (f) => (f === 'thorax' ? 'chest' : f);
    const meta = clone(squat.meta);
    meta.frames = meta.frames.map(rename);
    meta.lbs.frames = meta.lbs.frames.map(rename);
    for (const bone of Object.values(meta.bones))
      bone.frame = rename(bone.frame);
    meta.sets = {
      cm: DEFAULT_TABLE.cm,
      lb: { ...DEFAULT_TABLE.lb, frames: meta.lbs.frames },
    };
    // No value names it (a bone group may still be called that).
    expect(JSON.stringify(meta)).not.toMatch(/"thorax"(?!:)/);
    const setAttr = vi.spyOn(BufferGeometry.prototype, 'setAttribute');
    const ctl = build({ manifest: { ...squat, meta }, equipment: null });
    expect(colourAttrs(setAttr)).toHaveLength(2);
    ctl.setDepth(0.5);
    drive();
    expect(ctl.poser.sets.map((s) => s.name)).toEqual(['cm', 'lb']);
    // Mirrored, both: a mesh on each side, none on the midline.
    const [sideR, sideL, axial] = groupsOf(drawnScene());
    expect(meshes(sideR.children[1])).toHaveLength(2);
    expect(meshes(sideL.children[1])).toHaveLength(2);
    expect(meshes(axial.children[1])).toHaveLength(0);
    ctl.dispose();
  });

  it('builds the cycle fixture from its buffers: each set in its layer, mirrored ones on both sides', () => {
    const setAttr = vi.spyOn(BufferGeometry.prototype, 'setAttribute');
    const ctl = buildCycle();
    drive();
    // mu, tr and cu are muscle sets: coloured per vertex, in build order.
    expect(colourAttrs(setAttr)).toHaveLength(3);
    const [sideR, sideL, axial] = groupsOf(drawnScene());
    // skeleton, muscles, then the layers a set declares: skin, clothes.
    for (const side of [sideR, sideL, axial])
      expect(side.children).toHaveLength(4);
    const count = (side, k) => meshes(side.children[k]).length;
    // muscles: mu and cu mirrored, tr midline.
    expect([count(sideR, 1), count(sideL, 1), count(axial, 1)]).toEqual([
      2, 2, 1,
    ]);
    // skin: sk mirrored. clothes: sh midline.
    expect([count(sideR, 2), count(sideL, 2), count(axial, 2)]).toEqual([
      1, 1, 0,
    ]);
    expect([count(sideR, 3), count(sideL, 3), count(axial, 3)]).toEqual([
      0, 0, 1,
    ]);
    // A skin or clothes set is plain, in its palette colour.
    const [skin] = meshes(sideR.children[2]);
    expect(skin.geometry.attributes.color).toBeUndefined();
    expect(skin.material.color.toArray()).toEqual(BODY.skin);
    expect(meshes(axial.children[3])[0].material.color.toArray()).toEqual(
      BODY.clothes
    );
    // A deforming set draws the very buffer the poser writes.
    const sk = ctl.poser.sets.find((s) => s.name === 'sk');
    expect(skin.geometry.attributes.position.array).toBe(sk.pos);
    // A rigid set rides its frame.
    const mu = meshes(sideR.children[1]).find((m) => !m.matrixAutoUpdate);
    expect([...mu.matrix.elements]).toEqual([...ctl.poser.matrixFor('chest')]);
    ctl.dispose();
  });

  it('builds a manifest that declares no sets: no muscle meshes, and nothing to paint', () => {
    const manifest = { ...cycle, meta: { ...cycle.meta, sets: {} } };
    const setAttr = vi.spyOn(BufferGeometry.prototype, 'setAttribute');
    const ctl = buildCycle({ manifest });
    drive();
    expect(colourAttrs(setAttr)).toHaveLength(0);
    const [sideR, sideL, axial] = groupsOf(drawnScene());
    for (const side of [sideR, sideL, axial]) {
      expect(side.children).toHaveLength(2);
      expect(meshes(side.children[1])).toHaveLength(0);
    }
    // The bones still build.
    expect(meshes(sideR.children[0]).length).toBeGreaterThan(0);
    expect(() => {
      ctl.setActivation(new Float32Array(cycle.meta.muscles.length).fill(0.5));
      ctl.setFocus(new Uint8Array(cycle.meta.muscles.length).fill(1));
      ctl.setDepth(0.3);
      drive();
    }).not.toThrow();
    ctl.dispose();
  });

  it('refuses a manifest that locks its bins when it is given one buffer', () => {
    expectRefused(
      { manifest: cycle, buffer: cycleBuffers().body, buffers: undefined },
      'The manifest locks its bins: pass buffers by bin id.'
    );
  });

  it.each(['skin', 'clothes'])(
    'refuses a %s set the palette has no colour for',
    (layer) => {
      const palette = { ...scenePalette('dark'), ...BODY };
      delete palette[layer];
      expectReleased(
        { palette },
        `The palette has no "${layer}" colour.`,
        buildCycle
      );
    }
  );

  it("refuses a set whose frame the data lacks, with the poser's message", () => {
    const manifest = clone(cycle);
    manifest.meta.sets.tr.frames[1] = 'nowhere';
    expectRefused(
      { manifest, buffer: undefined, buffers: cycleBuffers() },
      'Set "tr" frame nowhere is not in meta.frames.'
    );
  });
});

describe('the palette', () => {
  // The cycle fixture with a bar on its chest frame, so one scene has bone,
  // equipment, muscle, skin and clothes colours.
  const withBar = () =>
    buildCycle({
      manifest: { ...cycle, meta: { ...cycle.meta, bar: { c: [0, 0.1, 0] } } },
      equipment: { bar: { ...BARBELL, frame: 'chest' } },
    });
  const light = () => ({ ...scenePalette('light'), ...bodyPalette('light') });
  const focusAll = () => new Uint8Array(cycle.meta.muscles.length).fill(1);

  it('repaints the skin and clothes materials on setPalette', () => {
    const ctl = buildCycle();
    drive();
    const [sideR, , axial] = groupsOf(drawnScene());
    const skin = meshes(sideR.children[2])[0].material;
    const clothes = meshes(axial.children[3])[0].material;
    ctl.setPalette(light(), sceneStyle('light'));
    expect(skin.color.toArray()).toEqual(bodyPalette('light').skin);
    expect(clothes.color.toArray()).toEqual(bodyPalette('light').clothes);
    expect(skin.color.toArray()).not.toEqual(BODY.skin);
    ctl.dispose();
  });

  it.each(['skin', 'clothes'])(
    'refuses a later palette with no %s colour and leaves every colour as it was',
    (layer) => {
      const ctl = withBar();
      drive();
      // A muscle colour pass first, so the colour buffers carry a version.
      ctl.setFocus(focusAll());
      drive();
      const before = painted();
      const bad = light();
      delete bad[layer];
      expect(() => ctl.setPalette(bad, sceneStyle('light'))).toThrow(
        `The palette has no "${layer}" colour.`
      );
      drive();
      expect(painted()).toEqual(before);
      // Nor did the palette it paints with change: the next colour pass
      // still paints the dark colours.
      ctl.setFocus(null);
      drive();
      ctl.setFocus(focusAll());
      drive();
      expect(painted().colours.map(([, c]) => c)).toEqual(
        before.colours.map(([, c]) => c)
      );

      // A complete palette is still accepted, and repaints.
      ctl.setPalette(light(), sceneStyle('light'));
      drive();
      const after = painted();
      expect(after.materials).not.toEqual(before.materials);
      expect(after.colours.map(([, c]) => c)).not.toEqual(
        before.colours.map(([, c]) => c)
      );
      const bone = meshes(groupsOf(drawnScene())[0].children[0])[0];
      expect(bone.material.color.toArray()).toEqual(scenePalette('light').bone);
      const bar = meshes(groupsOf(drawnScene())[3])[0];
      expect(bar.material.color.toArray()).toEqual(scenePalette('light').bar);
      ctl.dispose();
    }
  );
});

describe('layers', () => {
  const bytes = (a) => [...new Uint8Array(a.buffer.slice(0))];
  const setOf = (ctl, name) => ctl.poser.sets.find((s) => s.name === name);

  it('hides and shows each of the four, and the body seam', () => {
    const ctl = buildCycle();
    drive();
    const [sideR, sideL, axial, , body] = groupsOf(drawnScene());
    // skeleton, muscles, skin, clothes in each side group.
    const visible = () =>
      [0, 1, 2, 3].map((k) =>
        [sideR, sideL, axial].every((g) => g.children[k].visible)
      );
    expect(visible()).toEqual([true, true, true, true]);
    for (const [key, k] of [
      ['skeleton', 0],
      ['muscles', 1],
      ['skin', 2],
      ['clothes', 3],
    ]) {
      ctl.setLayers({ [key]: false });
      const want = [true, true, true, true];
      want[k] = false;
      expect(visible(), key).toEqual(want);
      for (const g of [sideR, sideL, axial]) {
        expect(g.children[k].visible, key).toBe(false);
      }
    }
    expect(body.visible).toBe(false);
    ctl.setLayers({ body: true });
    expect(visible()).toEqual([true, true, true, true]);
    expect(body.visible).toBe(true);
    ctl.dispose();
  });

  it("does not pose a hidden layer's sets, and poses them before the first frame that shows them", () => {
    const data = cycleBuffers();
    const ctl = buildCycle({ buffers: data });
    drive();
    const sk = setOf(ctl, 'sk');
    const tr = setOf(ctl, 'tr');
    const skin = meshes(groupsOf(drawnScene())[0].children[2])[0];
    const before = bytes(sk.pos);
    const version = skin.geometry.attributes.position.version;

    ctl.setLayers({ skin: false });
    ctl.setDepth(0.5);
    drive();
    expect(bytes(sk.pos)).toEqual(before);
    expect(skin.geometry.attributes.position.version).toBe(version);
    // A shown layer still moves.
    const fresh = createPoser(cycle, data);
    fresh.poseAt(0.5);
    const want = (name) => bytes(fresh.sets.find((s) => s.name === name).pos);
    expect(bytes(tr.pos)).toEqual(want('tr'));
    // So the hidden buffer really is stale: drawn as it is, it would be wrong.
    expect(bytes(sk.pos)).not.toEqual(want('sk'));

    // What the renderer saw, at draw time.
    const renderer = fake.renderers[0];
    const drawn = [];
    renderer.render.mockImplementation(() => drawn.push(bytes(sk.pos)));
    ctl.setLayers({ skin: true });
    drive();
    expect(drawn).toEqual([want('sk')]);
    expect(skin.geometry.attributes.position.version).toBeGreaterThan(version);
    ctl.dispose();
  });

  it('poses nothing for the same position twice with nothing shown in between', () => {
    const ctl = buildCycle();
    drive();
    const poseAt = vi.spyOn(ctl.poser, 'poseAt');
    ctl.setDepth(0.25);
    drive();
    ctl.setDepth(0.25);
    ctl.setLayers({ skin: false });
    drive();
    ctl.setLayers({ skin: false });
    drive();
    expect(poseAt).toHaveBeenCalledTimes(1);
    expect(poseAt).toHaveBeenLastCalledWith(
      0.25,
      expect.objectContaining({ muscles: true, skin: true, clothes: true })
    );
    ctl.setLayers({ skin: true });
    drive();
    expect(poseAt).toHaveBeenCalledTimes(2);
    expect(poseAt).toHaveBeenLastCalledWith(
      0.25,
      expect.objectContaining({ skin: true })
    );
    ctl.dispose();
  });

  it("the squat's muscles, hidden, are not posed; shown again, they are drawn posed", () => {
    const ctl = build({ equipment: SQUAT_MOVEMENT.equipment });
    drive();
    const before = bytes(ctl.poser.cmPos);
    const beforeLb = bytes(ctl.poser.lbPos);
    ctl.setLayers({ muscles: false, skeleton: true });
    ctl.setDepth(0.5);
    drive();
    expect(bytes(ctl.poser.cmPos)).toEqual(before);
    expect(bytes(ctl.poser.lbPos)).toEqual(beforeLb);
    const fresh = createPoser(squat, squatBuffer);
    fresh.poseAt(0.5);
    // Stale: drawn as they are, they would be wrong.
    expect(bytes(ctl.poser.cmPos)).not.toEqual(bytes(fresh.cmPos));
    expect(bytes(ctl.poser.lbPos)).not.toEqual(bytes(fresh.lbPos));
    const drawn = [];
    fake.renderers[0].render.mockImplementation(() =>
      drawn.push([bytes(ctl.poser.cmPos), bytes(ctl.poser.lbPos)])
    );
    ctl.setLayers({ muscles: true, skeleton: true });
    drive();
    expect(drawn).toEqual([[bytes(fresh.cmPos), bytes(fresh.lbPos)]]);
    ctl.dispose();
  });

  // What a shown-again set must be drawn with: a fresh poser's buffer at
  // `x`, and the normals three computes from it over the set's triangles.
  const freshPose = (manifest, data, name, x) => {
    const poser = createPoser(manifest, data);
    poser.poseAt(x);
    return poser.sets.find((s) => s.name === name).pos;
  };
  const freshNormals = (pos, index) => {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(Float32Array.from(pos), 3));
    g.setIndex(new BufferAttribute(index, 1));
    g.computeVertexNormals();
    return bytes(g.attributes.normal.array);
  };
  // The first mesh drawing set `name`, and what it held at each draw.
  const recordDraws = (ctl, name) => {
    const set = setOf(ctl, name);
    let mesh;
    drawnScene().traverse((o) => {
      if (!mesh && o.isMesh && o.geometry.attributes.position.array === set.pos)
        mesh = o;
    });
    const drawn = [];
    fake.renderers[0].render.mockImplementation(() =>
      drawn.push({
        pos: bytes(set.pos),
        normal: bytes(mesh.geometry.attributes.normal.array),
      })
    );
    return { set, mesh, drawn };
  };

  it("a share link's hidden muscles (depth, then hide, before any frame), shown again, are drawn posed", () => {
    const ctl = build({ equipment: SQUAT_MOVEMENT.equipment });
    ctl.setDepth(0.5);
    ctl.setLayers({ muscles: false, skeleton: true });
    drive();
    const fresh = createPoser(squat, squatBuffer);
    fresh.poseAt(0.5);
    // Never posed while hidden.
    expect(bytes(ctl.poser.cmPos)).not.toEqual(bytes(fresh.cmPos));
    expect(bytes(ctl.poser.lbPos)).not.toEqual(bytes(fresh.lbPos));
    const drawn = [];
    fake.renderers[0].render.mockImplementation(() =>
      drawn.push([bytes(ctl.poser.cmPos), bytes(ctl.poser.lbPos)])
    );
    ctl.setLayers({ muscles: true, skeleton: true });
    drive();
    expect(drawn).toEqual([[bytes(fresh.cmPos), bytes(fresh.lbPos)]]);
    ctl.dispose();
  });

  it.each([
    ['skin', 'sk'],
    ['clothes', 'sh'],
  ])(
    'a %s layer hidden before the first frame, shown again, is drawn posed, normals included',
    (layer, name) => {
      const data = cycleBuffers();
      const ctl = buildCycle({ buffers: data });
      ctl.setDepth(0.5);
      ctl.setLayers({ [layer]: false });
      drive();
      const want = freshPose(cycle, data, name, 0.5);
      const { set, mesh, drawn } = recordDraws(ctl, name);
      expect(bytes(set.pos)).not.toEqual(bytes(want));
      ctl.setLayers({ [layer]: true });
      drive();
      expect(drawn).toHaveLength(1);
      expect(drawn[0].pos).toEqual(bytes(want));
      expect(drawn[0].normal).toEqual(
        freshNormals(want, mesh.geometry.index.array)
      );
      ctl.dispose();
    }
  );

  it.each([
    ['skin', 'sk'],
    ['clothes', 'sh'],
  ])(
    'a %s layer hidden across two depth changes is drawn at the last one when shown',
    (layer, name) => {
      const data = cycleBuffers();
      const ctl = buildCycle({ buffers: data });
      drive();
      ctl.setLayers({ [layer]: false });
      ctl.setDepth(0.3);
      drive();
      ctl.setDepth(0.8125);
      drive();
      const want = freshPose(cycle, data, name, 0.8125);
      const { set, mesh, drawn } = recordDraws(ctl, name);
      // Still the pose from before it was hidden (S = 0).
      expect(bytes(set.pos)).toEqual(bytes(freshPose(cycle, data, name, 0)));
      expect(bytes(set.pos)).not.toEqual(bytes(want));
      ctl.setLayers({ [layer]: true });
      drive();
      expect(drawn).toHaveLength(1);
      expect(drawn[0].pos).toEqual(bytes(want));
      expect(drawn[0].normal).toEqual(
        freshNormals(want, mesh.geometry.index.array)
      );
      ctl.dispose();
    }
  );
});

describe('the stage', () => {
  const ROWER = {
    model: { centre: [0.3, 0.5, 0], radius: 1.4, boundsRadius: 2.2 },
    camera: {
      target: [0.3, 0.55, 0],
      defaultAzimuth: 1.2,
      defaultPolar: 1.25,
      defaultDistance: 4.2,
    },
    light: {
      target: [0.2, 0.4, 0],
      shadowCamera: {
        left: -2,
        right: 2,
        top: 1.8,
        bottom: -0.4,
        near: 0.4,
        far: 12,
      },
    },
    groundSize: 10,
  };

  // What the scene placed, as the renderer was handed it.
  function staged(stage) {
    const ctl = build({ stage });
    drive();
    const [scene, camera] = fake.renderers[0].render.mock.calls.at(-1);
    let key;
    let ground;
    let posedGeo;
    scene.traverse((o) => {
      if (o.isDirectionalLight && o.castShadow) key = o;
      if (o.geometry?.type === 'PlaneGeometry') ground = o;
      if (
        !posedGeo &&
        o.geometry?.attributes.position?.usage === DynamicDrawUsage
      )
        posedGeo = o.geometry;
    });
    const cam = key.shadow.camera;
    const out = {
      pose: ctl.camera.pose(),
      position: camera.position.toArray(),
      keyTarget: key.target.position.toArray(),
      shadow: [cam.left, cam.right, cam.top, cam.bottom, cam.near, cam.far],
      ground: [
        ground.geometry.parameters.width,
        ground.geometry.parameters.height,
      ],
      bounds: [
        ...posedGeo.boundingSphere.center.toArray(),
        posedGeo.boundingSphere.radius,
      ],
    };
    ctl.dispose();
    fake.renderers.length = 0;
    return out;
  }

  it('places the camera, its home view, the bounds, the key light and the ground from a stage', () => {
    const got = staged(ROWER);
    expect(got.pose.polar).toBeCloseTo(1.25, 9);
    expect(got.pose.azimuth).toBeCloseTo(1.2, 9);
    expect(got.pose.radius).toBeGreaterThanOrEqual(4.2);
    // The camera orbits the stage's target.
    const t = ROWER.camera.target;
    const seen = fromOffset(got.position.map((v, i) => v - t[i]));
    expect(seen.polar).toBeCloseTo(1.25, 9);
    expect(seen.azimuth).toBeCloseTo(1.2, 9);
    expect(got.keyTarget).toEqual(ROWER.light.target);
    expect(got.shadow).toEqual([-2, 2, 1.8, -0.4, 0.4, 12]);
    expect(got.ground).toEqual([10, 10]);
    expect(got.bounds).toEqual([0.3, 0.5, 0, 2.2]);
  });

  it('frames the model by its radius', () => {
    const small = staged({ ...ROWER, model: { ...ROWER.model, radius: 0.5 } });
    const large = staged({ ...ROWER, model: { ...ROWER.model, radius: 2.5 } });
    expect(large.pose.radius).toBeGreaterThan(small.pose.radius);
  });

  it('keeps the shadow box, the key target and the ground through a theme change', () => {
    const ctl = build({ stage: ROWER });
    drive();
    const read = () => {
      let key;
      let ground;
      drawnScene().traverse((o) => {
        if (o.isDirectionalLight && o.castShadow) key = o;
        if (o.geometry?.type === 'PlaneGeometry') ground = o;
      });
      const c = key.shadow.camera;
      return {
        shadow: [c.left, c.right, c.top, c.bottom, c.near, c.far],
        keyTarget: key.target.position.toArray(),
        ground: { ...ground.geometry.parameters },
        groundAt: [...ground.matrixWorld.elements],
      };
    };
    const before = read();
    ctl.setPalette(scenePalette('light'), sceneStyle('light'));
    drive();
    expect(read()).toEqual(before);
    expect(before.keyTarget).toEqual(ROWER.light.target);
    expect(before.shadow).toEqual([-2, 2, 1.8, -0.4, 0.4, 12]);
    expect(before.ground.width).toBe(10);
    ctl.dispose();
  });

  it('builds with no shadows (a coarse pointer): the key still aims at the stage, the ground is hidden', () => {
    const ctl = build({ stage: ROWER, coarsePointer: true });
    drive();
    const scene = drawnScene();
    // hemi, key, key.target, rim, fill: the key is the first directional.
    const key = scene.children.find((o) => o.isDirectionalLight);
    expect(key.castShadow).toBe(false);
    expect(key.target.position.toArray()).toEqual(ROWER.light.target);
    let ground;
    scene.traverse((o) => {
      if (o.geometry?.type === 'PlaneGeometry') ground = o;
    });
    expect(ground.visible).toBe(false);
    expect(ground.geometry.parameters.width).toBe(10);
    ctl.dispose();
  });

  it("the squat's stage stands the squat exactly where the style does", () => {
    expect(staged(SQUAT_MOVEMENT.stage)).toEqual(staged(null));
  });

  it.each(['model', 'camera', 'light', 'groundSize'])(
    'refuses a stage with no %s, and leaves nothing behind',
    (part) => {
      const { [part]: _gone, ...stage } = ROWER;
      expectRefused(
        { stage },
        'The stage block needs model, camera, light and groundSize.'
      );
    }
  );
});
