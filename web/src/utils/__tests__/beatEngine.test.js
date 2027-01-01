import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createBeatState, restTimingOf, stepBeats } from '../beatEngine.js';
import {
  COACHED_SESSIONS,
  buildCoachedWorkout,
} from '../../coached/coachedSessions.js';

const here = dirname(fileURLToPath(import.meta.url));

function makeTracker(overrides = {}) {
  return {
    phase: 'ready',
    source: 'pm5',
    intervalNo: 1,
    base: { t: 0, d: 0 },
    splits: [],
    restS: null,
    restStart: null,
    ...overrides,
  };
}

function makeSample(overrides = {}) {
  return {
    elapsedTime: 0,
    distance: 0,
    watts: 200,
    pace500: 120,
    rowingState: 1,
    ...overrides,
  };
}

describe('beatEngine — content separation', () => {
  it('contains no session names, story text or clip stems', () => {
    const src = readFileSync(resolve(here, '../beatEngine.js'), 'utf8');
    const forbidden = [
      'cs_steady',
      'cs_threshold',
      'cs_hard',
      'cs_stepdown',
      'iv_n-',
      'iv_last',
      'Steady 3',
      'Threshold 4',
      'Hard 6',
      'Step-down',
    ];
    for (const token of forbidden) {
      expect(src).not.toContain(token);
    }
  });
});

