import { useId, useState } from 'react';
import { useLingui } from '@lingui/react';
import { THEME } from '../constants/theme.js';
import { RADIUS, SPACE, TYPE } from '../constants/tokens.js';
import { FONT } from '../constants/type.js';
import { rpeCopyFor } from '../constants/rpeCopy.js';
import { useRateSession } from '../hooks/useRateSession.js';
import { parseAvgHr } from '../utils/rateMySession.js';
import RpeScale from './RpeScale.jsx';

// Button.jsx's look, side by side, with a visible disabled state.
const button = (primary, disabled) => ({
  minHeight: 44,
  padding: `0 ${SPACE.lg}px`,
  borderRadius: RADIUS.pill,
  border: primary ? 'none' : `1px solid ${THEME.border}`,
  background: primary ? THEME.accent : THEME.raised,
  color: primary ? THEME.onAccent : THEME.text,
  opacity: disabled ? 0.5 : 1,
  fontFamily: FONT.sans,
  fontSize: TYPE.body.size,
  fontWeight: TYPE.label.weight,
  cursor: disabled ? 'default' : 'pointer',
});

// Rate one completed session after the fact (#819 S6, H 16, 18 and 20). One
// tap on the scale, an optional average heart rate, then Save. Self-contained,
// so another screen can mount it. session is { id }; onDone(result) runs after
// a saved rating, onCancel after "Not now" (which writes nothing).
export default function SessionRpePrompt({ session, onDone, onCancel }) {
  const { i18n } = useLingui();
  const copy = rpeCopyFor(i18n.locale);
  const hrId = useId();
  const rate = useRateSession();
  const [rpe, setRpe] = useState(null);
  const [hr, setHr] = useState('');
  const [message, setMessage] = useState(null);
  const busy = rate.isPending;

  const save = async (e) => {
    e.preventDefault();
    if (rpe == null || busy) return;
    if (parseAvgHr(hr) === undefined) {
      setMessage('hrInvalid');
      return;
    }
    setMessage(null);
    const result = await rate.mutateAsync({
      id: session.id,
      rpe,
      avgHr: hr,
    });
    if (result.ok) {
      onDone?.(result);
      return;
    }
    setMessage(result.cause === 'gone' ? 'gone' : 'error');
  };

  return (
    // noValidate: the app's own message, in the app's language, replaces the
    // browser's for a heart rate outside 30 to 230.
    <form
      noValidate
      onSubmit={save}
      aria-label={copy.promptTitle}
      style={{ display: 'flex', flexDirection: 'column', gap: SPACE.sm }}
    >
      <div
        style={{
          fontSize: TYPE.body.size,
          fontWeight: 700,
          color: THEME.text,
        }}
      >
        {copy.promptTitle}
      </div>
      <RpeScale value={rpe} onChange={setRpe} copy={copy} />
      <div>
        <label
          htmlFor={hrId}
          style={{
            display: 'block',
            fontSize: TYPE.bodySm.size,
            color: THEME.muted,
            marginBottom: 4,
          }}
        >
          {copy.hrLabel}
        </label>
        <input
          id={hrId}
          type="number"
          inputMode="numeric"
          min={30}
          max={230}
          step={1}
          value={hr}
          onChange={(e) => setHr(e.target.value)}
          style={{
            width: '100%',
            boxSizing: 'border-box',
            minHeight: 44,
            padding: '11px 12px',
            background: THEME.field,
            border: `1px solid ${THEME.textFaint}`,
            borderRadius: RADIUS.sm,
            color: THEME.text,
            fontSize: TYPE.body.size,
            fontFamily: FONT.sans,
          }}
        />
      </div>
      {message && (
        <div
          role="alert"
          style={{ fontSize: TYPE.bodySm.size, color: THEME.critical }}
        >
          {copy[message]}
        </div>
      )}
      <div style={{ display: 'flex', gap: SPACE.sm, flexWrap: 'wrap' }}>
        <button
          type="submit"
          disabled={rpe == null || busy}
          style={button(true, rpe == null || busy)}
        >
          {busy ? copy.saving : copy.save}
        </button>
        <button type="button" onClick={onCancel} style={button(false, false)}>
          {copy.notNow}
        </button>
      </div>
    </form>
  );
}
