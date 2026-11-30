import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'espree';
import { MOVEMENT_ROUTES } from '../../utils/movementRoute.js';

// One shape for every movement config (#758): the squat's today, the row's
// from #760. Each rule is a function that lists what a config gets wrong, so
// the real configs must list nothing and a synthetic config breaking one rule
// must list exactly that rule's problem. Nothing here ships: a config is
// checked in CI, not at run time (#757 Gate 3 parked the stage's key-set check
// here so it costs no bytes).

const ROOT = process.cwd();
const MOVEMENTS = join(ROOT, 'src/movements');
const DOC = readFileSync(
  join(ROOT, '../docs/movements/MOVEMENT_CONFIG.md'),
  'utf8'
);

const REQUIRED = [
  'id',
  'route',
  'page',
  'data',
  'phases',
  'timeline',
  'muscles',
  'activation',
  'guide',
  'formCheck',
  'metrics',
  'method',
  'references',
  'attribution',
  'equipment',
  'stage',
  'layers',
  'body',
  'brand',
  'referencesDoc',
  'share',
];
const OPTIONAL = ['velocity', 'copy'];
const LAYER_IDS = ['muscles', 'skeleton', 'skin', 'clothes'];

// Exact key sets, written out here rather than read from the scene style, so
// the check outlives the style's copies of the squat's numbers.
const STAGE_KEYS = {
  stage: ['model', 'camera', 'light', 'groundSize'],
  model: ['centre', 'radius', 'boundsRadius'],
  camera: ['target', 'defaultAzimuth', 'defaultPolar', 'defaultDistance'],
  light: ['target', 'shadowCamera'],
  shadowCamera: ['left', 'right', 'top', 'bottom', 'near', 'far'],
};

const isObj = (v) =>
  v !== null &&
  typeof v === 'object' &&
  !Array.isArray(v) &&
  Object.getPrototypeOf(v) === Object.prototype;
const sameKeys = (o, keys) =>
  isObj(o) &&
  Object.keys(o).length === keys.length &&
  keys.every((k) => Object.hasOwn(o, k));
const finite = (v) => typeof v === 'number' && Number.isFinite(v);
const vec3 = (v) => Array.isArray(v) && v.length === 3 && v.every(finite);

function walk(value, path, out = []) {
  out.push([path, value]);
  if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) walk(v, `${path}.${k}`, out);
  }
  return out;
}