describe('beatEngine — all four coached manifests', () => {
  it('replays Steady 3x12 deterministically in order (PM5 programmed)', () => {
    const session = COACHED_SESSIONS.find((s) => s.id === 'steady');
    const workout = buildCoachedWorkout('steady', 200);
    const run = () => {
      let st = createBeatState();
      const fired = [];
      const push = (res) => {
        st = res.state;
        for (const intent of res.intents) {
          fired.push(intent.clips.map((c) => c.stem).join('+'));
        }
      };
      // Connect + ready -> intro
      push(
        stepBeats(st, session.manifest, {
          tracker: makeTracker({ phase: 'ready' }),
          workout,
          nowMs: 1000,
          wallMs: 1000,
          events: { connected: true, ready: true },
        })
      );
      // Interval 1 at 3:00 (180 s)
      push(
        stepBeats(st, session.manifest, {
          sample: makeSample({ elapsedTime: 180 }),
          tracker: makeTracker({ phase: 'work', intervalNo: 1 }),
          workout,
          nowMs: 181000,
        })
      );
      // Rest 1 starts at 720 s -> enter rest
      push(
        stepBeats(st, session.manifest, {
          sample: makeSample({ elapsedTime: 720 }),
          tracker: makeTracker({ phase: 'rest', intervalNo: 2 }),
          workout,
          nowMs: 721000,
        })
      );
      // Rest cue ended + 2 s (at +5 s into 60 s rest, 55 s remaining)
      push(
        stepBeats(st, session.manifest, {
          sample: makeSample({ elapsedTime: 725 }),
          tracker: makeTracker({ phase: 'rest', intervalNo: 2 }),
          workout,
          nowMs: 726000,
        })
      );
      // Rest 2 starts -> enter rest
      push(
        stepBeats(st, session.manifest, {
          sample: makeSample({ elapsedTime: 1500 }),
          tracker: makeTracker({ phase: 'rest', intervalNo: 3 }),
          workout,
          nowMs: 1501000,
        })
      );
      push(
        stepBeats(st, session.manifest, {
          sample: makeSample({ elapsedTime: 1505 }),
          tracker: makeTracker({ phase: 'rest', intervalNo: 3 }),
          workout,
          nowMs: 1506000,
        })
      );
      // Interval 3 at 3:00
      push(
        stepBeats(st, session.manifest, {
          sample: makeSample({ elapsedTime: 1740 }),
          tracker: makeTracker({
            phase: 'work',
            intervalNo: 3,
            base: { t: 1560, d: 0 },
          }),
          workout,
          nowMs: 1741000,
        })
      );
      return fired;
    };

    const expected = [
      'cs_steady_intro-1',
      'cs_steady_i1_mid-1',
      'iv_n-2+cs_steady_rest-1',
      'iv_last-1+cs_steady_last_rest-1',
      'cs_steady_i3_mid-1',
    ];
    expect(run()).toEqual(expected);
    expect(run()).toEqual(expected);
  });

  it('replays Threshold 4x8 in Just Row (phone rest source)', () => {
    const session = COACHED_SESSIONS.find((s) => s.id === 'threshold');
    const workout = buildCoachedWorkout('threshold', 220);
    let st = createBeatState();
    const clips = [];
    const step = (input) => {
      const res = stepBeats(st, session.manifest, input);
      st = res.state;
      for (const i of res.intents)
        clips.push(i.clips.map((c) => c.stem).join('+'));
    };

    step({
      tracker: makeTracker({ phase: 'ready', source: 'phone' }),
      workout,
      nowMs: 0,
      events: { connected: true, ready: true },
    });
    step({
      sample: makeSample({ elapsedTime: 120 }),
      tracker: makeTracker({ phase: 'work', source: 'phone', intervalNo: 1 }),
      workout,
      nowMs: 120000,
    });
    for (let r = 1; r <= 3; r++) {
      const restStart = r * 600000;
      step({
        tracker: makeTracker({
          phase: 'rest',
          source: 'phone',
          intervalNo: r + 1,
          restS: 120,
          restStart,
        }),
        workout,
        nowMs: restStart + 45000,
        wallMs: restStart + 45000,
      });
    }
    step({
      sample: makeSample({ elapsedTime: 2160 }),
      tracker: makeTracker({
        phase: 'work',
        source: 'phone',
        intervalNo: 4,
        base: { t: 1800, d: 0 },
      }),
      workout,
      nowMs: 2160000,
    });

    expect(clips).toEqual([
      'cs_threshold_intro-1',
      'cs_threshold_i1_mid-1',
      'iv_n-2+cs_threshold_rest-1',
      'iv_n-3+cs_threshold_rest-1',
      'iv_last-1+cs_threshold_last_rest-1',
      'cs_threshold_i4_late-1',
    ]);
  });

  it('replays Hard 6x3 and Step-down 1000/750/500/250 completely', () => {
    const hard = COACHED_SESSIONS.find((s) => s.id === 'hard');
    const hardW = buildCoachedWorkout('hard', 200);
    let hSt = createBeatState();
    const hardClips = [];
    const hStep = (input) => {
      const res = stepBeats(hSt, hard.manifest, input);
      hSt = res.state;
      for (const i of res.intents)
        hardClips.push(i.clips.map((c) => c.stem).join('+'));
    };
    hStep({
      tracker: makeTracker({ phase: 'ready' }),
      workout: hardW,
      nowMs: 0,
      events: { connected: true, ready: true },
    });
    for (let r = 1; r <= 5; r++) {
      const t0 = r * 400000;
      hStep({
        tracker: makeTracker({ phase: 'rest', intervalNo: r + 1 }),
        workout: hardW,
        nowMs: t0,
      });
      hStep({
        tracker: makeTracker({ phase: 'rest', intervalNo: r + 1 }),
        workout: hardW,
        nowMs: t0 + 60000,
      });
    }
    expect(hardClips).toEqual([
      'cs_hard_intro-1',
      'iv_n-2+cs_hard_rest-1',
      'iv_n-3+cs_hard_rest-1',
      'iv_n-4+cs_hard_late_rest-1',
      'iv_n-5+cs_hard_late_rest-1',
      'iv_last-1+cs_hard_last_rest-1',
    ]);

    const sd = COACHED_SESSIONS.find((s) => s.id === 'stepdown');
    const sdW = buildCoachedWorkout('stepdown', 200);
    let sSt = createBeatState();
    const sdClips = [];
    const sStep = (input) => {
      const res = stepBeats(sSt, sd.manifest, input);
      sSt = res.state;
      for (const i of res.intents)
        sdClips.push(i.clips.map((c) => c.stem).join('+'));
    };
    sStep({
      tracker: makeTracker({ phase: 'ready' }),
      workout: sdW,
      nowMs: 0,
      events: { connected: true, ready: true },
    });
    sStep({
      sample: makeSample({ elapsedTime: 120, distance: 500 }),
      tracker: makeTracker({ phase: 'work', intervalNo: 1 }),
      workout: sdW,
      nowMs: 120000,
    });
    sStep({
      tracker: makeTracker({ phase: 'rest', intervalNo: 2 }),
      workout: sdW,
      nowMs: 240000,
    });
    sStep({
      tracker: makeTracker({ phase: 'rest', intervalNo: 2 }),
      workout: sdW,
      nowMs: 285000,
    });
    sStep({
      sample: makeSample({ elapsedTime: 450, distance: 1375 }),
      tracker: makeTracker({
        phase: 'work',
        intervalNo: 2,
        base: { t: 360, d: 1000 },
      }),
      workout: sdW,
      nowMs: 450000,
    });
    sStep({
      tracker: makeTracker({ phase: 'rest', intervalNo: 3 }),
      workout: sdW,
      nowMs: 550000,
    });
    sStep({
      tracker: makeTracker({ phase: 'rest', intervalNo: 3 }),
      workout: sdW,
      nowMs: 595000,
    });
    sStep({
      tracker: makeTracker({ phase: 'rest', intervalNo: 4 }),
      workout: sdW,
      nowMs: 800000,
    });
    sStep({
      tracker: makeTracker({ phase: 'rest', intervalNo: 4 }),
      workout: sdW,
      nowMs: 845000,
    });
    expect(sdClips).toEqual([
      'cs_stepdown_intro-1',
      'cs_stepdown_1000_mid-1',
      'iv_n-2+cs_stepdown_r1-1',
      'cs_stepdown_750_mid-1',
      'iv_n-3+cs_stepdown_r2-1',
      'iv_last-1+cs_stepdown_r3-1',
    ]);
  });
});

