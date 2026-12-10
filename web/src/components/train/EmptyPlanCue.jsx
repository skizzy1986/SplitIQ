import { THEME } from '../../constants/theme.js';
import { FONT } from '../../constants/type.js';
import { RADIUS, SPACE, TYPE } from '../../constants/tokens.js';

// What to do when nothing is planned (#869 AC 5; built here for #863's Today
// card to mount later). Plain words about easy base work: it never says a
// plan is coming, and it has no CP, no watts and no grade. `guide` is the
// bpm band when the strap path can compute it, the effort wording otherwise
// (the caller decides, via useEasyBand). A planned session in `slot` takes
// the cue's place.
export default function EmptyPlanCue({ slot, heading, text, guide }) {
  if (slot) return slot;
  return (
    <div
      data-testid="empty-plan-cue"
      style={{
        background: THEME.surface,
        border: `1px solid ${THEME.border}`,
        borderRadius: RADIUS.md,
        padding: SPACE.lg,
        fontFamily: FONT.sans,
      }}
    >
      <p
        style={{
          margin: 0,
          fontSize: TYPE.body.size,
          fontWeight: TYPE.title.weight,
          color: THEME.text,
        }}
      >
        {heading}
      </p>
      {[text, guide].filter(Boolean).map((line) => (
        <p
          key={line}
          style={{
            margin: `${SPACE.xs}px 0 0`,
            fontSize: TYPE.bodySm.size,
            lineHeight: TYPE.bodySm.lineHeight,
            color: THEME.muted,
          }}
        >
          {line}
        </p>
      ))}
    </div>
  );
}
