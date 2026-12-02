// Sends a workout to the PM5 through a CsafeQueue: validate, check the
// workout state, write the program frames, then check the state again. One
// atomic batch, so nothing interleaves between the check and the program.
// Never throws: every outcome is a SendResult naming the step and a code.
import {
  CSAFE_WRAPPER,
  PM5_SEND_STATES,
  PM_CMD,
} from '../../constants/csafe.js';
import { workoutStateQuery } from './commands.js';
import { buildFrame } from './frame.js';
import { buildSendPlan, validateForPM5 } from './workoutProgram.js';

const TRANSPORT_CODES = [
  'write-failed',
  'write-timeout',
  'reply-timeout',
  'bad-checksum',
  'bad-reply',
  'echo-mismatch',
  'rejected',
  'bad-frame',
  'not-ready',
];
const RETRYABLE = [...TRANSPORT_CODES, 'pm5-finishing', 'unknown-state'];

export function classifyState(n) {
  if (PM5_SEND_STATES.allow.includes(n)) return 'allow';
  if (PM5_SEND_STATES.running.includes(n)) return 'running';
  if (PM5_SEND_STATES.finishing.includes(n)) return 'finishing';
  return 'unknown';
}

const REFUSAL = {
  running: 'workout-running',
  finishing: 'pm5-finishing',
  unknown: 'unknown-state',
};

function stateOf(reply) {
  const entry = reply.entries[0];
  const item =
    entry && entry.items.find((i) => i.id === PM_CMD.GET_WORKOUTSTATE);
  return item && item.data && item.data.length ? item.data[0] : null;
}

function failure(step, code, extra = {}) {
  return {
    ok: false,
    step,
    code,
    retryable: RETRYABLE.includes(code),
    ...extra,
  };
}

// `frame` numbers the program frames 1..frames; the first state check is
// frame 0 and the trailing one frames + 1, so a code line reads "5/10".
// A failure also carries the failed frame's command `ids` and, when a reply
// came back, `replyLength` (unstuffed status + data + checksum bytes).
// A throwing getStreamState or onProgress is a caller bug, returned as
// `internal-error` (or the queue's `callback-failed`) rather than thrown.
export async function sendWorkoutToPM5(args) {
  try {
    return await send(args);
  } catch (cause) {
    return failure('internal', 'internal-error', { cause });
  }
}

async function send({
  queue,
  workout,
  getStreamState = () => null,
  onProgress = () => {},
  now = Date.now,
}) {
  const started = now();
  const invalid = validateForPM5(workout);
  if (invalid.length) {
    // Codes only: the workout's values stay out of error reports.
    return failure('validate', 'invalid-workout', {
      errors: invalid.map((e) => e.code),
    });
  }
  const streamState = getStreamState();
  if (streamState != null && classifyState(streamState) === 'running') {
    return failure('check-state', 'workout-running', { state: streamState });
  }

  const plan = buildSendPlan(workout);
  const program = plan.frames.length;
  const query = workoutStateQuery(CSAFE_WRAPPER.SETUSERCFG1);
  const queryFrame = {
    bytes: buildFrame(query.contents),
    expect: query.expect,
  };
  const frames = [queryFrame, ...plan.frames, queryFrame];
  const last = frames.length - 1;
  const programFrame = (index) => plan.frames[index - 1];
  let state = null;
  let shownInterval;

  const beforeFrame = (index) => {
    if (index === 0) return null;
    const live = getStreamState();
    if (live != null && classifyState(live) === 'running') {
      state = live;
      return 'state-changed';
    }
    if (index < last) {
      const covers = programFrame(index).intervals;
      const interval = covers ? covers[0] : null;
      if (index === 1 || (interval != null && interval !== shownInterval)) {
        shownInterval = interval;
        onProgress({
          frame: index,
          frames: program,
          interval,
          intervals: plan.intervals,
        });
      }
    }
    return null;
  };

  const afterReply = (index, reply) => {
    if (index !== 0 && index !== last) return null;
    state = stateOf(reply);
    const kind = classifyState(state);
    if (index === 0) return kind === 'allow' ? null : REFUSAL[kind];
    return kind === 'running' ? 'state-changed' : null;
  };

  const result = await queue.run({
    kind: 'program',
    frames,
    beforeFrame,
    afterReply,
  });

  if (result.ok) {
    return {
      ok: true,
      intervals: plan.intervals,
      frames: program,
      key: plan.key,
      ms: now() - started,
    };
  }

  const { code, index } = result;
  const extra = { frame: index, frames: program, intervals: plan.intervals };
  if (frames[index]) extra.ids = frames[index].expect.ids;
  if (result.reply) extra.status = result.reply.status;
  if (result.replyLength !== undefined) extra.replyLength = result.replyLength;
  if (state != null) extra.state = state;
  if (result.cause) extra.cause = result.cause;
  if (code === 'busy') return failure('connect', code, extra);

  let step = 'write-program';
  if (index === 0) step = 'check-state';
  else if (index === last) step = 'confirm';
  else if (programFrame(index).start) step = 'start-workout';
  if (step === 'write-program') {
    const covers = programFrame(index).intervals;
    extra.interval = covers ? covers[0] : null;
  }
  return failure(step, code, extra);
}
