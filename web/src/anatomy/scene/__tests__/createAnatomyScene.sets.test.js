import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { createAnatomyScene } from '../createAnatomyScene.js';
import { scenePalette } from '../../utils/sceneColours.js';
import { sceneStyle } from '../../constants/sceneStyle.js';
import { DATA_ASSET } from '../../../squat/constants/dataAsset.js';
import { SQUAT_MOVEMENT } from '../../../movements/squat/movement.js';

// The scene built from data and config (#757): equipment through its
// registry. The same seam as createAnatomyScene.test.js: jsdom has no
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
