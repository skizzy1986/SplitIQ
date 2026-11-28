import { MAX_HR_MAX, MAX_HR_MIN } from '../constants/hrZones.js';
import BpmForm from './BpmForm.jsx';
import { HrNow } from './RestingHrCard.jsx';

// The maximum heart rate the zones use and where it came from (#819 S5).
// Props in: max is resolveMaxHr()'s { bpm, basis }; onSave(raw) saves a typed
// maximum.
export default function MaxHrCard({ copy, max, onSave }) {
  return (
    <>
      <HrNow
        copy={copy}
        title={copy.maxTitle}
        bpm={max.bpm}
        basis={max.basis}
      />
      <BpmForm
        id="settings-max-hr"
        copy={copy}
        label={copy.maxLabel}
        hint={copy.maxHint}
        min={MAX_HR_MIN}
        max={MAX_HR_MAX}
        invalid={copy.maxInvalid}
        onSave={onSave}
      />
    </>
  );
}
