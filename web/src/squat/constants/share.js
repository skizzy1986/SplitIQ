// Share-a-view (R11) strings. Scanned by content.test.js: none of them may
// claim a value is measured or recorded.

export const SHARE_TITLE = 'Share';
export const SHARE_BUTTON = 'Copy link';
// The visible label leads the name (WCAG 2.5.3).
export const SHARE_BUTTON_LABEL = 'Copy link to this view';
export const SHARE_WAITING = 'Copy link works once the rep data has loaded.';
export const SHARE_COPIED = 'Link copied.';
export const SHARE_BLOCKED =
  'The browser blocked copying. The link is selected below.';
export const SHARE_UNAVAILABLE =
  'Copying is not available in this browser. The link is selected below.';
export const SHARE_FIELD_LABEL = 'Link to this view';
export const SHARE_CLOSE = 'Close';

// "Link copied." clears after this long: left up, it would sit beside a view
// the user has since changed.
export const SHARE_COPIED_MS = 4000;

// The share block of the movement config (#758): the same strings, by role.
export const SQUAT_SHARE = Object.freeze({
  title: SHARE_TITLE,
  button: SHARE_BUTTON,
  buttonLabel: SHARE_BUTTON_LABEL,
  waiting: SHARE_WAITING,
  copied: SHARE_COPIED,
  blocked: SHARE_BLOCKED,
  unavailable: SHARE_UNAVAILABLE,
  fieldLabel: SHARE_FIELD_LABEL,
  close: SHARE_CLOSE,
  copiedMs: SHARE_COPIED_MS,
});
