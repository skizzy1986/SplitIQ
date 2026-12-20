import { describe, expect, it } from 'vitest';
import { createBeatState, stepBeats } from '../beatEngine.js';
import {
  createCheckState,
  isCheckReserved,
  stepStoryChecks,
} from '../storyChecks.js';
import {
  createSplitTracker,
  tickRest,
  trackSample,
} from '../../live-erg/pm5Splits.js';
import { PM5WorkoutState } from '../../services/pm5Bluetooth.js';
import {
  EP01_CHECKS,
  EP01_MANIFEST,
  buildEp01Workout,
} from '../../stories/ep01Dry.js';

const BANDS = ['high', 'ok', 'low', 'neutral'];
const RATE_FOR = { high: 22, ok: 19, low: 16 };
const REPLIES = ['ep01_reply1', 'ep01_reply2', 'ep01_reply3', 'ep01_verdict'];
const WORK_S = 720;
const REST_S = 60;

const EXPECTED_REPLY1 = {
  high: 'take/firsthigh',
  ok: 'lines/firstok',
  low: 'lines/firstlow',
  neutral: 'lines/sealed1',
};
const EXPECTED_REPLY2 = (r1, r2) => {
  if (r2 === 'ok' && (r1 === 'high' || r1 === 'low')) return 'take/secondback';
  return {
    high: 'lines/secondhigh',
    ok: 'lines/secondok',
    low: 'lines/secondlow',
    neutral: 'lines/sealed2',
  }[r2];
};
const EXPECTED_REPLY3 = {
  high: 'lines/thirdhigh',
  ok: 'lines/thirdok',
  low: 'lines/thirdlow',
  neutral: 'lines/sealed3',
};
const EXPECTED_VERDICT = (r1, r2, r3) => {
  if (r1 === 'neutral' || r2 === 'neutral' || r3 === 'neutral')
    return 'lines/unsigned';
  if (r1 === 'ok' && r2 === 'ok' && r3 === 'ok') return 'lines/dismissed';
  if (r3 === 'ok') return 'lines/withdrawn';
  return 'lines/mistrial';
};

const COMBOS = [];
for (const r1 of BANDS) {
  for (const r2 of BANDS) {
    for (const r3 of BANDS) COMBOS.push([r1, r2, r3]);
  }
}

const mk = (t, ws, { rowing = 1, rate = 19 } = {}) => ({
  elapsedTime: t,
  distance: Math.round(t * 3.2 * 10) / 10,
  workoutState: ws,
  rowingState: rowing,
  strokeRate: rate,
  strokeRateElapsedTime: t,
  pace500: 12000,
  watts: 200,
});

// One realistic session: real createSplitTracker / trackSample / tickRest
// drive the tracker; stepStoryChecks then stepBeats see each tracker state,
// as useScriptedSession does.
function createSession() {
  const workout = buildEp01Workout(200);
  const s = {
    workout,
    tr: createSplitTracker(),
    eng: createBeatState(),
    chk: createCheckState(EP01_CHECKS),
    sample: null,
    now: 0,
    emissions: [],
    reserved: [],
  };
  s.engine = () => {
    const sc = stepStoryChecks(s.chk, EP01_CHECKS, {
      sample: s.sample,
      tracker: s.tr,
    });
    s.chk = sc.state;
    const res = stepBeats(s.eng, EP01_MANIFEST, {
      sample: s.sample,
      tracker: s.tr,
      workout,
      nowMs: s.now,
      wallMs: s.now,
      checks: sc.checks,
      events: { connected: true, ready: false },
    });
    s.eng = res.state;
    for (const intent of res.intents) {
      s.emissions.push({ id: intent.id, stem: intent.clips[0]?.stem });
    }
    s.reserved.push(
      isCheckReserved(
        EP01_CHECKS,
        s.tr,
        s.sample,
        s.eng,
        res.intents.length > 0
      )
    );
  };
  s.feed = (sample) => {
    s.sample = sample;
    s.tr = trackSample(s.tr, sample, workout, s.now);
    s.engine();
  };
  s.tick = (now) => {
    s.now = now;
    s.tr = tickRest(s.tr, now);
    s.engine();
  };
  s.sealed = (id) => s.chk.entries[id].sealed;
  s.count = (id) => s.emissions.filter((e) => e.id === id).length;
  s.stem = (id) => s.emissions.find((e) => e.id === id)?.stem;
  return s;
}

const unsealed = (s, ids) => ids.every((id) => !s.sealed(id));
const filled = (s, id) =>
  s.chk.entries[id].slots.filter((v) => v != null).length;

