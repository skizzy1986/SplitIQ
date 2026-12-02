import { THEME } from '../../constants/theme.js';
import { FONT } from '../../constants/type.js';
import { RADIUS, SPACE, TYPE } from '../../constants/tokens.js';

// Small line icons, drawn like Icon.jsx (currentColor, 24 grid).
const ICONS = {
  erg: 'M2 15c2.5 0 2.5-2 5-2s2.5 2 5 2 2.5-2 5-2 2.5 2 5 2M2 20c2.5 0 2.5-2 5-2s2.5 2 5 2 2.5-2 5-2 2.5 2 5 2M7 10l10-6',
  strength: 'M6 5v14M18 5v14M3 9v6M21 9v6M6 12h12',
};

// Pick the sport first (#869, phone Option C). A labelled group of two
// toggle buttons; the selected one is marked by aria-pressed, a heavier
// border and a tick, not by colour alone. Selection only: nothing here
// navigates, so the Tools row lives outside this group (Gate 2, decision 2).
export default function SportChips({ label, options, value, onChange }) {
  return (
    <div
      role="group"
      aria-label={label}
      style={{ display: 'flex', gap: SPACE.sm, marginBottom: SPACE.md }}
    >
      {options.map((o) => {
        const on = o.id === value;
        return (
          <button
            key={o.id}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(o.id)}
            style={{
              flex: 1,
              minHeight: 56,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: SPACE.sm,
              padding: `0 ${SPACE.md}px`,
              background: on ? THEME.raised : THEME.surface,
              color: on ? THEME.text : THEME.muted,
              border: `${on ? 2 : 1}px solid ${on ? THEME.accent : THEME.border}`,
              borderRadius: RADIUS.md,
              fontFamily: FONT.sans,
              fontSize: TYPE.body.size,
              fontWeight: on ? TYPE.title.weight : TYPE.body.weight,
              cursor: 'pointer',
            }}
          >
            <svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <path d={ICONS[o.id]} />
            </svg>
            {o.label}
            {on && <span aria-hidden="true">✓</span>}
          </button>
        );
      })}
    </div>
  );
}
