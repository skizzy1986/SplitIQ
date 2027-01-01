// The URL half of the Concept2 OAuth return (#1002): no messages, so App.jsx
// and MobileApp.jsx can tell a return happened without bundling its words
// into first paint. concept2Callback.js re-exports both functions.

const PARAMS = ['concept2', 'reason'];

function hashQuery(hash) {
  const i = (hash || '').indexOf('?');
  return new URLSearchParams(i >= 0 ? hash.slice(i + 1) : '');
}

// Reads both location.search and the query tail of the hash, as
// readStravaCallback does.
export function readConcept2Callback(location) {
  if (!location) return null;
  const search = new URLSearchParams(location.search || '');
  const hash = hashQuery(location.hash);
  const status = search.get('concept2') ?? hash.get('concept2');
  if (status !== 'connected' && status !== 'error') return null;
  return { status, reason: search.get('reason') ?? hash.get('reason') ?? null };
}

// Strip the params so a refresh does not replay the notice.
export function clearConcept2CallbackFromUrl(win) {
  if (!win?.location || !win.history?.replaceState) return;
  const { pathname, search, hash } = win.location;

  const nextSearch = new URLSearchParams(search || '');
  PARAMS.forEach((p) => nextSearch.delete(p));

  const i = (hash || '').indexOf('?');
  let nextHash = hash || '';
  if (i >= 0) {
    const params = hashQuery(hash);
    PARAMS.forEach((p) => params.delete(p));
    const rest = params.toString();
    nextHash = `${hash.slice(0, i)}${rest ? `?${rest}` : ''}`;
  }

  const qs = nextSearch.toString();
  win.history.replaceState(
    null,
    '',
    `${pathname}${qs ? `?${qs}` : ''}${nextHash}`
  );
}
