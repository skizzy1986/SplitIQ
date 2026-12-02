import { useAnchors } from './useAnchors.js';
import { useTrainingSettings } from './useTrainingSettings.js';
import { deriveHrZones, resolveMaxHr } from '../utils/hrZones.js';
import { HR_PATH_STRAP } from '../utils/trainingSettings.js';

const toInt = (v) => {
  const n = Number(v);
  return v != null && Number.isInteger(n) ? n : null;
};

// The easy (UT2) heart-rate band for the empty-plan cue (#869), from the
// inputs HeartRateSettings.jsx already uses: a typed maximum, the year of
// birth and the resting-HR anchor. Null unless the account is on the strap
// path and deriveHrZones says 'ok', so nothing is guessed.
export function useEasyBand() {
  const { hrPath, birthYear } = useTrainingSettings();
  const anchors = useAnchors();
  if (hrPath !== HR_PATH_STRAP || !anchors.isSuccess) return null;
  const rows = anchors.anchors ?? {};
  const max = resolveMaxHr({ typed: toInt(rows.max_hr?.value), birthYear });
  const { status, zones } = deriveHrZones({
    maxHr: max.bpm,
    restingHr: toInt(rows.resting_hr?.value),
  });
  if (status !== 'ok') return null;
  const ut2 = zones.find((z) => z.zone === 'UT2');
  return { low: ut2.low, high: ut2.high };
}
