// CSAFE standard frames: checksum, byte stuffing, frame building, reply
// reassembly and reply parsing. Written from Concept2's own "PM CSAFE
// Communication Definition", Revision 0.34 (7/17/2025): frame structure and
// stuffing pp.8-10, response format and status byte p.11, PM wrappers pp.11-12.
// Cross-checked against ErgometerJS (github.com/tijmenvangulik/ergometerjs,
// api/typescript/ergometer/csafe/), which agrees byte for byte on every
// request it documents. No code is taken from it; its parser skips the reply
// checksum by default, and this one checks it on every reply.
import {
  CSAFE_FLAG,
  CSAFE_MAX_FRAME,
  CSAFE_WRAPPER,
  REPLY_STATUS,
} from '../../constants/csafe.js';

const FLAG_MIN = CSAFE_FLAG.EXTENDED_START;
const isFlag = (b) => b >= FLAG_MIN && b <= CSAFE_FLAG.STUFF;

// Replies to these wrappers carry id + length + data per command (p.98);
// replies to the set wrappers echo the nested command ids only (pp.87-97).
const GET_WRAPPERS = [
  CSAFE_WRAPPER.SETUSERCFG1,
  CSAFE_WRAPPER.GETPMCFG,
  CSAFE_WRAPPER.GETPMDATA,
];
const SET_WRAPPERS = [CSAFE_WRAPPER.SETPMCFG, CSAFE_WRAPPER.SETPMDATA];

const PREV = {
  [REPLY_STATUS.PREV_OK]: 'ok',
  [REPLY_STATUS.PREV_REJECT]: 'reject',
  [REPLY_STATUS.PREV_BAD]: 'bad',
  [REPLY_STATUS.PREV_NOT_READY]: 'not-ready',
};

export function checksum(bytes) {
  let x = 0;
  for (const b of bytes) x ^= b;
  return x;
}

// F0-F3 become F3 followed by their low two bits (Table 6, pp.9-10).
export function stuff(bytes) {
  const out = [];
  for (const b of bytes) {
    if (isFlag(b)) out.push(CSAFE_FLAG.STUFF, b - FLAG_MIN);
    else out.push(b);
  }
  return out;
}

// Null for an escape not followed by 00-03, a trailing lone escape, or a raw
// flag byte, none of which a well-formed frame can carry.
export function unstuff(bytes) {
  const out = [];
  for (let i = 0; i < bytes.length; i += 1) {
    const b = bytes[i];
    if (b === CSAFE_FLAG.STUFF) {
      const next = bytes[i + 1];
      if (next === undefined || next > 0x03) return null;
      out.push(FLAG_MIN + next);
      i += 1;
    } else if (isFlag(b)) {
      return null;
    } else {
      out.push(b);
    }
  }
  return out;
}

// The checksum is the XOR of the contents and is stuffed with them (p.10).
export function buildFrame(contents) {
  // Uint8Array.from would wrap 256 to 0 and truncate 1.5 silently.
  for (const b of contents) {
    if (!Number.isInteger(b) || b < 0 || b > 255) {
      throw new RangeError(`CSAFE frame byte must be 0-255, not ${b}`);
    }
  }
  const body = stuff([...contents, checksum(contents)]);
  const frame = [CSAFE_FLAG.START, ...body, CSAFE_FLAG.STOP];
  if (frame.length > CSAFE_MAX_FRAME) {
    throw new RangeError(
      `CSAFE frame is ${frame.length} bytes; the PM5 takes ${CSAFE_MAX_FRAME}`
    );
  }
  return Uint8Array.from(frame);
}

export const REPLY_IDLE = Object.freeze({ open: false, raw: [] });

// Pure reducer over notification chunks. Only F2 ends a frame: a notification's
// size says nothing about where a reply ends. F1 always starts a frame again,
// dropping any partial one (resynchronisation, p.10). Bytes outside a frame,
// such as a lone 00 notification, are ignored.
export function pushReplyChunk(state, chunk) {
  let open = state.open;
  let raw = state.raw.slice();
  const frames = [];
  for (const b of chunk) {
    if (b === CSAFE_FLAG.START) {
      open = true;
      raw = [];
    } else if (!open) {
      continue;
    } else if (b === CSAFE_FLAG.STOP) {
      const body = unstuff(raw);
      frames.push(
        body ? { ok: true, body } : { ok: false, error: 'bad-reply' }
      );
      open = false;
      raw = [];
    } else {
      raw.push(b);
      // F1 + raw already fill the 120-byte limit, so F2 can no longer fit.
      if (raw.length + 1 >= CSAFE_MAX_FRAME) {
        frames.push({ ok: false, error: 'bad-reply' });
        open = false;
        raw = [];
      }
    }
  }
  return { state: { open, raw }, frames };
}

function parseGetItems(data) {
  const items = [];
  let i = 0;
  while (i < data.length) {
    const id = data[i];
    const len = data[i + 1];
    if (len === undefined || i + 2 + len > data.length) return null;
    items.push({ id, data: data.slice(i + 2, i + 2 + len) });
    i += 2 + len;
  }
  return items;
}

// `body` is an unstuffed reply between F1 and F2: status, command responses,
// checksum. The checksum covers the status byte too (Figure 5, p.11).
export function parseReply(body) {
  if (!body || body.length < 2) return { ok: false, error: 'bad-reply' };
  const content = body.slice(0, -1);
  if (checksum(content) !== body[body.length - 1]) {
    return { ok: false, error: 'bad-checksum' };
  }
  const status = content[0];
  const entries = [];
  let i = 1;
  while (i < content.length) {
    const wrapper = content[i];
    const count = content[i + 1];
    if (count === undefined || i + 2 + count > content.length) {
      return { ok: false, error: 'bad-reply' };
    }
    const data = content.slice(i + 2, i + 2 + count);
    let items;
    if (SET_WRAPPERS.includes(wrapper)) {
      items = data.map((id) => ({ id, data: null }));
    } else if (GET_WRAPPERS.includes(wrapper)) {
      items = parseGetItems(data);
      if (!items) return { ok: false, error: 'bad-reply' };
    } else {
      // A public command's own response: kept whole as one item.
      items = [{ id: wrapper, data }];
    }
    entries.push({ wrapper, items });
    i += 2 + count;
  }
  return {
    ok: true,
    reply: {
      status,
      toggle: status & REPLY_STATUS.TOGGLE ? 1 : 0,
      prev: PREV[status & REPLY_STATUS.PREV_MASK],
      state: status & REPLY_STATUS.STATE_MASK,
      entries,
    },
  };
}

// A reply must answer exactly the frame sent: one entry, the same wrapper, the
// same ids in the same order and, for a get, the expected data lengths.
export function checkEcho(reply, expect) {
  const [entry, extra] = reply.entries;
  if (!entry || extra || entry.wrapper !== expect.wrapper) {
    return 'echo-mismatch';
  }
  if (entry.items.length !== expect.ids.length) return 'echo-mismatch';
  for (let k = 0; k < expect.ids.length; k += 1) {
    const item = entry.items[k];
    if (item.id !== expect.ids[k]) return 'echo-mismatch';
    if (expect.dataLengths) {
      const len = item.data ? item.data.length : 0;
      if (len !== expect.dataLengths[k]) return 'echo-mismatch';
    }
  }
  return null;
}
