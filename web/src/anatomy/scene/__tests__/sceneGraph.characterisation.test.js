import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { createAnatomyScene } from '../createAnatomyScene.js';
import { scenePalette } from '../../utils/sceneColours.js';
import { sceneStyle } from '../../constants/sceneStyle.js';
import { DATA_ASSET } from '../../../squat/constants/dataAsset.js';
import { SQUAT_MOVEMENT } from '../../../movements/squat/movement.js';

// A characterisation pin: the whole scene graph the squat page builds, at
// three depths. Every object in traversal order, with its parent, flags,
// world matrix and material values, and a sha256 of each vertex buffer it
// draws. The pixels of /squat are masked in CI's visual check, so this is
// what fails when a refactor of the scene moves, recolours, reorders or
// drops anything the squat draws.
//
// Material values, never material ids: an id is a creation counter, and the
// order materials are created in is not what is drawn.
//
// The fixture was captured by this file from unchanged code and is never
// regenerated to make a refactor pass. Capture is explicit:
//   CAPTURE_SCENE_GRAPH=1 npx vitest run <this file>
// Without that variable a run only ever reads the fixture.

// jsdom has no WebGL: the same recorder createAnatomyScene.test.js uses.
// The rest of three is real.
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

const ASSETS = join(process.cwd(), 'src/squat/assets');
const FIXTURE_PATH = join(
  process.cwd(),
  'src/anatomy/scene/__tests__/fixtures/squat-scene-graph.json'
);
const DEPTHS = [0, 0.5, 1];
const CAPTURE = process.env.CAPTURE_SCENE_GRAPH === '1';

const sha = (a) =>
  createHash('sha256')
    .update(new Uint8Array(a.buffer, a.byteOffset, a.byteLength))
    .digest('hex');

const manifestBytes = readFileSync(join(ASSETS, DATA_ASSET.manifest.file));
const manifest = JSON.parse(manifestBytes.toString('utf8'));
const raw = gunzipSync(readFileSync(join(ASSETS, DATA_ASSET.bin.file)));
const buffer = raw.buffer.slice(
  raw.byteOffset,
  raw.byteOffset + raw.byteLength
);

const MATERIAL_KEYS = [
  'type',
  'vertexColors',
  'transparent',
  'opacity',
  'metalness',
  'roughness',
  'side',
  'flatShading',
  'depthTest',
  'depthWrite',
  'visible',
];
const materialOf = (m) =>
  m && {
    ...Object.fromEntries(MATERIAL_KEYS.map((k) => [k, m[k]])),
    color: m.color?.toArray(),
    emissive: m.emissive?.toArray(),
  };

const bufferOf = (attr) =>
  attr && {
    count: attr.count,
    itemSize: attr.itemSize,
    sha256: sha(attr.array),
  };

function geometryOf(g) {
  if (!g) return undefined;
  const b = g.boundingSphere;
  return {
    type: g.type,
    index: bufferOf(g.index),
    position: bufferOf(g.attributes.position),
    normal: bufferOf(g.attributes.normal),
    color: bufferOf(g.attributes.color),
    boundingSphere: b && { center: b.center.toArray(), radius: b.radius },
  };
}

// A light's own values: what it shines, and for the key its shadow box.
function lightOf(o) {
  if (!o.isLight) return undefined;
  const cam = o.castShadow ? o.shadow.camera : null;
  return {
    color: o.color.toArray(),
    groundColor: o.groundColor?.toArray(),
    intensity: o.intensity,
    shadow: cam && {
      left: cam.left,
      right: cam.right,
      top: cam.top,
      bottom: cam.bottom,
      near: cam.near,
      far: cam.far,
      mapSize: o.shadow.mapSize.toArray(),
      bias: o.shadow.bias,
      normalBias: o.shadow.normalBias,
    },
  };
}

function graphOf(scene) {
  scene.updateMatrixWorld(true);
  const order = [];
  scene.traverse((o) => order.push(o));
  return order.map((o) => ({
    type: o.type,
    parent: order.indexOf(o.parent),
    visible: o.visible,
    castShadow: o.castShadow,
    receiveShadow: o.receiveShadow,
    matrixWorld: [...o.matrixWorld.elements],
    light: lightOf(o),
    material: materialOf(o.material),
    geometry: geometryOf(o.geometry),
  }));
}

