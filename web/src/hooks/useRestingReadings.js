import { useQuery } from '@tanstack/react-query';
import { supabase } from '../supabaseClient.js';

export const RESTING_READINGS_KEY = ['restingReadings'];

// The newest 14 resting-heart-rate readings (#819 S5): the date and the bpm
// only, so this never pulls the rest of a vitals row.
export function useRestingReadings() {
  const query = useQuery({
    queryKey: RESTING_READINGS_KEY,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('vitals')
        .select('date, rhr_bpm')
        .not('rhr_bpm', 'is', null)
        .order('date', { ascending: false })
        .limit(14);
      if (error) throw error;
      return (data ?? []).map((r) => ({
        date: r.date,
        bpm: r.rhr_bpm == null ? null : Number(r.rhr_bpm),
      }));
    },
    staleTime: 60_000,
  });
  return { ...query, readings: query.data ?? [] };
}