const RULES = {
  keys(c) {
    const out = [];
    for (const k of REQUIRED)
      if (!Object.hasOwn(c, k)) out.push(`missing ${k}`);
    for (const k of Object.keys(c)) {
      if (!REQUIRED.includes(k) && !OPTIONAL.includes(k)) {
        out.push(`unknown key ${k}`);
      }
    }
    return out;
  },

  // Frozen at the top level and in every wrapper the config builds. A value
  // its constants modules export is theirs, re-exported by identity, and is
  // neither checked nor walked into, so its inner objects are not frozen
  // (freezing them would cost shipped bytes).
  frozen(c, own = new Set()) {
    const out = [];
    const visit = (v, path) => {
      if (!v || typeof v !== 'object' || own.has(v)) return;
      if (!Object.isFrozen(v)) out.push(`not frozen: ${path}`);
      for (const [k, x] of Object.entries(v)) visit(x, `${path}.${k}`);
    };
    visit(c, 'config');
    return out;
  },

  plainData(c) {
    return walk(c, 'config')
      .filter(
        ([, v]) =>
          !(
            v === null ||
            ['string', 'number', 'boolean'].includes(typeof v) ||
            Array.isArray(v) ||
            isObj(v)
          )
      )
      .map(([p]) => `not plain data: ${p}`);
  },

  documented(c, doc = DOC) {
    return Object.keys(c)
      .filter((k) => !doc.includes(`\`${k}\``))
      .map((k) => `undocumented: ${k}`);
  },

  // Every reference has an id, and every key that cites one resolves: each
  // `sources` list and each `reference` string, wherever it sits (form-check
  // items, metrics, the ranges in references, equipment dimensions).
  sources(c) {
    const refs = Array.isArray(c.references) ? c.references : [];
    const out = [];
    refs.forEach((r, i) => {
      if (typeof r?.id !== 'string' || !r.id) {
        out.push(`references.${i} has no id`);
      }
    });
    const ids = new Set(refs.map((r) => r?.id));
    if (ids.size !== refs.length) out.push('duplicate reference id');
    for (const [path, v] of walk(c, 'config')) {
      const key = path.slice(path.lastIndexOf('.') + 1);
      if (key === 'sources' && Array.isArray(v)) {
        for (const s of v) {
          if (!ids.has(s)) out.push(`unresolved source ${s} in ${path}`);
        }
      } else if (key === 'reference' && typeof v === 'string') {
        if (!ids.has(v)) out.push(`unresolved reference ${v} in ${path}`);
      }
    }
    return out;
  },

  timeline(c) {
    const t = c.timeline;
    if (!isObj(t)) return ['timeline is not an object'];
    if (t.kind === 'rep') {
      return Array.isArray(t.directions) &&
        t.directions.length === 2 &&
        t.directions.every((d) => typeof d === 'string' && d)
        ? []
        : ['a rep timeline names its two directions'];
    }
    if (t.kind === 'cycle') {
      const out = [];
      const ph = c.phases;
      if (
        !Array.isArray(ph) ||
        !ph.length ||
        !ph.every(
          (p) => typeof p?.from === 'string' && typeof p?.to === 'string'
        )
      ) {
        out.push('a cycle names each phase by its from and to events');
      } else if (ph.some((p, i) => p.to !== ph[(i + 1) % ph.length].from)) {
        // cycleInfo answers null otherwise (anatomy/utils/cycle.js).
        out.push("a cycle phase ends on the next phase's from");
      }
      const r = t.rates;
      if (
        !sameKeys(r, ['min', 'default', 'max', 'step']) ||
        !Object.values(r).every(finite) ||
        !(r.min <= r.default && r.default <= r.max && r.step > 0)
      ) {
        out.push('a cycle has rates { min, default, max, step }');
      } else {
        const n = (r.default - r.min) / r.step;
        if (Math.abs(n - Math.round(n)) > 1e-9) {
          out.push('a cycle rates.default sits on the step grid from min');
        }
      }
      return out;
    }
    return [`timeline.kind ${t.kind} is not rep or cycle`];
  },

  layers(c) {
    const l = c.layers;
    if (!sameKeys(l, ['available', 'defaults', 'hashKey'])) {
      return ['layers is { available, defaults, hashKey }'];
    }
    const out = [];
    const available = Array.isArray(l.available) ? l.available : [];
    if (
      !Array.isArray(l.available) ||
      !l.available.length ||
      new Set(l.available).size !== l.available.length ||
      !l.available.every((id) => LAYER_IDS.includes(id))
    ) {
      out.push(`layers.available is a list from ${LAYER_IDS.join(', ')}`);
    }
    if (
      !sameKeys(l.defaults, available) ||
      !Object.values(l.defaults).every((v) => typeof v === 'boolean')
    ) {
      out.push('layers.defaults is a boolean for each available layer');
    }
    if (!['hide', 'show'].includes(l.hashKey)) {
      out.push('layers.hashKey is hide or show');
    }
    return out;
  },

  data(c) {
    const d = c.data;
    const file = (f) =>
      isObj(f) &&
      typeof f.file === 'string' &&
      Number.isInteger(f.bytes) &&
      f.bytes > 0 &&
      /^[0-9a-f]{64}$/.test(f.sha256);
    const out = [];
    if (!isObj(d) || !file(d.manifest)) {
      out.push('data.manifest is { file, bytes, sha256 }');
    }
    const one = Object.hasOwn(d ?? {}, 'bin');
    const many = Object.hasOwn(d ?? {}, 'bins');
    if (one === many) out.push('data has exactly one of bin or bins');
    else if (one && !file(d.bin))
      out.push('data.bin is { file, bytes, sha256 }');
    else if (
      many &&
      !(
        isObj(d.bins) &&
        Object.keys(d.bins).length &&
        Object.values(d.bins).every(file)
      )
    ) {
      out.push('data.bins is { [binId]: { file, bytes, sha256 } }');
    }
    return out;
  },

  bodyAndBrand(c) {
    const out = [];
    if (
      c.body !== null &&
      !sameKeys(c.body, ['stature', 'mass', 'segmentTable'])
    ) {
      out.push('body is null or { stature, mass, segmentTable }');
    }
    if (
      c.brand !== null &&
      !sameKeys(c.brand, ['mark', 'tokens', 'placement'])
    ) {
      out.push('brand is null or { mark, tokens, placement }');
    }
    return out;
  },

  route(c) {
    return MOVEMENT_ROUTES[c.route?.path] === c.id
      ? []
      : [`route.path ${c.route?.path} is not mapped to ${c.id}`];
  },

  stage(c) {
    const s = c.stage;
    const out = [];
    for (const [name, o] of [
      ['stage', s],
      ['model', s?.model],
      ['camera', s?.camera],
      ['light', s?.light],
      ['shadowCamera', s?.light?.shadowCamera],
    ]) {
      if (!sameKeys(o, STAGE_KEYS[name])) {
        out.push(`stage ${name} keys are ${STAGE_KEYS[name].join(', ')}`);
      }
    }
    if (out.length) return out;
    const { model, camera, light, groundSize } = s;
    if (!vec3(model.centre)) out.push('stage model.centre is three numbers');
    if (!vec3(camera.target)) out.push('stage camera.target is three numbers');
    if (!vec3(light.target)) out.push('stage light.target is three numbers');
    for (const [name, v] of [
      ['model.radius', model.radius],
      ['model.boundsRadius', model.boundsRadius],
      ['camera.defaultDistance', camera.defaultDistance],
      ['groundSize', groundSize],
    ]) {
      if (!finite(v) || v <= 0) out.push(`stage ${name} is a number above 0`);
    }
    for (const name of ['defaultAzimuth', 'defaultPolar']) {
      if (!finite(camera[name])) out.push(`stage camera.${name} is a number`);
    }
    const sc = light.shadowCamera;
    if (!Object.values(sc).every(finite)) {
      out.push('stage light.shadowCamera holds six numbers');
    } else if (!(sc.near < sc.far)) {
      out.push('stage light.shadowCamera near is below far');
    }
    return out;
  },
};

