import { useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../supabaseClient.js';
import { CONCEPT2_WEIGHT_CLASSES } from '../constants/concept2.js';

// The browser never calls Concept2. `concept2-connect` builds the authorize
// URL server-side and the whole of the Concept2 interaction here is one
// top-level navigation to it, so no Concept2 host appears under src/ and the
// CSP needs no change (useConcept2Connect.test.jsx pins it).
//
// Disconnect deletes the credential and the connection row; what was sent
// stays in the Logbook and in concept2_pushes (#1002 AC13).

async function invokeConnect(body) {
  const { data, error } = await supabase.functions.invoke('concept2-connect', {
    body,
  });
  if (error) throw error;
  return data;
}

export function useConcept2Connect() {
  const queryClient = useQueryClient();

  const start = useMutation({
    mutationKey: ['concept2', 'connect', 'start'],
    mutationFn: async (weightClass) => {
      // A required choice with no default (AC14); the server refuses one too.
      if (!CONCEPT2_WEIGHT_CLASSES.includes(weightClass)) {
        throw new Error('concept2-connect: a weight class is required');
      }
      const data = await invokeConnect({
        action: 'start',
        weight_class: weightClass,
      });
      const authorizeUrl = data?.authorize_url;
      if (!authorizeUrl) {
        throw new Error('concept2-connect returned no authorize url');
      }
      return authorizeUrl;
    },
    onSuccess: (authorizeUrl) => {
      window.location.href = authorizeUrl;
    },
  });

  const disconnect = useMutation({
    mutationKey: ['concept2', 'connect', 'disconnect'],
    mutationFn: async () => {
      const data = await invokeConnect({ action: 'disconnect', confirm: true });
      if (data?.disconnected !== true) {
        throw new Error('concept2-connect did not confirm the disconnect');
      }
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['concept2', 'connection'] });
    },
  });

  return { start, disconnect };
}
