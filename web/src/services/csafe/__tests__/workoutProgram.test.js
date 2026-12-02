import { describe, expect, it } from 'vitest';
import { createWorkout } from '../../../live-erg/intervalModel.js';
import { buildFrame } from '../frame.js';
import {
  buildSendPlan,
  packFrames,
  programKey,
  validateForPM5,
  workoutCommands,
} from '../workoutProgram.js';

const h = (s) =>
  s
    .trim()
    .split(/\s+/)
    .map((x) => parseInt(x, 16));
const hexOf = (u8) =>
  Array.from(u8, (b) => b.toString(16).padStart(2, '0').toUpperCase()).join(
    ' '
  );
const framesOf = (workout) =>
  buildSendPlan(workout).frames.map((f) => hexOf(f.bytes));
const iv = (work, unit, rest, watts, rate = 22) => ({
  work,
  unit,
  rest,
  watts,
  rate,
});
const intervals = (...ints) => ({ type: 'int', ints });
const codes = (workout) => validateForPM5(workout).map((e) => e.code);

// GT-1: 4 x 1,000 m / 3:00, 250 W each, last rest 0:00.
const gt1 = () =>
  intervals(
    iv(1000, 'm', 180, 250),
    iv(1000, 'm', 180, 250),
    iv(1000, 'm', 180, 250),
    iv(1000, 'm', 0, 250)
  );
// GT-2: the PDF's own variable list (pp.93-96), all at 350 W (1:40).
const gt2 = () =>
  intervals(
    iv(500, 'm', 60, 350),
    iv(180, 's', 0, 350),
    iv(1000, 'm', 0, 350),
    iv(300, 's', 120, 350)
  );

describe('validateForPM5 (§4.3)', () => {
  it('TC-16: accepts the gym-test plans and every single piece type', () => {
    expect(codes(gt1())).toEqual([]);
    expect(codes(gt2())).toEqual([]);
    expect(codes({ type: 'justrow' })).toEqual([]);
    expect(codes({ type: 'dist', total: 2000, split: 500 })).toEqual([]);
    expect(codes({ type: 'time', total: 1800, split: 360 })).toEqual([]);
  });

  it('TC-16: refuses an unknown type or no workout', () => {
    expect(codes({ type: 'cal' })).toEqual(['unsupported-type']);
    expect(codes(null)).toEqual(['unsupported-type']);
  });

  it('TC-16: 0, 1, 50 and 51 intervals', () => {
    const list = (n) =>
      intervals(...Array.from({ length: n }, () => iv(1000, 'm', 60, 200)));
    expect(codes(list(0))).toEqual(['no-intervals']);
    expect(codes({ type: 'int' })).toEqual(['no-intervals']);
    expect(codes(list(1))).toEqual([]);
    expect(codes(list(50))).toEqual([]);
    expect(codes(list(51))).toEqual(['too-many-intervals']);
  });

  it('TC-16: interval work, rest and watts at min-1, min, max and max+1', () => {
    const one = (i) => validateForPM5(intervals(iv(1000, 'm', 0, 200), i));
    const at = (i) => one(i).map((e) => `${e.code}@${e.interval}`);
    // Timed work 20 s to 99:59:59.
    expect(at(iv(19, 's', 0, 200))).toEqual(['work-out-of-range@2']);
    expect(at(iv(20, 's', 0, 200))).toEqual([]);
    expect(at(iv(359999, 's', 0, 200))).toEqual([]);
    expect(at(iv(360000, 's', 0, 200))).toEqual(['work-out-of-range@2']);
    // Distance work 100 m to 999,999 m.
    expect(at(iv(99, 'm', 0, 200))).toEqual(['work-out-of-range@2']);
    expect(at(iv(100, 'm', 0, 200))).toEqual([]);
    expect(at(iv(999999, 'm', 0, 200))).toEqual([]);
    expect(at(iv(1000000, 'm', 0, 200))).toEqual(['work-out-of-range@2']);
    // Rest 0 to 9:55.
    expect(at(iv(1000, 'm', -1, 200))).toEqual(['rest-out-of-range@2']);
    expect(at(iv(1000, 'm', 0, 200))).toEqual([]);
    expect(at(iv(1000, 'm', 595, 200))).toEqual([]);
    expect(at(iv(1000, 'm', 596, 200))).toEqual(['rest-out-of-range@2']);
    // Watts null, or 50 to 800.
    expect(at(iv(1000, 'm', 0, null))).toEqual([]);
    expect(at(iv(1000, 'm', 0, 49))).toEqual(['watts-out-of-range@2']);
    expect(at(iv(1000, 'm', 0, 50))).toEqual([]);
    expect(at(iv(1000, 'm', 0, 800))).toEqual([]);
    expect(at(iv(1000, 'm', 0, 801))).toEqual(['watts-out-of-range@2']);
  });

  it('TC-16: a bad unit and non-integer values', () => {
    const at = (i) =>
      validateForPM5(intervals(i)).map((e) => `${e.code}@${e.interval}`);
    expect(at(iv(1000, 'cal', 0, 200))).toEqual(['bad-unit@1']);
    expect(at(null)).toEqual(['bad-unit@1']);
    expect(at(iv(1000.5, 'm', 0, 200))).toEqual(['not-integer@1']);
    expect(at(iv(1000, 'm', 60.5, 200))).toEqual(['not-integer@1']);
    expect(at(iv(1000, 'm', 60, 200.5))).toEqual(['not-integer@1']);
  });

  it("TC-16: 'time' total and split limits", () => {
    const t = (total, split) => codes({ type: 'time', total, split });
    expect(t(19, 19)).toEqual(['total-out-of-range', 'split-out-of-range']);
    expect(t(20, 20)).toEqual([]);
    expect(t(35999, 5400)).toEqual([]);
    expect(t(36000, 5400)).toEqual(['total-out-of-range']);
    expect(t(35999, 5401)).toEqual(['split-out-of-range']);
    expect(t(600, 900)).toEqual(['split-longer-than-piece']);
    expect(t(1820, 20)).toEqual(['too-many-splits']);
    expect(t(1800, 36)).toEqual([]);
    expect(t(1800.5, 360)).toEqual(['not-integer']);
  });

  it("TC-16: 'dist' total and split limits", () => {
    const d = (total, split) => codes({ type: 'dist', total, split });
    expect(d(99, 99)).toEqual(['total-out-of-range', 'split-out-of-range']);
    expect(d(100, 100)).toEqual([]);
    expect(d(999999, 60000)).toEqual([]);
    expect(d(1000000, 60000)).toEqual(['total-out-of-range']);
    expect(d(120000, 60001)).toEqual(['split-out-of-range']);
    expect(d(60000, 60000)).toEqual([]);
    expect(d(1000, 2000)).toEqual(['split-longer-than-piece']);
    expect(d(5100, 100)).toEqual(['too-many-splits']);
    expect(d(2000, undefined)).toEqual(['not-integer']);
  });
});

