import { readdirSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { BufferGeometry } from 'three';
import { createAnatomyScene } from '../createAnatomyScene.js';
import { scenePalette } from '../../utils/sceneColours.js';
import { sceneStyle } from '../../constants/sceneStyle.js';
import { DATA_ASSET } from '../../../squat/constants/dataAsset.js';
import { SQUAT_MOVEMENT } from '../../../movements/squat/movement.js';

// The scene built from data and config (#757): mesh sets from the
// manifest's declarations (or the squat's default table), a manifest that
// locks its bins, and equipment through its registry. The same seam as createAnatomyScene.test.js: jsdom has no
// WebGL, so only the renderer is a recorder and the rest of three is real.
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
// Raw channels, as scenePalette gives them: what a cycle movement's palette
// adds for its skin and clothes layers.
const BODY = { skin: [0.8, 0.6, 0.45], clothes: [0.2, 0.5, 0.6] };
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
const expectRefused = (extra, message) => {
  expect(() => build(extra)).toThrow(message);
  expect(container.childElementCount).toBe(0);
  for (const r of fake.renderers) {
    expect(r.forceContextLoss).toHaveBeenCalledTimes(1);
  }
};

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
});

// A static import runs before createAnatomyScene.js turns colour management
// off, so an equipment module that made a colour, material, geometry or
// vector at module scope would make it under the default and convert it.
describe('the equipment modules', () => {
  const DIR = join(ROOT, 'src/anatomy/scene/equipment');
  const files = readdirSync(DIR).filter((f) => f.endsWith('.js'));

  // Every `new` at brace depth 0, comments and strings removed first.
  const moduleScopeNews = (src) => {
    const code = src
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/(^|[^:])\/\/.*$/gm, '$1')
      .replace(/'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"/g, "''");
    const found = [];
    let depth = 0;
    for (let i = 0; i < code.length; i++) {
      const c = code[i];
      if (c === '{' || c === '(' || c === '[') depth++;
      else if (c === '}' || c === ')' || c === ']') depth--;
      else if (
        depth === 0 &&
        code.startsWith('new', i) &&
        /\s/.test(code[i + 3] ?? '') &&
        !/\w/.test(code[i - 1] ?? '')
      )
        found.push(i);
    }
    return found;
  };

  it('exist: the registry and the barbell', () => {
    expect(files.sort()).toEqual(['barbell.js', 'index.js']);
  });

  it.each(files)('%s constructs nothing at module scope', (f) => {
    const src = readFileSync(join(DIR, f), 'utf8');
    expect(moduleScopeNews(src)).toEqual([]);
  });

  it('the scan finds a module-scope construction when there is one', () => {
    expect(moduleScopeNews('const c = new Color(1, 0, 0);')).toHaveLength(1);
    expect(
      moduleScopeNews('export function f() { return new Color(); }')
    ).toEqual([]);
    expect(moduleScopeNews("// new Color()\nconst s = 'new Color';")).toEqual(
      []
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
      expect(() => buildCycle({ palette })).toThrow(
        `The palette has no "${layer}" colour.`
      );
      expect(container.childElementCount).toBe(0);
      expect(fake.renderers[0].forceContextLoss).toHaveBeenCalledTimes(1);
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
