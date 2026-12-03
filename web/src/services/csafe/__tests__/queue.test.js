import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeCsafePM5 } from '../../../test/fakeCsafePM5.js';
import { workoutStateQuery } from '../commands.js';
import { buildFrame } from '../frame.js';
import { createCsafeQueue } from '../queue.js';
import { buildSendPlan } from '../workoutProgram.js';

const h = (s) =>
  s
    .trim()
    .split(/\s+/)
    .map((x) => parseInt(x, 16));

const query = () => {
  const q = workoutStateQuery();
  return { bytes: buildFrame(q.contents), expect: q.expect };
};
const program = () =>
  buildSendPlan({
    type: 'int',
    ints: [
      { work: 1000, unit: 'm', rest: 180, watts: 250, rate: 22 },
      { work: 1000, unit: 'm', rest: 0, watts: 250, rate: 22 },
    ],
  }).frames.map(({ bytes, expect }) => ({ bytes, expect }));

// A transport that answers each write with the next scripted notification.
function scripted(replies) {
  const listeners = new Set();
  const written = [];
  return {
    written,
    transport: {
      write(bytes) {
        written.push(bytes);
        const reply = replies.shift();
        setTimeout(() => {
          if (reply) listeners.forEach((l) => l(Uint8Array.from(h(reply))));
        }, 1);
        return Promise.resolve();
      },
      onChunk(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
  };
}

// Writes timestamped with the fake clock.
function timed(fake) {
  const starts = [];
  const write = fake.transport.write;
  fake.transport.write = (bytes) => {
    starts.push(Date.now());
    return write(bytes);
  };
  return starts;
}

async function settle(promise, ms = 5000) {
  await vi.advanceTimersByTimeAsync(ms);
  return promise;
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('createCsafeQueue: one frame in flight (§6)', () => {
  it('TC-25: the next write waits for the reply, and starts are at least 50 ms apart', async () => {
    const fake = createFakeCsafePM5();
    const starts = timed(fake);
    const replies = [];
    fake.transport.onChunk(() => replies.push(Date.now()));
    const queue = createCsafeQueue(fake.transport);
    const result = await settle(
      queue.run({ kind: 'program', frames: [query(), ...program()] })
    );
    expect(result.ok).toBe(true);
    expect(result.replies).toHaveLength(7);
    expect(fake.written).toHaveLength(7);
    for (let i = 1; i < starts.length; i += 1) {
      expect(starts[i] - starts[i - 1]).toBeGreaterThanOrEqual(50);
      expect(starts[i]).toBeGreaterThanOrEqual(replies[i - 1]);
    }
    expect(result.replies[0].entries[0].items[0]).toEqual({
      id: 0x8d,
      data: [0],
    });
  });

  it('TC-26: a reply that completes before the write resolves is kept', async () => {
    const fake = createFakeCsafePM5();
    fake.failNext('reply-before-write');
    const queue = createCsafeQueue(fake.transport);
    const result = await settle(
      queue.run({ kind: 'program', frames: [query()] })
    );
    expect(result.ok).toBe(true);
    expect(queue.stats().stray).toBe(0);
  });

  it('TC-27: a rejected write is write-failed; the next batch waits out the drain', async () => {
    const fake = createFakeCsafePM5();
    const starts = timed(fake);
    fake.failNext('write-reject');
    const queue = createCsafeQueue(fake.transport);
    const first = await settle(
      queue.run({ kind: 'program', frames: [query()] }),
      10
    );
    expect(first).toMatchObject({
      ok: false,
      code: 'write-failed',
      index: 0,
      total: 1,
    });
    expect(first.cause).toBeInstanceOf(Error);
    const failedAt = starts[0];
    const next = queue.run({ kind: 'program', frames: [query()] });
    await vi.advanceTimersByTimeAsync(900);
    expect(fake.written).toHaveLength(1);
    expect((await settle(next, 2000)).ok).toBe(true);
    expect(starts[1] - failedAt).toBeGreaterThanOrEqual(1000);
  });

  it('TC-27: a write that never settles is write-timeout at 1 s', async () => {
    const fake = createFakeCsafePM5();
    fake.failNext('write-hang');
    const queue = createCsafeQueue(fake.transport);
    let result;
    queue.run({ kind: 'program', frames: [query()] }).then((r) => {
      result = r;
    });
    await vi.advanceTimersByTimeAsync(999);
    expect(result).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(result).toMatchObject({
      ok: false,
      code: 'write-timeout',
      index: 0,
    });
  });

  it('a write that throws at once is write-failed', async () => {
    const queue = createCsafeQueue({
      write() {
        throw new Error('no GATT');
      },
      onChunk: () => () => {},
    });
    const result = await settle(
      queue.run({ kind: 'program', frames: [query()] })
    );
    expect(result).toMatchObject({ ok: false, code: 'write-failed' });
  });

  it('TC-28: no reply is reply-timeout; a late reply in the drain is discarded', async () => {
    const fake = createFakeCsafePM5();
    fake.failNext('no-reply');
    const queue = createCsafeQueue(fake.transport);
    let result;
    queue.run({ kind: 'program', frames: [query()] }).then((r) => {
      result = r;
    });
    await vi.advanceTimersByTimeAsync(999);
    expect(result).toBeUndefined();
    await vi.advanceTimersByTimeAsync(10);
    expect(result).toMatchObject({
      ok: false,
      code: 'reply-timeout',
      index: 0,
    });
    fake.notify(h('F1 01 1A 03 8D 01 00 94 F2'));
    expect(queue.stats().stray).toBe(1);
    const next = await settle(
      queue.run({ kind: 'program', frames: [query()] })
    );
    expect(next.ok).toBe(true);
    expect(next.replies[0].status & 0x0f).toBe(1);
  });

  it('TC-29: a bad checksum fails the batch', async () => {
    const fake = createFakeCsafePM5();
    fake.failNext('bad-checksum');
    const queue = createCsafeQueue(fake.transport);
    const result = await settle(
      queue.run({ kind: 'program', frames: [query()] })
    );
    expect(result).toMatchObject({ ok: false, code: 'bad-checksum', index: 0 });
  });

  it('TC-29: prev-frame bits fail from index 1 and are ignored on index 0', async () => {
    const cases = [
      ['reject', 'rejected'],
      ['bad', 'bad-frame'],
      ['not-ready', 'not-ready'],
    ];
    for (const [kind, code] of cases) {
      const fake = createFakeCsafePM5();
      fake.failNext(undefined);
      fake.failNext(kind);
      const queue = createCsafeQueue(fake.transport);
      const result = await settle(
        queue.run({ kind: 'program', frames: [query(), ...program()] })
      );
      expect(result).toMatchObject({ ok: false, code, index: 1, total: 7 });
      expect(result.reply.prev).toBe(kind);
      expect(fake.written).toHaveLength(2);
    }
    const fake = createFakeCsafePM5();
    fake.failNext('reject');
    const queue = createCsafeQueue(fake.transport);
    const result = await settle(
      queue.run({ kind: 'program', frames: [query()] })
    );
    expect(result.ok).toBe(true);
  });

  it('TC-30: an echo mismatch fails, with no further writes', async () => {
    const fake = createFakeCsafePM5();
    fake.failNext(undefined);
    fake.failNext('echo-mismatch');
    const queue = createCsafeQueue(fake.transport);
    const result = await settle(
      queue.run({ kind: 'program', frames: [query(), ...program()] })
    );
    expect(result).toMatchObject({
      ok: false,
      code: 'echo-mismatch',
      index: 1,
    });
    expect(fake.written).toHaveLength(2);
    await settle(Promise.resolve(), 3000);
    expect(fake.written).toHaveLength(2);
  });

  it('a status-only reply to a set frame is an echo mismatch (U7: strict)', async () => {
    const fake = createFakeCsafePM5();
    fake.failNext('status-only');
    const queue = createCsafeQueue(fake.transport);
    const result = await settle(
      queue.run({ kind: 'program', frames: program().slice(0, 1) })
    );
    expect(result).toMatchObject({ ok: false, code: 'echo-mismatch' });
  });

  it('a malformed reply frame is bad-reply', async () => {
    const { transport } = scripted(['F1 81 76 F3 07 F2']);
    const queue = createCsafeQueue(transport);
    const result = await settle(
      queue.run({ kind: 'program', frames: [query()] })
    );
    expect(result).toMatchObject({ ok: false, code: 'bad-reply' });
  });
});

describe('createCsafeQueue: batches, polls and close (§6)', () => {
  it('TC-31: a poll queued during a program runs after it; a second program is busy', async () => {
    const fake = createFakeCsafePM5();
    const queue = createCsafeQueue(fake.transport);
    const order = [];
    const first = queue.run({
      kind: 'program',
      frames: [query(), ...program()],
    });
    first.then(() => order.push('program'));
    const poll = queue.run({
      kind: 'poll',
      key: 'force-curve',
      frames: [query()],
    });
    poll.then(() => order.push('poll'));
    expect(queue.isBusy()).toBe(true);
    const second = await queue.run({ kind: 'program', frames: [query()] });
    expect(second).toMatchObject({
      ok: false,
      code: 'busy',
      index: 0,
      total: 1,
    });
    await settle(Promise.all([first, poll]));
    expect(order).toEqual(['program', 'poll']);
    expect(fake.written).toHaveLength(8);
    expect(queue.isBusy()).toBe(false);
  });

  it('TC-31: a program queued behind a poll starts before queued polls', async () => {
    const fake = createFakeCsafePM5();
    const queue = createCsafeQueue(fake.transport);
    const order = [];
    const track = (name, p) => p.then(() => order.push(name));
    track('poll-a', queue.run({ kind: 'poll', key: 'a', frames: [query()] }));
    track('poll-b', queue.run({ kind: 'poll', key: 'b', frames: [query()] }));
    track('program', queue.run({ kind: 'program', frames: [query()] }));
    expect((await queue.run({ kind: 'program', frames: [query()] })).code).toBe(
      'busy'
    );
    await settle(Promise.resolve());
    expect(order).toEqual(['poll-a', 'program', 'poll-b']);
  });

  it('TC-32: a newer poll with the same key supersedes the queued one', async () => {
    const fake = createFakeCsafePM5();
    const queue = createCsafeQueue(fake.transport);
    const running = queue.run({ kind: 'program', frames: [query()] });
    const older = queue.run({
      kind: 'poll',
      key: 'force-curve',
      frames: [query()],
    });
    const other = queue.run({ kind: 'poll', frames: [query()] });
    const newer = queue.run({
      kind: 'poll',
      key: 'force-curve',
      frames: [query()],
    });
    expect(await older).toMatchObject({ ok: false, code: 'superseded' });
    await settle(Promise.all([running, other, newer]));
    expect((await newer).ok).toBe(true);
    expect((await other).ok).toBe(true);
    expect(fake.written).toHaveLength(3);
  });

  it('TC-33: close() mid-frame resolves every batch disconnected at once and clears timers', async () => {
    const fake = createFakeCsafePM5();
    fake.failNext('write-hang');
    const queue = createCsafeQueue(fake.transport);
    const inFlight = queue.run({ kind: 'program', frames: [query(), query()] });
    const queued = queue.run({ kind: 'poll', key: 'x', frames: [query()] });
    await vi.advanceTimersByTimeAsync(10);
    expect(vi.getTimerCount()).toBe(1);
    queue.close('disconnected');
    expect(await inFlight).toMatchObject({
      ok: false,
      code: 'disconnected',
      index: 0,
      total: 2,
    });
    expect(await queued).toMatchObject({ ok: false, code: 'disconnected' });
    expect(vi.getTimerCount()).toBe(0);
    expect(queue.isBusy()).toBe(false);
    queue.close('disconnected');
    expect(
      await queue.run({ kind: 'program', frames: [query()] })
    ).toMatchObject({ ok: false, code: 'disconnected' });
    // Unsubscribed: later notifications are not even counted.
    fake.notify(h('F1 01 01 F2'));
    expect(queue.stats().stray).toBe(0);
  });

  it('TC-33: close() during the inter-frame gap and during the drain', async () => {
    const fake = createFakeCsafePM5();
    const queue = createCsafeQueue(fake.transport);
    const run = queue.run({ kind: 'program', frames: [query(), query()] });
    await vi.advanceTimersByTimeAsync(20);
    queue.close('disconnected');
    expect(await run).toMatchObject({ code: 'disconnected', index: 1 });
    expect(fake.written).toHaveLength(1);

    const other = createFakeCsafePM5();
    other.failNext('write-reject');
    const draining = createCsafeQueue(other.transport);
    await settle(draining.run({ kind: 'program', frames: [query()] }), 10);
    draining.close('disconnected');
    await vi.advanceTimersByTimeAsync(2000);
    expect(other.written).toHaveLength(1);
  });

  it('TC-34: stray bytes and extra frames are counted; a toggle repeat is counted, not failed', async () => {
    const fake = createFakeCsafePM5();
    const queue = createCsafeQueue(fake.transport);
    fake.notify(h('F1 81 76 02 01 13 E7 F2'));
    expect(queue.stats().stray).toBe(1);

    const { transport } = scripted([
      'F1 01 1A 03 8D 01 00 94 F2 F1 01 01 F2',
      'F1 01 1A 03 8D 01 00 94 F2',
    ]);
    const repeat = createCsafeQueue(transport);
    const result = await settle(
      repeat.run({ kind: 'program', frames: [query(), query()] })
    );
    expect(result.ok).toBe(true);
    expect(repeat.stats()).toEqual({ stray: 1, toggleRepeats: 1 });
  });

  it('TC-35: a beforeFrame stop code stops before the next write, never mid-frame', async () => {
    const fake = createFakeCsafePM5();
    const queue = createCsafeQueue(fake.transport);
    const seen = [];
    const result = await settle(
      queue.run({
        kind: 'program',
        frames: [query(), ...program()],
        beforeFrame: (index) => {
          seen.push(index);
          return index === 2 ? 'state-changed' : null;
        },
      })
    );
    expect(result).toMatchObject({
      ok: false,
      code: 'state-changed',
      index: 2,
    });
    expect(result.reply).toBeUndefined();
    expect(seen).toEqual([0, 1, 2]);
    expect(fake.written).toHaveLength(2);
  });

  it('an afterReply stop code ends the batch with that reply', async () => {
    const fake = createFakeCsafePM5({ workoutState: 4 });
    const queue = createCsafeQueue(fake.transport);
    const result = await settle(
      queue.run({
        kind: 'program',
        frames: [query(), ...program()],
        afterReply: (index, reply) =>
          index === 0 && reply.entries[0].items[0].data[0] === 4
            ? 'workout-running'
            : null,
      })
    );
    expect(result).toMatchObject({
      ok: false,
      code: 'workout-running',
      index: 0,
    });
    expect(result.reply.entries[0].items[0].data).toEqual([4]);
    expect(fake.written).toHaveLength(1);
  });

  it('a throwing callback ends the batch as callback-failed instead of rejecting', async () => {
    const fake = createFakeCsafePM5();
    const queue = createCsafeQueue(fake.transport);
    const boom = new Error('boom');
    const result = await settle(
      queue.run({
        kind: 'program',
        frames: [query()],
        beforeFrame: () => {
          throw boom;
        },
      })
    );
    expect(result).toMatchObject({
      ok: false,
      code: 'callback-failed',
      index: 0,
    });
    expect(result.cause).toBe(boom);
    expect(fake.written).toHaveLength(0);
  });

  it('TC-31: two programs awaited back to back both succeed; not busy in between', async () => {
    const fake = createFakeCsafePM5();
    const queue = createCsafeQueue(fake.transport);
    const first = await settle(
      queue.run({ kind: 'program', frames: [query()] })
    );
    expect(first.ok).toBe(true);
    expect(queue.isBusy()).toBe(false);
    const second = await settle(
      queue.run({ kind: 'program', frames: [query()] })
    );
    expect(second.ok).toBe(true);
    // Chained in the same microtask as the first result, too.
    const chained = await settle(
      queue
        .run({ kind: 'program', frames: [query()] })
        .then(() => queue.run({ kind: 'program', frames: [query()] }))
    );
    expect(chained.ok).toBe(true);
    expect(fake.written).toHaveLength(4);
  });

  it('TC-33: close() from a beforeFrame callback writes nothing and clears timers', async () => {
    const fake = createFakeCsafePM5();
    const queue = createCsafeQueue(fake.transport);
    const result = queue.run({
      kind: 'program',
      frames: [query()],
      beforeFrame: () => {
        queue.close('disconnected');
        return null;
      },
    });
    expect(await result).toMatchObject({ ok: false, code: 'disconnected' });
    await vi.advanceTimersByTimeAsync(0);
    expect(fake.written).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('TC-33: close() from an afterReply callback stops before the next write', async () => {
    const fake = createFakeCsafePM5();
    const queue = createCsafeQueue(fake.transport);
    const result = queue.run({
      kind: 'program',
      frames: [query(), query()],
      afterReply: () => {
        queue.close('disconnected');
        return null;
      },
    });
    await vi.advanceTimersByTimeAsync(2000);
    expect(await result).toMatchObject({ code: 'disconnected', index: 0 });
    expect(fake.written).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('TC-33: close() while waiting for a reply resolves disconnected and clears timers', async () => {
    const fake = createFakeCsafePM5();
    fake.failNext('no-reply');
    const queue = createCsafeQueue(fake.transport);
    const result = queue.run({ kind: 'program', frames: [query()] });
    await vi.advanceTimersByTimeAsync(10);
    expect(vi.getTimerCount()).toBe(1);
    queue.close('disconnected');
    expect(await result).toMatchObject({ code: 'disconnected', index: 0 });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('TC-33: close() with a program queued behind a poll resolves both disconnected', async () => {
    const fake = createFakeCsafePM5();
    fake.failNext('write-hang');
    const queue = createCsafeQueue(fake.transport);
    const poll = queue.run({ kind: 'poll', key: 'x', frames: [query()] });
    const program = queue.run({ kind: 'program', frames: [query()] });
    await vi.advanceTimersByTimeAsync(10);
    expect(queue.isBusy()).toBe(true);
    queue.close('disconnected');
    expect(await poll).toMatchObject({ code: 'disconnected' });
    expect(await program).toMatchObject({ code: 'disconnected', index: 0 });
    expect(vi.getTimerCount()).toBe(0);
    expect(fake.written).toHaveLength(1);
  });

  it('a malformed batch resolves bad-frame instead of rejecting', async () => {
    const fake = createFakeCsafePM5();
    const queue = createCsafeQueue(fake.transport);
    for (const input of [
      undefined,
      null,
      'x',
      { frames: 'x' },
      { frames: [{}] },
    ]) {
      expect(await queue.run(input)).toEqual({
        ok: false,
        code: 'bad-frame',
        index: 0,
        total: 0,
      });
    }
    expect(fake.written).toHaveLength(0);
  });

  it('a failure after a reply carries its unstuffed length', async () => {
    const fake = createFakeCsafePM5();
    fake.failNext('bad-checksum');
    const queue = createCsafeQueue(fake.transport);
    const result = await settle(
      queue.run({ kind: 'program', frames: [query()] })
    );
    // status + 1A 03 8D 01 00 + checksum
    expect(result).toMatchObject({ code: 'bad-checksum', replyLength: 7 });
  });

  it('an empty batch succeeds with no writes', async () => {
    const fake = createFakeCsafePM5();
    const queue = createCsafeQueue(fake.transport);
    expect(await settle(queue.run({ kind: 'poll' }))).toEqual({
      ok: true,
      replies: [],
    });
    expect(fake.written).toHaveLength(0);
  });

  it('reassembles a reply split over 20-byte notifications', async () => {
    const fake = createFakeCsafePM5({ chunkSize: 3, replyDelayMs: 30 });
    const queue = createCsafeQueue(fake.transport);
    const result = await settle(
      queue.run({ kind: 'program', frames: program() })
    );
    expect(result.ok).toBe(true);
    expect(result.replies[2].entries[0].items.map((i) => i.id)).toEqual([
      0x06, 0x14, 0x18, 0x17,
    ]);
  });
});
