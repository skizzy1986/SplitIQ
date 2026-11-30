import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { SQUAT_MOVEMENT } from '../movement.js';
import { LAYER_IDS } from '../../../squat/utils/squatHash.js';
import {
  PAGE_DESCRIPTION,
  PAGE_HEADING,
  PAGE_TITLE,
  ROUTE_PATH,
} from '../../../squat/constants/page.js';
import { DATA_ASSET } from '../../../squat/constants/dataAsset.js';
import { DIRECTION_NAMES, PHASES } from '../../../squat/constants/phases.js';
import {
  REGION_NAMES,
  REGION_OF,
} from '../../../squat/constants/muscleRegions.js';
import { MUSCLE_SYNONYMS } from '../../../squat/constants/muscleSynonyms.js';
import {
  ACT_BANDS,
  ACT_BASIS,
  ACT_NONE,
  ACT_NOTE,
  HEAT_LEGEND,
  HEAT_STOPS,
  STALE_LINK,
  TOP_N,
} from '../../../squat/constants/activationBands.js';
import {
  GUIDE_PANES,
  MEASURED_PANE,
  METRICS_INTRO,
  PHASE_GUIDE,
  PHASES_INTRO,
} from '../../../squat/constants/guide.js';
import {
  FORM_CHECK,
  FORM_CHECK_LABEL,
} from '../../../squat/constants/formCheck.js';
import { METRICS_TABLE } from '../../../squat/constants/metricsTable.js';
import { METHOD } from '../../../squat/constants/method.js';
import { REFERENCES } from '../../../squat/constants/references.js';
import { MV_TABLE } from '../../../squat/constants/velocityTable.js';
import { ATTRIBUTION } from '../../../squat/constants/attribution.js';
import { BARBELL } from '../../../squat/constants/barbell.js';
import { SQUAT_STAGE } from '../../../squat/constants/stage.js';
import { SQUAT_LAYERS } from '../../../squat/constants/layers.js';
import { SQUAT_SHARE } from '../../../squat/constants/share.js';
import { SQUAT_COPY } from '../../../squat/constants/copy.js';
import * as SHARE from '../../../squat/constants/share.js';
import { SCENE_STYLE } from '../../../anatomy/constants/sceneStyle.js';
import {
  canonicalMovementUrl,
  movementForPath,
} from '../../../utils/movementRoute.js';

const ROOT = process.cwd();

// Every value reachable from the config, with its path, for the plain-data walk.
function walk(value, path, out) {
  out.push([path, value]);
  if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) walk(v, `${path}.${k}`, out);
  }
  return out;
}

