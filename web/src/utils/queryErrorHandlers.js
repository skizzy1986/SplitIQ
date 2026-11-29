import { captureError } from './sentry.js';

// React Query swallows nothing — it rethrows into the hook — but nothing was
// listening either, so every failed Supabase read/write died in the cache with
// no telemetry. These handlers are wired into the QueryClient's QueryCache and
// MutationCache in dashboardQueryClient.js; they are the reason a broken query
// is now visible.
//
// They live here, apart from the client that wires them, so this logic is
// covered; neither is in main.jsx, which /squat and /row download.

export function handleQueryError(error, query) {
  captureError(error, {
    source: 'react-query',
    kind: 'query',
    queryKey: query?.queryKey,
  });
}

export function handleMutationError(error, _variables, _context, mutation) {
  captureError(error, {
    source: 'react-query',
    kind: 'mutation',
    mutationKey: mutation?.options?.mutationKey,
  });
}