describe('single pieces (§4.2, §4.4)', () => {
  it('TC-17: Just Row is Q1, one frame', () => {
    expect(framesOf({ type: 'justrow', split: 300 })).toEqual([
      'F1 76 07 01 01 01 13 02 01 01 61 F2',
    ]);
  });

  it("TC-18: 2,000 m / 500 m (the chooser's Distance default)", () => {
    expect(framesOf({ type: 'dist', total: 2000, split: 500 })).toEqual([
      'F1 76 0A 01 01 03 03 05 80 00 00 07 D0 2E F2',
      'F1 76 0E 05 05 80 00 00 01 F4 14 01 01 13 02 01 01 08 F2',
    ]);
  });

  it("TC-18: 30:00 / 6:00 (the chooser's Time default) and 20:00 / 4:00", () => {
    expect(framesOf({ type: 'time', total: 1800, split: 360 })).toEqual([
      'F1 76 0A 01 01 05 03 05 00 00 02 BF 20 E2 F2',
      'F1 76 0E 05 05 00 00 00 8C A0 14 01 01 13 02 01 01 51 F2',
    ]);
    expect(framesOf({ type: 'time', total: 1200, split: 240 })).toEqual([
      'F1 76 0A 01 01 05 03 05 00 00 01 D4 C0 6A F2',
      'F1 76 0E 05 05 00 00 00 5D C0 14 01 01 13 02 01 01 E0 F2',
    ]);
  });

  it('§5 rule 5: a stuffed time split can leave the screen command in a frame alone', () => {
    // 1271 s = 127100 cs = 00 01 F0 7C: the F0 stuffs, so 13 02 01 01 no
    // longer fits the second frame.
    const plan = buildSendPlan({ type: 'time', total: 1800, split: 1271 });
    expect(plan.frames.map((f) => hexOf(f.bytes))).toEqual([
      'F1 76 0A 01 01 05 03 05 00 00 02 BF 20 E2 F2',
      'F1 76 0A 05 05 00 00 01 F3 00 7C 14 01 01 E5 F2',
      'F1 76 04 13 02 01 01 63 F2',
    ]);
    expect(plan.frames.map((f) => f.start)).toEqual([false, false, true]);
  });

  it('TC-18: command order matches the PDF single frames (pp.88-89)', () => {
    const single = (w) =>
      hexOf(
        buildFrame([0x76, 0x18, ...workoutCommands(w).flatMap((c) => c.bytes)])
      );
    // The PDF's p.88 frame uses a 400 m split.
    expect(single({ type: 'dist', total: 2000, split: 400 })).toBe(
      'F1 76 18 01 01 03 03 05 80 00 00 07 D0 05 05 80 00 00 01 90 14 01 01 13 02 01 01 28 F2'
    );
    expect(single({ type: 'time', total: 1200, split: 240 })).toBe(
      'F1 76 18 01 01 05 03 05 00 00 01 D4 C0 05 05 00 00 00 5D C0 14 01 01 13 02 01 01 E0 F2'
    );
  });

  it('a single piece has no interval count and no start-only frame', () => {
    const plan = buildSendPlan({ type: 'dist', total: 2000, split: 500 });
    expect(plan.intervals).toBeNull();
    expect(plan.frames.every((f) => f.intervals === null && !f.start)).toBe(
      true
    );
    expect(plan.frames[1].expect).toEqual({
      wrapper: 0x76,
      ids: [0x05, 0x14, 0x13],
    });
  });

  it('TC-24a: a Distance piece reads only its own fields', () => {
    const piece = { type: 'dist', total: 2000, split: 500 };
    const carrying = {
      ...piece,
      ints: gt1().ints,
      reps: 4,
      zone: 'UT2',
      name: 'Test',
      cp: 280,
    };
    const changed = { ...carrying, zone: 'AT', name: 'Other', cp: 310 };
    expect(framesOf(carrying)).toEqual(framesOf(piece));
    expect(framesOf(changed)).toEqual(framesOf(piece));
    expect(programKey(changed)).toBe(programKey(piece));
    // A piece built through the model's defaults carries the same leftovers.
    const modelPiece = createWorkout({ type: 'dist', total: 2000, split: 500 });
    expect(programKey(modelPiece)).toBe(programKey(piece));
  });
});