describe('beatEngine — edge rules & Gate 2 clarifications', () => {
  const steady = COACHED_SESSIONS.find((s) => s.id === 'steady');
  const steadyW = buildCoachedWorkout('steady', 200);

  it('drops the intro if firstStroke arrives before connected+ready', () => {
    const res = stepBeats(createBeatState(), steady.manifest, {
      tracker: makeTracker({ phase: 'work', intervalNo: 1 }),
      sample: makeSample({ elapsedTime: 1 }),
      workout: steadyW,
      nowMs: 1000,
      events: { connected: true, ready: false, firstStroke: true },
    });
    expect(res.intents).toEqual([]);
    expect(res.state.missed).toContain('steady_intro');
  });

  it('skips rest preview when remaining time is < duration + 10 s or unreliable', () => {
    const th = COACHED_SESSIONS.find((s) => s.id === 'threshold');
    const thW = buildCoachedWorkout('threshold', 200);
    // Phone rest with only 12 s left (needs 6 + 10 = 16 s) -> skipped
    const shortRest = stepBeats(createBeatState(), th.manifest, {
      tracker: makeTracker({
        phase: 'rest',
        source: 'phone',
        intervalNo: 2,
        restS: 57,
        restStart: 0,
      }),
      workout: thW,
      nowMs: 45000,
      wallMs: 45000,
    });
    expect(shortRest.intents).toEqual([]);
    expect(shortRest.state.missed).toContain('threshold_r1');

    // Unreliable PM5 rest (no planned rest on workout) -> skipped
    const badW = {
      type: 'int',
      ints: [{ work: 480, unit: 's', rest: 0, watts: 195, rate: 25 }],
    };
    const timing = restTimingOf(
      { ...createBeatState(), restAt: 0, restIv: 2 },
      makeTracker({ phase: 'rest', source: 'pm5', intervalNo: 2 }),
      badW,
      45000,
      45000
    );
    expect(timing.reliable).toBe(false);
  });

  it('marks a rest preview missed when stepBeats sees unreliable rest timing (Gate 2 clarification 2)', () => {
    const th = COACHED_SESSIONS.find((x) => x.id === 'threshold');
    const thW = buildCoachedWorkout('threshold', 200);
    // Rest whose anchor was never recorded (restIv matches, restAt null):
    // rest timing is unreliable. The preview is not due yet (threshold_r1 is
    // anchored at 45 s into rest), so only the reliability guard skips it.
    const noAnchor = {
      ...createBeatState(),
      stroked: true,
      restIv: 2,
      restAt: null,
    };
    const rest = makeTracker({ phase: 'rest', source: 'pm5', intervalNo: 2 });
    expect(restTimingOf(noAnchor, rest, thW, 5000, 5000).reliable).toBe(false);
    const res = stepBeats(noAnchor, th.manifest, {
      tracker: rest,
      workout: thW,
      nowMs: 5000,
    });
    expect(res.intents).toEqual([]);
    expect(res.state.missed).toContain('threshold_r1');
  });

  it('skips beats missed while hidden, paused, or muted and never plays them late', () => {
    let st = createBeatState();
    const res1 = stepBeats(st, steady.manifest, {
      sample: makeSample({ elapsedTime: 180, rowingState: 0 }),
      tracker: makeTracker({ phase: 'work', intervalNo: 1 }),
      workout: steadyW,
      nowMs: 180000,
      events: { hidden: true },
    });
    expect(res1.intents).toEqual([]);
    expect(res1.state.missed).toContain('steady_i1_mid');

    // Visible & rowing again 5 s later -> still never replays
    const res2 = stepBeats(res1.state, steady.manifest, {
      sample: makeSample({ elapsedTime: 185, rowingState: 1 }),
      tracker: makeTracker({ phase: 'work', intervalNo: 1 }),
      workout: steadyW,
      nowMs: 185000,
      events: { visible: true },
    });
    expect(res2.intents).toEqual([]);
  });

  it('suppresses positional narration and prevents replay after genuine disconnect', () => {
    let st = createBeatState();
    // Play intro and i1_mid before disconnect
    st = stepBeats(st, steady.manifest, {
      tracker: makeTracker({ phase: 'ready' }),
      workout: steadyW,
      nowMs: 1000,
      events: { connected: true, ready: true },
    }).state;
    st = stepBeats(st, steady.manifest, {
      sample: makeSample({ elapsedTime: 180 }),
      tracker: makeTracker({ phase: 'work', intervalNo: 1 }),
      workout: steadyW,
      nowMs: 180000,
    }).state;
    expect(st.played).toEqual(['steady_intro', 'steady_i1_mid']);

    // Genuine disconnect
    st = stepBeats(st, steady.manifest, {
      events: { disconnected: true },
    }).state;
    expect(st.unverified).toBe(true);

    // Reconnect with fresh tracker starting at interval 1 -> no replay, positional skipped
    const r1 = stepBeats(st, steady.manifest, {
      tracker: makeTracker({ phase: 'ready' }),
      workout: steadyW,
      nowMs: 200000,
      events: { connected: true, ready: true },
    });
    expect(r1.intents).toEqual([]);

    const r2 = stepBeats(r1.state, steady.manifest, {
      sample: makeSample({ elapsedTime: 180 }),
      tracker: makeTracker({
        phase: 'work',
        intervalNo: 3,
        base: { t: 0, d: 0 },
      }),
      workout: steadyW,
      nowMs: 380000,
    });
    expect(r2.intents).toEqual([]);
    expect(r2.state.missed).toContain('steady_i3_mid');
  });

  it('stops interval-naming beats on plan mismatch and preloads next 1-2 beats', () => {
    const wrongWorkout = {
      type: 'int',
      ints: [
        { work: 720, unit: 's', rest: 60, watts: 125, rate: 19 },
        { work: 720, unit: 's', rest: 0, watts: 125, rate: 19 },
      ],
    };
    const res = stepBeats(createBeatState(), steady.manifest, {
      sample: makeSample({ elapsedTime: 180 }),
      tracker: makeTracker({ phase: 'work', intervalNo: 3 }),
      workout: wrongWorkout,
      nowMs: 180000,
    });
    expect(res.state.planMismatch).toBe(true);
    expect(res.intents).toEqual([]);

    // Preload on fresh state includes next 2 beats' clips
    const fresh = stepBeats(createBeatState(), steady.manifest, {
      tracker: makeTracker({ phase: 'ready' }),
      workout: steadyW,
      nowMs: 0,
      events: { connected: false, ready: true },
    });
    expect(fresh.preload).toEqual([
      { pack: 'coached', stem: 'cs_steady_intro-1' },
      { pack: 'coached', stem: 'cs_steady_i1_mid-1' },
    ]);
  });

  it('supports wall-time beats anchored to readyConnected (for #987 briefings)', () => {
    const fixture = {
      id: 'wall_fixture',
      kind: 'story',
      beats: [
        {
          id: 'briefing_1',
          anchor: { wall: { from: 'readyConnected', atS: 40 } },
          clips: [{ pack: 'story', stem: 'ep01_b1' }],
          caption: 'Forty seconds to the line.',
        },
      ],
    };
    let st = stepBeats(createBeatState(), fixture, {
      wallMs: 10000,
      events: { connected: true, ready: true },
    }).state;
    const early = stepBeats(st, fixture, { wallMs: 45000 });
    expect(early.intents).toEqual([]);
    const due = stepBeats(early.state, fixture, { wallMs: 50000 });
    expect(due.intents).toHaveLength(1);
    expect(due.intents[0].kind).toBe('story');
    expect(due.caption).toBe('Forty seconds to the line.');
  });
  it('does not consume story briefing on idle PM5 samples before planner Start, plays 0:40 opening tone independently, and skips leftover briefing on early stroke', async () => {
    const { EP01_MANIFEST, buildEp01Workout } =
      await import('../../stories/ep01Dry.js');
    const workout = buildEp01Workout(200);
    const readyTracker = {
      phase: 'ready',
      intervalNo: 0,
      base: null,
      source: 'pm5',
    };
    // A real PM5 waiting for the first stroke reports workoutState 0 and
    // rowingState 0 (inactive), not rowingState 1.
    const idleSample = {
      elapsedTime: 0,
      distance: 0,
      workoutState: 0,
      rowingState: 0,
      strokeRate: 0,
      strokeRateElapsedTime: 0,
    };

    // Idle PM5 samples while planner is showing (connected: true, ready: false)
    let st = createBeatState();
    for (const wallMs of [0, 10000, 30000, 60000]) {
      const r = stepBeats(st, EP01_MANIFEST, {
        sample: idleSample,
        tracker: readyTracker,
        workout,
        wallMs,
        events: { connected: true, ready: false },
      });
      st = r.state;
      expect(r.intents).toEqual([]);
      expect(st.readyAt).toBeNull();
    }

    // Athlete taps planner Start at t = 60 s -> briefing starts from 60 s
    let r = stepBeats(st, EP01_MANIFEST, {
      sample: idleSample,
      tracker: readyTracker,
      workout,
      wallMs: 60000,
      events: { connected: true, ready: true },
    });
    st = r.state;
    expect(st.readyAt).toBe(60000);

    // 40 s later with STILL no stroke: opening rising tone fires independently
    const toneRes = stepBeats(st, EP01_MANIFEST, {
      sample: idleSample,
      tracker: readyTracker,
      workout,
      wallMs: 100000,
      events: { connected: true, ready: true },
    });
    expect(toneRes.intents.map((i) => i.id)).toContain('ep01_open_tone');
    // Every briefing line emits as it falls due while the PM5 stays idle.
    let stIdle = createBeatState();
    const idleEmitted = [];
    for (const wallMs of [0, 1000, 10000, 16000, 27000, 35000, 41000]) {
      const ri = stepBeats(stIdle, EP01_MANIFEST, {
        sample: idleSample,
        tracker: readyTracker,
        workout,
        wallMs,
        events: { connected: true, ready: true },
      });
      stIdle = ri.state;
      idleEmitted.push(...ri.intents.map((i) => i.id));
    }
    expect(idleEmitted).toEqual([
      'ep01_b1_summons',
      'ep01_b2_witness',
      'ep01_b3_plan',
      'ep01_b4_marks',
      'ep01_b5_ready',
      'ep01_open_tone',
    ]);
    expect(stIdle.missed).toEqual([]);

    // Early rowing at 10 s into briefing skips leftover briefing lines and fires opening tone immediately
    let stEarly = stepBeats(createBeatState(), EP01_MANIFEST, {
      wallMs: 0,
      events: { connected: true, ready: true },
    }).state;
    stEarly = stepBeats(stEarly, EP01_MANIFEST, {
      wallMs: 1000,
      events: { connected: true, ready: true },
    }).state;
    expect(stEarly.played).toContain('ep01_b1_summons');
    const strokeRes = stepBeats(stEarly, EP01_MANIFEST, {
      sample: { elapsedTime: 0.5, distance: 2, rowingState: 1, strokeRate: 19 },
      tracker: {
        phase: 'work',
        intervalNo: 1,
        base: { t: 0, d: 0 },
        source: 'pm5',
      },
      workout,
      wallMs: 10000,
      events: { connected: true, ready: false, firstStroke: true },
    });
    expect(strokeRes.intents.map((i) => i.id)).toEqual([
      'ep01_open_tone',
      'ep01_c1_start',
    ]);
    expect(strokeRes.state.missed).toEqual(
      expect.arrayContaining([
        'ep01_b2_witness',
        'ep01_b3_plan',
        'ep01_b4_marks',
        'ep01_b5_ready',
      ])
    );
  });
});

