import { THEME } from '../constants/theme.js';
import { SPACE, TYPE } from '../constants/tokens.js';
import { FONT } from '../constants/type.js';

const cell = {
  padding: `${SPACE.xs}px ${SPACE.sm}px`,
  borderBottom: `1px solid ${THEME.border}`,
  textAlign: 'left',
  verticalAlign: 'top',
};

// The heart-rate zones as a table (#819 S5). Props in: zones from
// deriveHrZones() with status 'ok'. Range text only, no colours, so nothing
// reads as a rating.
export default function HrZoneTable({ copy, zones }) {
  const range = (z) => {
    if (z.low == null) return copy.below(z.high + 1);
    if (z.high == null) return copy.from(z.low);
    return `${z.low}–${z.high}`;
  };
  return (
    <table
      style={{
        width: '100%',
        borderCollapse: 'collapse',
        fontSize: TYPE.bodySm.size,
        color: THEME.text,
      }}
    >
      <thead>
        <tr style={{ color: THEME.muted }}>
          <th scope="col" style={cell}>
            {copy.zoneCol}
          </th>
          <th scope="col" style={cell}>
            {copy.rangeCol}
          </th>
          <th scope="col" style={cell}>
            {copy.feelCol}
          </th>
        </tr>
      </thead>
      <tbody>
        {zones.map((z) => (
          <tr key={z.zone}>
            <th scope="row" style={{ ...cell, fontWeight: TYPE.label.weight }}>
              {z.zone}
            </th>
            <td
              style={{ ...cell, fontFamily: FONT.mono, whiteSpace: 'nowrap' }}
            >
              {range(z)}
            </td>
            <td style={cell}>{copy.feels[z.zone]}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
