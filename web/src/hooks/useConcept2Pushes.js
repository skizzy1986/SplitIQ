import { useQuery } from '@tanstack/react-query';
import { supabase } from '../supabaseClient.js';
import { useSessionOwner } from './useSessionOwner.js';

// concept2_pushes: one row per session ever claimed for a send, select-only
// for its owner (migration 035). No row means "Not sent".
const COLUMNS =
  'session_id, status, c2_result_id, sent_at, duplicate, last_error_code, attempt_started_at';

const EMPTY = new Map();

export function useConcept2Pushes({ enabled = true } = {}) {
  const actorId = useSessionOwner();
  const query = useQuery({
    queryKey: ['concept2', 'pushes', actorId],
    enabled: enabled && !!actorId,
    queryFn: async ({ signal }) => {
      const { data, error } = await supabase
        .from('concept2_pushes')
        .select(COLUMNS)
        .eq('user_id', actorId)
        .abortSignal(signal);
      if (error) throw error;
      return data ?? [];
    },
    staleTime: 30_000,
  });
  const pushes = query.data
    ? new Map(query.data.map((row) => [row.session_id, row]))
    : EMPTY;
  return { ...query, pushes };
}