// The config files on disk: every folder of src/movements holding a
// movement.js, and the one config each exports.
const ids = readdirSync(MOVEMENTS, { withFileTypes: true })
  .filter((e) => e.isDirectory() && e.name !== '__tests__')
  .map((e) => e.name)
  .filter((id) => existsSync(join(MOVEMENTS, id, 'movement.js')));

const configs = await Promise.all(
  ids.map(async (id) => {
    const mod = await import(`../${id}/movement.js`);
    return [id, Object.values(mod)];
  })
);

// Every module specifier a source file loads statically (`import … from`,
// a bare `import '…'`, `export … from`), read by a parser, so comments,
// quotes and line breaks change nothing. An import() or any use of
// import.meta (an import.meta.glob, say) loads at run time.
function readImports(src) {
  const specs = [];
  let runtime = false;
  const visit = (node) => {
    if (/^(Import|ExportAll|ExportNamed)Declaration$/.test(node.type)) {
      if (node.source) specs.push(node.source.value);
    }
    if (node.type === 'ImportExpression' || node.type === 'MetaProperty') {
      runtime = true;
    }
    for (const [key, value] of Object.entries(node)) {
      if (key === 'loc' || key === 'range') continue;
      for (const child of Array.isArray(value) ? value : [value]) {
        if (child && typeof child.type === 'string') visit(child);
      }
    }
  };
  visit(parse(src, { ecmaVersion: 'latest', sourceType: 'module' }));
  return { specs, runtime };
}
export const importsOf = (src) => readImports(src).specs;

