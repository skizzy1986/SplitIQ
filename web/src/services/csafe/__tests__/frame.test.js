import { describe, expect, it } from 'vitest';
import {
  REPLY_IDLE,
  buildFrame,
  checkEcho,
  checksum,
  parseReply,
  pushReplyChunk,
  stuff,
  unstuff,
} from '../frame.js';

// Vectors are hex strings, as printed in the CSAFE PDF (rev 0.34) and the
// Gate 2 brief §3; this suite has no TextEncoder, so a small parser.
const h = (s) =>
  s
    .trim()
    .split(/\s+/)
    .map((x) => parseInt(x, 16));
const bytes = (u8) => Array.from(u8);
// An unstuffed reply body with its checksum appended.
const body = (s) => {
  const content = h(s);
  return [...content, checksum(content)];
};

// An unstuffed printed frame's contents: everything between F1 and the
// checksum. Only for frames with no stuffing, which the helper asserts.
function contentsOf(frame) {
  const raw = h(frame);
  const inner = raw.slice(1, -2);
  expect(inner.some((b) => b >= 0xf0 && b <= 0xf3)).toBe(false);
  return inner;
}

// Does a printed frame check out? Unstuff, then the XOR of the contents must
// equal the checksum.
function verifies(frame) {
  const raw = h(frame);
  const body = unstuff(raw.slice(1, -1));
  return checksum(body.slice(0, -1)) === body[body.length - 1];
}

// Feed notifications through the reassembler and parse every frame.
function receive(...chunks) {
  let state = REPLY_IDLE;
  const out = [];
  for (const chunk of chunks) {
    const next = pushReplyChunk(state, h(chunk));
    state = next.state;
    out.push(...next.frames);
  }
  return { frames: out, state };
}

function parsed(...chunks) {
  const { frames } = receive(...chunks);
  expect(frames).toHaveLength(1);
  expect(frames[0].ok).toBe(true);
  return parseReply(frames[0].body);
}

describe('checksum and stuffing primitives (§3.1)', () => {
  it('TC-01: XORs the P1 contents to 61', () => {
    expect(checksum(h('76 07 01 01 01 13 02 01 01'))).toBe(0x61);
  });

  it('TC-03: stuffs P1–P10 exactly, checksum included', () => {
    const cases = [
      ['76 07 01 01 01 13 02 01 01', 'F1 76 07 01 01 01 13 02 01 01 61 F2'],
      ['76 04 04 02 00 F0', 'F1 76 04 04 02 00 F3 00 84 F2'],
      ['76 06 06 04 00 00 28 F1', 'F1 76 06 06 04 00 00 28 F3 01 AB F2'],
      ['76 06 06 04 00 00 1F F2', 'F1 76 06 06 04 00 00 1F F3 02 9F F2'],
      ['76 06 06 04 00 00 23 F3', 'F1 76 06 06 04 00 00 23 F3 03 A2 F2'],
      ['76 04 04 02 00 84', 'F1 76 04 04 02 00 84 F3 00 F2'],
      ['76 04 04 02 00 85', 'F1 76 04 04 02 00 85 F3 01 F2'],
      ['7E 01 8D', 'F1 7E 01 8D F3 02 F2'],
      ['76 04 04 02 00 87', 'F1 76 04 04 02 00 87 F3 03 F2'],
      ['20 04 F0 F1 F2 F3', 'F1 20 04 F3 00 F3 01 F3 02 F3 03 24 F2'],
    ];
    for (const [contents, frame] of cases) {
      const built = bytes(buildFrame(h(contents)));
      expect(built).toEqual(h(frame));
      const inner = built.slice(1, -1);
      expect(inner.some((b) => b >= 0xf0 && b <= 0xf2)).toBe(false);
      inner.forEach((b, i) => {
        if (b === 0xf3) expect(inner[i + 1]).toBeLessThanOrEqual(0x03);
      });
    }
  });

  it('TC-04: P11 unstuff(stuff(x)) is x for every byte 00–FF', () => {
    const all = Array.from({ length: 256 }, (_, i) => i);
    expect(unstuff(stuff(all))).toEqual(all);
    expect(stuff([0xf0, 0xf1, 0xf2, 0xf3])).toEqual(
      h('F3 00 F3 01 F3 02 F3 03')
    );
  });

  it('TC-04: unstuff rejects a bad escape, a trailing lone F3 and a raw flag', () => {
    expect(unstuff(h('01 F3 04 02'))).toBeNull();
    expect(unstuff(h('01 02 F3'))).toBeNull();
    expect(unstuff(h('01 F1 02'))).toBeNull();
    expect(unstuff(h('01 F3 03 02'))).toEqual(h('01 F3 02'));
  });

  it('refuses a content byte that is not a whole number from 0 to 255', () => {
    for (const bad of [256, -1, 1.5, Number.NaN, undefined, '1']) {
      expect(() => buildFrame([0x76, 0x01, bad])).toThrow(RangeError);
    }
  });

  it('refuses a frame over 120 bytes (p.10)', () => {
    // 117 contents + checksum + F1 + F2 = 120.
    expect(buildFrame(new Array(117).fill(1))).toHaveLength(120);
    expect(() => buildFrame(new Array(118).fill(1))).toThrow(RangeError);
    // Stuffing counts: 59 flag bytes stuff to 118.
    expect(() => buildFrame(new Array(59).fill(0xf0))).toThrow(RangeError);
  });
});

