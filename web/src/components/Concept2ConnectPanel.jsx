import React, { useEffect, useId, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { Trans, useLingui } from '@lingui/react/macro';
import '../i18n/concept2.js';
import { useConcept2Connection } from '../hooks/useConcept2Connection.js';
import { useConcept2Connect } from '../hooks/useConcept2Connect.js';
import { useConcept2WeightClass } from '../hooks/useConcept2WeightClass.js';
import { CONCEPT2_WEIGHT_CLASSES } from '../constants/concept2.js';
import { THEME } from '../constants/theme.js';
import { FONT } from '../constants/type.js';
import { RADIUS, SPACE, TYPE } from '../constants/tokens.js';
import {
  readConcept2Callback,
  concept2CallbackMessage,
  clearConcept2CallbackFromUrl,
} from '../utils/concept2Callback.js';

// Settings > Integrations: connect SplitIQ to the user's own Concept2
// Logbook (#1002). The browser never talks to Concept2; Connect navigates to
// the authorize URL concept2-connect returns, and Concept2 sends the browser
// back to the app with ?concept2=… which this panel reads and clears.

function Button({ label, onClick, disabled, primary, tone = 'accent' }) {
  const accent = THEME[tone] ?? THEME.accent;
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      style={{
        background: primary && !disabled ? accent : 'transparent',
        border: `1px solid ${disabled ? THEME.border : accent}`,
        color:
          primary && !disabled ? THEME.bg : disabled ? THEME.muted : accent,
        borderRadius: RADIUS.sm,
        padding: `${SPACE.sm}px ${SPACE.md}px`,
        minHeight: 44,
        fontSize: TYPE.label.size,
        fontWeight: TYPE.label.weight,
        letterSpacing: TYPE.label.letterSpacing,
        fontFamily: FONT.sans,
        cursor: disabled ? 'default' : 'pointer',
        whiteSpace: 'nowrap',
      }}
    >
      {label}
    </button>
  );
}

const textStyle = {
  fontSize: TYPE.bodySm.size,
  lineHeight: TYPE.bodySm.lineHeight,
  color: THEME.textSubtle,
  margin: 0,
};

function useWeightClassLabels() {
  const { t } = useLingui();
  return {
    H: t({
      message: 'Heavyweight (H)',
      comment: 'Concept2 weight class option',
    }),
    L: t({
      message: 'Lightweight (L)',
      comment: 'Concept2 weight class option',
    }),
  };
}

// A required choice with no default when connecting (AC14).
function WeightClassChoice({ value, onChange }) {
  const labels = useWeightClassLabels();
  const name = useId();
  return (
    <fieldset
      style={{
        border: 'none',
        margin: 0,
        padding: 0,
        display: 'flex',
        flexDirection: 'column',
        gap: SPACE.xs,
      }}
    >
      <legend
        style={{
          padding: 0,
          marginBottom: SPACE.xs,
          fontSize: TYPE.bodySm.size,
          fontWeight: TYPE.label.weight,
          color: THEME.text,
        }}
      >
        <Trans comment="Label above the Concept2 weight class choice">
          Weight class
        </Trans>
      </legend>
      {CONCEPT2_WEIGHT_CLASSES.map((wc) => (
        <label
          key={wc}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: SPACE.sm,
            minHeight: 44,
            fontSize: TYPE.body.size,
            color: THEME.text,
            cursor: 'pointer',
          }}
        >
          <input
            type="radio"
            name={name}
            value={wc}
            checked={value === wc}
            onChange={() => onChange(wc)}
          />
          {labels[wc]}
        </label>
      ))}
      <p style={textStyle}>
        <Trans comment="Helper under the Concept2 weight class choice. Concept2 is a name: keep it">
          Your weight class as Concept2 defines it. It goes with every result
          you send.
        </Trans>
      </p>
    </fieldset>
  );
}

