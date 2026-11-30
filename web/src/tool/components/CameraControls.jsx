import { THEME } from '../../constants/theme.js';
import { RADIUS, SPACE } from '../../constants/tokens.js';
import { microLabel, secondaryButton, srOnly } from './ui.js';

const STEP = (15 * Math.PI) / 180;
const ZOOM_IN = 1 / 1.15;
const ZOOM_OUT = 1.15;

const button = {
  ...secondaryButton,
  minWidth: 44,
  padding: `${SPACE.sm}px ${SPACE.xs}px`,
};

// The region's own keys. OrbitControls' keyboard handling is never switched
// on: its plain arrows pan, which would lose the model off-screen.
export function cameraKey(key) {
  switch (key) {
    case 'ArrowLeft':
      return ['orbit', -STEP, 0];
    case 'ArrowRight':
      return ['orbit', STEP, 0];
    case 'ArrowUp':
      return ['orbit', 0, -STEP];
    case 'ArrowDown':
      return ['orbit', 0, STEP];
    case '+':
    case '=':
      return ['zoom', ZOOM_IN];
    case '-':
    case '_':
      return ['zoom', ZOOM_OUT];
    default:
      return null;
  }
}

export default function CameraControls({
  movement,
  camera,
  disabled = false,
  compact = false,
}) {
  const onKeyDown = (e) => {
    if (disabled) return;
    const action = cameraKey(e.key);
    if (!action) return;
    e.preventDefault();
    const [name, ...args] = action;
    camera[name](...args);
  };
  const style = disabled
    ? { ...button, opacity: 0.5, cursor: 'not-allowed' }
    : button;
  const presets = [
    ['front', movement.copy.viewFront, movement.copy.viewFrontLabel],
    ['back', movement.copy.viewBack, movement.copy.viewBackLabel],
    ['left', movement.copy.viewLeft, movement.copy.viewLeftLabel],
    ['right', movement.copy.viewRight, movement.copy.viewRightLabel],
  ];
  return (
    <div
      role="group"
      aria-labelledby="camera-title"
      aria-describedby={disabled ? 'camera-keys camera-waiting' : 'camera-keys'}
      aria-disabled={disabled || undefined}
      tabIndex={disabled ? -1 : 0}
      onKeyDown={onKeyDown}
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: SPACE.sm,
        borderRadius: RADIUS.sm,
      }}
    >
      {/* On the phone bar the View tab names the group and arrows have no
          keyboard to come from, so both stay for assistive tech only. */}
      <div
        style={
          compact
            ? srOnly
            : {
                display: 'flex',
                justifyContent: 'space-between',
                gap: SPACE.sm,
                flexWrap: 'wrap',
                alignItems: 'baseline',
              }
        }
      >
        <h3 id="camera-title" style={{ ...microLabel, margin: 0 }}>
          {movement.copy.cameraTitle}
        </h3>
        <span
          id="camera-keys"
          style={{ fontSize: 12, lineHeight: 1.5, color: THEME.textSubtle }}
        >
          {movement.copy.cameraHint}
        </span>
        {disabled && (
          <span id="camera-waiting" style={srOnly}>
            {movement.copy.cameraWaiting}
          </span>
        )}
      </div>
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
          gap: SPACE.xs,
        }}
      >
        {presets.map(([id, label, name]) => (
          <button
            key={id}
            type="button"
            aria-label={name}
            disabled={disabled}
            onClick={() => camera.preset(id)}
            style={style}
          >
            {label}
          </button>
        ))}
        <button
          type="button"
          disabled={disabled}
          onClick={() => camera.reset()}
          style={{ ...style, gridColumn: 'span 2' }}
        >
          {movement.copy.cameraReset}
        </button>
        <button
          type="button"
          aria-label={movement.copy.zoomOut}
          disabled={disabled}
          onClick={() => camera.zoom(ZOOM_OUT)}
          style={style}
        >
          −
        </button>
        <button
          type="button"
          aria-label={movement.copy.zoomIn}
          disabled={disabled}
          onClick={() => camera.zoom(ZOOM_IN)}
          style={style}
        >
          +
        </button>
      </div>
    </div>
  );
}