describe('beatEngine — warm-up & cool-down isolation (#1000 AC 7)', () => {
  const storyManifest = {
    id: 'story_ep01_dry',
    kind: 'story',
    intervalCount: 3,
    beats: [
      {
        id: 'ep01_c1_start',
        kind: 'story',
        anchor: { interval: 1, phase: 'work', atS: 0 },
        clips: [{ pack: 'cues', stem: 'dry/start-1' }],
        minRemainingS: 0,
      },
      {
        id: 'ep01_c1_settle',
        kind: 'story',
        anchor: { interval: 1, phase: 'work', atS: 13 },
        clips: [{ pack: 'story', stem: 'lines/settle' }],
      },
      {
        id: 'ep01_c3_start',
        kind: 'story',
        anchor: { interval: 3, phase: 'work', atS: 0 },
        clips: [{ pack: 'story', stem: 'tone/start' }],
        minRemainingS: 0,
      },
    ],
  };

  const workoutWithWarmupCooldown = {
    type: 'int',
    ints: [
      { role: 'warmup', work: 300, unit: 's', rest: 60, watts: 120, rate: 18 },
      { work: 720, unit: 's', rest: 60, watts: 126, rate: 19 },
      { work: 720, unit: 's', rest: 60, watts: 126, rate: 19 },
      { work: 720, unit: 's', rest: 0, watts: 126, rate: 19 },
      { role: 'cooldown', work: 300, unit: 's', rest: 0, watts: 100, rate: 18 },
    ],
  };

  it('keeps story beats idle during warm-up, fires Work Interval 1 on tracker.intervalNo=2, and never sets planMismatch in warm-up or cool-down', () => {
    // During warm-up (tracker.intervalNo === 1)
    let res = stepBeats(createBeatState(), storyManifest, {
      sample: { elapsedTime: 20, distance: 60, rowingState: 1 },
      tracker: {
        phase: 'work',
        intervalNo: 1,
        base: { t: 0, d: 0 },
        source: 'phone',
      },
      workout: workoutWithWarmupCooldown,
      nowMs: 20000,
      events: { connected: true, ready: false },
    });
    expect(res.state.planMismatch).toBe(false);
    expect(res.intents).toEqual([]);
    expect(res.state.played).toEqual([]);
    expect(res.state.missed).toEqual([]);

    // During Work Interval 1 (tracker.intervalNo === 2)
    res = stepBeats(res.state, storyManifest, {
      sample: { elapsedTime: 360, distance: 1100, rowingState: 1 },
      tracker: {
        phase: 'work',
        intervalNo: 2,
        base: { t: 360, d: 1100 },
        source: 'phone',
      },
      workout: workoutWithWarmupCooldown,
      nowMs: 360000,
      events: { connected: true, ready: false },
    });
    expect(res.state.planMismatch).toBe(false);
    expect(res.intents.map((i) => i.id)).toEqual(['ep01_c1_start']);

    // During Cool-down (tracker.intervalNo === 5)
    res = stepBeats(res.state, storyManifest, {
      sample: { elapsedTime: 2700, distance: 9000, rowingState: 1 },
      tracker: {
        phase: 'work',
        intervalNo: 5,
        base: { t: 2700, d: 9000 },
        source: 'phone',
      },
      workout: workoutWithWarmupCooldown,
      nowMs: 2700000,
      events: { connected: true, ready: false },
    });
    expect(res.state.planMismatch).toBe(false);
  });
});