describe('interval plans (§4.4)', () => {
  it('TC-19: GT-2 sends the PDF command list (pp.93-96) in 10 frames', () => {
    const commands = workoutCommands(gt2()).flatMap((c) => c.bytes);
    const pdf =
      '18 01 00 01 01 08 17 01 01 03 05 80 00 00 01 F4 04 02 00 3C 06 04 00 00 27 10 14 01 01 18 01 01 17 01 00 03 05 00 00 00 46 50 04 02 00 00 06 04 00 00 27 10 14 01 01 18 01 02 17 01 01 03 05 80 00 00 03 E8 04 02 00 00 06 04 00 00 27 10 14 01 01 18 01 03 17 01 00 03 05 00 00 00 75 30 04 02 00 78 06 04 00 00 27 10 14 01 01 13 02 01 01';
    expect(commands).toEqual(h(pdf));
    // AC6: the 0:00 rests are 04 02 00 00.
    expect(hexOf(commands)).toContain('04 02 00 00');
    // As one frame, the checksum is 09, not the printed C6.
    const single = buildFrame([0x76, commands.length, ...commands]);
    expect(single[single.length - 2]).toBe(0x09);
    expect(framesOf(gt2())).toEqual([
      'F1 76 09 18 01 00 01 01 08 17 01 01 79 F2',
      'F1 76 0B 03 05 80 00 00 01 F4 04 02 00 3C 34 F2',
      'F1 76 0F 06 04 00 00 27 10 14 01 01 18 01 01 17 01 00 56 F2',
      'F1 76 0B 03 05 00 00 00 46 50 04 02 00 00 6B F2',
      'F1 76 0F 06 04 00 00 27 10 14 01 01 18 01 02 17 01 01 54 F2',
      'F1 76 0B 03 05 80 00 00 03 E8 04 02 00 00 16 F2',
      'F1 76 0F 06 04 00 00 27 10 14 01 01 18 01 03 17 01 00 54 F2',
      'F1 76 0B 03 05 00 00 00 75 30 04 02 00 78 40 F2',
      'F1 76 09 06 04 00 00 27 10 14 01 01 5E F2',
      'F1 76 04 13 02 01 01 63 F2',
    ]);
  });

  it('TC-20: GT-1, 4 x 1,000 m / 3:00 at 250 W', () => {
    const plan = buildSendPlan(gt1());
    expect(plan.frames.map((f) => hexOf(f.bytes))).toEqual([
      'F1 76 09 18 01 00 01 01 08 17 01 01 79 F2',
      'F1 76 0B 03 05 80 00 00 03 E8 04 02 00 B4 A2 F2',
      'F1 76 0F 06 04 00 00 2B B3 14 01 01 18 01 01 17 01 01 F8 F2',
      'F1 76 0B 03 05 80 00 00 03 E8 04 02 00 B4 A2 F2',
      'F1 76 0F 06 04 00 00 2B B3 14 01 01 18 01 02 17 01 01 FB F2',
      'F1 76 0B 03 05 80 00 00 03 E8 04 02 00 B4 A2 F2',
      'F1 76 0F 06 04 00 00 2B B3 14 01 01 18 01 03 17 01 01 FA F2',
      'F1 76 0B 03 05 80 00 00 03 E8 04 02 00 00 16 F2',
      'F1 76 09 06 04 00 00 2B B3 14 01 01 F3 01 F2',
      'F1 76 04 13 02 01 01 63 F2',
    ]);
    expect(plan.intervals).toBe(4);
    expect(plan.frames[0].expect).toEqual({
      wrapper: 0x76,
      ids: [0x18, 0x01, 0x17],
    });
    expect(plan.frames[2].expect.ids).toEqual([0x06, 0x14, 0x18, 0x17]);
    expect(plan.frames[2].intervals).toEqual([1, 2]);
    expect(plan.frames[9]).toMatchObject({
      intervals: null,
      start: true,
      expect: { wrapper: 0x76, ids: [0x13] },
    });
    expect(plan.key).toBe(
      plan.frames
        .map((f) => hexOf(f.bytes).replace(/ /g, '').toLowerCase())
        .join(' ')
    );
  });

  it('TC-20: no targets, 4 x 1,000 m / 3:00 (8 frames)', () => {
    const plan = intervals(...gt1().ints.map((i) => ({ ...i, watts: null })));
    expect(framesOf(plan)).toEqual([
      'F1 76 09 18 01 00 01 01 08 17 01 01 79 F2',
      'F1 76 0E 03 05 80 00 00 03 E8 04 02 00 B4 14 01 01 B3 F2',
      'F1 76 0D 18 01 01 17 01 01 03 05 80 00 00 03 E8 19 F2',
      'F1 76 0D 04 02 00 B4 14 01 01 18 01 02 17 01 01 D1 F2',
      'F1 76 0E 03 05 80 00 00 03 E8 04 02 00 B4 14 01 01 B3 F2',
      'F1 76 0D 18 01 03 17 01 01 03 05 80 00 00 03 E8 1B F2',
      'F1 76 07 04 02 00 00 14 01 01 63 F2',
      'F1 76 04 13 02 01 01 63 F2',
    ]);
    // As one frame: wrapper count 57, checksum 8C.
    const commands = workoutCommands(plan).flatMap((c) => c.bytes);
    expect(commands.length).toBe(0x57);
    const single = buildFrame([0x76, commands.length, ...commands]);
    expect(single[single.length - 2]).toBe(0x8c);
  });

  it('TC-20 / TC-23: target off, mixed: interval 2 has no 06', () => {
    const plan = intervals(
      iv(120, 's', 60, 250),
      iv(500, 'm', 30, null),
      iv(60, 's', 0, 300)
    );
    expect(framesOf(plan)).toEqual([
      'F1 76 09 18 01 00 01 01 08 17 01 00 78 F2',
      'F1 76 0B 03 05 00 00 00 2E E0 04 02 00 3C 8F F2',
      'F1 76 0F 06 04 00 00 2B B3 14 01 01 18 01 01 17 01 01 F8 F2',
      'F1 76 0E 03 05 80 00 00 01 F4 04 02 00 1E 14 01 01 07 F2',
      'F1 76 0D 18 01 02 17 01 00 03 05 00 00 00 17 70 17 F2',
      'F1 76 0D 04 02 00 00 06 04 00 00 29 1F 14 01 01 5D F2',
      'F1 76 04 13 02 01 01 63 F2',
    ]);
    const second = workoutCommands(plan).filter((c) => c.interval === 2);
    expect(second.map((c) => c.bytes[0])).toEqual([
      0x18, 0x17, 0x03, 0x04, 0x14,
    ]);
    const commands = workoutCommands(plan).flatMap((c) => c.bytes);
    expect(commands.length).toBe(0x4f);
    const single = buildFrame([0x76, commands.length, ...commands]);
    expect(single[single.length - 2]).toBe(0x69);
  });

  it('TC-20: stuffing moves a frame boundary (2 x 2,000 m / 4:00r at 304 W)', () => {
    const plan = intervals(iv(2000, 'm', 240, 304), iv(2000, 'm', 0, 304));
    const frames = buildSendPlan(plan).frames;
    expect(frames.map((f) => hexOf(f.bytes))).toEqual([
      'F1 76 09 18 01 00 01 01 08 17 01 01 79 F2',
      'F1 76 0B 03 05 80 00 00 07 D0 04 02 00 F3 00 DA F2',
      'F1 76 0C 06 04 00 00 28 F3 01 14 01 01 18 01 01 AD F2',
      'F1 76 0E 17 01 01 03 05 80 00 00 07 D0 04 02 00 00 38 F2',
      'F1 76 09 06 04 00 00 28 F3 01 14 01 01 B0 F2',
      'F1 76 04 13 02 01 01 63 F2',
    ]);
    expect(frames[2].bytes).toHaveLength(18);
  });

  it('TC-21: every frame fits 20 bytes, no command is split, the screen frame is last and alone', () => {
    const plans = [
      gt1(),
      gt2(),
      intervals(
        ...Array.from({ length: 50 }, (_, i) =>
          iv(i % 2 ? 1000 + i : 60 + i, i % 2 ? 'm' : 's', i * 7, 50 + i * 15)
        )
      ),
      { type: 'justrow' },
      { type: 'dist', total: 999999, split: 20000 },
      { type: 'time', total: 35999, split: 5400 },
    ];
    for (const workout of plans) {
      if (validateForPM5(workout).length) continue;
      const commands = workoutCommands(workout);
      const frames = buildSendPlan(workout).frames;
      frames.forEach((f) => expect(f.bytes.length).toBeLessThanOrEqual(20));
      // The frames' echo ids, in order, are exactly the commands' ids.
      expect(frames.flatMap((f) => f.expect.ids)).toEqual(
        commands.map((c) => c.bytes[0])
      );
      if (workout.type === 'int') {
        const last = frames[frames.length - 1];
        expect(last.start).toBe(true);
        expect(frames.filter((f) => f.start)).toHaveLength(1);
      }
    }
  });

  it('TC-21: packFrames refuses a command that cannot fit, and honours maxBytes', () => {
    const big = { bytes: new Array(20).fill(1), interval: null };
    expect(() => packFrames([big])).toThrow(RangeError);
    const small = workoutCommands({ type: 'dist', total: 2000, split: 500 });
    expect(packFrames(small, 120)).toHaveLength(1);
  });

  it('TC-22: a rate-only change gives identical bytes and key', () => {
    const slow = gt1();
    const fast = intervals(...gt1().ints.map((i) => ({ ...i, rate: 30 })));
    expect(framesOf(fast)).toEqual(framesOf(slow));
    expect(programKey(fast)).toBe(programKey(slow));
    const harder = intervals(
      ...gt1().ints.map((i, n) => (n === 2 ? { ...i, watts: 260 } : i))
    );
    expect(programKey(harder)).not.toBe(programKey(slow));
  });

  it('TC-23: watts null emits no 06 for that interval', () => {
    const plan = intervals(iv(1000, 'm', 60, 250), iv(1000, 'm', 0, null));
    const ids = (n) =>
      workoutCommands(plan)
        .filter((c) => c.interval === n)
        .map((c) => c.bytes[0]);
    expect(ids(1)).toContain(0x06);
    expect(ids(2)).not.toContain(0x06);
  });

  it('TC-24: 50 intervals with targets are 102 frames; 51 are invalid', () => {
    const list = (n) =>
      intervals(
        ...Array.from({ length: n }, (_, i) =>
          iv(1000, 'm', i === n - 1 ? 0 : 180, 250)
        )
      );
    expect(buildSendPlan(list(50)).frames).toHaveLength(102);
    const none = intervals(
      ...list(50).ints.map((i) => ({ ...i, watts: null }))
    );
    expect(buildSendPlan(none).frames).toHaveLength(77);
    expect(codes(list(51))).toEqual(['too-many-intervals']);
    expect(() => buildSendPlan(list(51))).toThrow(RangeError);
    expect(programKey(list(51))).toBeNull();
  });
});