// What a movement.js loads from outside its own constants folder.
export function foreignImports(id, src) {
  const { specs, runtime } = readImports(src);
  const out = specs
    .filter((f) => !f.startsWith(`../../${id}/constants/`))
    .map((f) => `imports ${f}`);
  if (!specs.length) out.push('imports no constants');
  if (runtime) out.push('imports at run time');
  return out;
}

// Every value a movement's constants modules export, by identity.
async function constantsOf(id) {
  const src = readFileSync(join(MOVEMENTS, id, 'movement.js'), 'utf8');
  const own = new Set();
  for (const spec of importsOf(src)) {
    const mod = await import(/* @vite-ignore */ join(MOVEMENTS, id, spec));
    for (const v of Object.values(mod)) {
      if (v && typeof v === 'object') own.add(v);
    }
  }
  return own;
}

describe('the movement configs on disk', () => {
  it('include the squat', () => {
    expect(ids).toContain('squat');
  });

  it.each(configs)('%s exports one config, under its own id', (id, values) => {
    expect(values).toHaveLength(1);
    expect(values[0].id).toBe(id);
  });

  it.each(ids)('%s imports only its own constants', (id) => {
    const src = readFileSync(join(MOVEMENTS, id, 'movement.js'), 'utf8');
    expect(foreignImports(id, src)).toEqual([]);
  });

  describe.each(configs)('%s', (_id, [config]) => {
    it.each(Object.keys(RULES))('passes %s', async (rule) => {
      const extra = rule === 'frozen' ? [await constantsOf(config.id)] : [];
      expect(RULES[rule](config, ...extra)).toEqual([]);
    });

    it('is frozen at the top', () => {
      expect(Object.isFrozen(config)).toBe(true);
    });
  });
});

// A complete, valid config of a made-up movement, then one violation per rule.
const f = (o) => {
  for (const v of Object.values(o)) {
    if (v && typeof v === 'object' && !Object.isFrozen(v)) f(v);
  }
  return Object.freeze(o);
};
const SHA = 'a'.repeat(64);
const SAMPLE = f({
  id: 'squat',
  route: f({ path: '/squat' }),
  page: f({ title: 'T', description: 'D' }),
  data: f({
    manifest: f({ file: 'm.json', bytes: 10, sha256: SHA }),
    bin: f({ file: 'b.bin', bytes: 20, sha256: SHA }),
  }),
  phases: f([f({ index: 0, id: 'p', name: 'P' })]),
  timeline: f({ kind: 'rep', directions: f(['down', 'up']) }),
  muscles: f({ regionNames: f(['R']), regionOf: f([0]), synonyms: f({}) }),
  activation: f({ bands: f([]), heatStops: f([0, 1]), topN: 3 }),
  guide: f({ panes: f([]) }),
  formCheck: f({
    label: 'L',
    items: f([f({ id: 'x', sources: f(['ref1']) })]),
  }),
  metrics: f([]),
  method: f({}),
  references: f([f({ id: 'ref1' })]),
  attribution: f([]),
  equipment: null,
  stage: f({
    model: f({ centre: [0, 1, 0], radius: 1, boundsRadius: 2 }),
    camera: f({
      target: [0, 1, 0],
      defaultAzimuth: 0.5,
      defaultPolar: 1.2,
      defaultDistance: 3,
    }),
    light: f({
      target: [0, 1, 0],
      shadowCamera: f({
        left: -1,
        right: 1,
        top: 2,
        bottom: -1,
        near: 0.5,
        far: 10,
      }),
    }),
    groundSize: 8,
  }),
  layers: f({
    available: f(['muscles', 'skeleton']),
    defaults: f({ muscles: true, skeleton: true }),
    hashKey: 'hide',
  }),
  share: f({ button: 'Copy link', copied: 'Link copied.' }),
  body: null,
  brand: null,
  referencesDoc: 'docs/x/REFERENCES.md',
});

