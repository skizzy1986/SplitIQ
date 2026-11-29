import { useId, useState } from 'react';
import { useLingui } from '@lingui/react';
import { SRPE_GUIDE } from '../constants/trainingConfig.js';
import { SRPE_GUIDE_MESSAGES } from '../constants/srpeGuideMessages.js';
import { THEME } from '../constants/theme.js';
import { RADIUS, TYPE } from '../constants/tokens.js';

const VALUES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

// The range a value sits in, e.g. 4 -> '3-4'.
const rangeOf = (n) =>
  SRPE_GUIDE.find((g) => n <= Number(g.range.split('-')[1]))?.range;

// The shared session-effort scale (#819 S6, H 18 and 19). Ten choices, 1 to 10,
// as native radios so arrow keys work; value is null until someone picks, and
// nothing is preselected. The talk-test anchors (SRPE_GUIDE) sit under it.
// 0 is rest and is only explained, never offered. guide={false} drops the
// anchor list for a form that already shows the picked value's anchor.
export default function RpeScale({
  value,
  onChange,
  copy,
  legend,
  guide = true,
}) {
  const { i18n } = useLingui();
  const name = useId();
  const [focused, setFocused] = useState(null);
  const current = value == null ? null : rangeOf(value);
  return (
    <fieldset style={{ border: 'none', margin: 0, padding: 0, minWidth: 0 }}>
      <legend
        style={{
          padding: 0,
          marginBottom: 6,
          fontSize: TYPE.bodySm.size,
          color: THEME.muted,
        }}
      >
        {legend ?? copy.scaleLegend}
      </legend>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
        {VALUES.map((n) => {
          const checked = value === n;
          return (
            <label
              key={n}
              style={{
                position: 'relative',
                flex: '1 0 44px',
                minWidth: 44,
                minHeight: 44,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                borderRadius: RADIUS.sm,
                border: `1px solid ${checked ? THEME.accent : THEME.border}`,
                background: checked ? THEME.accent : THEME.field,
                color: checked ? THEME.onAccent : THEME.text,
                fontSize: TYPE.body.size,
                fontWeight: 700,
                cursor: 'pointer',
                boxShadow:
                  focused === n ? `0 0 0 2px ${THEME.accent}` : undefined,
              }}
            >
              <input
                type="radio"
                name={name}
                value={n}
                checked={checked}
                aria-label={copy.pick(n)}
                onChange={() => onChange(n)}
                onFocus={() => setFocused(n)}
                onBlur={() => setFocused(null)}
                style={{
                  position: 'absolute',
                  inset: 0,
                  margin: 0,
                  opacity: 0,
                  cursor: 'pointer',
                }}
              />
              {n}
            </label>
          );
        })}
      </div>
      <p
        style={{
          margin: '6px 0 0',
          fontSize: TYPE.bodySm.size,
          color: THEME.muted,
        }}
      >
        {copy.zeroNote}
      </p>
      {guide && (
        <ul style={{ listStyle: 'none', margin: '6px 0 0', padding: 0 }}>
          {SRPE_GUIDE.map((g) => (
            <li
              key={g.range}
              style={{
                fontSize: TYPE.bodySm.size,
                lineHeight: 1.5,
                color: current === g.range ? THEME.text : THEME.muted,
                fontWeight: current === g.range ? 700 : 400,
              }}
            >
              {g.range.replace('-', '–')} ·{' '}
              {i18n._(SRPE_GUIDE_MESSAGES[g.range].anchor)}
            </li>
          ))}
        </ul>
      )}
    </fieldset>
  );
}
