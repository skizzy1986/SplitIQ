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
// before R11 is byte-identical. The exports keep their pre-#758 names.
const SQUAT_HASH = createHashGrammar({
  path: '/squat',
  guidePanes: ['phases', 'metrics', 'measured', 'method', 'sources'],
  tabs: ['angles', 'moments', 'force', 'act', 'len'],
  layers: {
    ids: SQUAT_LAYERS.available,
    hashKey: SQUAT_LAYERS.hashKey,
    defaults: SQUAT_LAYERS.defaults,
  },
});

export const {
  parse: parseSquatHash,
  format: formatSquatHash,
  shareState,
  shareUrl,
  camToPose,
  poseToCam,
  LAYER_IDS,
  GUIDE_PANE_IDS,
  GRAPH_TAB_IDS,
  MUSCLE_SLUG_RE,
  T_MAX,
  CAM_LIMITS,
} = SQUAT_HASH;