// Samples one interval of work, one per second. t0 is the PM5 clock at the
// interval start. The band rate is rowed in the check window measured from
// the tracker's own interval base (a cumulative PM5 clock anchors the next
// interval to the last interval-1 work sample, so the rest counts too).
function workInterval(s, { t0, ws, band, paddling = false }) {
  const rate = RATE_FOR[band] ?? 19;
  for (let d = paddling ? 0 : 1; d < WORK_S; d++) {
    const t = t0 + d + 0.25;
    const anchored = s.tr.phase === 'work' && !s.tr.awaitingBase;
    const dS = anchored ? t - s.tr.base.t : d;
    const inCheck = dS >= 360 && dS < 380;
    const slot = Math.floor(dS - 360);
    // neutral: slot 10 never gets a distinct reading
    if (inCheck && band === 'neutral' && slot === 10) continue;
    s.now += 1000;
    s.feed(mk(t, ws, { rate: inCheck ? rate : 19 }));
  }
}

function runPm5(r1, r2, r3, clock) {
  const s = createSession();
  const bands = [r1, r2, r3];
  const log = { ready: null, rest1: null, rest2: null };
  const surv = [];
  const keep = (id) => surv.push([id, s.chk.results[id]]);
  const survived = () => surv.every(([id, v]) => s.chk.results[id] === v);

  // Ready: idle PM5
  for (let i = 0; i < 5; i++) {
    s.now += 1000;
    s.feed(mk(0, PM5WorkoutState.waitToBegin, { rowing: 0, rate: 0 }));
  }
  log.ready = {
    phase: s.tr.phase,
    intervalNo: s.tr.intervalNo,
    open: unsealed(s, ['c1', 'c2', 'c3']),
  };

  let clockAt = 0; // PM5 clock at the start of the current segment
  for (let k = 1; k <= 3; k++) {
    workInterval(s, {
      t0: clockAt,
      ws: PM5WorkoutState.intervalWorktime,
      band: bands[k - 1],
    });
    const endT = clockAt + WORK_S;
    if (k < 3) {
      // Rest: intervalWorktimeToRest, then intervalRest
      s.now += 1000;
      s.feed(mk(endT + 0.1, PM5WorkoutState.intervalWorktimeToRest));
      const upcoming = k === 1 ? ['c2', 'c3'] : ['c3'];
      let open = unsealed(s, upcoming);
      for (let d = 1; d < REST_S; d++) {
        s.now += 1000;
        s.feed(mk(endT + d + 0.1, PM5WorkoutState.intervalRest, { rate: 18 }));
        open = open && unsealed(s, upcoming);
      }
      log[`rest${k}`] = {
        phase: s.tr.phase,
        intervalNo: s.tr.intervalNo,
        open,
      };
      keep(`c${k}`);
      // Reset PM5 clocks restart near 0 for each interval; cumulative clocks
      // keep counting through the rest.
      clockAt = clock === 'reset' ? 0 : endT + REST_S;
    } else {
      keep('c1');
      keep('c2');
      keep('c3');
      s.now += 1000;
      s.feed(mk(endT + 0.1, PM5WorkoutState.workoutEnd, { rowing: 0 }));
      log.done = { phase: s.tr.phase, intervalNo: s.tr.intervalNo };
    }
  }
  return { s, log, survived: survived() };
}