function DisconnectConfirm({ isPending, isError, onConfirm, onCancel }) {
  const { t } = useLingui();
  const headingId = useId();
  const headingRef = useRef(null);
  useEffect(() => {
    headingRef.current?.focus();
  }, []);
  return (
    <div
      role="group"
      aria-labelledby={headingId}
      style={{
        border: `1px solid ${THEME.critical}`,
        borderRadius: RADIUS.sm,
        padding: `${SPACE.md}px`,
        display: 'flex',
        flexDirection: 'column',
        gap: SPACE.sm,
      }}
    >
      <div
        id={headingId}
        ref={headingRef}
        tabIndex={-1}
        style={{
          fontSize: TYPE.body.size,
          fontWeight: TYPE.body.weight,
          color: THEME.critical,
          outline: 'none',
        }}
      >
        <Trans comment="Heading of the Concept2 disconnect confirmation">
          Disconnect Concept2?
        </Trans>
      </div>
      <p style={textStyle}>
        <Trans comment="Concept2 disconnect confirmation. Logbook is a name: keep it">
          Your Logbook results stay. SplitIQ forgets the sign-in and sends
          nothing more until you connect again.
        </Trans>
      </p>
      {isError && (
        <p role="alert" style={{ ...textStyle, color: THEME.critical }}>
          <Trans comment="Error after confirming a Concept2 disconnect">
            Disconnect failed. Try again.
          </Trans>
        </p>
      )}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: SPACE.sm }}>
        <Button
          label={
            isPending
              ? t({ message: 'Disconnecting…', comment: 'Button, busy' })
              : t({ message: 'Disconnect', comment: 'Button' })
          }
          onClick={onConfirm}
          disabled={isPending}
          primary
          tone="critical"
        />
        <Button
          label={t({ message: 'Cancel', comment: 'Button' })}
          onClick={onCancel}
          disabled={isPending}
          tone="muted"
        />
      </div>
    </div>
  );
}

