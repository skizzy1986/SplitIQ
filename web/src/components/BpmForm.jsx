import { useState } from 'react';
import { THEME } from '../constants/theme.js';
import { RADIUS, SPACE, TYPE } from '../constants/tokens.js';
import { FONT } from '../constants/type.js';

export const bpmButtonStyle = (busy) => ({
  minHeight: 44,
  padding: '0 16px',
  border: `1px solid ${THEME.border}`,
  borderRadius: RADIUS.sm,
  background: busy ? THEME.border : THEME.raised,
  color: THEME.text,
  fontFamily: FONT.sans,
  fontSize: TYPE.body.size,
  cursor: busy ? 'default' : 'pointer',
});

const noteStyle = (color) => ({
  color,
  fontSize: TYPE.bodySm.size,
  marginTop: 6,
});

// One heart-rate number and a save button (#819 S5). Props in, nothing
// fetched: onSave(raw) resolves to { ok } or { ok: false, cause: 'invalid' |
// 'stale' | 'locked' | 'error' }. The field starts blank and empties after a
// save, so a number shows only where the card states it.
export default function BpmForm({
  id,
  copy,
  label,
  hint,
  min,
  max,
  submit = copy.save,
  done = copy.saved,
  invalid,
  onSave,
}) {
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState(null);

  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    setStatus(null);
    const result = await onSave(value);
    setBusy(false);
    setStatus(result.ok ? 'saved' : (result.cause ?? 'error'));
    if (result.ok) setValue('');
  };

  const message = {
    invalid,
    stale: copy.stale,
    locked: copy.locked,
    error: copy.error,
  }[status];

  return (
    <form onSubmit={save}>
      <label
        htmlFor={id}
        style={{
          display: 'block',
          fontSize: TYPE.bodySm.size,
          color: THEME.muted,
          marginBottom: 4,
        }}
      >
        {label}
      </label>
      {hint && (
        <div
          style={{ ...noteStyle(THEME.muted), marginTop: 0, marginBottom: 4 }}
        >
          {hint}
        </div>
      )}
      <div style={{ display: 'flex', gap: SPACE.sm }}>
        <input
          id={id}
          type="number"
          inputMode="numeric"
          min={min}
          max={max}
          step={1}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          style={{
            flex: 1,
            minWidth: 0,
            background: THEME.field,
            border: `1px solid ${THEME.textFaint}`,
            borderRadius: RADIUS.sm,
            padding: '11px 12px',
            fontSize: TYPE.body.size,
            color: THEME.text,
            fontFamily: FONT.mono,
            boxSizing: 'border-box',
            minHeight: 44,
          }}
        />
        <button type="submit" disabled={busy} style={bpmButtonStyle(busy)}>
          {submit}
        </button>
      </div>
      {message && (
        <div role="alert" style={noteStyle(THEME.critical)}>
          {message}
        </div>
      )}
      {status === 'saved' && (
        <div role="status" style={noteStyle(THEME.positive)}>
          {done}
        </div>
      )}
    </form>
  );
}
