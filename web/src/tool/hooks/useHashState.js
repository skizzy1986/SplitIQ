import { useCallback, useEffect, useState } from 'react';

// A movement's deep-link state (#guide=…&t=…&tab=…&paused) as React state,
// read and written through its hash grammar (tool/utils/hashGrammar.js).
// Pass a grammar created once at module scope. Updates replace the history
// entry rather than pushing one, so opening and closing the guide does not
// turn the Back button into an undo stack.
//
// `arrival` counts navigations INTO the page (a pasted link, a hand edit): 0
// at mount, +1 per hashchange. replaceState never fires hashchange, so the
// tool's own writes never count, and a consumer that re-applies the whole
// link on a new arrival cannot be fed its own output back.
export function useHashState({ parse, format }) {
  const [state, setState] = useState(() => parse(window.location.hash));
  const [arrival, setArrival] = useState(0);

  useEffect(() => {
    const onHash = () => {
      setState(parse(window.location.hash));
      setArrival((n) => n + 1);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, [parse]);

  // Called on every camera gesture (clear-on-change), so a patch that changes
  // nothing returns the same state object, which React skips re-rendering,
  // and writes nothing. Idempotent, so StrictMode's doubled updater is safe.
  const update = useCallback(
    (patch) => {
      setState((prev) => {
        if (Object.keys(patch).every((k) => Object.is(prev[k], patch[k]))) {
          return prev;
        }
        const next = { ...prev, ...patch };
        const hash = format(next);
        const { pathname, search, hash: current } = window.location;
        if (hash !== (current === '#' ? '' : current)) {
          window.history.replaceState(
            window.history.state,
            '',
            `${pathname}${search}${hash}`
          );
        }
        return next;
      });
    },
    [format]
  );

  return [state, update, arrival];
}
