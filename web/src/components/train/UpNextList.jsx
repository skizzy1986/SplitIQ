import { THEME } from '../../constants/theme.js';
import { FONT } from '../../constants/type.js';
import { SPACE, TYPE } from '../../constants/tokens.js';
import { dateLocale } from '../../utils/displayLocale.js';
import SampleDataBadge from '../SampleDataBadge.jsx';

// The next planned sessions, any sport (upNext in trainPlan.js): day, label
// and type. A list, not a launcher: no row has a start button, so a planned
// Test or Rest is shown and cannot be started from here.
export default function UpNextList({
  rows,
  labelledBy,
  today,
  todayLabel,
  locale,
}) {
  const loc = dateLocale(locale, 'en-GB');
  return (
    <ul
      aria-labelledby={labelledBy}
      style={{
        listStyle: 'none',
        margin: 0,
        padding: 0,
        fontFamily: FONT.sans,
      }}
    >
      {rows.map((s) => (
        <li
          key={s.id ?? `${s.iso}-${s.label}`}
          style={{
            display: 'flex',
            gap: SPACE.md,
            alignItems: 'baseline',
            padding: `${SPACE.sm}px 0`,
            borderBottom: `1px solid ${THEME.divider}`,
          }}
        >
          <span
            style={{
              minWidth: 64,
              fontSize: TYPE.bodySm.size,
              color: THEME.muted,
            }}
          >
            {s.iso === today
              ? todayLabel
              : new Date(`${s.iso}T00:00:00`).toLocaleDateString(loc, {
                  weekday: 'short',
                  day: 'numeric',
                })}
          </span>
          <span style={{ flex: 1, minWidth: 0 }}>
            <span
              style={{
                display: 'block',
                fontSize: TYPE.body.size,
                fontWeight: TYPE.title.weight,
                color: THEME.text,
              }}
            >
              {s.label ?? s.type}
              <SampleDataBadge session={s} locale={locale} />
            </span>
            <span
              style={{
                display: 'block',
                fontSize: TYPE.bodySm.size,
                color: THEME.muted,
              }}
            >
              {s.type}
            </span>
          </span>
        </li>
      ))}
    </ul>
  );
}
