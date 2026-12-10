import { THEME } from '../../constants/theme.js';
import { FONT } from '../../constants/type.js';
import { RADIUS, SPACE, TYPE } from '../../constants/tokens.js';
import { dateLocale } from '../../utils/displayLocale.js';

// Shape first, colour second: a tick for done, a ring for planned, a dot
// for nothing. The words ride along for screen readers (markText).
const GLYPH = { done: '✓', planned: '○', none: '·' };
const TONE = {
  done: THEME.positive,
  planned: THEME.accent,
  none: THEME.textFaint,
};

const hidden = {
  position: 'absolute',
  width: 1,
  height: 1,
  overflow: 'hidden',
  clip: 'rect(0 0 0 0)',
  whiteSpace: 'nowrap',
};

// Seven days from today (weekDays in trainPlan.js), not filtered by sport.
export default function WeekStrip({ days, labelledBy, markText, locale }) {
  const loc = dateLocale(locale, 'en-GB');
  return (
    <ol
      aria-labelledby={labelledBy}
      style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(7, 1fr)',
        gap: SPACE.xs,
        listStyle: 'none',
        margin: 0,
        padding: 0,
        fontFamily: FONT.sans,
      }}
    >
      {days.map((d, i) => {
        const date = new Date(`${d.iso}T00:00:00`);
        return (
          <li
            key={d.iso}
            data-mark={d.mark}
            style={{
              position: 'relative',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: SPACE.xxs,
              padding: `${SPACE.sm}px 0`,
              borderRadius: RADIUS.sm,
              border: `1px solid ${i === 0 ? THEME.accent : THEME.border}`,
              background: THEME.surface,
            }}
          >
            <span style={{ fontSize: TYPE.caption.size, color: THEME.muted }}>
              {date.toLocaleDateString(loc, { weekday: 'short' })}
            </span>
            <span
              style={{
                fontSize: TYPE.body.size,
                fontWeight: TYPE.title.weight,
                color: THEME.text,
              }}
            >
              {date.getDate()}
            </span>
            <span
              aria-hidden="true"
              style={{ fontSize: TYPE.body.size, color: TONE[d.mark] }}
            >
              {GLYPH[d.mark]}
            </span>
            <span style={hidden}>{markText[d.mark]}</span>
          </li>
        );
      })}
    </ol>
  );
}
