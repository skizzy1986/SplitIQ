import { QueryClient, QueryCache, MutationCache } from '@tanstack/react-query';
import { handleQueryError, handleMutationError } from './queryErrorHandlers.js';

// The dashboard's react-query client. It lives here, not in the entry file,
// so that /squat and /row do not download react-query (#467), and so that this
// logic is covered: main.jsx is excluded from the coverage denominator.
//
// The caches are where Supabase failures surface. Without the two handlers
// every hook that throws into react-query dies there unreported; see
// queryErrorHandlers.js.
export function createDashboardQueryClient() {
  return new QueryClient({
    queryCache: new QueryCache({ onError: handleQueryError }),
    mutationCache: new MutationCache({ onError: handleMutationError }),
    defaultOptions: {
      queries: {
        staleTime: 60_000,
        // Reads DO report to Sentry through the QueryCache sink; the
        // read-vs-write asymmetry once observed was this retry's backoff
        // delaying onError, not a swallowed error. Investigated and closed in
        // #276; the mutation path simply has no retry override, so it lands
        // near-instantly.
        retry: 2,
        refetchOnWindowFocus: false,
      },
    },
  });
}
