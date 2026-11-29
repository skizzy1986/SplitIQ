import { SCENE_STYLE } from '../../anatomy/constants/sceneStyle.js';
import { fromDegrees, toDegrees } from '../../anatomy/utils/cameraPose.js';

// A movement page's share-link grammar (#758 D4). A link is public from the
// moment it is sent, so each instance is a contract: the squat's is pinned by
// shareLinks.golden.test.jsx, and any change to the write order below is a
// breaking change.
//
// Deep-link state rides in the hash so the Vercel catch-all rewrite never has
// to know about it: #guide=metrics&t=1.60&tab=moments&paused. Unknown keys and
// malformed values are dropped rather than trusted, so a row-only key such as
// `spm` on /squat is dropped like any other unknown key.
//
// The shell is movement-neutral: the movement hands it its panes, tabs, layers
// and extra keys; it never imports a movement.

// `m` is a muscle slug, validated by shape only. The tool resolves it against
// the manifest itself and reports a dead link.
export const MUSCLE_SLUG_RE = /^[a-z0-9-]{1,64}$/;

// Seconds. Past the clip's end a time clamps to the last frame; this cap keeps
// a hand-typed time of hundreds of digits from parsing as Infinity, which
// would otherwise drop the key and open on frame 0.
export const T_MAX = 600;

// The scene's own limits, not cameraMath's wider defaults. Identical in both
// themes (SCENE_STYLE.light spreads the same BASE), so no scene is needed to
// clean a link: a device without 3D re-emits exactly what it was given.
const { minPolar, maxPolar, minDistance, maxDistance } =
  SCENE_STYLE.light.camera;
export const CAM_LIMITS = { minPolar, maxPolar, minDistance, maxDistance };

const CAM_RE = /^-?\d{1,4}(\.\d+)?,\d{1,3}(\.\d+)?,\d{1,2}(\.\d+)?$/;

export const camToPose = (cam) => (cam ? fromDegrees(cam, CAM_LIMITS) : null);

export const poseToCam = (pose) => (pose ? toDegrees(pose, CAM_LIMITS) : null);

/** Degrees in, cleaned degrees out: az wrapped, pol and dist clamped. */
const cleanCam = (cam) =>
  cam && [cam.az, cam.pol, cam.dist].every((v) => Number.isFinite(v))
    ? poseToCam(camToPose(cam))
    : null;

/**
 * One movement's grammar. Keys are written in a fixed order:
 * guide, t, <extras in declared order>, tab, m, paused, cam, <hashKey>, heat.
 *
 * `layers.hashKey` is 'hide' (the layers that are off; written when any is)
 * or 'show' (the layers that are on; written only when they differ from
 * `layers.defaults`). The parsed state names the list after its key.
 * Each extra is `{ key, parse }`: `parse(text)` returns the value, or
 * null/undefined to drop it. A value is re-validated through `parse` before
 * it is written, so format is safe on unclean input.
 */