describe('request frame goldens (§3.2)', () => {
  it('TC-02: buildFrame reproduces the PDF frames Q1–Q7', () => {
    const golden = [
      'F1 76 07 01 01 01 13 02 01 01 61 F2',
      'F1 76 18 01 01 03 03 05 80 00 00 07 D0 05 05 80 00 00 01 90 14 01 01 13 02 01 01 28 F2',
      'F1 76 18 01 01 05 03 05 00 00 01 D4 C0 05 05 00 00 00 5D C0 14 01 01 13 02 01 01 E0 F2',
      'F1 76 15 01 01 07 03 05 80 00 00 01 F4 04 02 00 1E 14 01 01 13 02 01 01 0A F2',
      'F1 76 45 18 01 00 01 01 08 17 01 04 03 05 80 00 00 00 64 04 02 00 00 06 04 00 00 32 C8 14 01 01 18 01 01 17 01 03 03 05 00 00 00 2E E0 04 02 00 00 06 04 00 00 32 C8 14 01 01 01 01 09 05 05 80 00 00 00 00 13 02 01 01 8F F2',
      'F1 1A 01 BF A4 F2',
      'F1 1A 03 6B 01 14 67 F2',
    ];
    for (const frame of golden) {
      expect(bytes(buildFrame(contentsOf(frame)))).toEqual(h(frame));
    }
  });

  it('TC-02: buildFrame reproduces the ErgometerJS README frames E1–E5', () => {
    const golden = [
      // E1 JustRow
      'F1 76 07 01 01 01 13 02 01 01 61 F2',
      // E2 2000m/400m
      'F1 76 0A 01 01 03 03 05 80 00 00 07 D0 2E F2',
      'F1 76 0E 05 05 80 00 00 01 90 14 01 01 13 02 01 01 6C F2',
      // E3 20:00/4:00
      'F1 76 0A 01 01 05 03 05 00 00 01 D4 C0 6A F2',
      'F1 76 0E 05 05 00 00 00 5D C0 14 01 01 13 02 01 01 E0 F2',
      // E4 fixed time interval 2:00/:30
      'F1 76 0A 01 01 06 03 05 00 00 00 2E E0 B2 F2',
      'F1 76 0B 04 02 00 1E 14 01 01 13 02 01 01 60 F2',
      // E5 variable, seven frames (frame 6 = frame 3)
      'F1 76 09 18 01 00 01 01 08 17 01 01 79 F2',
      'F1 76 0B 03 05 80 00 00 01 F4 04 02 00 3C 34 F2',
      'F1 76 09 06 04 00 00 27 10 14 01 01 5E F2',
      'F1 76 06 18 01 01 17 01 00 7E F2',
      'F1 76 0B 03 05 00 00 00 46 50 04 02 00 00 6B F2',
      'F1 76 04 13 02 01 01 63 F2',
    ];
    for (const frame of golden) {
      expect(bytes(buildFrame(contentsOf(frame)))).toEqual(h(frame));
    }
  });

  it('TC-05: the misprinted PDF frames M1–M3 fail, and the builder corrects them', () => {
    const m1 =
      'F1 76 15 01 01 06 03 05 00 00 00 2E E0 04 02 00 1E 14 01 01 13 02 01 01 0A F2';
    const m2 =
      'F1 76 6F 18 01 00 01 01 08 17 01 01 03 05 80 00 00 01 F4 04 02 00 3C 06 04 00 00 27 10 14 01 01 18 01 01 17 01 00 03 05 00 00 00 46 50 04 02 00 00 06 04 00 00 27 10 14 01 01 18 01 02 17 01 01 03 05 80 00 00 03 E8 04 02 00 00 06 04 00 00 27 10 14 01 01 18 01 03 17 01 00 03 05 00 00 00 75 30 04 02 00 78 06 04 00 00 27 10 14 01 01 13 02 01 01 C6 F2';
    const m3 = 'F1 76 04 13 02 01 02 62 F2';
    const corrected = [
      [m1, 0xb0],
      [m2, 0x09],
      [m3, 0x60],
    ];
    for (const [printed, chk] of corrected) {
      expect(verifies(printed)).toBe(false);
      const built = bytes(buildFrame(contentsOf(printed)));
      expect(built[built.length - 2]).toBe(chk);
    }
    // M2's wrapper count is right: 0x6F bytes of commands.
    expect(contentsOf(m2).length - 2).toBe(0x6f);
  });

  it('M4–M6 (documentation): calorie and watt-minute frames check out; p.97 hex line is right', () => {
    const m4 =
      'F1 76 15 01 01 0C 03 05 40 00 00 00 19 04 02 00 0C 14 01 01 13 02 01 01 3F F2';
    const m5 =
      'F1 76 15 01 01 0D 03 05 C0 00 00 00 19 04 02 00 0C 14 01 01 13 02 01 01 BE F2';
    expect(verifies(m4)).toBe(true);
    expect(verifies(m5)).toBe(true);
    // Rest bytes 00 0C are 12 s, not the 1:00 the PDF describes.
    const rest = contentsOf(m4).slice(12, 16);
    expect(rest).toEqual(h('04 02 00 0C'));
    // M6: the table's 46 is wrong; the hex line's 8F verifies.
    const q5 =
      'F1 76 45 18 01 00 01 01 08 17 01 04 03 05 80 00 00 00 64 04 02 00 00 06 04 00 00 32 C8 14 01 01 18 01 01 17 01 03 03 05 00 00 00 2E E0 04 02 00 00 06 04 00 00 32 C8 14 01 01 01 01 09 05 05 80 00 00 00 00 13 02 01 01 8F F2';
    expect(verifies(q5)).toBe(true);
    expect(verifies(q5.replace('8F F2', '46 F2'))).toBe(false);
  });
});

