import manifestUrl from './assets/squat-manifest.json?url';
import { useCapabilities } from './hooks/useCapabilities.js';
import { createAnatomyWorker } from './workers/createAnatomyWorker.js';
import { summariseRep } from './utils/repSummary.js';
import {
  formatSquatHash,
  parseSquatHash,
  shareState,
  shareUrl,
} from './utils/squatHash.js';
import { SQUAT_MOVEMENT } from '../movements/squat/movement.js';
import { REP_TIMELINE } from '../tool/timeline/rep.js';
import ToolApp from '../tool/ToolApp.jsx';

export const PAGE_TITLE = SQUAT_MOVEMENT.page.title;
export const PAGE_DESCRIPTION = SQUAT_MOVEMENT.page.description;

// The /squat URL grammar, made once: useHashState re-subscribes when it changes.
const GRAMMAR = {
  parse: parseSquatHash,
  format: formatSquatHash,
  shareState,
  shareUrl,
};

// The squat's page: the shared shell (tool/ToolApp.jsx) handed the squat's
// config and the seams bound to squat/. Capabilities are read here, through
// the squat's own path, which the tests that render this page mock.
// `loadScene` is the seam to the three.js chunk; tests pass a fake scene.
export default function SquatApp({ loadScene } = {}) {
  const capabilities = useCapabilities();
  return (
    <ToolApp
      movement={SQUAT_MOVEMENT}
      manifestUrl={manifestUrl}
      capabilities={capabilities}
      createWorker={createAnatomyWorker}
      summarise={summariseRep}
      timeline={REP_TIMELINE}
      grammar={GRAMMAR}
      loadScene={loadScene}
    />
  );
}