const without = (o, k) => {
  const c = { ...o };
  delete c[k];
  return c;
};
const stageWith = (patch) => ({
  ...SAMPLE,
  stage: { ...SAMPLE.stage, ...patch },
});

// [rule, the broken config, the problem it must report]
const BROKEN = [
  ['keys', without(SAMPLE, 'stage'), 'missing stage'],
  ['keys', without(SAMPLE, 'share'), 'missing share'],
  ['keys', { ...SAMPLE, colour: 'red' }, 'unknown key colour'],
  [
    'frozen',
    { ...SAMPLE, page: { title: 'T', description: 'D' } },
    'not frozen: config.page',
  ],
  [
    'plainData',
    { ...SAMPLE, method: f({ run: () => 1 }) },
    'not plain data: config.method.run',
  ],
  ['documented', SAMPLE, 'undocumented: id', ''],
  [
    'sources',
    {
      ...SAMPLE,
      formCheck: { label: 'L', items: [{ id: 'x', sources: ['nope'] }] },
    },
    'unresolved source nope in config.formCheck.items.0.sources',
  ],
  [
    'sources',
    { ...SAMPLE, references: [{ id: 'ref1' }, { id: 'ref1' }] },
    'duplicate reference id',
  ],
  [
    'sources',
    { ...SAMPLE, references: [{ id: 'ref1' }, { citation: 'C' }] },
    'references.1 has no id',
  ],
  [
    'sources',
    { ...SAMPLE, equipment: { erg: { flywheel: { reference: 'nope' } } } },
    'unresolved reference nope in config.equipment.erg.flywheel.reference',
  ],
  [
    'sources',
    {
      ...SAMPLE,
      references: [{ id: 'ref1', ranges: [{ id: 'spm', reference: 'ref2' }] }],
    },
    'unresolved reference ref2 in config.references.0.ranges.0.reference',
  ],
  [
    'sources',
    { ...SAMPLE, metrics: [{ id: 'm', sources: ['ref1', 'gone'] }] },
    'unresolved source gone in config.metrics.0.sources',
  ],
  [
    'timeline',
    { ...SAMPLE, timeline: { kind: 'loop' } },
    'timeline.kind loop is not rep or cycle',
  ],
  [
    'timeline',
    { ...SAMPLE, timeline: { kind: 'rep', directions: ['down'] } },
    'a rep timeline names its two directions',
  ],
  [
    'timeline',
    {
      ...SAMPLE,
      timeline: {
        kind: 'cycle',
        rates: { min: 16, default: 24, max: 36, step: 4 },
      },
    },
    'a cycle names each phase by its from and to events',
  ],
  [
    'timeline',
    {
      ...SAMPLE,
      phases: [{ from: 'a', to: 'a' }],
      timeline: {
        kind: 'cycle',
        rates: { min: 30, default: 24, max: 36, step: 4 },
      },
    },
    'a cycle has rates { min, default, max, step }',
  ],
  [
    'timeline',
    {
      ...SAMPLE,
      phases: [],
      timeline: {
        kind: 'cycle',
        rates: { min: 16, default: 24, max: 36, step: 4 },
      },
    },
    'a cycle names each phase by its from and to events',
  ],
  [
    'timeline',
    {
      ...SAMPLE,
      phases: [
        { from: 'catch', to: 'finish' },
        { from: 'release', to: 'catch' },
      ],
      timeline: {
        kind: 'cycle',
        rates: { min: 16, default: 24, max: 36, step: 4 },
      },
    },
    "a cycle phase ends on the next phase's from",
  ],
  [
    'timeline',
    {
      ...SAMPLE,
      phases: [{ from: 'catch', to: 'catch' }],
      timeline: {
        kind: 'cycle',
        rates: { min: 16, default: 22, max: 36, step: 4 },
      },
    },
    'a cycle rates.default sits on the step grid from min',
  ],
  [
    'layers',
    {
      ...SAMPLE,
      layers: { available: ['muscles'], defaults: { muscles: true } },
    },
    'layers is { available, defaults, hashKey }',
  ],
  [
    'layers',
    {
      ...SAMPLE,
      layers: {
        available: 'muscles',
        defaults: { muscles: true },
        hashKey: 'hide',
      },
    },
    'layers.available is a list from muscles, skeleton, skin, clothes',
  ],
  [
    'layers',
    {
      ...SAMPLE,
      layers: {
        available: ['muscles', 'fur'],
        defaults: { muscles: true, fur: true },
        hashKey: 'hide',
      },
    },
    'layers.available is a list from muscles, skeleton, skin, clothes',
  ],
  [
    'layers',
    {
      ...SAMPLE,
      layers: {
        available: ['muscles', 'skin'],
        defaults: { muscles: true },
        hashKey: 'hide',
      },
    },
    'layers.defaults is a boolean for each available layer',
  ],
  [
    'layers',
    { ...SAMPLE, layers: { ...SAMPLE.layers, hashKey: 'off' } },
    'layers.hashKey is hide or show',
  ],
  [
    'data',
    {
      ...SAMPLE,
      data: { ...SAMPLE.data, manifest: { file: 'm.json', bytes: 10 } },
    },
    'data.manifest is { file, bytes, sha256 }',
  ],
  [
    'data',
    { ...SAMPLE, data: { ...SAMPLE.data, bins: {} } },
    'data has exactly one of bin or bins',
  ],
  [
    'data',
    {
      ...SAMPLE,
      data: {
        manifest: SAMPLE.data.manifest,
        bins: { body: { file: 'b', bytes: 0, sha256: SHA } },
      },
    },
    'data.bins is { [binId]: { file, bytes, sha256 } }',
  ],
  [
    'bodyAndBrand',
    { ...SAMPLE, body: { mass: 85 } },
    'body is null or { stature, mass, segmentTable }',
  ],
  [
    'bodyAndBrand',
    { ...SAMPLE, brand: 'SplitIQ' },
    'brand is null or { mark, tokens, placement }',
  ],
  [
    'route',
    { ...SAMPLE, route: { path: '/lunge' } },
    'route.path /lunge is not mapped to squat',
  ],
  [
    'stage',
    { ...SAMPLE, stage: without(SAMPLE.stage, 'groundSize') },
    'stage stage keys are model, camera, light, groundSize',
  ],
  [
    'stage',
    stageWith({ model: { centre: [0, 1, 0], radius: 1 } }),
    'stage model keys are centre, radius, boundsRadius',
  ],
  [
    'stage',
    stageWith({ camera: without(SAMPLE.stage.camera, 'defaultPolar') }),
    'stage camera keys are target, defaultAzimuth, defaultPolar, defaultDistance',
  ],
  [
    'stage',
    stageWith({ light: { target: [0, 1, 0] } }),
    'stage light keys are target, shadowCamera',
  ],
  [
    'stage',
    stageWith({
      light: {
        ...SAMPLE.stage.light,
        shadowCamera: without(SAMPLE.stage.light.shadowCamera, 'far'),
      },
    }),
    'stage shadowCamera keys are left, right, top, bottom, near, far',
  ],
  [
    'stage',
    stageWith({ model: { ...SAMPLE.stage.model, centre: [0, 1] } }),
    'stage model.centre is three numbers',
  ],
  [
    'stage',
    stageWith({ camera: { ...SAMPLE.stage.camera, target: [0, NaN, 0] } }),
    'stage camera.target is three numbers',
  ],
  [
    'stage',
    stageWith({ light: { ...SAMPLE.stage.light, target: null } }),
    'stage light.target is three numbers',
  ],
  [
    'stage',
    stageWith({ groundSize: 0 }),
    'stage groundSize is a number above 0',
  ],
  [
    'stage',
    stageWith({ camera: { ...SAMPLE.stage.camera, defaultPolar: '1.2' } }),
    'stage camera.defaultPolar is a number',
  ],
  [
    'stage',
    stageWith({
      light: {
        ...SAMPLE.stage.light,
        shadowCamera: { ...SAMPLE.stage.light.shadowCamera, near: 20 },
      },
    }),
    'stage light.shadowCamera near is below far',
  ],
  [
    'stage',
    stageWith({
      light: {
        ...SAMPLE.stage.light,
        shadowCamera: { ...SAMPLE.stage.light.shadowCamera, top: Infinity },
      },
    }),
    'stage light.shadowCamera holds six numbers',
  ],
];

