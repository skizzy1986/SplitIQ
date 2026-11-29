import { createHashGrammar } from '../../tool/utils/hashGrammar.js';
import { SQUAT_LAYERS } from '../constants/layers.js';

// The /squat URL grammar: the squat's instance of the shell's hash grammar
// (tool/utils/hashGrammar.js, #758). A link is public from the moment it is
// sent, so this module is a contract: shareLinks.golden.test.jsx pins what
// existing links open, and any change to it is a breaking change.
//
// Path /squat, no extra keys, and `hide` for the layers that are off, so the
// write order is exactly R11's: guide, t, tab, m, paused, cam, hide, heat.
// The first five keys keep the order R8 wrote them in, so every link sent
// before R11 is byte-identical. The exports keep their pre-#758 names: the
// grammar's four functions, this file's panes, tabs and layer ids, and the
// shell's constants and camera functions re-exported.
export const GUIDE_PANE_IDS = [
  'phases',
  'metrics',
  'measured',
  'method',
  'sources',
];
export const GRAPH_TAB_IDS = ['angles', 'moments', 'force', 'act', 'len'];
export const LAYER_IDS = SQUAT_LAYERS.available;

export {
  CAM_LIMITS,
  camToPose,
  MUSCLE_SLUG_RE,
  poseToCam,
  T_MAX,
} from '../../tool/utils/hashGrammar.js';

export const {
  parse: parseSquatHash,
  format: formatSquatHash,
  shareState,
  shareUrl,
} = createHashGrammar({
  path: '/squat',
  guidePanes: GUIDE_PANE_IDS,
  tabs: GRAPH_TAB_IDS,
  layers: { ...SQUAT_LAYERS, ids: LAYER_IDS },
});
