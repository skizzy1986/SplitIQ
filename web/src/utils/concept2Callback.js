// The Concept2 OAuth callback returns to the app root with the outcome in the
// query string: `?concept2=connected` or `?concept2=error&reason=<reason>`
// (supabase/functions/concept2-oauth-callback). Modelled on stravaCallback.js:
// pure, so the parsing and the message branches are tested without mounting
// the app. Concept2ConnectPanel reads and clears it; App.jsx and MobileApp.jsx
// only import readConcept2Callback, from concept2Return.js, to open Settings.

import { i18n } from '@lingui/core';
import { msg, t } from '@lingui/core/macro';
import '../i18n/concept2.js';

// The URL half lives in concept2Return.js, message-free, so the shells that
// only need to know a return happened do not carry these words.
export {
  readConcept2Callback,
  clearConcept2CallbackFromUrl,
} from './concept2Return.js';

// The vocabulary concept2-oauth-callback's fail() calls emit. `denied` is a
// choice, not a fault, and has its own message below.
export const CONCEPT2_CALLBACK_REASON_MESSAGES = {
  method: msg`The connection link was opened incorrectly. Start the connection again.`,
  state: msg`The connection link had expired or been used already. Start the connection again.`,
  code: msg`Concept2 did not send back an authorisation code. Start the connection again.`,
  exchange: msg`Concept2 rejected the connection attempt. Try connecting again.`,
  server: msg`Something went wrong finishing the connection. Try again.`,
  unknown: msg`The connection did not complete. Try again.`,
};

export function describeConcept2CallbackReason(reason) {
  return i18n._(
    Object.prototype.hasOwnProperty.call(
      CONCEPT2_CALLBACK_REASON_MESSAGES,
      reason
    )
      ? CONCEPT2_CALLBACK_REASON_MESSAGES[reason]
      : CONCEPT2_CALLBACK_REASON_MESSAGES.unknown
  );
}

export function concept2CallbackMessage(callback) {
  if (!callback) return null;
  if (callback.status === 'connected') {
    return {
      tone: 'positive',
      text: t({
        message: 'Concept2 Logbook connected.',
        comment: 'Concept2 and Logbook are names: keep them',
      }),
    };
  }
  if (callback.reason === 'denied') {
    return {
      tone: 'muted',
      text: t`Concept2 connection cancelled. Nothing was changed — connect whenever you are ready.`,
    };
  }
  const why = describeConcept2CallbackReason(callback.reason);
  return {
    tone: 'critical',
    text: t`Concept2 could not be connected. ${why}`,
  };
}