// [what the movement.js loads, the problem it must report]
const BAD_IMPORTS = [
  [
    "import '../../utils/movementRoute.js';",
    'imports ../../utils/movementRoute.js',
  ],
  ['import { useState } from "react";', 'imports react'],
  [
    "import * as R from '../../row/constants/x.js';",
    'imports ../../row/constants/x.js',
  ],
  ["export { A } from '../../utils/a.js';", 'imports ../../utils/a.js'],
  ["export * from '../../utils/b.js';", 'imports ../../utils/b.js'],
  [
    "import {\n  A,\n  B,\n} from '../../squat/utils/x.js';",
    'imports ../../squat/utils/x.js',
  ],
  ["const m = import('../../squat/constants/a.js');", 'imports at run time'],
  [
    "import {\n  Z, // a comment in the braces\n} from '../../utils/movementRoute.js';",
    'imports ../../utils/movementRoute.js',
  ],
  [
    "import { Y /* } from '../../squat/constants/x.js' */ } from '../../utils/b.js';",
    'imports ../../utils/b.js',
  ],
  [
    "const g = import.meta.glob('../../squat/constants/*.js', { eager: true });",
    'imports at run time',
  ],
  ['export const X = 1;', 'imports no constants'],
];
// A parser refuses a name imported twice, so the config's own import uses a
// name no sample reuses.
const OWN = "import { OWN_A } from '../../squat/constants/a.js';\n";