function runPhone(r1, r2, r3) {
  const s = createSession();
  const bands = [r1, r2, r3];
  const log = { ready: null, rest1: null, rest2: null, awaiting: [] };
  const surv = [];
  const keep = (id) => surv.push([id, s.chk.results[id]]);
  const survived = () => surv.every(([id, v]) => s.chk.results[id] === v);
  const ws = PM5WorkoutState.workoutRow;

  for (let i = 0; i < 5; i++) {
    s.now += 1000;
    s.feed(mk(0, PM5WorkoutState.waitToBegin, { rowing: 0, rate: 0 }));
  }
  log.ready = {
    phase: s.tr.phase,
    intervalNo: s.tr.intervalNo,
    open: unsealed(s, ['c1', 'c2', 'c3']),
  };

  let t = 0; // Just Row clock runs continuously
  for (let k = 1; k <= 3; k++) {
    workInterval(s, { t0: t, ws, band: bands[k - 1], paddling: k > 1 });
    t += WORK_S;
    if (k < 3) {
      // Interval closes at +720 s: rest, intervalNo k + 1
      s.now += 1000;
      s.feed(mk(t + 0.3, ws));
      const upcoming = k === 1 ? ['c2', 'c3'] : ['c3'];
      let open = unsealed(s, upcoming);
      // Paddle samples during the rest
      for (let d = 2; d < REST_S; d += 2) {
        s.now += 2000;
        s.feed(mk(t + d + 0.3, ws, { rate: 16 }));
        open = open && unsealed(s, upcoming);
      }
      log[`rest${k}`] = {
        phase: s.tr.phase,
        intervalNo: s.tr.intervalNo,
        open,
      };
      keep(`c${k}`);
      // Rest ends: tickRest -> work, awaitingBase, stale base retained
      const retained = mk(t + REST_S - 1, ws, { rate: 16 });
      s.sample = retained;
      s.tick((s.tr.restEndsAt ?? s.now) + 100);
      log.awaiting.push({
        awaitingBase: s.tr.awaitingBase,
        phase: s.tr.phase,
        open: unsealed(s, upcoming),
      });
      t += REST_S;
    } else {
      keep('c1');
      keep('c2');
      keep('c3');
      // Interval 3 closes at +720 s: done
      s.now += 1000;
      s.feed(mk(t + 0.3, ws));
      log.done = { phase: s.tr.phase, intervalNo: s.tr.intervalNo };
    }
  }
  return { s, log, survived: survived() };
}

function checkRun(label, r1, r2, r3, { s }) {
  const tag = `${label} ${r1}/${r2}/${r3}`;
  expect(s.stem('ep01_reply1'), `${tag} reply1`).toBe(EXPECTED_REPLY1[r1]);
  expect(s.stem('ep01_reply2'), `${tag} reply2`).toBe(EXPECTED_REPLY2(r1, r2));
  expect(s.stem('ep01_reply3'), `${tag} reply3`).toBe(EXPECTED_REPLY3[r3]);
  expect(s.stem('ep01_verdict'), `${tag} verdict`).toBe(
    EXPECTED_VERDICT(r1, r2, r3)
  );
  for (const id of REPLIES) {
    expect(s.count(id), `${tag} ${id} count`).toBe(1);
  }
}

describe('Episode 01 64-combo branch harness over real pm5Splits transitions', () => {
  it('has all 64 combinations', () => {
    expect(COMBOS).toHaveLength(64);
  });

  it.each([
    [
      'pm5 (source: pm5, cumulative and reset clocks)',
      (a, b, c, i) => runPm5(a, b, c, i % 2 === 0 ? 'cumulative' : 'reset'),
    ],
    ['phone Just Row (source: phone)', (a, b, c) => runPhone(a, b, c)],
  ])(
    '%s: exact reply/verdict clips, each fired once, Ready/rests unsealed, results survive (64 runs)',
    (label, run) => {
      let pass = 0;
      const rows = [];
      const failures = [];
      COMBOS.forEach(([r1, r2, r3], i) => {
        const out = run(r1, r2, r3, i);
        const { s, log } = out;
        try {
          expect(log.ready, `${label} ready`).toEqual({
            phase: 'ready',
            intervalNo: 1,
            open: true,
          });
          expect(log.rest1, `${label} rest1`).toEqual({
            phase: 'rest',
            intervalNo: 2,
            open: true,
          });
          expect(log.rest2, `${label} rest2`).toEqual({
            phase: 'rest',
            intervalNo: 3,
            open: true,
          });
          for (const a of log.awaiting ?? []) {
            expect(a.awaitingBase, `${label} awaitingBase`).toBe(true);
            expect(a.open, `${label} awaiting open`).toBe(true);
          }
          expect(log.done.phase, `${label} done`).toBe('done');
          expect(out.survived, `${label} results survive`).toBe(true);
          expect(s.chk.results, `${label} results`).toEqual({
            c1: r1,
            c2: r2,
            c3: r3,
          });
          checkRun(label, r1, r2, r3, out);
          pass++;
        } catch (err) {
          failures.push(
            `${r1}/${r2}/${r3}: ${String(err.message).split('\n')[0]} | got ${REPLIES.map((id) => `${s.stem(id) ?? 'none'}x${s.count(id)}`).join(', ')} | results ${JSON.stringify(s.chk.results)} | ready ${JSON.stringify(log.ready)}`
          );
        }
        rows.push(
          `${r1}/${r2}/${r3} -> ${REPLIES.map((id) => s.stem(id)).join(', ')} | counts ${REPLIES.map((id) => s.count(id)).join('/')}`
        );
      });
      console.log(
        [
          `[${label}] ${pass}/64 runs passed, ${failures.length}/64 failed`,
          ...failures.map((f) => `  FAIL ${f}`),
          ...rows,
        ].join('\n')
      );
      expect(failures, `${label}: ${failures.length}/64 runs failed`).toEqual(
        []
      );
      expect(pass).toBe(64);
    }
  );
});