describe('reply parsing (§3.3)', () => {
  const setEcho = (reply) => reply.entries[0].items.map((i) => i.id);

  it('TC-06: R1–R8 parse as tabled', () => {
    const r1 = parsed('F1 81 76 02 01 13 E7 F2').reply;
    expect(r1).toMatchObject({
      status: 0x81,
      toggle: 1,
      prev: 'ok',
      state: 1,
    });
    expect(r1.entries).toHaveLength(1);
    expect(r1.entries[0].wrapper).toBe(0x76);
    expect(r1.entries[0].items).toEqual([
      { id: 0x01, data: null },
      { id: 0x13, data: null },
    ]);

    const r2 = parsed('F1 01 76 02 01 13 67 F2').reply;
    expect(r2.toggle).toBe(0);
    expect(setEcho(r2)).toEqual(h('01 13'));

    const r3 = parsed('F1 81 76 05 01 03 05 14 13 F3 02 F2').reply;
    expect(setEcho(r3)).toEqual(h('01 03 05 14 13'));
    const r4 = parsed('F1 01 76 05 01 03 05 14 13 72 F2').reply;
    expect(r4.toggle).toBe(0);
    expect(setEcho(r4)).toEqual(h('01 03 05 14 13'));
    const r5 = parsed('F1 81 76 05 01 03 04 14 13 F3 03 F2').reply;
    expect(setEcho(r5)).toEqual(h('01 03 04 14 13'));

    const r6 = parsed(
      'F1 81 76 10 18 01 17 03 04 06 14 18 17 03 04 06 14 01 05 13 F3 01 F2'
    ).reply;
    expect(setEcho(r6)).toEqual(
      h('18 01 17 03 04 06 14 18 17 03 04 06 14 01 05 13')
    );

    expect(setEcho(parsed('F1 81 76 01 13 E5 F2').reply)).toEqual([0x13]);
    expect(setEcho(parsed('F1 01 76 01 13 65 F2').reply)).toEqual([0x13]);

    const r8 = parsed('F1 09 1A 03 BF 01 04 AA F2').reply;
    expect(r8).toMatchObject({ status: 0x09, prev: 'ok', state: 9 });
    expect(r8.entries).toEqual([
      { wrapper: 0x1a, items: [{ id: 0xbf, data: [0x04] }] },
    ]);
  });

  it('TC-07: R9, R10 and R11 reassemble across notifications', () => {
    const r9 = parsed(
      'F1 81 76 1A 18 01 17 03 04 06 14 18 17 03 04 06 14 18 17 03',
      '04 06 14 18 17 03 04 06 14 13 FF F2'
    ).reply;
    expect(r9.entries[0].items).toHaveLength(26);
    expect(setEcho(r9).at(-1)).toBe(0x13);

    // The brief's second notification drops one "don't care" 00: the PDF
    // (pp.98-99) has 12 of them, so 0x21 = 33 data bytes and a full 20-byte
    // notification. The checksum is B4 either way.
    const r10 = parsed(
      'F1 09 1A 23 6B 21 14 41 00 41 00 79 00 AE 00 B8 00 B9 00 BA',
      '00 B9 00 B9 00 B6 00 00 00 00 00 00 00 00 00 00 00 00 00 B4',
      'F2'
    ).reply;
    const item = r10.entries[0].items[0];
    expect(item.id).toBe(0x6b);
    expect(item.data).toEqual(
      h(
        '14 41 00 41 00 79 00 AE 00 B8 00 B9 00 BA 00 B9 00 B9 00 B6 00 00 00 00 00 00 00 00 00 00 00 00 00'
      )
    );

    const r11 = parsed('F1 81 76 05 01 03 05 14 13 F3', '02 F2').reply;
    expect(setEcho(r11)).toEqual(h('01 03 05 14 13'));
  });

  it('TC-08: R12 lone 00, R13 resync, R14 two frames in one chunk', () => {
    expect(setEcho(parsed('00', 'F1 81 76 02 01 13 E7 F2').reply)).toEqual(
      h('01 13')
    );
    expect(
      setEcho(parsed('F1 81 76 02 F1 81 76 02 01 13 E7 F2').reply)
    ).toEqual(h('01 13'));

    const { frames } = receive('F1 01 01 F2 F1 81 81 F2');
    expect(frames).toHaveLength(2);
    const [a, b] = frames.map((f) => parseReply(f.body).reply);
    expect(a).toMatchObject({ status: 0x01, entries: [] });
    expect(b).toMatchObject({ status: 0x81, toggle: 1, entries: [] });
  });

  it('TC-09: R15 bad checksum, R16 bad stuffing, R17 overlong', () => {
    expect(parsed('F1 81 76 02 01 13 E6 F2')).toEqual({
      ok: false,
      error: 'bad-checksum',
    });

    expect(receive('F1 81 76 F3 07 F2').frames).toEqual([
      { ok: false, error: 'bad-reply' },
    ]);

    // F1 then 119 bytes with no F2 fill the 120-byte limit: byte 120 fails.
    const long = Array(120).fill('00').join(' ');
    const r17 = receive(`F1 ${long}`);
    expect(r17.frames).toEqual([{ ok: false, error: 'bad-reply' }]);
    expect(r17.state.open).toBe(false);
    // Exactly at the limit (F1 + 118 + F2) the frame is still read.
    const fits = receive(`F1 ${Array(118).fill('00').join(' ')} F2`);
    expect(fits.frames[0].ok).toBe(true);
  });

  it('TC-09: a body too short or overrunning its count is a bad reply', () => {
    expect(parseReply([0x01])).toEqual({ ok: false, error: 'bad-reply' });
    expect(parseReply(body('01 76 05 01'))).toEqual({
      ok: false,
      error: 'bad-reply',
    });
    // A get item whose length runs past its wrapper.
    expect(parseReply(body('01 1A 02 8D 05'))).toEqual({
      ok: false,
      error: 'bad-reply',
    });
  });

  it('keeps a public command response whole', () => {
    const reply = parseReply(body('01 91 01 05')).reply;
    expect(reply.entries).toEqual([
      { wrapper: 0x91, items: [{ id: 0x91, data: [0x05] }] },
    ]);
  });

  it('TC-10: R18–R22 report the previous frame status and the toggle', () => {
    expect(parsed('F1 11 11 F2').reply).toMatchObject({
      prev: 'reject',
      state: 1,
      toggle: 0,
      entries: [],
    });
    expect(parsed('F1 21 21 F2').reply.prev).toBe('bad');
    expect(parsed('F1 31 31 F2').reply.prev).toBe('not-ready');
    expect(parsed('F1 91 91 F2').reply).toMatchObject({
      prev: 'reject',
      toggle: 1,
    });
    expect(parsed('F1 A1 A1 F2').reply).toMatchObject({
      prev: 'bad',
      toggle: 1,
    });
    expect(parsed('F1 B1 B1 F2').reply).toMatchObject({
      prev: 'not-ready',
      toggle: 1,
    });
    const r22 = parsed('F1 11 76 03 18 01 17 6A F2').reply;
    expect(r22.prev).toBe('reject');
    expect(setEcho(r22)).toEqual(h('18 01 17'));
  });

  it('TC-11: R23 wrong order and R24 short echo are echo mismatches', () => {
    const expectIds = { wrapper: 0x76, ids: h('18 01 17') };
    const good = parsed('F1 01 76 03 18 01 17 7A F2');
    expect(checkEcho(good.reply, expectIds)).toBeNull();
    expect(
      checkEcho(parsed('F1 01 76 03 18 17 01 7A F2').reply, expectIds)
    ).toBe('echo-mismatch');
    expect(checkEcho(parsed('F1 01 76 02 18 01 6C F2').reply, expectIds)).toBe(
      'echo-mismatch'
    );
  });

  it('TC-11: no entry, a second entry, another wrapper or a wrong data length mismatch', () => {
    const query = { wrapper: 0x1a, ids: [0x8d], dataLengths: [1] };
    expect(checkEcho(parsed('F1 01 01 F2').reply, query)).toBe('echo-mismatch');
    expect(
      checkEcho(parsed('F1 01 1A 03 8D 01 00 94 F2').reply, query)
    ).toBeNull();
    expect(
      checkEcho(parsed('F1 01 7E 03 8D 01 00 F3 00 F2').reply, query)
    ).toBe('echo-mismatch');
    expect(checkEcho(parseReply(body('01 1A 02 8D 00')).reply, query)).toBe(
      'echo-mismatch'
    );
    expect(
      checkEcho(parseReply(body('01 1A 03 8D 01 00 1A 00')).reply, query)
    ).toBe('echo-mismatch');
  });

  it('TC-12: R25–R28 read the workout state', () => {
    const stateOf = (reply) => reply.entries[0].items[0].data[0];
    const r25 = parsed('F1 01 1A 03 8D 01 00 94 F2').reply;
    expect(r25.entries[0]).toEqual({
      wrapper: 0x1a,
      items: [{ id: 0x8d, data: [0] }],
    });
    expect(stateOf(parsed('F1 01 7E 03 8D 01 00 F3 00 F2').reply)).toBe(0);
    expect(stateOf(parsed('F1 81 7E 03 8D 01 04 74 F2').reply)).toBe(4);
    expect(stateOf(parsed('F1 01 7E 03 8D 01 0C FC F2').reply)).toBe(12);
    expect(stateOf(parsed('F1 01 7E 03 8D 01 0A FA F2').reply)).toBe(10);
    expect(stateOf(parsed('F1 01 7E 03 8D 01 0D FD F2').reply)).toBe(13);
  });
});
