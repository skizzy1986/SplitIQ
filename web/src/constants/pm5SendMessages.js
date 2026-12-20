import { msg } from '@lingui/core/macro';

// PM5 is the monitor name. Menu, Terminate, Intervals and Variable are its screen labels.
export const PM5_SEND_MESSAGES = {
  invalid: msg`This plan is outside what the PM5 accepts, so nothing was sent.`,
  simulated: msg`Sending needs a real PM5.`,
  noControl: msg`This PM5 didn't open its control channel. Reconnect it, or row without sending.`,
  running: msg`A piece is running on the PM5. End it there first (Menu, then Terminate). SplitIQ keeps recording.`,
  finishing: msg`The PM5 is finishing the last piece. Send again in a moment.`,
  checkFailed: msg`Couldn't check the PM5, so nothing was sent.`,
  stateChanged: msg`The PM5 started a piece while sending. Check the PM5 screen. SplitIQ keeps recording.`,
  unconfirmed: msg`The workout went across, but the PM5 didn't confirm it. Check the PM5 screen before you row.`,
  handSet: msg`Or row without sending: set the same workout on the PM5 by hand (Intervals, then Variable) and start rowing.`,
  send: msg`Send to PM5`,
  sendAgain: msg`Send again`,
  sent: msg`Sent to the PM5. Start rowing when you're ready.`,
  changed: msg`You changed the plan after sending it. Send it again, or the PM5 keeps the one you sent.`,
};
