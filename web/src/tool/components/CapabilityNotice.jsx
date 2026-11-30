import { THEME } from '../../constants/theme.js';
import { SPACE } from '../../constants/tokens.js';

// The three things the 3D view needs, in the order their messages show. The
// words are the config's (movement.copy.capability).
const CAPABILITIES = ['webgl', 'decompression', 'worker'];

export function missingCapabilities(caps) {
  return CAPABILITIES.filter((k) => !caps[k]);
}

export default function CapabilityNotice({ movement, capabilities }) {
  const missing = missingCapabilities(capabilities);
  if (!missing.length) return null;
  return (
    <div
      role="note"
      aria-label={movement.copy.capabilityLabel}
      style={{
        maxWidth: 380,
        textAlign: 'center',
        display: 'flex',
        flexDirection: 'column',
        gap: SPACE.sm,
      }}
    >
      <h2
        style={{
          margin: 0,
          fontSize: 16,
          fontWeight: 700,
          color: THEME.text,
        }}
      >
        {movement.copy.capabilityTitle}
      </h2>
      {missing.map((k) => (
        <p
          key={k}
          style={{
            margin: 0,
            fontSize: 13,
            lineHeight: 1.5,
            color: THEME.textSubtle,
          }}
        >
          {movement.copy.capability[k]}
        </p>
      ))}
      <p
        style={{
          margin: 0,
          fontSize: 13,
          lineHeight: 1.5,
          color: THEME.textSubtle,
        }}
      >
        {movement.copy.capabilityStillWorks}
      </p>
    </div>
  );
}
