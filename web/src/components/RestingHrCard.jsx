import { useState } from 'react';
import { RESTING_HR_MAX, RESTING_HR_MIN } from '../constants/hrZones.js';
import { THEME } from '../constants/theme.js';
import { TYPE } from '../constants/tokens.js';
import BpmForm, { bpmButtonStyle } from './BpmForm.jsx';

const muted = { margin: 0, fontSize: TYPE.bodySm.size, color: THEME.muted };

// A card's heading, its number and where the number came from.
export function HrNow({ copy, title, bpm, basis }) {
  return (
    <div>
      <h3
        style={{
          margin: 0,
          fontSize: TYPE.body.size,
          fontWeight: TYPE.label.weight,
          color: THEME.text,
        }}
      >
        {title}
      </h3>
      <p
        style={{
          margin: '4px 0 0',
          fontSize: TYPE.body.size,
          color: THEME.text,
        }}
      >
        {bpm == null ? copy.notSet : copy.bpm(bpm)}
      </p>
      {bpm != null && copy.basis[basis] && (
        <p style={muted}>{copy.basis[basis]}</p>
      )}
    </div>
  );
}

// The resting heart rate (#819 S5, H 12). Props in: live is the saved value
// and its basis, readings is medianOfLastThree()'s { count, median } (null
// while loading). Nothing is saved without a tap.
export default function RestingHrCard({
  copy,
  live,
  readings,
  onLogReading,
  onSaveMedian,
  onSaveTyped,
}) {
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState(null);
  const useMedian = async () => {
    setBusy(true);
    setStatus(null);
    const result = await onSaveMedian(readings.median);
    setBusy(false);
    setStatus(result.ok ? 'saved' : (result.cause ?? 'error'));
  };
  const message = { stale: copy.stale, locked: copy.locked, error: copy.error }[
    status
  ];
  // The median sets the first resting anchor only (Gate 2 decision 5).
  // Once a live value exists, typed or from an earlier median, this button
  // is not shown, even if the current median differs.
  const offer = readings?.median != null && live.bpm == null;

  return (
    <>
      <HrNow copy={copy} title={copy.restTitle} {...live} />
      <p style={muted}>{copy.restHow}</p>
      {readings && readings.count < 3 && (
        <p style={muted}>{copy.restCount(readings.count)}</p>
      )}
      {readings && readings.count >= 3 && readings.median == null && (
        <p style={muted}>{copy.medianOut}</p>
      )}
      {offer && (
        <button
          type="button"
          disabled={busy}
          onClick={useMedian}
          style={{ ...bpmButtonStyle(busy), textAlign: 'left' }}
        >
          {copy.useMedian(readings.median)}
        </button>
      )}
      {message && (
        <div role="alert" style={{ ...muted, color: THEME.critical }}>
          {message}
        </div>
      )}
      {status === 'saved' && (
        <div role="status" style={{ ...muted, color: THEME.positive }}>
          {copy.saved}
        </div>
      )}
      <BpmForm
        id="settings-resting-reading"
        copy={copy}
        label={copy.readingLabel}
        min={RESTING_HR_MIN}
        max={RESTING_HR_MAX}
        submit={copy.readingSave}
        done={copy.readingSaved}
        invalid={copy.restInvalid}
        onSave={onLogReading}
      />
      <BpmForm
        id="settings-resting-hr"
        copy={copy}
        label={copy.restLabel}
        min={RESTING_HR_MIN}
        max={RESTING_HR_MAX}
        invalid={copy.restInvalid}
        onSave={onSaveTyped}
      />
    </>
  );
}