// Delayed rest tick (Just Row): the athlete keeps paddling through the rest
// and tickRest lands late, so when the tracker flips to
// { phase: 'work', awaitingBase: true } the retained sample already sits
// stale-dS seconds past the previous interval's close.
function delayedRestTick({ restIndex, staleS }) {
  const s = createSession();
  const ws = PM5WorkoutState.workoutRow;
  let t = 0;
  for (let k = 1; k <= restIndex; k++) {
    workInterval(s, { t0: t, ws, band: 'ok', paddling: k > 1 });
    t += WORK_S;
    s.now += 1000;
    s.feed(mk(t + 0.3, ws));
    if (k < restIndex) {
      for (let d = 2; d < REST_S; d += 2) {
        s.now += 2000;
        s.feed(mk(t + d + 0.3, ws, { rate: 16 }));
      }
      s.tick((s.tr.restEndsAt ?? s.now) + 100);
      t += REST_S;
    }
  }
  // Paddling on through the rest, well past its 60 s
  for (let d = 2; d <= staleS; d += 1) {
    s.now += 1000;
    s.feed(mk(t + d + 0.3, ws, { rate: 17 }));
  }
  const next = restIndex + 1;
  const cid = `c${next}`;
  const startId = `ep01_c${next}_start`;
  const before = s.emissions.length;
  const retained = s.sample;
  s.tick(s.now + 1000);
  const staleDS = retained.elapsedTime - s.tr.base.t;
  const awaiting = {
    phase: s.tr.phase,
    awaitingBase: s.tr.awaitingBase,
    intervalNo: s.tr.intervalNo,
    staleDS,
    filled: filled(s, cid),
    sealed: s.sealed(cid),
    reserved: s.reserved.at(-1),
    newEmissions: s.emissions.slice(before).map((e) => e.id),
    startMissed: s.eng.missed.includes(startId),
    startPlayed: s.eng.played.includes(startId),
  };
  // A second retained tick while still awaiting the first fresh work sample
  s.now += 1000;
  s.engine();
  awaiting.reservedAgain = s.reserved.at(-1);
  awaiting.filledAgain = filled(s, cid);

  s.now += 1000;
  s.feed(mk(retained.elapsedTime + 1, ws, { rate: 19 }));
  const freshState = {
    awaitingBase: s.tr.awaitingBase,
    phase: s.tr.phase,
    startPlayed: s.eng.played.includes(startId),
    startMissed: s.eng.missed.includes(startId),
  };
  return { s, cid, startId, awaiting, freshState };
}

describe('awaitingBase after a delayed rest tick (Just Row)', () => {
  it.each([
    [1, 365, 'crosses the 348-349 s intro'],
    [1, 385, 'crosses the 360 s window'],
    [2, 366, 'crosses the 349 s intro'],
    [2, 390, 'crosses the 360 s window'],
  ])(
    'rest %i, stale dS %i s (%s): no sampling, no reservation, no premature emission, no missed work beat',
    (restIndex, staleS) => {
      const { s, awaiting, freshState, startId, cid } = delayedRestTick({
        restIndex,
        staleS,
      });
      console.log(
        `[delayed rest ${restIndex}] awaitingBase tick: ${JSON.stringify(awaiting)} fresh: ${JSON.stringify(freshState)}`
      );
      expect(awaiting.phase).toBe('work');
      expect(awaiting.awaitingBase).toBe(true);
      expect(awaiting.intervalNo).toBe(restIndex + 1);
      expect(awaiting.staleDS).toBeGreaterThan(360);
      // no sampling
      expect(awaiting.filled).toBe(0);
      expect(awaiting.filledAgain).toBe(0);
      expect(awaiting.sealed).toBe(false);
      // no reservation
      expect(awaiting.reserved).toBe(false);
      expect(awaiting.reservedAgain).toBe(false);
      // no premature emission, no missed work beat
      expect(awaiting.newEmissions).toEqual([]);
      expect(awaiting.startMissed).toBe(false);
      expect(awaiting.startPlayed).toBe(false);
      // fresh work sample anchors the interval and the start beat plays
      expect(freshState).toEqual({
        awaitingBase: false,
        phase: 'work',
        startPlayed: true,
        startMissed: false,
      });
      expect(s.count(startId)).toBe(1);
      expect(filled(s, cid)).toBe(0);
    }
  );
});
