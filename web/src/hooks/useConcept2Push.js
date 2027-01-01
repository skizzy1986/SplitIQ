import { useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../supabaseClient.js';

// Every answer concept2-push gives as HTTP 200 (supabase/functions/
// concept2-push/handler.ts). Anything else is a contract break and throws.
export const CONCEPT2_PUSH_STATUSES = [
  'sent',
  'refused',
  'in_flight',
  'not_connected',
  'reconnect_required',
  'failed',
];

// The function's own Concept2 call is bounded at 10 s, plus one forced
// refresh and one retry; past this the browser stops waiting. The server
// still finishes, and the pushes refetch shows how.
const PUSH_TIMEOUT_MS = 60_000;

function deviceTimeZone() {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

function timeoutSignal() {
  const { AbortSignal: Signal } = globalThis;
  return typeof Signal?.timeout === 'function'
    ? Signal.timeout(PUSH_TIMEOUT_MS)
    : undefined;
}

// One send, on the user's tap. retry:false: the app default would retry a
// network failure, and a send is never repeated without a tap (#1002 AC9).
export function useConcept2Push() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: ['concept2', 'push'],
    retry: false,
    mutationFn: async (sessionId) => {
      // functions.invoke takes an AbortSignal (Context7 /supabase/supabase-js,
      // FunctionInvokeOptions.signal, as cited in useStravaActivity.js).
      const { data, error } = await supabase.functions.invoke('concept2-push', {
        body: { session_id: sessionId, timezone: deviceTimeZone() },
        signal: timeoutSignal(),
      });
      if (error) throw error;
      if (!data || !CONCEPT2_PUSH_STATUSES.includes(data.status)) {
        throw new Error('concept2-push: unexpected response status');
      }
      return data;
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['concept2', 'pushes'] });
      queryClient.invalidateQueries({ queryKey: ['concept2', 'connection'] });
    },
  });
}
