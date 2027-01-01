import { useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../supabaseClient.js';
import { CONCEPT2_WEIGHT_CLASSES } from '../constants/concept2.js';
import { useSessionOwner } from './useSessionOwner.js';

// Weight class is editable after connecting (#1002 AC14). The browser may
// update only weight_class and updated_at on its own row (migration 035's
// column-level grant); RLS keeps it to that row.
export function useConcept2WeightClass() {
  const actorId = useSessionOwner();
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: ['concept2', 'weight-class'],
    mutationFn: async (weightClass) => {
      if (!actorId) throw new Error('concept2 weight class: no signed-in user');
      if (!CONCEPT2_WEIGHT_CLASSES.includes(weightClass)) {
        throw new Error('concept2 weight class: must be H or L');
      }
      const { data, error } = await supabase
        .from('concept2_connections')
        .update({
          weight_class: weightClass,
          updated_at: new Date().toISOString(),
        })
        .eq('user_id', actorId)
        .select('weight_class');
      if (error) throw error;
      // An update RLS filtered out returns no rows and no error.
      if (!data?.length) {
        throw new Error('concept2 weight class: no connection row updated');
      }
      return data[0].weight_class;
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['concept2', 'connection'] });
    },
  });
}
