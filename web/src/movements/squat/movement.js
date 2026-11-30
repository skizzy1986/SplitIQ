// The squat as one movement config: everything the page and the 3D scene need
// to know about the lift, gathered from squat/constants/ without copying it.
// Plain data only (no functions, no React), so a second movement is a second
// file of the same shape. Consumed by squat/SquatApp.jsx, the view-state hook
// and the phase components. The field-by-field contract, shared by every
// movement and checked by movements/__tests__/movementShape.test.js, is
// docs/movements/MOVEMENT_CONFIG.md.
import {
  ROUTE_PATH,
  PAGE_DESCRIPTION,
  PAGE_HEADING,
  PAGE_TITLE,
} from '../../squat/constants/page.js';
import { DATA_ASSET } from '../../squat/constants/dataAsset.js';
import { DIRECTION_NAMES, PHASES } from '../../squat/constants/phases.js';
import {
  REGION_NAMES,
  REGION_OF,
} from '../../squat/constants/muscleRegions.js';
import { MUSCLE_SYNONYMS } from '../../squat/constants/muscleSynonyms.js';
import {
  ACT_BANDS,
  ACT_BASIS,
  ACT_NONE,
  ACT_NOTE,
  HEAT_LEGEND,
  HEAT_STOPS,
  TOP_N,
} from '../../squat/constants/activationBands.js';
import {
  GUIDE_PANES,
  MEASURED_PANE,
  METRICS_INTRO,
  PHASE_GUIDE,
  PHASES_INTRO,
} from '../../squat/constants/guide.js';
import {
  FORM_CHECK,
  FORM_CHECK_LABEL,
} from '../../squat/constants/formCheck.js';
import { METRICS_TABLE } from '../../squat/constants/metricsTable.js';
import { METHOD } from '../../squat/constants/method.js';
import { REFERENCES } from '../../squat/constants/references.js';
import { MV_TABLE } from '../../squat/constants/velocityTable.js';
import { ATTRIBUTION } from '../../squat/constants/attribution.js';
import { BARBELL } from '../../squat/constants/barbell.js';
import { SQUAT_STAGE } from '../../squat/constants/stage.js';
import { SQUAT_LAYERS } from '../../squat/constants/layers.js';
import { SQUAT_SHARE } from '../../squat/constants/share.js';
import { SQUAT_COPY } from '../../squat/constants/copy.js';

export const SQUAT_MOVEMENT = Object.freeze({
  id: 'squat',
  route: Object.freeze({ path: ROUTE_PATH }),
  page: Object.freeze({
    title: PAGE_TITLE,
    description: PAGE_DESCRIPTION,
    heading: PAGE_HEADING,
  }),
  data: DATA_ASSET,
  phases: PHASES,
  timeline: Object.freeze({ kind: 'rep', directions: DIRECTION_NAMES }),
  muscles: Object.freeze({
    regionNames: REGION_NAMES,
    regionOf: REGION_OF,
    synonyms: MUSCLE_SYNONYMS,
  }),
  activation: Object.freeze({
    bands: ACT_BANDS,
    heatStops: HEAT_STOPS,
    topN: TOP_N,
    note: ACT_NOTE,
    basis: ACT_BASIS,
    none: ACT_NONE,
    legend: HEAT_LEGEND,
  }),
  guide: Object.freeze({
    panes: GUIDE_PANES,
    phasesIntro: PHASES_INTRO,
    phaseGuide: PHASE_GUIDE,
    metricsIntro: METRICS_INTRO,
    measuredPane: MEASURED_PANE,
  }),
  formCheck: Object.freeze({ label: FORM_CHECK_LABEL, items: FORM_CHECK }),
  metrics: METRICS_TABLE,
  method: METHOD,
  references: REFERENCES,
  velocity: MV_TABLE,
  attribution: ATTRIBUTION,
  equipment: Object.freeze({ bar: BARBELL }),
  stage: SQUAT_STAGE,
  layers: SQUAT_LAYERS,
  share: SQUAT_SHARE,
  copy: SQUAT_COPY,
  // The squat page reads no body figures and carries no brand (#758).
  body: null,
  brand: null,
  // The cited sources every reference range in this config is checked against.
  referencesDoc: 'docs/squat/REFERENCES.md',
});
