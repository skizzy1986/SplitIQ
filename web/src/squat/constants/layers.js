// The squat's mesh layers, handed to the page through
// movements/squat/movement.js (layers): which switches the page shows, what
// each starts as, and how a share link records them. The squat draws muscles
// and the skeleton, both on; a link lists the layers that are off under
// `hide` (squat/utils/squatHash.js, pinned by shareLinks.golden.test.jsx).
export const SQUAT_LAYERS = Object.freeze({
  available: Object.freeze(['muscles', 'skeleton']),
  defaults: Object.freeze({ muscles: true, skeleton: true }),
  hashKey: 'hide',
});