describe('SQUAT_MOVEMENT', () => {
  it('is plain data all the way down: objects, arrays and primitives only', () => {
    const odd = walk(SQUAT_MOVEMENT, 'SQUAT_MOVEMENT', []).filter(
      ([, v]) =>
        !(
          v === null ||
          ['string', 'number', 'boolean'].includes(typeof v) ||
          Array.isArray(v) ||
          (typeof v === 'object' &&
            Object.getPrototypeOf(v) === Object.prototype)
        )
    );
    expect(odd.map(([p]) => p)).toEqual([]);
  });

  it('is frozen, and so is every wrapper it builds', () => {
    expect(Object.isFrozen(SQUAT_MOVEMENT)).toBe(true);
    for (const key of [
      'route',
      'page',
      'timeline',
      'muscles',
      'activation',
      'guide',
      'formCheck',
      'equipment',
      'layers',
    ]) {
      expect(Object.isFrozen(SQUAT_MOVEMENT[key]), key).toBe(true);
    }
  });

  // Since 5d the page's switches read this config's list (#758 D10), so the
  // squat names its layers in two places: this config and the share link's
  // ids. They stay in step, and the switches keep no list of their own.
  it('lists the same layers as the share link, and the switches read them from here', () => {
    expect(SQUAT_LAYERS.available).toEqual(LAYER_IDS);
    const switches = readFileSync(
      join(process.cwd(), 'src/tool/components/ViewOptions.jsx'),
      'utf8'
    );
    expect(switches).not.toMatch(/const LAYERS = \[/);
    expect(switches).toMatch(/movement\.layers\.available/);
    expect(Object.keys(SQUAT_MOVEMENT.copy.layerNames)).toEqual(
      SQUAT_LAYERS.available
    );
  });

  // Identity, not equality: the config re-exports the constants modules; it
  // never copies them, so there is one source for every value (D-a).
  it('re-exports each constant itself, not a copy', () => {
    const M = SQUAT_MOVEMENT;
    expect(M.id).toBe('squat');
    expect(M.route.path).toBe(ROUTE_PATH);
    expect(M.page.title).toBe(PAGE_TITLE);
    expect(M.page.description).toBe(PAGE_DESCRIPTION);
    expect(M.page.heading).toBe(PAGE_HEADING);
    expect(M.data).toBe(DATA_ASSET);
    expect(M.phases).toBe(PHASES);
    expect(M.timeline.directions).toBe(DIRECTION_NAMES);
    expect(M.muscles.regionNames).toBe(REGION_NAMES);
    expect(M.muscles.regionOf).toBe(REGION_OF);
    expect(M.muscles.synonyms).toBe(MUSCLE_SYNONYMS);
    expect(M.activation.bands).toBe(ACT_BANDS);
    expect(M.activation.heatStops).toBe(HEAT_STOPS);
    expect(M.activation.topN).toBe(TOP_N);
    expect(M.activation.note).toBe(ACT_NOTE);
    expect(M.activation.basis).toBe(ACT_BASIS);
    expect(M.activation.none).toBe(ACT_NONE);
    expect(M.activation.legend).toBe(HEAT_LEGEND);
    expect(M.guide.panes).toBe(GUIDE_PANES);
    expect(M.guide.phasesIntro).toBe(PHASES_INTRO);
    expect(M.guide.phaseGuide).toBe(PHASE_GUIDE);
    expect(M.guide.metricsIntro).toBe(METRICS_INTRO);
    expect(M.guide.measuredPane).toBe(MEASURED_PANE);
    expect(M.formCheck.label).toBe(FORM_CHECK_LABEL);
    expect(M.formCheck.items).toBe(FORM_CHECK);
    expect(M.metrics).toBe(METRICS_TABLE);
    expect(M.method).toBe(METHOD);
    expect(M.references).toBe(REFERENCES);
    expect(M.velocity).toBe(MV_TABLE);
    expect(M.attribution).toBe(ATTRIBUTION);
    expect(M.equipment.bar).toBe(BARBELL);
    expect(M.stage).toBe(SQUAT_STAGE);
    expect(M.layers).toBe(SQUAT_LAYERS);
    expect(M.body).toBeNull();
    expect(M.brand).toBeNull();
    expect(M.referencesDoc).toBe('docs/squat/REFERENCES.md');
    expect(M.share).toBe(SQUAT_SHARE);
    expect(M.copy.staleLink).toBe(STALE_LINK);
  });

  // 5c (#758): the share strings by role, each the constant itself. 5d (D10):
  // copy is the squat's copy module itself, the stale-link line still in it.
  it('carries the share strings by role, and the squat copy module as copy', () => {
    const S = SQUAT_MOVEMENT.share;
    expect(S).toEqual({
      title: SHARE.SHARE_TITLE,
      button: SHARE.SHARE_BUTTON,
      buttonLabel: SHARE.SHARE_BUTTON_LABEL,
      waiting: SHARE.SHARE_WAITING,
      copied: SHARE.SHARE_COPIED,
      blocked: SHARE.SHARE_BLOCKED,
      unavailable: SHARE.SHARE_UNAVAILABLE,
      fieldLabel: SHARE.SHARE_FIELD_LABEL,
      close: SHARE.SHARE_CLOSE,
      copiedMs: SHARE.SHARE_COPIED_MS,
    });
    expect(Object.isFrozen(S)).toBe(true);
    expect(SQUAT_MOVEMENT.copy).toBe(SQUAT_COPY);
    expect(SQUAT_MOVEMENT.copy.staleLink).toBe(STALE_LINK);
    expect(Object.isFrozen(SQUAT_MOVEMENT.copy)).toBe(true);
  });

  // The squat's stage repeats the scene style's numbers, which stay the
  // scene's default: the same literals, the one expression, bit for bit.
  it.each(['dark', 'light'])(
    'stands the squat where the %s scene style does, number for number',
    (theme) => {
      const st = SCENE_STYLE[theme];
      const { target, defaultAzimuth, defaultPolar, defaultDistance } =
        st.camera;
      const style = {
        model: st.model,
        camera: { target, defaultAzimuth, defaultPolar, defaultDistance },
        light: {
          target: st.lights.key.target,
          shadowCamera: st.lights.key.shadowCamera,
        },
        groundSize: st.groundSize,
      };
      const a = walk(SQUAT_MOVEMENT.stage, 'stage', []);
      const b = walk(style, 'stage', []);
      expect(a.map(([p]) => p)).toEqual(b.map(([p]) => p));
      a.forEach(([path, v], i) => {
        if (typeof v === 'number')
          expect(Object.is(v, b[i][1]), path).toBe(true);
      });
      expect(a.filter(([, v]) => typeof v === 'number')).toHaveLength(21);
    }
  );

  it('freezes the stage and every object in it', () => {
    const S = SQUAT_MOVEMENT.stage;
    for (const o of [S, S.model, S.camera, S.light, S.light.shadowCamera]) {
      expect(Object.isFrozen(o)).toBe(true);
    }
  });

  it('names the two halves of the rep, in the order of the activation series', () => {
    expect(Object.isFrozen(SQUAT_MOVEMENT.timeline)).toBe(true);
    expect(Object.keys(SQUAT_MOVEMENT.timeline)).toEqual([
      'kind',
      'directions',
    ]);
    expect(SQUAT_MOVEMENT.timeline.kind).toBe('rep');
    expect(SQUAT_MOVEMENT.timeline.directions).toEqual(['lowering', 'drive']);
  });

  // #442: the phases reach the page through this config. Tests may still
  // import the constant, to pin the data itself.
  it('is the only way shipped code outside the constants reads the phases', () => {
    const SPECIFIER = /(?:\bfrom|\bimport)\s*\(?\s*['"]([^'"]+)['"]/g;
    const PHASES_FILE = join(ROOT, 'src/squat/constants/phases.js');
    const ALLOWED = ['src/squat/constants/', 'src/movements/squat/'];
    const files = readdirSync(join(ROOT, 'src'), {
      recursive: true,
      withFileTypes: true,
    })
      .filter((entry) => entry.isFile() && /\.(js|jsx|mjs)$/.test(entry.name))
      .map((entry) => join(entry.parentPath, entry.name))
      .filter((file) => !/__tests__|\.test\./.test(file));
    expect(files.length).toBeGreaterThan(100);
    const importers = files
      .filter((file) =>
        [...readFileSync(file, 'utf8').matchAll(SPECIFIER)].some(
          ([, specifier]) =>
            specifier.startsWith('.') &&
            resolve(dirname(file), specifier) === PHASES_FILE
        )
      )
      .map((file) => relative(ROOT, file).split(sep).join('/'));
    expect(importers).toEqual(['src/movements/squat/movement.js']);
    expect(
      importers.every((file) => ALLOWED.some((dir) => file.startsWith(dir)))
    ).toBe(true);
  });

  it('carries the bar the scene drew before the extraction', () => {
    const fixture = JSON.parse(
      readFileSync(
        join(ROOT, 'src/anatomy/scene/__tests__/fixtures/barbell-squat.json'),
        'utf8'
      )
    );
    expect(SQUAT_MOVEMENT.equipment).toEqual(fixture.input);
  });

  // RouteRoot keeps its own '/squat' (dashboard first paint); the two must agree.
  it('names the route the dashboard router recognises', () => {
    const path = SQUAT_MOVEMENT.route.path;
    expect(movementForPath(path)).toBe(SQUAT_MOVEMENT.id);
    expect(movementForPath(`${path}/`)).toBe(SQUAT_MOVEMENT.id);
    expect(canonicalMovementUrl({ pathname: path })).toBeNull();
    expect(
      canonicalMovementUrl({
        pathname: `${path}/`,
        search: '?a=1',
        hash: '#t=1',
      })
    ).toBe(`${path}?a=1#t=1`);
  });

  // Two layers, both on, and a link lists the ones that are off: the layer
  // state and hash every shared /squat link was written with (#758).
  it('draws muscles and the skeleton, both on, and hides them through the link', () => {
    expect(SQUAT_MOVEMENT.layers).toEqual({
      available: ['muscles', 'skeleton'],
      defaults: { muscles: true, skeleton: true },
      hashKey: 'hide',
    });
    for (const o of [
      SQUAT_LAYERS,
      SQUAT_LAYERS.available,
      SQUAT_LAYERS.defaults,
    ]) {
      expect(Object.isFrozen(o)).toBe(true);
    }
  });

  it('is documented field by field', () => {
    const doc = readFileSync(
      join(ROOT, '../docs/movements/MOVEMENT_CONFIG.md'),
      'utf8'
    );
    const missing = Object.keys(SQUAT_MOVEMENT).filter(
      (k) => !doc.includes(`\`${k}\``)
    );
    expect(missing).toEqual([]);
  });
});
