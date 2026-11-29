import { useMutation, useQueryClient } from '@tanstack/react-query';
import { invalidateSessionQueries } from '../utils/invalidateSessionQueries.js';
import { rateMySession } from '../utils/rateMySession.js';

// The key carries no value: queryErrorHandlers.js sends it to Sentry (H 42).
const RATE_KEY = ['rateSession'];

// Rate a completed session (#819 S6). The writer never throws; a saved rating
// refreshes every session query, so load and the log update everywhere.
export function useRateSession() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: RATE_KEY,
    mutationFn: ({ id, rpe, avgHr }) => rateMySession(id, rpe, { avgHr }),
    onSuccess: (result) => {
      if (result?.ok) invalidateSessionQueries(queryClient);
    },
  });
}
