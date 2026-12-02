import { THEME } from '../../constants/theme.js';
import { FONT } from '../../constants/type.js';
import { RADIUS, SPACE, TYPE } from '../../constants/tokens.js';
import SampleDataBadge from '../SampleDataBadge.jsx';

const eyebrow = {
  fontSize: TYPE.label.size,
  fontWeight: TYPE.label.weight,
  letterSpacing: TYPE.label.letterSpacing,
  color: THEME.textSubtle,
};

// The chip's start panel (#869). Today's planned session of that sport, when
// there is one, sits above the start buttons. Each start is one entry: its
// label and detail, at least 44 px tall, calling onStart with its mode.
export default function StartPanel({
  planned,
  plannedEyebrow,
  entries,
  onStart,
  locale,
}) {
  return (
    <div
      data-testid="train-start-panel"
      style={{
        background: THEME.surface,
        border: `1px solid ${THEME.border}`,
        borderRadius: RADIUS.md,
        padding: SPACE.lg,
        display: 'flex',
        flexDirection: 'column',
        gap: SPACE.sm,
        fontFamily: FONT.sans,
      }}
    >
      {planned && (
        <div>
          <div style={eyebrow}>{plannedEyebrow}</div>
          <div
            style={{
              fontSize: TYPE.title.size,
              fontWeight: TYPE.title.weight,
              letterSpacing: TYPE.title.letterSpacing,
              color: THEME.text,
              marginTop: SPACE.xs,
            }}
          >
            {planned.label ?? planned.type}
            <SampleDataBadge session={planned} locale={locale} />
          </div>
          {planned.coach_note && (
            <div
              style={{
                fontSize: TYPE.bodySm.size,
                lineHeight: TYPE.bodySm.lineHeight,
                color: THEME.muted,
                marginTop: SPACE.xs,
              }}
            >
              {planned.coach_note}
            </div>
          )}
        </div>
      )}
      {entries.map((e, i) => (
        <button
          key={e.mode}
          type="button"
          onClick={() => onStart(e.mode)}
          style={{
            display: 'block',
            width: '100%',
            minHeight: 44,
            textAlign: 'left',
            padding: `${SPACE.md}px ${SPACE.lg}px`,
            background: i === 0 ? THEME.accent : THEME.raised,
            color: i === 0 ? THEME.onAccent : THEME.text,
            border: i === 0 ? 'none' : `1px solid ${THEME.border}`,
            borderRadius: RADIUS.md,
            fontFamily: FONT.sans,
            cursor: 'pointer',
          }}
        >
          <span
            style={{
              display: 'block',
              fontSize: TYPE.body.size,
              fontWeight: TYPE.title.weight,
            }}
          >
            {e.label}
          </span>
          <span
            style={{
              display: 'block',
              fontSize: TYPE.bodySm.size,
              fontWeight: TYPE.bodySm.weight,
              marginTop: SPACE.xxs,
              opacity: 0.85,
            }}
          >
            {e.detail}
          </span>
        </button>
      ))}
    </div>
  );
}
