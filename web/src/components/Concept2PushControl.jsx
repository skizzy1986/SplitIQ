import React, { useEffect, useState } from 'react';
import { Trans, useLingui } from '@lingui/react/macro';
import '../i18n/concept2.js';
import { useConcept2Push } from '../hooks/useConcept2Push.js';
import { concept2Eligibility, concept2PushState } from '../utils/concept2.js';
import { CONCEPT2_LEASE_MS } from '../constants/concept2.js';
import { THEME } from '../constants/theme.js';
import { FONT } from '../constants/type.js';
import { RADIUS, SPACE, TYPE } from '../constants/tokens.js';

// One session's Concept2 Logbook push (#1002): its status and the one-tap
// send. Owns its own mutation, so a send in flight disables only this row.
//
// The push row (concept2_pushes) is the record; the mutation's answer only
// fills the gap until the row refetches.

function useCopy() {
  const { t } = useLingui();
  return {
    ineligible: {
      not_eligible: t`Only sessions rowed live in SplitIQ can be sent.`,
      no_distance: t`Cannot send: this session has no distance.`,
      duration_unparseable: t`Cannot send: this session's time could not be read.`,
    },
    refused: {
      not_found: t`Cannot send: the session was not found.`,
      not_eligible: t`Only sessions rowed live in SplitIQ can be sent.`,
      no_distance: t`Cannot send: this session has no distance.`,
      duration_unparseable: t`Cannot send: this session's time could not be read.`,
      date_unparseable: t`Cannot send: this session's date or time of day could not be read, and SplitIQ will not guess it.`,
    },
    failed: {
      timeout: t`Concept2 did not answer in time. It may not have the result. Try again.`,
      network: t`Could not reach Concept2. Check the connection and try again.`,
      upstream: t`Concept2 had a problem. Try again later.`,
      rate_limited: t`Concept2 is busy. Try again in a few minutes.`,
      unexpected: t`Something went wrong sending. Try again.`,
    },
    // A failure Concept2 will repeat: no Retry, and no "try again".
    permanent: {
      rejected: t`Concept2 refused this result, so it was not sent. Sending it again will not help.`,
      upstream: t`Concept2 did not accept this result. Sending it again will not help.`,
    },
    reconnect: t`Reconnect Concept2 in Settings.`,
    inFlight: t`Already sending. Check back in a moment.`,
    unreachable: t`Could not reach SplitIQ's server. Try again.`,
  };
}

