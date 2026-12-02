import { Capacitor } from '@capacitor/core';
import { THEME } from '../../constants/theme.js';
import { FONT } from '../../constants/type.js';
import { RADIUS, SPACE, TYPE } from '../../constants/tokens.js';

// Movement tools (#869, #863 criterion 4). A plain link in the same tab: no
// import from squat/ or anatomy/, and no prefetch of a tool chunk (#858).
// Hidden on native, because the Android build has no /squat.
export default function ToolsRow({ heading, label, note, href = '/squat' }) {
  if (Capacitor.isNativePlatform()) return null;
  return (
    <section style={{ fontFamily: FONT.sans }}>
      {heading && (
        <h2
          style={{
            margin: `${SPACE.xl}px 0 ${SPACE.sm}px`,
            fontSize: TYPE.label.size,
            fontWeight: TYPE.label.weight,
            letterSpacing: TYPE.label.letterSpacing,
            color: THEME.textSubtle,
          }}
        >
          {heading}
        </h2>
      )}
      <a
        href={href}
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: SPACE.md,
          minHeight: 44,
          padding: `${SPACE.sm}px ${SPACE.lg}px`,
          background: THEME.surface,
          border: `1px solid ${THEME.border}`,
          borderRadius: RADIUS.md,
          color: THEME.text,
          textDecoration: 'none',
        }}
      >
        <span style={{ flex: 1 }}>
          <span
            style={{
              display: 'block',
              fontSize: TYPE.body.size,
              fontWeight: TYPE.title.weight,
            }}
          >
            {label}
          </span>
          <span
            style={{
              display: 'block',
              fontSize: TYPE.bodySm.size,
              color: THEME.muted,
            }}
          >
            {note}
          </span>
        </span>
        <span aria-hidden="true" style={{ color: THEME.muted }}>
          ›
        </span>
      </a>
    </section>
  );
}
