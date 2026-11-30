import { THEME } from '../../constants/theme.js';
import { SPACE } from '../../constants/tokens.js';
import { primaryButton } from './ui.js';
import { reloadPage } from '../utils/reloadPage.js';

const isOffline = () =>
  typeof navigator !== 'undefined' && navigator.onLine === false;

// Build failures and a lost context are retried in place; a failed import
// reloads the page (see src/tool/utils/reloadPage.js for why).

// What went wrong with the 3D view itself — the data is fine, so the guide
// and form check beside it carry on regardless.
export default function SceneError({ movement, kind, onRetry }) {
  const key = kind === 'load' && isOffline() ? 'offline' : kind;
  const label =
    kind === 'contextlost'
      ? movement.copy.sceneRestart
      : kind === 'load'
        ? movement.copy.sceneReload
        : movement.copy.retry;
  return (
    <div
      role="alert"
      style={{
        maxWidth: 340,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: SPACE.md,
        textAlign: 'center',
      }}
    >
      <p
        style={{
          margin: 0,
          fontSize: 13,
          fontWeight: 600,
          lineHeight: 1.5,
          color: THEME.text,
        }}
      >
        {movement.copy.sceneError[key] ?? movement.copy.sceneError.build}
      </p>
      <button
        type="button"
        onClick={kind === 'load' ? reloadPage : onRetry}
        style={primaryButton}
      >
        {label}
      </button>
    </div>
  );
}
