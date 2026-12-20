import { useState } from 'react';
import { useLingui } from '@lingui/react/macro';
import Button from '../components/Button.jsx';
import { THEME } from '../constants/theme.js';
import { SPACE, TYPE } from '../constants/tokens.js';
import { FONT } from '../constants/type.js';
import { PM5_SEND_MESSAGES as M } from '../constants/pm5SendMessages.js';
import { intervalsOf, validateWorkout } from './intervalModel.js';

export default function PM5SendPanel({ workout, pm5Send }) {
  const { t, i18n } = useLingui();
  const [phase, setPhase] = useState('idle');
  const [progress, setProgress] = useState(null);
  const [result, setResult] = useState(null);
  if (
    !workout ||
    workout.type !== 'int' ||
    !Array.isArray(workout.ints) ||
    !workout.ints.length
  )
    return null;
  const sent = pm5Send.isSent(workout);
  const changed = pm5Send.hasSent && !sent;
  const blocked = pm5Send.blocked;
  const invalid = validateWorkout(workout).length > 0;
  const sending = phase === 'sending';
  const failure =
    phase === 'failed' &&
    !blocked &&
    (!['invalid-workout', 'state-changed'].includes(result?.code) ||
      result?.workoutSnapshot === JSON.stringify(workout)) &&
    (!['workout-running', 'state-changed'].includes(result?.code) ||
      result?.stateSnapshot === pm5Send.state)
      ? result
      : null;
  const message =
    failure &&
    (() => {
      if (failure.code === 'invalid-workout') return i18n._(M.invalid);
      if (failure.code === 'simulated') return i18n._(M.simulated);
      if (
        failure.code === 'no-control-service' ||
        failure.code === 'subscribe-failed'
      )
        return i18n._(M.noControl);
      if (failure.code === 'workout-running') return i18n._(M.running);
      if (failure.code === 'pm5-finishing') return i18n._(M.finishing);
      if (failure.code === 'state-changed') return i18n._(M.stateChanged);
      if (
        failure.code === 'callback-failed' ||
        failure.code === 'internal-error' ||
        failure.step === 'check-state'
      )
        return i18n._(M.checkFailed);
      if (failure.step === 'write-program') {
        const interval = failure.interval ?? 1;
        const intervals = failure.intervals ?? intervalsOf(workout).length;
        return t`Sending stopped at interval ${interval} of ${intervals}. The PM5 may hold part of the workout.`;
      }
      return i18n._(M.unconfirmed);
    })();
  async function send() {
    setPhase('sending');
    setResult(null);
    setProgress(null);
    const outcome = await pm5Send.send(workout, { onProgress: setProgress });
    setResult({
      ...outcome,
      workoutSnapshot: JSON.stringify(workout),
      stateSnapshot: pm5Send.state,
    });
    setPhase(outcome.ok ? 'idle' : 'failed');
  }
  const interval = progress?.interval ?? 1;
  const intervals = progress?.intervals ?? intervalsOf(workout).length;
  const code =
    blocked === 'workout-running'
      ? `workout-running · state ${pm5Send.state ?? '?'}`
      : failure &&
        [
          failure.code,
          failure.step === 'write-program' &&
          failure.frame != null &&
          failure.frames != null
            ? `${failure.frame}/${failure.frames}`
            : null,
          failure.state != null ? `state ${failure.state}` : null,
        ]
          .filter(Boolean)
          .join(' · ');
  const textStyle = {
    margin: `0 0 ${SPACE.sm}px`,
    fontFamily: FONT.sans,
    fontSize: TYPE.body.size,
    fontWeight: TYPE.body.weight,
    lineHeight: TYPE.body.lineHeight,
  };
  const disabled = sending || !!blocked || invalid;
  return (
    <div style={{ marginTop: SPACE.md, color: THEME.text }}>
      {sending && (
        <p
          style={{ ...textStyle, color: THEME.accent }}
          aria-live="polite"
        >{t`Sending to the PM5: interval ${interval} of ${intervals}`}</p>
      )}
      {!sending && !blocked && !failure && sent && (
        <p style={textStyle}>{i18n._(M.sent)}</p>
      )}
      {!sending && !blocked && !failure && changed && (
        <p style={textStyle}>{i18n._(M.changed)}</p>
      )}
      {!sending && blocked === 'simulated' && (
        <p style={textStyle}>{i18n._(M.simulated)}</p>
      )}
      {!sending && blocked === 'workout-running' && (
        <div role="alert">
          <p style={textStyle}>{i18n._(M.running)}</p>
          <p style={textStyle}>{t`Code: ${code}`}</p>
        </div>
      )}
      {failure && (
        <div
          role="alert"
          style={{
            color: THEME.critical,
            background:
              'color-mix(in srgb, var(--color-critical) 10%, transparent)',
            padding: SPACE.sm,
          }}
        >
          <p style={textStyle}>{message}</p>
          <p style={textStyle}>{t`Code: ${code}`}</p>
        </div>
      )}
      {(!failure ||
        failure.retryable ||
        ['workout-running', 'state-changed'].includes(failure.code)) && (
        <div style={{ opacity: disabled ? 0.55 : 1 }}>
          <Button
            onClick={send}
            disabled={disabled}
            variant={sent || changed || failure ? 'secondary' : 'primary'}
          >
            {failure && failure.retryable
              ? t`Try again`
              : i18n._(sent || changed ? M.sendAgain : M.send)}
          </Button>
        </div>
      )}
      {(!sent || failure) && (
        <p style={{ ...textStyle, color: THEME.muted, marginTop: SPACE.sm }}>
          {i18n._(M.handSet)}
        </p>
      )}
    </div>
  );
}
