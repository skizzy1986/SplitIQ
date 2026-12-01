import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  connectSimulatedPM5,
  encodeAdd1,
  encodeAdd2,
  encodeGeneral,
  encodeSummary,
} from '../simPM5.js';
import { SIM_PACKET_S, simScript } from '../simScript.js';
import { SIM_PRESETS } from '../simPresets.js';
import { createSplitTracker, trackSample } from '../../pm5Splits.js';
import {
  mergeStatus,
  parseAdditionalStatus1,
  parseAdditionalStatus2,
  parseGeneralStatus,
  parseRowingSummary,
} from '../../../services/pm5Bluetooth.js';

const preset = (id) => SIM_PRESETS.find((p) => p.id === id);

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('simPM5 packets through the real parsers', () => {
  it('round-trips every packet of P1 and P3 at the CSAFE offsets', () => {
    let checked = 0;
    for (const id of ['p1', 'p3']) {
      for (let t = 0; t < 1100; t += SIM_PACKET_S) {
        const out = simScript(preset(id), t);
        const g = parseGeneralStatus(encodeGeneral(out.general));
        expect(g).toEqual({
          elapsedTime: out.general.elapsedTime,
          distance: out.general.distance,
          workoutType: out.general.workoutType,
          workoutState: out.general.workoutState,
          rowingState: out.general.rowingState,
        });
        if (out.add1) {
          expect(parseAdditionalStatus1(encodeAdd1(out.add1))).toEqual({
            elapsedTime: out.add1.elapsedTime,
            strokeRate: out.add1.strokeRate,
            currentPace: out.add1.currentPace,
            averagePace: out.add1.averagePace,
          });
        }
        if (out.add2) {
          expect(parseAdditionalStatus2(encodeAdd2(out.add2))).toEqual({
            elapsedTime: out.add2.elapsedTime,
            averagePower: out.add2.averagePower,
            totalCalories: out.add2.totalCalories,
          });
        }
        if (out.summary) {
          expect(parseRowingSummary(encodeSummary(out.summary))).toEqual(
            out.summary
          );
        }
        checked += 1;
      }
    }
    expect(checked).toBe(4400);
  });

  it('P1 through the real parsers and split tracker: three work splits, two rests, targets 190/205/220', () => {
    const p = preset('p1');
    let tracker = createSplitTracker();
    let add1 = null;
    let add2 = null;
    for (let t = 0; t < 1100; t += SIM_PACKET_S) {
      const out = simScript(p, t);
      if (out.add1) add1 = parseAdditionalStatus1(encodeAdd1(out.add1));
      if (out.add2) add2 = parseAdditionalStatus2(encodeAdd2(out.add2));
      const g = parseGeneralStatus(encodeGeneral(out.general));
      tracker = trackSample(tracker, mergeStatus(g, add1, add2), p.plan);
    }
    expect(tracker.phase).toBe('done');
    expect(tracker.splits).toHaveLength(3);
    expect(tracker.splits.map((s) => s.rest)).toEqual([120, 120, 0]);
    tracker.splits.forEach((s, i) => {
      expect(s.m).toBeGreaterThan(990);
      expect(s.m).toBeLessThanOrEqual(1000);
      // Each split's average watts sit on its interval's target.
      expect(Math.abs(s.w - p.plan.ints[i].watts)).toBeLessThanOrEqual(5);
    });
    expect(p.plan.ints.map((iv) => iv.watts)).toEqual([190, 205, 220]);
  });

  it('packs the general status at full length with the drag factor', () => {
    const dv = encodeGeneral(simScript(preset('p1'), 50).general);
    expect(dv.byteLength).toBe(19);
    expect(dv.getUint8(18)).toBe(125);
  });
});

describe('connectSimulatedPM5', () => {
  async function started(id = 'p1') {
    const sim = connectSimulatedPM5(preset(id));
    const seen = { '0031': [], '0032': [], '0039': [] };
    sim.chars.generalStatus.addEventListener(
      'characteristicvaluechanged',
      (e) => seen['0031'].push(parseGeneralStatus(e.target.value))
    );
    sim.chars.additionalStatus1.addEventListener(
      'characteristicvaluechanged',
      (e) => seen['0032'].push(parseAdditionalStatus1(e.target.value))
    );
    sim.chars.workoutSummary.addEventListener(
      'characteristicvaluechanged',
      (e) => seen['0039'].push(parseRowingSummary(e.target.value))
    );
    await sim.chars.generalStatus.startNotifications();
    return { sim, seen };
  }

  it('looks like openPM5()’s result, with a simulated device', () => {
    const sim = connectSimulatedPM5(preset('p1'));
    expect(Object.keys(sim.chars).sort()).toEqual([
      'additionalStatus1',
      'additionalStatus2',
      'generalStatus',
      'workoutSummary',
    ]);
    expect(sim.errors).toEqual({});
    expect(sim.device.id).toBe('simulated');
    expect(sim.device.gatt.connected).toBe(true);
  });

  it('sends nothing until 0031 notifications start, then one 0031 every 500 ms', async () => {
    const sim = connectSimulatedPM5(preset('p1'));
    const n = vi.fn();
    sim.chars.generalStatus.addEventListener('characteristicvaluechanged', n);
    vi.advanceTimersByTime(2000);
    expect(n).not.toHaveBeenCalled();
    await sim.chars.generalStatus.startNotifications();
    vi.advanceTimersByTime(2000);
    expect(n).toHaveBeenCalledTimes(4);
  });

  it('stops the timer on gatt.disconnect() and fires gattserverdisconnected once', async () => {
    const { sim, seen } = await started();
    const gone = vi.fn();
    sim.device.addEventListener('gattserverdisconnected', gone);
    vi.advanceTimersByTime(1000);
    expect(seen['0031']).toHaveLength(2);
    sim.device.gatt.disconnect();
    sim.device.gatt.disconnect();
    vi.advanceTimersByTime(10000);
    expect(seen['0031']).toHaveLength(2);
    expect(sim.device.gatt.connected).toBe(false);
    expect(gone).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('runs P5 at 4× simulated time with packets still at 2 Hz', async () => {
    const { seen } = await started('p5');
    vi.advanceTimersByTime(10000);
    expect(seen['0031']).toHaveLength(20);
    // 20 packets of 2 s simulated each, less the 5 s lead-in.
    const lastWork = seen['0032'].at(-1);
    expect(lastWork.elapsedTime).toBeCloseTo(38 - 5, 1);
  });

  it('runs P1 at 1×: 10 s real is 10 s simulated', async () => {
    const { seen } = await started('p1');
    vi.advanceTimersByTime(10000);
    expect(seen['0031']).toHaveLength(20);
    expect(seen['0031'].at(-1).elapsedTime).toBeCloseTo(9.5 - 5, 1);
  });

  it('sends the P3 summary once, after workoutEnd', async () => {
    const { seen } = await started('p3');
    vi.advanceTimersByTime(140 * 1000);
    expect(seen['0039']).toHaveLength(1);
    expect(seen['0039'][0]).toMatchObject({ distance: 500 });
    const endAt = seen['0031'].findIndex((g) => g.workoutState === 10);
    expect(endAt).toBeGreaterThan(0);
  });
});