describe('the import check', () => {
  it('passes a config loading only its own constants', () => {
    expect(
      foreignImports(
        'squat',
        `${OWN}import "../../squat/constants/b.js";\nexport { C } from '../../squat/constants/c.js';`
      )
    ).toEqual([]);
  });

  it.each(BAD_IMPORTS)('catches %j', (line, problem) => {
    const src = problem === 'imports no constants' ? line : `${OWN}${line}`;
    expect(foreignImports('squat', src)).toContain(problem);
  });
});

describe('a synthetic config', () => {
  it.each(Object.keys(RULES))('passes %s when complete', (rule) => {
    expect(RULES[rule](SAMPLE)).toEqual([]);
  });

  it.each(BROKEN)('fails %s: %#', (rule, config, problem, doc) => {
    const problems =
      doc === undefined ? RULES[rule](config) : RULES[rule](config, doc);
    expect(problems).toContain(problem);
    // Every other rule still passes, so each failure is the rule's own. The
    // broken copies are spread, so not frozen, and the documented check reads
    // the real doc: both are left out here. A missing key breaks its readers.
    if (rule === 'keys') return;
    const others = Object.keys(RULES).filter(
      (r) => ![rule, 'frozen', 'documented'].includes(r)
    );
    for (const other of others) {
      expect(RULES[other](config), other).toEqual([]);
    }
  });

  it('covers every rule with at least one broken config', () => {
    expect(new Set(BROKEN.map(([rule]) => rule))).toEqual(
      new Set(Object.keys(RULES))
    );
  });
});
