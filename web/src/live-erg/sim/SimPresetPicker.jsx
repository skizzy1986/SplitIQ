import { useState } from 'react';
import { THEME } from '../../constants/theme.js';
import { FONT } from '../../constants/type.js';
import { RADIUS, SPACE, TYPE } from '../../constants/tokens.js';
import { saveWorkout } from '../liveErgFlag.js';
import { SIM_PRESETS } from './simPresets.js';
import { readSimFlag, writeSimFlag } from './simFlag.js';

// The planner's "Simulate (no PM5)" list (#909). Lazy: LiveErgPlannerView
// loads it only when the simulated PM5 is available. One tap saves the
// preset's plan where the live screen reads it, then asks for a simulated
// connect. Nothing here touches Bluetooth or Supabase.

const badgeStyle = {
  fontFamily: FONT.sans,
  fontSize: TYPE.label.size,
  fontWeight: TYPE.label.weight,
  letterSpacing: TYPE.label.letterSpacing,
  textTransform: 'uppercase',
  color: THEME.caution,
  border: `1px solid ${THEME.caution}`,
  borderRadius: RADIUS.sm,
  padding: `0 ${SPACE.xs}px`,
};

export function SimBadge({ label }) {
  return (
    <span data-testid="sim-badge" style={badgeStyle}>
      {label}
    </span>
  );
}

// `words` carries the translated strings: this file writes no messages, so
// they stay in the views catalog with the planner's (lingui.config.js).
export default function SimPresetPicker({ onSimulate, storage, words }) {
  const pick = (preset) => {
    if (preset.plan) saveWorkout(preset.plan, storage);
    onSimulate(preset);
  };
  return (
    <section
      data-testid="sim-presets"
      aria-label={words.title}
      style={{
        background: THEME.surface,
        borderRadius: RADIUS.md,
        padding: SPACE.lg,
        marginBottom: SPACE.md,
        display: 'flex',
        flexDirection: 'column',
        gap: SPACE.sm,
      }}
    >
      <h2
        style={{
          margin: 0,
          fontFamily: FONT.sans,
          fontSize: TYPE.body.size,
          fontWeight: TYPE.label.weight,
          color: THEME.text,
        }}
      >
        {words.title}
      </h2>
      <p style={{ margin: 0, color: THEME.muted, fontSize: TYPE.body.size }}>
        {words.note}
      </p>
      {SIM_PRESETS.map((preset) => (
        <button
          key={preset.id}
          type="button"
          data-preset={preset.id}
          onClick={() => pick(preset)}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: SPACE.sm,
            minHeight: 44,
            padding: `0 ${SPACE.md}px`,
            border: `1px solid ${THEME.border}`,
            borderRadius: RADIUS.md,
            background: THEME.raised,
            color: THEME.text,
            fontFamily: FONT.sans,
            fontSize: TYPE.body.size,
            textAlign: 'left',
            cursor: 'pointer',
          }}
        >
          <span style={{ flex: 1 }}>{words[preset.id] ?? preset.label}</span>
          <SimBadge label={words.badge} />
        </button>
      ))}
    </section>
  );
}

// The Labs switch, in this lazy chunk so Settings carries only the import
// and its words.
export function SimLabsSwitch({ storage, title, body }) {
  const [on, setOn] = useState(() => readSimFlag(storage));
  return (
    <label
      style={{
        display: 'flex',
        alignItems: 'flex-start',
        gap: SPACE.md,
        minHeight: 44,
        background: THEME.surface,
        border: `1px solid ${THEME.border}`,
        borderRadius: RADIUS.md,
        padding: `${SPACE.lg}px`,
        color: THEME.text,
        fontSize: TYPE.body.size,
        lineHeight: TYPE.body.lineHeight,
        cursor: 'pointer',
      }}
    >
      <input
        type="checkbox"
        checked={on}
        onChange={(e) => {
          if (writeSimFlag(e.target.checked, storage)) setOn(e.target.checked);
        }}
        style={{ width: 24, height: 24, margin: 0, flex: 'none' }}
      />
      <span>
        <span style={{ display: 'block', fontWeight: TYPE.label.weight }}>
          {title}
        </span>
        <span style={{ display: 'block', color: THEME.muted }}>{body}</span>
      </span>
    </label>
  );
}
