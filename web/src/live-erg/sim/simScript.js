import { wattsToPace500 } from '../../utils/pace.js';
import { PM5WorkoutState as WS } from '../../services/pm5Bluetooth.js';

// What a scripted PM5 reports at simulated second `tS` (#909). Pure: no
// timers, no randomness beyond the seeded noise, so a preset and a time always
// give the same packet. Values are in the units the real parsers return;
// simPM5.js packs them into the CSAFE byte layout.
//
// Modelled on the PM5's interval behaviour as recorded from real PM5 traces
// (OpenRowingMonitor docs/PM5_Interface.md, "Elapsed time" and "Metrics
// behaviour during a rest interval"): elapsed time and distance reset to zero
// at each interval rollover, elapsed time stops during a planned rest, and an
// unplanned pause leaves the state alone and lets the clock run.

export const SIM_PACKET_S = 0.5;
// The work -> rest and rest -> work states each last one packet.
const EDGE_S = SIM_PACKET_S;
// The 0039 summary follows workoutEnd by one packet.
const SUMMARY_AFTER_S = SIM_PACKET_S;
const DRAG = 125;
// Concept2 workout type (CSAFE appendix): 1 Just Row with splits, 8 variable
// interval. Interval type: 1 distance, 2 rest, 255 none.
const JUST_ROW = 1;
const VARIABLE_INTERVAL = 8;

// mulberry32, keyed on the seed and the packet number: the same packet always
// gets the same noise, whatever order times are asked for in.
function noiseAt(seed, tS, noiseW) {
  if (!noiseW) return 0;
  let a = (seed * 0x9e3779b1 + Math.round(tS / SIM_PACKET_S)) | 0;
  a = (a + 0x6d2b79f5) | 0;
  let x = Math.imul(a ^ (a >>> 15), 1 | a);
  x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
  const unit = ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  return Math.round((unit * 2 - 1) * noiseW);
}

const speedOf = (watts) => 500 / wattsToPace500(watts);

// Seconds of the piece spent stopped before piece time `a`.
function pausedBefore(pauses, a) {
  return pauses.reduce(
    (n, p) => n + Math.max(0, Math.min(a, p.atS + p.forS) - p.atS),
    0
  );
}

function inPause(pauses, a) {
  return pauses.some((p) => a >= p.atS && a < p.atS + p.forS);
}

// One entry per piece: its length (Infinity for a Just Row that only END
// finishes), rest after it, and its work time including any pause.
export function simPieces(preset) {
  const { script, plan } = preset;
  return script.pieces.map((p, i) => {
    const iv = plan?.ints?.[i];
    const metres = preset.justRow ? Infinity : iv.work;
    const pauses = script.pauses.filter((x) => (x.piece ?? 0) === i);
    const v = speedOf(p.watts);
    const moving = metres / v;
    const stopped = pauses.reduce((n, x) => n + x.forS, 0);
    return {
      ...p,
      metres,
      rest: i < script.pieces.length - 1 ? (iv?.rest ?? 0) : 0,
      pauses,
      v,
      workS: moving + stopped,
    };
  });
}

// Calories the PM5 way: 4 kcal/h per watt plus 300 kcal/h.
const calsOf = (watts, s) => ((4 * watts + 300) * s) / 3600;

function packet(preset, f, extra) {
  const workoutType = preset.justRow ? JUST_ROW : VARIABLE_INTERVAL;
  const general = {
    // Floored to the packet's resolution, so a parsed packet reads back
    // exactly and both clocks only ever go forward within an interval.
    elapsedTime: Math.floor(f.elapsed * 100) / 100,
    distance: Math.floor(f.distance * 10) / 10,
    workoutType,
    intervalType: preset.justRow ? 255 : f.rest ? 2 : 1,
    workoutState: f.state,
    rowingState: f.rowing ? 1 : 0,
    strokeState: f.rowing ? 2 : 0,
    totalWorkDistance: Math.floor(f.totalDistance),
    dragFactor: DRAG,
  };
  return { general, add1: null, add2: null, ...extra };
}

export function simScript(preset, tS) {
  const seed = preset.seed ?? 1;
  const pieces = simPieces(preset);
  const workState = preset.justRow ? WS.workoutRow : WS.intervalWorkDistance;
  let t = tS - (preset.leadInS ?? 0);
  const done = { time: 0, distance: 0, cals: 0, strokes: 0 };
  if (t < 0) {
    return packet(preset, {
      elapsed: 0,
      distance: 0,
      totalDistance: 0,
      state: WS.waitToBegin,
    });
  }
  for (let i = 0; i < pieces.length; i += 1) {
    const p = pieces[i];
    const last = i === pieces.length - 1;
    if (t < p.workS || (last && preset.script.end === 'manual')) {
      // Rowing this piece. A manual-end piece that has covered its length
      // stops rowing and waits for END.
      const a = Math.min(t, p.workS);
      const finished = t >= p.workS;
      const stopped = finished || inPause(p.pauses, a);
      const distance = Math.min(
        p.metres,
        p.v * (a - pausedBefore(p.pauses, a))
      );
      const elapsed = t;
      const f = {
        elapsed,
        distance,
        totalDistance: done.distance + distance,
        state: workState,
        rowing: !stopped,
      };
      if (stopped) return packet(preset, f);
      const watts = p.watts + noiseAt(seed, tS, p.noiseW);
      const allTime = done.time + elapsed;
      const allDist = done.distance + distance;
      const avgPace =
        allDist > 0 ? Math.round((allTime / allDist) * 500 * 100) : 0;
      return packet(preset, f, {
        add1: {
          elapsedTime: Math.floor(elapsed * 100) / 100,
          strokeRate: p.spm,
          currentPace: Math.round(wattsToPace500(watts) * 100),
          averagePace: avgPace,
          speed: Math.round((500 / wattsToPace500(watts)) * 1000) / 1000,
        },
        add2: {
          elapsedTime: Math.floor(elapsed * 100) / 100,
          intervalCount: i,
          averagePower:
            avgPace > 0 ? Math.round(2.8 / (avgPace / 100 / 500) ** 3) : 0,
          totalCalories: Math.round(done.cals + calsOf(p.watts, elapsed)),
        },
      });
    }
    t -= p.workS;
    done.time += p.workS;
    done.distance += p.metres;
    done.cals += calsOf(p.watts, p.workS);
    done.strokes +=
      (p.spm * (p.workS - p.pauses.reduce((n, x) => n + x.forS, 0))) / 60;
    const held = {
      elapsed: p.workS,
      distance: p.metres,
      totalDistance: done.distance,
      rest: true,
    };
    if (!last) {
      if (t < p.rest) {
        let state = WS.intervalRest;
        if (t < EDGE_S) state = WS.intervalWorkDistanceToRest;
        else if (t >= p.rest - EDGE_S) state = WS.intervalRestEndToWorkDistance;
        return packet(preset, { ...held, state });
      }
      t -= p.rest;
      continue;
    }
    // The PM5 ended the piece: workoutEnd, then the 0039 summary.
    const out = packet(preset, { ...held, rest: false, state: WS.workoutEnd });
    if (t >= SUMMARY_AFTER_S) {
      out.summary = {
        elapsedTime: Math.round(done.time * 100) / 100,
        distance: done.distance,
        avgSpm: Math.round((done.strokes * 60) / done.time),
        workoutType: out.general.workoutType,
      };
    }
    return out;
  }
  return null;
}
