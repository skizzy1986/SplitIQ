// Test-only PM5 on the CSAFE control channel. It answers every request frame
// in the PDF's reply shape (rev 0.34 pp.87-98): a set wrapper echoes the
// nested command ids, a get wrapper returns id, length and data, and the
// workout-state query returns the state set here. failNext() injects one
// failure into the next write. Replies arrive as notifications of at most
// chunkSize bytes, after the write resolves plus replyDelayMs.
import { CSAFE_FLAG, PM_CMD } from '../constants/csafe.js';
import {
  buildFrame,
  checksum,
  stuff,
  unstuff,
} from '../services/csafe/frame.js';

const SET_WRAPPERS = [0x76, 0x77];
const PREV = { reject: 0x10, bad: 0x20, 'not-ready': 0x30 };

function parseRequest(bytes) {
  const raw = Array.from(bytes);
  if (raw[0] !== CSAFE_FLAG.START || raw[raw.length - 1] !== CSAFE_FLAG.STOP) {
    return null;
  }
  const body = unstuff(raw.slice(1, -1));
  if (!body || checksum(body.slice(0, -1)) !== body[body.length - 1]) {
    return null;
  }
  const [wrapper, count, ...rest] = body.slice(0, -1);
  const inner = rest.slice(0, count);
  const commands = [];
  for (let i = 0; i < inner.length;) {
    const id = inner[i];
    // Short commands (0x80 and up) carry no count byte (p.10, Table 7).
    if (id >= 0x80) {
      commands.push({ id, data: [] });
      i += 1;
    } else {
      const len = inner[i + 1];
      commands.push({ id, data: inner.slice(i + 2, i + 2 + len) });
      i += 2 + len;
    }
  }
  return { wrapper, commands };
}

export function createFakeCsafePM5({
  workoutState = 0,
  chunkSize = 20,
  replyDelayMs = 0,
} = {}) {
  const listeners = new Set();
  const written = [];
  const failures = [];
  let state = workoutState;
  let toggle = 0;

  const emit = (frame) => {
    for (let i = 0; i < frame.length; i += chunkSize) {
      const chunk = frame.slice(i, i + chunkSize);
      listeners.forEach((listener) => listener(chunk));
    }
  };

  function replyTo(request, kind) {
    toggle ^= 0x80;
    let status = toggle | 0x01;
    if (PREV[kind]) status |= PREV[kind];
    if (!request) return buildFrame([status | PREV.bad]);
    if (kind === 'status-only') return buildFrame([status]);
    const { wrapper, commands } = request;
    let data;
    if (SET_WRAPPERS.includes(wrapper)) {
      data = commands.map((c) => c.id);
      if (kind === 'echo-mismatch') data = [...data.reverse(), 0x00];
    } else {
      data = commands.flatMap((c) => {
        const value = c.id === PM_CMD.GET_WORKOUTSTATE ? [state] : [];
        return [c.id, value.length, ...value];
      });
      if (kind === 'echo-mismatch') data = [0x00, 0x00];
    }
    const contents = [status, wrapper, data.length, ...data];
    if (kind === 'bad-checksum') {
      const body = stuff([...contents, checksum(contents) ^ 0x01]);
      return Uint8Array.from([CSAFE_FLAG.START, ...body, CSAFE_FLAG.STOP]);
    }
    return buildFrame(contents);
  }

  const transport = {
    write(bytes) {
      written.push(Uint8Array.from(bytes));
      const kind = failures.shift();
      if (kind === 'write-reject') {
        return Promise.reject(new Error('GATT write failed'));
      }
      if (kind === 'write-hang') return new Promise(() => {});
      const reply =
        kind === 'no-reply' ? null : replyTo(parseRequest(bytes), kind);
      if (kind === 'reply-before-write') {
        emit(reply);
        return new Promise((resolve) => setTimeout(resolve, 5));
      }
      return new Promise((resolve) => {
        setTimeout(() => {
          resolve();
          if (reply) setTimeout(() => emit(reply), replyDelayMs);
        }, 0);
      });
    },
    onChunk(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };

  return {
    transport,
    written,
    setWorkoutState(n) {
      state = n;
    },
    failNext(kind) {
      failures.push(kind);
    },
    // Delivers bytes as if the PM5 sent them unasked (stray or late replies).
    notify(bytes) {
      emit(Uint8Array.from(bytes));
    },
  };
}
