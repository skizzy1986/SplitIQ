// The one owner of a PM5's CSAFE control channel: one frame in flight, a reply
// awaited before the next write ("do not send until a response has been
// received", p.12), at least 50 ms between write starts (Table 10, p.12), and
// atomic program batches. Polls (the later force-curve pull) wait behind any
// program. run() never rejects; every failure is a result with a code.
import { MIN_FRAME_GAP_MS, REPLY_STATUS } from '../../constants/csafe.js';
import { REPLY_IDLE, checkEcho, parseReply, pushReplyChunk } from './frame.js';

const PREV_CODE = {
  reject: 'rejected',
  bad: 'bad-frame',
  'not-ready': 'not-ready',
};
const DRAIN_AFTER = ['write-failed', 'write-timeout', 'reply-timeout'];
const CLOSED = Symbol('closed');

export function createCsafeQueue(transport, options = {}) {
  const {
    writeTimeoutMs = 1000,
    replyTimeoutMs = 1000,
    minGapMs = MIN_FRAME_GAP_MS,
    drainMs = 1000,
    now = Date.now,
  } = options;

  let closed = false;
  let draining = false;
  let current = null;
  let pendingProgram = null;
  let polls = [];
  let lastWriteStart = -Infinity;
  let lastToggle = null;
  let replyWindow = null;
  const stats = { stray: 0, toggleRepeats: 0 };
  const waits = new Map();

  // Every timer goes through here, so close() can end them all at once.
  // A cleared timer's promise never settles; close() settles it with CLOSED.
  function timer(ms) {
    if (closed) return { promise: Promise.resolve(CLOSED), cancel: () => {} };
    let id;
    const promise = new Promise((resolve) => {
      id = setTimeout(() => {
        waits.delete(id);
        resolve(null);
      }, ms);
      waits.set(id, resolve);
    });
    const cancel = () => {
      clearTimeout(id);
      waits.delete(id);
    };
    return { promise, cancel };
  }

  function onChunk(chunk) {
    if (!replyWindow) {
      stats.stray += 1;
      return;
    }
    const next = pushReplyChunk(replyWindow.assembler, chunk);
    replyWindow.assembler = next.state;
    for (const frame of next.frames) {
      if (replyWindow.frame) {
        stats.stray += 1;
      } else {
        replyWindow.frame = frame;
        if (replyWindow.wake) replyWindow.wake();
      }
    }
  }

  const unsubscribe = transport.onChunk(onChunk);

  // A settled batch stops counting as running at once, so a caller that
  // awaits one program can submit the next without hitting `busy`.
  function settle(batch, result) {
    if (batch.done) return;
    batch.done = true;
    if (current === batch) current = null;
    batch.resolve(result);
  }

  function fail(batch, code, index, extra = {}) {
    settle(batch, {
      ok: false,
      code,
      index,
      total: batch.frames.length,
      ...extra,
    });
  }

  function startDrain() {
    draining = true;
    timer(drainMs).promise.then(() => {
      draining = false;
      if (!closed) pump();
    });
  }

  // Resolves with { ok: true } or { ok: false, code, cause? }. A write that
  // settles after its timeout is ignored.
  function writeWithTimeout(bytes) {
    return new Promise((resolve) => {
      let done = false;
      const finish = (result) => {
        if (done) return;
        done = true;
        resolve(result);
      };
      const limit = timer(writeTimeoutMs);
      limit.promise.then((v) =>
        finish(v === CLOSED ? CLOSED : { ok: false, code: 'write-timeout' })
      );
      let pending;
      try {
        pending = Promise.resolve(transport.write(bytes));
      } catch (cause) {
        pending = Promise.reject(cause);
      }
      pending.then(
        () => {
          limit.cancel();
          finish({ ok: true });
        },
        (cause) => {
          limit.cancel();
          finish({ ok: false, code: 'write-failed', cause });
        }
      );
    });
  }

  function waitForReply() {
    if (closed || !replyWindow) return Promise.resolve(CLOSED);
    if (replyWindow.frame) return Promise.resolve(replyWindow.frame);
    return new Promise((resolve) => {
      const limit = timer(replyTimeoutMs);
      const open = replyWindow;
      open.wake = () => {
        limit.cancel();
        resolve(open.frame);
      };
      limit.promise.then((v) => resolve(v === CLOSED ? CLOSED : null));
    });
  }

  function validate(frame, index, expect) {
    if (!frame.ok) return { code: frame.error };
    const parsed = parseReply(frame.body);
    if (!parsed.ok) return { code: parsed.error };
    const reply = parsed.reply;
    const toggle = reply.status & REPLY_STATUS.TOGGLE;
    if (lastToggle !== null && toggle === lastToggle) stats.toggleRepeats += 1;
    lastToggle = toggle;
    // The first reply of a batch reports on a frame from outside it.
    if (index > 0 && reply.prev !== 'ok') {
      return { code: PREV_CODE[reply.prev], reply };
    }
    const echo = checkEcho(reply, expect);
    if (echo) return { code: echo, reply };
    return { reply };
  }

  async function runFrame(batch, index) {
    const { bytes, expect } = batch.frames[index];
    // close() can run from a callback or between a timer and its
    // continuation, so every await is followed by a check: no write and no
    // timer after close.
    const stop = batch.beforeFrame ? batch.beforeFrame(index) : null;
    if (closed) return CLOSED;
    if (stop) return { code: stop };
    const gap = lastWriteStart + minGapMs - now();
    if (gap > 0) await timer(gap).promise;
    if (closed) return CLOSED;
    // Open the window before writing: a reply can complete before the write
    // promise resolves, and it must be kept, not counted as stray.
    replyWindow = { assembler: REPLY_IDLE, frame: null, wake: null };
    lastWriteStart = now();
    const written = await writeWithTimeout(bytes);
    if (closed || written === CLOSED) return CLOSED;
    if (!written.ok) return written;
    const frame = await waitForReply();
    if (closed || frame === CLOSED) return CLOSED;
    replyWindow = null;
    if (!frame) return { code: 'reply-timeout' };
    const replyLength = frame.ok ? frame.body.length : undefined;
    const checked = validate(frame, index, expect);
    if (checked.code) return { ...checked, replyLength };
    const after = batch.afterReply
      ? batch.afterReply(index, checked.reply)
      : null;
    if (closed) return CLOSED;
    if (after) return { code: after, reply: checked.reply, replyLength };
    return { reply: checked.reply };
  }

  async function execute(batch) {
    const replies = [];
    for (let index = 0; index < batch.frames.length; index += 1) {
      batch.index = index;
      let step;
      try {
        step = await runFrame(batch, index);
      } catch (cause) {
        // A caller's callback threw: end the batch rather than reject run().
        replyWindow = null;
        step = { code: 'callback-failed', cause };
      }
      if (step === CLOSED || batch.done) return;
      if (step.code) {
        replyWindow = null;
        const extra = {};
        if (step.reply) extra.reply = step.reply;
        if (step.cause) extra.cause = step.cause;
        if (step.replyLength !== undefined) {
          extra.replyLength = step.replyLength;
        }
        fail(batch, step.code, index, extra);
        if (DRAIN_AFTER.includes(step.code)) startDrain();
        return;
      }
      replies.push(step.reply);
    }
    settle(batch, { ok: true, replies });
  }

  function pump() {
    if (closed || current || draining) return;
    const batch = pendingProgram || polls.shift();
    if (!batch) return;
    if (batch === pendingProgram) pendingProgram = null;
    current = batch;
    execute(batch).finally(() => {
      if (current === batch) current = null;
      pump();
    });
  }

  function run(input) {
    return new Promise((resolve) => {
      // A malformed batch is refused before anything is written, with the
      // code for a frame the receiver cannot use.
      const frames = input && input.frames;
      const wellFormed =
        input &&
        typeof input === 'object' &&
        (frames == null ||
          (Array.isArray(frames) &&
            frames.every((f) => f && f.bytes && f.expect)));
      if (!wellFormed) {
        return resolve({ ok: false, code: 'bad-frame', index: 0, total: 0 });
      }
      const batch = {
        kind: input.kind,
        key: input.key,
        frames: frames || [],
        beforeFrame: input.beforeFrame,
        afterReply: input.afterReply,
        index: 0,
        done: false,
        resolve,
      };
      if (closed) return fail(batch, 'disconnected', 0);
      if (batch.kind === 'program') {
        const programBusy =
          pendingProgram || (current && current.kind === 'program');
        if (programBusy) return fail(batch, 'busy', 0);
        pendingProgram = batch;
      } else {
        if (batch.key !== undefined) {
          const older = polls.find((p) => p.key === batch.key);
          if (older) {
            polls = polls.filter((p) => p !== older);
            fail(older, 'superseded', 0);
          }
        }
        polls.push(batch);
      }
      pump();
    });
  }

  function close() {
    if (closed) return;
    closed = true;
    replyWindow = null;
    for (const [id, resolve] of waits) {
      clearTimeout(id);
      resolve(CLOSED);
    }
    waits.clear();
    if (current) fail(current, 'disconnected', current.index);
    if (pendingProgram) fail(pendingProgram, 'disconnected', 0);
    polls.forEach((p) => fail(p, 'disconnected', 0));
    current = null;
    pendingProgram = null;
    polls = [];
    unsubscribe();
  }

  return {
    run,
    close,
    isBusy: () =>
      Boolean((current && !current.done) || pendingProgram || polls.length),
    stats: () => ({ ...stats }),
  };
}
