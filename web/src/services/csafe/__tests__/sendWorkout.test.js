import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeCsafePM5 } from '../../../test/fakeCsafePM5.js';
import { createCsafeQueue } from '../queue.js';
import { classifyState, sendWorkoutToPM5 } from '../sendWorkout.js';
import { buildSendPlan } from '../workoutProgram.js';

const QUERY = 'f11a018d96f2';
const hexOf = (u8) =>
  Array.from(u8, (b) => b.toString(16).padStart(2, '0')).join('');
const iv = (work, unit, rest, watts) => ({ work, unit, rest, watts, rate: 22 });
// GT-1: 10 program frames; frame 5 covers intervals 2-3, frame 10 is the
// start-workout frame.
const gt1 = () => ({
  type: 'int',
  ints: [
    iv(1000, 'm', 180, 250),
    iv(1000, 'm', 180, 250),
    iv(1000, 'm', 180, 250),
    iv(1000, 'm', 0, 250),
  ],
});

function setup(fakeOptions) {
  const fake = createFakeCsafePM5(fakeOptions);
  const queue = createCsafeQueue(fake.transport);
  return { fake, queue };
}

async function send(args) {
  const pending = sendWorkoutToPM5(args);
  await vi.advanceTimersByTimeAsync(5000);
  return pending;
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('classifyState (§7)', () => {
  it('sorts every workout state into allow, running, finishing or unknown', () => {
    expect([0, 12, 13].map(classifyState)).toEqual(['allow', 'allow', 'allow']);
    for (let n = 1; n <= 9; n += 1) expect(classifyState(n)).toBe('running');
    expect([10, 11].map(classifyState)).toEqual(['finishing', 'finishing']);
    expect([14, 255, null, undefined].map(classifyState)).toEqual([
      'unknown',
      'unknown',
      'unknown',
      'unknown',
    ]);
  });
});

describe('sendWorkoutToPM5 (§8)', () => {
  it('TC-36: happy path for intervals: query, program, query; progress per interval', async () => {
    const { fake, queue } = setup();
    const progress = [];
    const result = await send({
      queue,
      workout: gt1(),
      getStreamState: () => 0,
      onProgress: (p) => progress.push(p),
    });
    const plan = buildSendPlan(gt1());
    expect(result).toMatchObject({
      ok: true,
      intervals: 4,
      frames: 10,
      key: plan.key,
    });
    expect(result.ms).toBeGreaterThanOrEqual(0);
    const written = fake.written.map(hexOf);
    expect(written).toHaveLength(12);
    expect(written[0]).toBe(QUERY);
    expect(written[11]).toBe(QUERY);
    expect(written.slice(1, 11)).toEqual(
      plan.frames.map((f) => hexOf(f.bytes))
    );
    expect(progress.map((p) => p.interval)).toEqual([1, 2, 3, 4]);
    expect(progress[0]).toEqual({
      frame: 1,
      frames: 10,
      interval: 1,
      intervals: 4,
    });
  });

  it('TC-36: a single piece sends its frames with one progress call', async () => {
    const { fake, queue } = setup();
    const progress = [];
    const result = await send({
      queue,
      workout: { type: 'dist', total: 2000, split: 500 },
      onProgress: (p) => progress.push(p),
    });
    expect(result).toMatchObject({ ok: true, intervals: null, frames: 2 });
    expect(fake.written).toHaveLength(4);
    expect(progress).toEqual([
      { frame: 1, frames: 2, interval: null, intervals: null },
    ]);
  });

  it('TC-37: an invalid plan fails at validate with zero writes', async () => {
    const { fake, queue } = setup();
    const result = await send({ queue, workout: { type: 'int', ints: [] } });
    expect(result).toEqual({
      ok: false,
      step: 'validate',
      code: 'invalid-workout',
      retryable: false,
      errors: ['no-intervals'],
    });
    expect(fake.written).toHaveLength(0);
  });

  it('TC-37: invalid-workout carries the validation codes only, never values', async () => {
    const { queue } = setup();
    const result = await send({
      queue,
      workout: { type: 'int', ints: [iv(1000, 'm', 600, 900)] },
    });
    expect(result.errors).toEqual(['rest-out-of-range', 'watts-out-of-range']);
    expect(JSON.stringify(result)).not.toMatch(/600|900/);
  });

  it('TC-38: a running stream state refuses with zero writes', async () => {
    const { fake, queue } = setup();
    const result = await send({
      queue,
      workout: gt1(),
      getStreamState: () => 3,
    });
    expect(result).toEqual({
      ok: false,
      step: 'check-state',
      code: 'workout-running',
      retryable: false,
      state: 3,
    });
    expect(fake.written).toHaveLength(0);
  });

  it('TC-38: a finishing or missing stream state leaves the decision to the query', async () => {
    for (const stream of [10, null]) {
      const { fake, queue } = setup();
      const result = await send({
        queue,
        workout: gt1(),
        getStreamState: () => stream,
      });
      expect(result.ok).toBe(true);
      expect(fake.written).toHaveLength(12);
    }
  });

  it('TC-39: the query allows 0, 12 and 13', async () => {
    for (const state of [0, 12, 13]) {
      const { queue } = setup({ workoutState: state });
      expect((await send({ queue, workout: gt1() })).ok).toBe(true);
    }
  });

  it('TC-39: the query refuses 1-9 as workout-running before any program frame', async () => {
    for (let state = 1; state <= 9; state += 1) {
      const { fake, queue } = setup({ workoutState: state });
      const result = await send({ queue, workout: gt1() });
      expect(result).toMatchObject({
        ok: false,
        step: 'check-state',
        code: 'workout-running',
        retryable: false,
        state,
        frame: 0,
        frames: 10,
      });
      expect(fake.written).toHaveLength(1);
    }
  });

  it('TC-39: 10 and 11 are pm5-finishing, 14 is unknown-state, both retryable', async () => {
    const cases = [
      [10, 'pm5-finishing'],
      [11, 'pm5-finishing'],
      [14, 'unknown-state'],
    ];
    for (const [state, code] of cases) {
      const { fake, queue } = setup({ workoutState: state });
      const result = await send({ queue, workout: gt1() });
      expect(result).toMatchObject({
        ok: false,
        step: 'check-state',
        code,
        retryable: true,
        state,
      });
      expect(result.status & 0x0f).toBe(1);
      expect(fake.written).toHaveLength(1);
    }
  });

  it('TC-40: the stream turning running mid-program stops with state-changed', async () => {
    const { fake, queue } = setup();
    const result = await send({
      queue,
      workout: gt1(),
      getStreamState: () => (fake.written.length >= 4 ? 5 : 0),
    });
    expect(result).toMatchObject({
      ok: false,
      step: 'write-program',
      code: 'state-changed',
      retryable: false,
      state: 5,
      frame: 4,
      interval: 2,
      intervals: 4,
    });
    expect(fake.written).toHaveLength(4);
  });

  it('TC-40: a running state in the trailing query is state-changed at confirm', async () => {
    const { fake, queue } = setup();
    const write = fake.transport.write;
    fake.transport.write = (bytes) => {
      if (fake.written.length === 11) fake.setWorkoutState(1);
      return write(bytes);
    };
    const result = await send({ queue, workout: gt1() });
    expect(result).toMatchObject({
      ok: false,
      step: 'confirm',
      code: 'state-changed',
      retryable: false,
      state: 1,
      frame: 11,
    });
    expect(fake.written).toHaveLength(12);
  });

  it('TC-40: a non-running trailing state still succeeds', async () => {
    const { fake, queue } = setup();
    const write = fake.transport.write;
    fake.transport.write = (bytes) => {
      if (fake.written.length === 11) fake.setWorkoutState(10);
      return write(bytes);
    };
    expect((await send({ queue, workout: gt1() })).ok).toBe(true);
  });

  it('TC-41: each transport code names its step: check-state, write-program, start-workout, confirm', async () => {
    const kinds = [
      ['write-reject', 'write-failed'],
      ['write-hang', 'write-timeout'],
      ['no-reply', 'reply-timeout'],
      ['bad-checksum', 'bad-checksum'],
      ['echo-mismatch', 'echo-mismatch'],
      ['status-only', 'echo-mismatch'],
      ['reject', 'rejected'],
      ['bad', 'bad-frame'],
      ['not-ready', 'not-ready'],
    ];
    const positions = [
      [0, { step: 'check-state', frame: 0, ids: [0x8d] }],
      [1, { step: 'write-program', frame: 1, interval: 1 }],
      [5, { step: 'write-program', frame: 5, interval: 2 }],
      [10, { step: 'start-workout', frame: 10 }],
      [11, { step: 'confirm', frame: 11 }],
    ];
    for (const [kind, code] of kinds) {
      for (const [index, where] of positions) {
        // The first reply's prev bits describe a frame from before the batch.
        if (index === 0 && ['reject', 'bad', 'not-ready'].includes(kind)) {
          continue;
        }
        const { fake, queue } = setup();
        for (let k = 0; k < index; k += 1) fake.failNext(undefined);
        fake.failNext(kind);
        const result = await send({ queue, workout: gt1() });
        expect(result).toMatchObject({
          ok: false,
          code,
          retryable: true,
          frames: 10,
          intervals: 4,
          ...where,
        });
        expect(fake.written).toHaveLength(index + 1);
      }
    }
  });

  it('TC-41: a failure carries the frame ids and, when a reply came, its length', async () => {
    const { fake, queue } = setup();
    fake.failNext(undefined);
    fake.failNext('reject');
    const rejected = await send({ queue, workout: gt1() });
    // Frame 1 is 18 01 00 01 01 08 17 01 01; the reply echoes 3 ids:
    // status + 76 03 + 3 ids + checksum = 7 bytes.
    expect(rejected).toMatchObject({
      step: 'write-program',
      code: 'rejected',
      ids: [0x18, 0x01, 0x17],
      replyLength: 7,
    });
    const quiet = setup();
    quiet.fake.failNext('no-reply');
    const timedOut = await send({ queue: quiet.queue, workout: gt1() });
    expect(timedOut.ids).toEqual([0x8d]);
    expect(timedOut).not.toHaveProperty('replyLength');
  });

  it('a time piece whose stuffed split leaves the screen command alone fails at start-workout', async () => {
    const { fake, queue } = setup();
    for (let k = 0; k < 3; k += 1) fake.failNext(undefined);
    fake.failNext('no-reply');
    const result = await send({
      queue,
      workout: { type: 'time', total: 1800, split: 1271 },
    });
    expect(result).toMatchObject({
      ok: false,
      step: 'start-workout',
      code: 'reply-timeout',
      frame: 3,
      frames: 3,
      ids: [0x13],
    });
  });

  it('TC-41: a single piece failing in its last program frame is write-program', async () => {
    const { fake, queue } = setup();
    fake.failNext(undefined);
    fake.failNext(undefined);
    fake.failNext('no-reply');
    const result = await send({
      queue,
      workout: { type: 'time', total: 1800, split: 360 },
    });
    expect(result).toMatchObject({
      ok: false,
      step: 'write-program',
      code: 'reply-timeout',
      frame: 2,
      interval: null,
      intervals: null,
    });
    expect(fake.written).toHaveLength(3);
  });

  it('a busy queue fails at connect; a close mid-send is disconnected', async () => {
    const { queue } = setup();
    const first = sendWorkoutToPM5({ queue, workout: gt1() });
    const second = await sendWorkoutToPM5({ queue, workout: gt1() });
    expect(second).toMatchObject({
      ok: false,
      step: 'connect',
      code: 'busy',
      retryable: false,
    });
    await vi.advanceTimersByTimeAsync(120);
    queue.close('disconnected');
    expect(await first).toMatchObject({
      ok: false,
      code: 'disconnected',
      retryable: false,
    });
  });

  it('never throws: a throwing stream reader or progress callback is a result', async () => {
    const { queue } = setup();
    const boom = new Error('boom');
    const thrown = await send({
      queue,
      workout: gt1(),
      getStreamState: () => {
        throw boom;
      },
    });
    expect(thrown).toMatchObject({
      ok: false,
      step: 'internal',
      code: 'internal-error',
      retryable: false,
      cause: boom,
    });
    const progress = await send({
      queue,
      workout: gt1(),
      onProgress: () => {
        throw boom;
      },
    });
    expect(progress).toMatchObject({
      ok: false,
      code: 'callback-failed',
      step: 'write-program',
      retryable: false,
      cause: boom,
    });
  });
});