function cameraOf(camera) {
  return {
    position: camera.position.toArray(),
    quaternion: camera.quaternion.toArray(),
    fov: camera.fov,
    near: camera.near,
    far: camera.far,
  };
}

// Builds the squat as the page does, poses it at each depth and records
// what the renderer was handed. `extra` is what the page passes beyond the
// data, palette and style.
function capture(extra) {
  const q = [];
  const raf = vi
    .spyOn(window, 'requestAnimationFrame')
    .mockImplementation((cb) => {
      q.push(cb);
      return q.length;
    });
  const caf = vi
    .spyOn(window, 'cancelAnimationFrame')
    .mockImplementation(() => {});
  const drive = () => {
    for (const cb of q.splice(0)) cb(0);
  };
  const container = document.createElement('div');
  document.body.appendChild(container);
  fake.renderers.length = 0;
  const ctl = createAnatomyScene({
    container,
    manifest,
    buffer,
    palette: scenePalette('dark'),
    style: sceneStyle('dark'),
    ...extra,
  });
  drive();
  const renderer = fake.renderers[0];
  const poses = DEPTHS.map((S) => {
    ctl.setDepth(S);
    drive();
    const [scene, camera] = renderer.render.mock.calls.at(-1);
    return { S, camera: cameraOf(camera), objects: graphOf(scene) };
  });
  ctl.dispose();
  container.remove();
  raf.mockRestore();
  caf.mockRestore();
  // Through JSON, as the fixture was: -0 reads back as 0.
  return JSON.parse(
    JSON.stringify({
      description:
        'The squat scene graph after setDepth(S), posed in the order listed ' +
        'on one scene: every object in traversal order (parent = its ' +
        "parent's index, -1 for the scene), its flags, world matrix, light " +
        'and material values, and the sha256 of each geometry buffer ' +
        '(little-endian bytes). Dark palette and style, shadows on.',
      capture:
        'CAPTURE_SCENE_GRAPH=1 npx vitest run ' +
        'src/anatomy/scene/__tests__/sceneGraph.characterisation.test.js',
      data: { raw_sha256: sha(raw), manifest_sha256: sha(manifestBytes) },
      poses,
    })
  );
}

// What SquatApp hands the scene beyond the data: the config's equipment
// and its stage. Until the config has a stage, `stage` is undefined and the
// scene reads its style; once it has one, the pin proves the stage draws
// the same scene.
const AS_THE_PAGE_BUILDS = {
  equipment: SQUAT_MOVEMENT.equipment,
  stage: SQUAT_MOVEMENT.stage,
};

describe('the squat scene graph, object by object', () => {
  if (CAPTURE) {
    it('captures the pin', () => {
      const fixture = capture(AS_THE_PAGE_BUILDS);
      writeFileSync(FIXTURE_PATH, `${JSON.stringify(fixture, null, 2)}\n`);
      expect(existsSync(FIXTURE_PATH)).toBe(true);
    });
    return;
  }

  const fixture = JSON.parse(readFileSync(FIXTURE_PATH, 'utf8'));
  const actual = capture(AS_THE_PAGE_BUILDS);

  it('was captured from the data this repo ships', () => {
    expect(actual.data).toEqual(fixture.data);
    expect(fixture.data.manifest_sha256).toBe(DATA_ASSET.manifest.sha256);
    expect(fixture.poses.map((pose) => pose.S)).toEqual(DEPTHS);
  });

  it.each(DEPTHS.map((S, k) => [S, k]))(
    'builds and poses the pinned graph at S = %s',
    (S, k) => {
      expect(actual.poses[k].camera).toEqual(fixture.poses[k].camera);
      expect(actual.poses[k].objects).toHaveLength(
        fixture.poses[k].objects.length
      );
      actual.poses[k].objects.forEach((o, i) => {
        expect(o, `object ${i}`).toEqual(fixture.poses[k].objects[i]);
      });
    }
  );

  // The scene's own defaults (no stage) must draw the same squat: the style
  // keeps the squat's numbers for a movement that passes none.
  it('draws the same graph from the style alone, with no stage', () => {
    const plain = capture({ equipment: SQUAT_MOVEMENT.equipment });
    expect(plain.poses).toEqual(fixture.poses);
  });
});
