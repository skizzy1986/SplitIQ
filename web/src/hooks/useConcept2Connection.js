import { useQuery } from '@tanstack/react-query';
import { supabase } from '../supabaseClient.js';
import { useSessionOwner } from './useSessionOwner.js';

// concept2_connections: one row per connected user, readable through an
// owner SELECT policy (migration 035). No row means not connected, so
// .maybeSingle() resolves to null rather than rejecting. The credential lives
// in concept2_tokens, which the browser cannot read at all (#1002 AC11).
//
// A failed read is not "not connected": the panel checks isError first.
const COLUMNS = 'user_id, weight_class, connected_at, needs_reconnect';

export function useConcept2Connection({ enabled = true } = {}) {
  const actorId = useSessionOwner();
  const query = useQuery({
    queryKey: ['concept2', 'connection', actorId],
    enabled: enabled && !!actorId,
    queryFn: async ({ signal }) => {
      const { data, error } = await supabase
        .from('concept2_connections')
        .select(COLUMNS)
        .eq('user_id', actorId)
        .abortSignal(signal)
        .maybeSingle();
      if (error) throw error;
      return data ?? null;
    },
    staleTime: 30_000,
  });
  const connection = query.data ?? null;
  return {
    ...query,
    connection,
    isConnected: !!connection,
    needsReconnect: connection?.needs_reconnect === true,
  };
}
