import { describe, expect, it } from 'vitest';
import { SIM_PACKET_S, simPieces, simScript } from '../simScript.js';
import { SIM_PRESETS } from '../simPresets.js';
import { PM5WorkoutState as WS } from '../../../services/pm5Bluetooth.js';

const preset = (id) => SIM_PRESETS.find((p) => p.id === id);

// Every packet from 0 to `untilS` simulated seconds, at the 2 Hz packet grid.
function run(p, untilS) {
  const out = [];
  for (let t = 0; t <= untilS; t += SIM_PACKET_S) out.push(simScript(p, t));
  return out;
}

const states = (packets) =>
  packets
    .map((x) => x.general.workoutState)
    .filter((s, i, all) => i === 0 || all[i - 1] !== s);

describe('simScript', () => {
  it('P1 walks work, rest, work, rest, work, end with the PM5 rest states', () => {
    const p = preset('p1');
    expect(states(run(p, 1100))).toEqual([
      WS.waitToBegin,
      WS.intervalWorkDistance,
      WS.intervalWorkDistanceToRest,
      WS.intervalRest,
      WS.intervalRestEndToWorkDistance,
      WS.intervalWorkDistance,
      WS.intervalWorkDistanceToRest,
      WS.intervalRest,
      WS.intervalRestEndToWorkDistance,
      WS.intervalWorkDistance,
      WS.workoutEnd,
    ]);
  });

  it('holds waitToBegin for the lead-in, so the start lines have room', () => {
    const p = preset('p1');
    expect(simScript(p, 4.5).general.workoutState).toBe(WS.waitToBegin);
    expect(simScript(p, 5).general.workoutState).toBe(WS.intervalWorkDistance);
  });

  it('resets elapsed time and distance at each interval and holds them in rest', () => {
    const p = preset('p1');
    const packets = run(p, 1100);
    let prev = null;
    for (const x of packets) {
      const g = x.general;
      if (prev && prev.workoutState === g.workoutState) {
        // Within one state both clocks only go forward.
        expect(g.elapsedTime).toBeGreaterThanOrEqual(prev.elapsedTime);
        expect(g.distance).toBeGreaterThanOrEqual(prev.distance);
      }
      if (g.workoutState === WS.intervalRest) {
        expect(g.distance).toBe(1000);
        expect(g.rowingState).toBe(0);
      }
      if (
        prev?.workoutState === WS.intervalRestEndToWorkDistance &&
        g.workoutState === WS.intervalWorkDistance
      ) {
        // Back to zero: within one packet of the interval's start.
        expect(g.elapsedTime).toBeLessThan(SIM_PACKET_S);
        expect(g.distance).toBeLessThan(3);
      }
      prev = g;
    }
    // Total work distance only ever grows, across intervals too.
    const totals = packets.map((x) => x.general.totalWorkDistance);
    expect(totals).toEqual([...totals].sort((a, b) => a - b));
    expect(totals.at(-1)).toBe(3000);
  });

  it('keeps live watts within each piece’s noise of its target', () => {
    const p = preset('p1');
    const pieces = simPieces(p);
    let interval = 0;
    let wasRest = false;
    for (const x of run(p, 1100)) {
      const ws = x.general.workoutState;
      if (ws === WS.intervalRest) wasRest = true;
      if (ws === WS.intervalWorkDistance && wasRest) {
        interval += 1;
        wasRest = false;
      }
      if (!x.add1) continue;
      const watts = 2.8 / (x.add1.currentPace / 100 / 500) ** 3;
      const { watts: target, noiseW } = pieces[interval];
      // One watt of slack for the 0.01 s pace rounding.
      expect(Math.abs(watts - target)).toBeLessThanOrEqual(noiseW + 1);
    }
    expect(interval).toBe(2);
  });

  it('is deterministic for a given seed and time, and the seed changes the noise', () => {
    const p = preset('p1');
    const a = run(p, 200).map((x) => x.add1?.currentPace ?? null);
    const b = run(p, 200).map((x) => x.add1?.currentPace ?? null);
    const c = run({ ...p, seed: 2 }, 200).map(
      (x) => x.add1?.currentPace ?? null
    );
    expect(a).toEqual(b);
    expect(c).not.toEqual(a);
  });

  it('P2 rows Just Row and stops strokes for 15 s at 90 s, the state unchanged', () => {
    const p = preset('p2');
    const lead = p.leadInS;
    const before = simScript(p, lead + 89.5);
    const during = simScript(p, lead + 95);
    const after = simScript(p, lead + 106);
    expect(before.general).toMatchObject({
      workoutState: WS.workoutRow,
      rowingState: 1,
    });
    expect(during.general).toMatchObject({
      workoutState: WS.workoutRow,
      rowingState: 0,
    });
    // Pace and SPM go stale: no 0032/0033 while stopped.
    expect(during.add1).toBeNull();
    expect(during.add2).toBeNull();
    // An unplanned pause: the clock runs on, the distance does not.
    expect(during.general.elapsedTime).toBeGreaterThan(
      before.general.elapsedTime
    );
    expect(simScript(p, lead + 104.5).general.distance).toBe(
      simScript(p, lead + 90.5).general.distance
    );
    expect(after.general.rowingState).toBe(1);
    expect(after.add1).not.toBeNull();
  });

  it('a manual-end preset never sends workoutEnd or a summary', () => {
    for (const id of ['p2', 'p4']) {
      const packets = run(preset(id), 900);
      expect(
        packets.some((x) => x.general.workoutState === WS.workoutEnd)
      ).toBe(false);
      expect(packets.some((x) => x.summary)).toBe(false);
    }
    // P4 that has covered its 2,000 m waits, stopped, for END.
    const last = simScript(preset('p4'), 900).general;
    expect(last).toMatchObject({ distance: 2000, rowingState: 0 });
  });

  it('P3 ends with workoutEnd, then the 0039 summary matching the piece', () => {
    const p = preset('p3');
    const [piece] = simPieces(p);
    const endAt = p.leadInS + piece.workS;
    expect(simScript(p, endAt).general.workoutState).toBe(WS.workoutEnd);
    expect(simScript(p, endAt).summary).toBeUndefined();
    const { summary } = simScript(p, endAt + SIM_PACKET_S);
    expect(summary).toMatchObject({ distance: 500, avgSpm: 26 });
    expect(summary.elapsedTime).toBeCloseTo(piece.workS, 1);
  });

  it('runs only P5 faster than real time, at 4×', () => {
    for (const p of SIM_PRESETS) {
      expect(p.speed).toBe(p.id === 'p5' ? 4 : 1);
    }
  });
});
