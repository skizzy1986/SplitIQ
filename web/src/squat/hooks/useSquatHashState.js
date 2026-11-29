import { useHashState } from '../../tool/hooks/useHashState.js';
import { formatSquatHash, parseSquatHash } from '../utils/squatHash.js';

// The squat's deep-link state: the shell's hook (tool/hooks/useHashState.js,
// #758) bound to the /squat grammar. Returns [state, update, arrival].
const GRAMMAR = { parse: parseSquatHash, format: formatSquatHash };

export const useSquatHashState = () => useHashState(GRAMMAR);
