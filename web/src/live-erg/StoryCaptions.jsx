import { useLingui } from '@lingui/react';
import { msg } from '@lingui/core/macro';
import { THEME } from '../constants/theme.js';
import { FONT } from '../constants/type.js';
import { RADIUS, SPACE, TYPE } from '../constants/tokens.js';

const CAPTION_LABEL = msg({
  message: 'Story caption',
  comment: 'Screen reader label for the live spoken story line',
});

// Live caption of the story line currently being spoken (#987 AC 16).
// Shows only the spoken line — never a verdict, band, or measured average.
export default function StoryCaptions({ text }) {
  const { i18n } = useLingui();
  if (!text) return null;
  return (
    <div
      role="status"
      aria-live="polite"
      aria-label={i18n._(CAPTION_LABEL)}
      data-testid="story-caption"
      style={{
        marginTop: SPACE.sm,
        marginBottom: SPACE.sm,
        padding: `${SPACE.sm}px ${SPACE.md}px`,
        borderRadius: RADIUS.md,
        background: THEME.surface,
        border: `1px solid ${THEME.border}`,
        color: THEME.text,
        fontFamily: FONT.sans,
        fontSize: TYPE.body.size,
        lineHeight: TYPE.body.lineHeight,
      }}
    >
      {text}
    </div>
  );
}