export function createHashGrammar({
  path,
  guidePanes,
  tabs,
  layers: { ids, hashKey, defaults },
  extras = [],
}) {
  const show = hashKey === 'show';
  const shownByDefault = ids.filter((id) => defaults[id]).join();

  // A closed set in the ids' own order. `hide` drops an empty list (nothing
  // is off); `show` drops the default list, and keeps an empty one.
  // `includes` is duck-typed on purpose: it is what /squat links have always
  // been cleaned with, so unclean input formats exactly as before.
  const cleanLayers = (list) => {
    const out = ids.filter((id) => list?.includes(id));
    if (show) return !list || out.join() === shownByDefault ? null : out;
    return out.length ? out : null;
  };

  // An extra's `parse` returns null or undefined for no value; both read as
  // absent wherever the value is tested (`!= null`).
  const extra = (x, v) => (v == null ? null : x.parse(String(v)));

  const empty = () => {
    const out = { guide: null, t: null };
    for (const x of extras) out[x.key] = null;
    return Object.assign(out, {
      tab: null,
      m: null,
      paused: false,
      cam: null,
      [hashKey]: null,
      heat: false,
    });
  };

  function parse(hash) {
    const out = empty();
    const body = (hash || '').replace(/^#/, '');
    if (!body) return out;
    for (const part of body.split('&')) {
      const eq = part.indexOf('=');
      const key = eq === -1 ? part : part.slice(0, eq);
      const raw = eq === -1 ? '' : part.slice(eq + 1);
      let value;
      try {
        value = decodeURIComponent(raw);
      } catch {
        // A malformed escape is a hand-edited URL, not an error worth reporting.
        continue;
      }
      const x = extras.find((e) => e.key === key);
      if (key === 'guide' && guidePanes.includes(value)) out.guide = value;
      else if (key === 'tab' && tabs.includes(value)) out.tab = value;
      else if (key === 't' && /^\d+(\.\d+)?$/.test(value)) {
        out.t = Math.min(T_MAX, Number(value));
      } else if (key === 'm' && MUSCLE_SLUG_RE.test(value)) out.m = value;
      else if (key === 'paused') out.paused = true;
      else if (key === 'cam' && CAM_RE.test(value)) {
        // Atomic: a half-valid pose is ignored whole, never half-applied.
        const [az, pol, dist] = value.split(',').map(Number);
        out.cam = cleanCam({ az, pol, dist });
      } else if (key === hashKey) {
        const list = cleanLayers(value.split(','));
        if (list) out[hashKey] = list;
      } else if (key === 'heat' && (value === '' || value === '1')) {
        out.heat = true;
      } else if (x) {
        const v = extra(x, value);
        if (v != null) out[key] = v;
      }
    }
    return out;
  }

  // Re-validates every field, so it is safe on unclean input.
  function format(state = {}) {
    const { guide, t, tab, m, paused, cam, heat } = state;
    const parts = [];
    if (guide && guidePanes.includes(guide)) parts.push(`guide=${guide}`);
    if (typeof t === 'number' && Number.isFinite(t) && t >= 0) {
      parts.push(`t=${Math.min(T_MAX, t).toFixed(2)}`);
    }
    for (const x of extras) {
      const v = extra(x, state[x.key]);
      if (v != null) parts.push(`${x.key}=${v}`);
    }
    if (tab && tabs.includes(tab)) parts.push(`tab=${tab}`);
    if (typeof m === 'string' && MUSCLE_SLUG_RE.test(m)) parts.push(`m=${m}`);
    if (paused) parts.push('paused');
    const c = cleanCam(cam);
    if (c) parts.push(`cam=${c.az},${c.pol},${c.dist.toFixed(2)}`);
    const l = cleanLayers(state[hashKey]);
    if (l) parts.push(`${hashKey}=${l.join(',')}`);
    if (heat) parts.push('heat');
    return parts.length ? `#${parts.join('&')}` : '';
  }

  /**
   * The state a Copy press shares: the live view, not the address bar.
   * Defaults are left out, so an untouched view is the bare path. The guide
   * pane is never shared from the button (it is closed whenever the button
   * can be pressed). `scenePose` is the scene's own pose (null with no 3D),
   * and `carriedCam` the camera a link arrived with, re-emitted when there is
   * no scene to read. Extra keys pass through, re-validated.
   */
  function shareState({
    frame,
    t,
    m = null,
    tab = null,
    layers,
    heatmap,
    scenePose = null,
    carriedCam = null,
    ...rest
  }) {
    const moved = frame > 0;
    let cam = carriedCam;
    if (scenePose) cam = scenePose.home ? null : poseToCam(scenePose);
    const out = { guide: null, t: moved ? t : null };
    for (const x of extras) out[x.key] = extra(x, rest[x.key]);
    return Object.assign(out, {
      tab,
      m,
      paused: moved,
      cam: cleanCam(cam),
      [hashKey]: layers
        ? cleanLayers(ids.filter((id) => !layers[id] !== show))
        : null,
      heat: !!heatmap,
    });
  }

  /** Origin plus the path plus the hash: any query string is dropped. */
  const shareUrl = (origin, state) => `${origin}${path}${format(state)}`;

  // The four functions only (D4 as amended at #884): the constants and the
  // camera functions are this module's own exports, and the panes, tabs and
  // layer ids are the caller's own inputs.
  return { parse, format, shareState, shareUrl };
}