describe('beatEngine — Story rest beats, cool-down miss and warm-up stroked guard (#1000 AC 7)', () => {
  const workoutWUCD = {
    type: 'int',
    ints: [
      { role: 'warmup', work: 300, unit: 's', rest: 60, watts: 120, rate: 18 },
      { work: 720, unit: 's', rest: 60, watts: 126, rate: 19 },
      { work: 720, unit: 's', rest: 60, watts: 126, rate: 19 },
      { work: 720, unit: 's', rest: 0, watts: 126, rate: 19 },
      { role: 'cooldown', work: 300, unit: 's', rest: 0, watts: 100, rate: 18 },
    ],
  };
  const manifest = {
    id: 'story_ep01_dry',
    kind: 'story',
    intervalCount: 3,
    beats: [
      {
        id: 'ep01_b2_witness',
        kind: 'story',
        anchor: { wall: { from: 'readyConnected', atS: 9.4 } },
        skipOnStroke: true,
        clips: [{ pack: 'story', stem: 'lines/witness' }],
      },
      {
        id: 'ep01_c1_start',
        kind: 'story',
        anchor: { interval: 1, phase: 'work', atS: 0 },
        clips: [{ pack: 'cues', stem: 'dry/start-1' }],
        minRemainingS: 0,
      },
      {
        id: 'ep01_r1_start',
        kind: 'story',
        anchor: { interval: 1, phase: 'rest', atS: 0 },
        clips: [{ pack: 'story', stem: 'lines/rest1' }],
        minRemainingS: 0,
      },
      {
        id: 'ep01_c3_start',
        kind: 'story',
        anchor: { interval: 3, phase: 'work', atS: 0 },
        clips: [{ pack: 'story', stem: 'tone/start' }],
        minRemainingS: 0,
      },
    ],
  };
  const idle = { elapsedTime: 0, distance: 0, rowingState: 0, workoutState: 0 };

  it('does not mark the Story stroked while rowing the warm-up, so a pre-stroke briefing line still plays in warm-up rest (B12)', async () => {
    const { EP01_MANIFEST, buildEp01Workout } =
      await import('../../stories/ep01Dry.js');
    const { setWarmup } = await import('../../live-erg/intervalModel.js');
    const workout = setWarmup(buildEp01Workout(200), 300);
    expect(workout.ints[0].role).toBe('warmup');

    // Planner Start at 0 s, connected and idle in Ready.
    let st = stepBeats(createBeatState(), EP01_MANIFEST, {
      sample: idle,
      tracker: { phase: 'ready', intervalNo: 0, base: null, source: 'pm5' },
      workout,
      wallMs: 0,
      events: { connected: true, ready: true },
    }).state;
    expect(st.readyAt).toBe(0);

    // Athlete rows the warm-up (tracker interval 1 is the warm-up segment).
    let res = stepBeats(st, EP01_MANIFEST, {
      sample: { elapsedTime: 5, distance: 15, rowingState: 1, strokeRate: 18 },
      tracker: {
        phase: 'work',
        intervalNo: 1,
        base: { t: 0, d: 0 },
        source: 'pm5',
      },
      workout,
      nowMs: 5000,
      wallMs: 5000,
      events: { connected: true, ready: false, firstStroke: true },
    });
    expect(res.state.stroked).toBe(false);

    // Warm-up rest (interval 2 is next): the 9.4 s briefing line still plays.
    res = stepBeats(res.state, EP01_MANIFEST, {
      sample: {
        elapsedTime: 300,
        distance: 900,
        rowingState: 0,
        strokeRate: 0,
      },
      tracker: {
        phase: 'rest',
        intervalNo: 2,
        base: { t: 0, d: 0 },
        source: 'phone',
        restS: 60,
        restStart: 6000,
      },
      workout,
      nowMs: 10000,
      wallMs: 10000,
      events: { connected: true, ready: true },
    });
    expect(res.state.stroked).toBe(false);
    expect(res.intents.map((i) => i.id)).toContain('ep01_b2_witness');
    expect(res.state.missed).not.toContain('ep01_b2_witness');
  });

  it('fires the Interval 1 rest beat during the rest after Work Interval 1 when a warm-up shifts tracker numbering (B11)', () => {
    // Work Interval 1 is tracker interval 2; the rest after it is tracker
    // interval 3 (warm-up rest is tracker interval 2).
    let res = stepBeats(createBeatState(), manifest, {
      sample: { elapsedTime: 361, distance: 1100, rowingState: 1 },
      tracker: {
        phase: 'work',
        intervalNo: 2,
        base: { t: 360, d: 1100 },
        source: 'phone',
      },
      workout: workoutWUCD,
      nowMs: 361000,
      wallMs: 361000,
      events: { connected: true, ready: false },
    });
    expect(res.intents.map((i) => i.id)).toEqual(['ep01_c1_start']);

    res = stepBeats(res.state, manifest, {
      sample: { elapsedTime: 1080, distance: 3500, rowingState: 1 },
      tracker: {
        phase: 'rest',
        intervalNo: 3,
        base: { t: 360, d: 1100 },
        source: 'phone',
        restS: 60,
        restStart: 1080000,
      },
      workout: workoutWUCD,
      nowMs: 1081000,
      wallMs: 1081000,
      events: { connected: true, ready: false },
    });
    expect(res.intents.map((i) => i.id)).toEqual(['ep01_r1_start']);
    expect(res.state.missed).not.toContain('ep01_r1_start');
  });

  it('marks unplayed Story work beats missed on entering the cool-down (B10)', () => {
    let res = stepBeats(createBeatState(), manifest, {
      sample: { elapsedTime: 361, distance: 1100, rowingState: 1 },
      tracker: {
        phase: 'work',
        intervalNo: 2,
        base: { t: 360, d: 1100 },
        source: 'phone',
      },
      workout: workoutWUCD,
      nowMs: 361000,
      wallMs: 361000,
      events: { connected: true, ready: false },
    });
    expect(res.state.played).toContain('ep01_c1_start');

    // Work Interval 3 never happened (athlete stopped early): entering the
    // cool-down (tracker interval 5) marks ep01_c3_start missed.
    res = stepBeats(res.state, manifest, {
      sample: { elapsedTime: 1900, distance: 6000, rowingState: 1 },
      tracker: {
        phase: 'work',
        intervalNo: 5,
        base: { t: 1900, d: 6000 },
        source: 'phone',
      },
      workout: workoutWUCD,
      nowMs: 1900000,
      wallMs: 1900000,
      events: { connected: true, ready: false },
    });
    expect(res.state.missed).toContain('ep01_c3_start');
    expect(res.intents.map((i) => i.id)).not.toContain('ep01_c3_start');
    expect(res.state.planMismatch).toBe(false);
  });

  it('marks an unplayed Interval 3 work beat missed on entering a cool-down even when the later work-number check cannot (B10)', () => {
    // The generic "past this interval" rule compares workNo, which falls back
    // to tracker.intervalNo when the cool-down has no workNo. With three work
    // intervals the cool-down is always tracker interval 4 or 5, so that rule
    // also misses the beat. This plan reaches the cool-down at tracker
    // interval 3 (two work intervals before it), where only the explicit
    // cool-down rule can mark the unplayed Interval 3 beat missed. The beat is
    // non-positional so the plan-mismatch guard does not decide the outcome.
    const shortPlan = {
      type: 'int',
      ints: [
        { work: 720, unit: 's', rest: 60, watts: 126, rate: 19 },
        { work: 720, unit: 's', rest: 0, watts: 126, rate: 19 },
        {
          role: 'cooldown',
          work: 300,
          unit: 's',
          rest: 0,
          watts: 100,
          rate: 18,
        },
      ],
    };
    const m = {
      ...manifest,
      beats: [
        {
          id: 'ep01_c3_start',
          kind: 'story',
          positional: false,
          anchor: { interval: 3, phase: 'work', atS: 0 },
          clips: [{ pack: 'story', stem: 'tone/start' }],
          minRemainingS: 0,
        },
      ],
    };
    const res = stepBeats(createBeatState(), m, {
      sample: { elapsedTime: 1501, distance: 4800, rowingState: 1 },
      tracker: {
        phase: 'work',
        intervalNo: 3,
        base: { t: 1500, d: 4800 },
        source: 'phone',
      },
      workout: shortPlan,
      nowMs: 1501000,
      wallMs: 1501000,
      events: { connected: true, ready: false },
    });
    expect(res.state.missed).toContain('ep01_c3_start');
    expect(res.state.played).not.toContain('ep01_c3_start');
    expect(res.intents).toEqual([]);
  });
});