export default function Concept2ConnectPanel() {
  const { t } = useLingui();
  const labels = useWeightClassLabels();
  const { connection, isLoading, isError, refetch } = useConcept2Connection();
  const { start, disconnect } = useConcept2Connect();
  const weightClass = useConcept2WeightClass();
  const [choice, setChoice] = useState(null);
  const [confirming, setConfirming] = useState(false);
  // Read once: the URL is cleaned straight after, and a remount must not
  // announce the same return twice.
  const [callback] = useState(() => readConcept2Callback(window.location));
  useEffect(() => {
    if (callback) clearConcept2CallbackFromUrl(window);
  }, [callback]);
  const notice = concept2CallbackMessage(callback);
  const selectId = useId();
  // The APK has no web origin for Concept2 to send the browser back to.
  const native = Capacitor.isNativePlatform();

  const shell = (children) => (
    <section
      aria-label={t({
        message: 'Concept2 Logbook connection',
        comment:
          'Screen reader only: name of the Concept2 settings panel. Concept2 and Logbook are names: keep them',
      })}
      style={{
        background: THEME.surface,
        border: `1px solid ${THEME.border}`,
        borderRadius: RADIUS.md,
        padding: `${SPACE.lg}px`,
        display: 'flex',
        flexDirection: 'column',
        gap: SPACE.sm,
        fontFamily: FONT.sans,
      }}
    >
      <div
        style={{
          fontSize: TYPE.micro.size,
          fontWeight: TYPE.micro.weight,
          letterSpacing: TYPE.micro.letterSpacing,
          color: THEME.muted,
        }}
      >
        CONCEPT2 LOGBOOK
      </div>
      {notice && (
        <div
          role="status"
          style={{
            fontSize: TYPE.bodySm.size,
            lineHeight: TYPE.bodySm.lineHeight,
            color: THEME[notice.tone] ?? THEME.text,
          }}
        >
          {notice.text}
        </div>
      )}
      {children}
    </section>
  );

  if (isLoading) {
    return shell(
      <div style={{ fontSize: TYPE.bodySm.size, color: THEME.muted }}>
        <Trans comment="Loading state">Checking Concept2 connection…</Trans>
      </div>
    );
  }

  // A failed read is its own state, never "not connected": that would invite
  // a pointless second OAuth round trip.
  if (isError) {
    return shell(
      <>
        <div
          style={{
            fontSize: TYPE.body.size,
            fontWeight: TYPE.body.weight,
            color: THEME.critical,
          }}
        >
          <Trans comment="Error state heading">
            Could not read the Concept2 connection
          </Trans>
        </div>
        <div>
          <Button
            label={t({
              message: 'Retry',
              comment: 'Button in the error state',
            })}
            onClick={() => refetch()}
            tone="critical"
          />
        </div>
      </>
    );
  }

  const headline = (text, tone = 'text') => (
    <div
      style={{
        fontSize: TYPE.body.size,
        fontWeight: TYPE.body.weight,
        lineHeight: TYPE.body.lineHeight,
        color: THEME[tone],
      }}
    >
      {text}
    </div>
  );

  const startError = start.isError && (
    <div
      role="alert"
      style={{ fontSize: TYPE.caption.size, color: THEME.critical }}
    >
      <Trans comment="Error after pressing Connect for Concept2">
        Could not start the Concept2 connection. Try again.
      </Trans>
    </div>
  );

  const webOnly = (
    <p style={textStyle}>
      <Trans comment="Shown in the Android app instead of the Concept2 Connect button">
        Connect from SplitIQ on the web.
      </Trans>
    </p>
  );

  // Not connected: pick a weight class, then Connect.
  if (!connection) {
    return shell(
      <>
        {headline(t`Not connected`)}
        <p style={textStyle}>
          <Trans comment="Concept2 panel detail. Concept2 and Logbook are names: keep them">
            Send sessions you row live in SplitIQ to your own Concept2 Logbook,
            one tap per session.
          </Trans>
        </p>
        {native ? (
          webOnly
        ) : (
          <>
            <WeightClassChoice value={choice} onChange={setChoice} />
            {startError}
            <div>
              <Button
                label={
                  start.isPending
                    ? t({
                        message: 'Opening Concept2…',
                        comment: 'Button, busy',
                      })
                    : t({ message: 'Connect', comment: 'Button' })
                }
                onClick={() => start.mutate(choice)}
                disabled={!choice || start.isPending}
                primary
              />
            </div>
          </>
        )}
      </>
    );
  }

  const disconnectControls = confirming ? (
    <DisconnectConfirm
      isPending={disconnect.isPending}
      isError={disconnect.isError}
      onConfirm={() =>
        disconnect.mutate(undefined, { onSuccess: () => setConfirming(false) })
      }
      onCancel={() => {
        setConfirming(false);
        disconnect.reset();
      }}
    />
  ) : (
    <div>
      <Button
        label={t({ message: 'Disconnect', comment: 'Button' })}
        onClick={() => setConfirming(true)}
        tone="muted"
      />
    </div>
  );

  // The grant was refused: reconnect with the stored class preselected.
  if (connection.needs_reconnect) {
    const reconnectClass = choice ?? connection.weight_class;
    return shell(
      <>
        {headline(t`Reconnect Concept2`, 'caution')}
        <p style={textStyle}>
          <Trans comment="Concept2 panel detail when the sign-in stopped working">
            Concept2 no longer accepts the saved sign-in. Reconnect to send
            sessions again.
          </Trans>
        </p>
        {native ? (
          webOnly
        ) : (
          <>
            <WeightClassChoice value={reconnectClass} onChange={setChoice} />
            {startError}
            <div>
              <Button
                label={
                  start.isPending
                    ? t({
                        message: 'Opening Concept2…',
                        comment: 'Button, busy',
                      })
                    : t({ message: 'Reconnect Concept2', comment: 'Button' })
                }
                onClick={() => start.mutate(reconnectClass)}
                disabled={!reconnectClass || start.isPending}
                primary
              />
            </div>
          </>
        )}
        {disconnectControls}
      </>
    );
  }

  return shell(
    <>
      {headline(t`Connected`, 'positive')}
      <div style={{ display: 'flex', flexDirection: 'column', gap: SPACE.xs }}>
        <label
          htmlFor={selectId}
          style={{
            fontSize: TYPE.bodySm.size,
            fontWeight: TYPE.label.weight,
            color: THEME.text,
          }}
        >
          <Trans comment="Label above the Concept2 weight class choice">
            Weight class
          </Trans>
        </label>
        <select
          id={selectId}
          value={connection.weight_class}
          disabled={weightClass.isPending}
          onChange={(e) => weightClass.mutate(e.target.value)}
          style={{
            alignSelf: 'flex-start',
            minHeight: 44,
            background: THEME.field,
            color: THEME.text,
            border: `1px solid ${THEME.border}`,
            borderRadius: RADIUS.sm,
            padding: `0 ${SPACE.sm}px`,
            fontFamily: FONT.sans,
            fontSize: TYPE.body.size,
          }}
        >
          {CONCEPT2_WEIGHT_CLASSES.map((wc) => (
            <option key={wc} value={wc}>
              {labels[wc]}
            </option>
          ))}
        </select>
        <p style={textStyle}>
          <Trans comment="Helper under the Concept2 weight class choice. Concept2 is a name: keep it">
            Your weight class as Concept2 defines it. It goes with every result
            you send.
          </Trans>
        </p>
        {weightClass.isError && (
          <div
            role="alert"
            style={{ fontSize: TYPE.caption.size, color: THEME.critical }}
          >
            <Trans comment="Error after changing the Concept2 weight class">
              Could not save the weight class. Try again.
            </Trans>
          </div>
        )}
      </div>
      {disconnectControls}
    </>
  );
}