export default function Concept2PushControl({
  session,
  push = null,
  needsReconnect = false,
}) {
  const { t } = useLingui();
  const copy = useCopy();
  const mutation = useConcept2Push();
  const eligibility = concept2Eligibility(session);
  const answer = mutation.data ?? null;

  // The clock a 'sending' row is judged by. It moves once, when the lease
  // runs out, so a send abandoned elsewhere turns into Retry without a reload.
  const [now, setNow] = useState(() => Date.now());
  const sendingSince =
    push?.status === 'sending'
      ? Date.parse(push.attempt_started_at ?? '')
      : NaN;
  useEffect(() => {
    if (!Number.isFinite(sendingSince)) return undefined;
    const wait = Math.max(0, sendingSince + CONCEPT2_LEASE_MS + 1 - Date.now());
    const id = setTimeout(() => setNow(Date.now()), wait);
    return () => clearTimeout(id);
  }, [sendingSince]);

  let state = concept2PushState(push, now);
  if (answer?.status === 'sent') state = 'sent';
  // The answer can land before the push row refetches.
  if (answer?.status === 'failed' && state === 'not_sent') state = 'failed';
  if (mutation.isPending) state = 'sending';

  // Imported history is never offered; a session already sent still says so.
  if (eligibility.reason === 'not_eligible' && state !== 'sent') return null;

  // A failure that a retry cannot fix. The answer says so (retryable:false:
  // `rejected`, or `upstream` for a 4xx). A stored row keeps only
  // last_error_code, so from the row only `rejected` reads as permanent;
  // `upstream` there also covers a 5xx, which a retry can fix, and a retry
  // of a 4xx only fails again, so it keeps Retry.
  const permanent =
    state === 'failed' &&
    (answer?.status === 'failed'
      ? answer.retryable === false
      : push?.last_error_code === 'rejected');
  const permanentReason =
    answer?.status === 'failed' ? answer.reason : push?.last_error_code;

  const reconnect =
    needsReconnect ||
    answer?.status === 'reconnect_required' ||
    answer?.status === 'not_connected';

  let message = null;
  let tone = 'muted';
  if (state !== 'sent' && !mutation.isPending) {
    if (!eligibility.eligible) {
      message = copy.ineligible[eligibility.reason];
    } else if (reconnect) {
      message = copy.reconnect;
      tone = 'caution';
    } else if (answer?.status === 'refused') {
      message = copy.refused[answer.reason] ?? copy.refused.not_found;
      tone = 'critical';
    } else if (answer?.status === 'in_flight') {
      message = copy.inFlight;
    } else if (permanent) {
      message = copy.permanent[permanentReason] ?? copy.permanent.upstream;
      tone = 'critical';
    } else if (answer?.status === 'failed') {
      message = copy.failed[answer.reason] ?? copy.failed.unexpected;
      tone = 'critical';
    } else if (mutation.isError) {
      message = copy.unreachable;
      tone = 'critical';
    } else if (state === 'failed') {
      message =
        copy.failed[push?.last_error_code] ??
        (push?.status === 'sending' ? copy.failed.timeout : null) ??
        copy.failed.unexpected;
      tone = 'critical';
    }
  }

  const statusLabel = {
    not_sent: t({ message: 'Not sent', comment: 'Concept2 push status' }),
    sending: t({ message: 'Sending…', comment: 'Concept2 push status' }),
    sent: t({ message: 'Sent', comment: 'Concept2 push status' }),
    failed: t({ message: 'Failed', comment: 'Concept2 push status' }),
  }[state];
  const statusTone = { sent: 'positive', failed: 'critical' }[state] ?? 'muted';

  const disabled =
    mutation.isPending ||
    state === 'sending' ||
    !eligibility.eligible ||
    reconnect;
  const buttonLabel =
    state === 'failed'
      ? t({ message: 'Retry', comment: 'Button: send to Concept2 again' })
      : t({ message: 'Send to Concept2', comment: 'Button' });

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: SPACE.xs,
        marginTop: SPACE.sm,
        fontFamily: FONT.sans,
      }}
    >
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          gap: SPACE.sm,
        }}
      >
        <span
          role="status"
          style={{ fontSize: TYPE.bodySm.size, color: THEME.textSubtle }}
        >
          <Trans comment="Concept2 push status line; the status follows. Concept2 is a name: keep it">
            Concept2:{' '}
            <span style={{ color: THEME[statusTone], fontWeight: 700 }}>
              {statusLabel}
            </span>
          </Trans>
        </span>
        {state !== 'sent' && !permanent && (
          <button
            type="button"
            onClick={() => {
              if (!disabled) mutation.mutate(session.id);
            }}
            disabled={disabled}
            style={{
              minHeight: 44,
              padding: `0 ${SPACE.lg}px`,
              borderRadius: RADIUS.pill,
              border: `1px solid ${disabled ? THEME.border : THEME.accent}`,
              background: 'transparent',
              color: disabled ? THEME.muted : THEME.accent,
              fontFamily: 'inherit',
              fontSize: TYPE.bodySm.size,
              fontWeight: TYPE.label.weight,
              cursor: disabled ? 'default' : 'pointer',
            }}
          >
            {buttonLabel}
          </button>
        )}
      </div>
      {message && (
        <div
          style={{
            fontSize: TYPE.caption.size,
            lineHeight: TYPE.caption.lineHeight,
            color: THEME[tone],
          }}
        >
          {message}
        </div>
      )}
    </div>
  );
}
