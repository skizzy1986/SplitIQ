// Programmed test rows for the simulated PM5 (#909). Plain data: each one
// sets the v10 plan and scripts what the fake PM5 sends. Debug only; a
// simulated piece is never saved.
//
// plan: a v10 interval plan (isSavedIntervalPlan shape), written through
//   saveWorkout() before the sim connects. null keeps the plan already saved.
// script.pieces: one per interval, rowed at `watts` ± `noiseW` and `spm`.
//   The distance comes from the plan's interval.
// script.pauses: unplanned stops, `atS` seconds into the piece, `forS` long.
// script.end: 'pm5' sends workoutEnd (10) and the 0039 summary; 'manual'
//   never ends, so END on the phone finishes the piece.
// speed: simulated seconds per real second. Only P5 runs faster (decision 6).
// leadInS: waitToBegin before the first stroke, so the start lines have room.

const interval = (work, rest, watts, rate) => ({
  work,
  unit: 'm',
  rest,
  watts,
  rate,
});

export const SIM_PRESETS = Object.freeze([
  {
    id: 'p1',
    label: '3 × 1,000 m, 2:00 rest',
    plan: {
      type: 'int',
      ints: [
        interval(1000, 120, 190, 22),
        interval(1000, 120, 205, 23),
        interval(1000, 0, 220, 24),
      ],
    },
    script: {
      pieces: [
        { watts: 190, spm: 22, noiseW: 4 },
        { watts: 205, spm: 23, noiseW: 4 },
        { watts: 220, spm: 24, noiseW: 4 },
      ],
      pauses: [],
      end: 'pm5',
    },
    speed: 1,
    leadInS: 5,
  },
  {
    id: 'p2',
    label: 'Just Row, 15 s pause',
    plan: null,
    justRow: true,
    script: {
      pieces: [{ watts: 180, spm: 20, noiseW: 4 }],
      pauses: [{ atS: 90, forS: 15 }],
      end: 'manual',
    },
    speed: 1,
    leadInS: 5,
  },
  {
    id: 'p3',
    label: '1 × 500 m, PM5 ends it',
    plan: { type: 'int', ints: [interval(500, 0, 230, 26)] },
    script: {
      pieces: [{ watts: 230, spm: 26, noiseW: 4 }],
      pauses: [],
      end: 'pm5',
    },
    speed: 1,
    leadInS: 5,
  },
  {
    id: 'p4',
    label: '1 × 2,000 m, tap END partway',
    plan: { type: 'int', ints: [interval(2000, 0, 200, 24)] },
    script: {
      pieces: [{ watts: 200, spm: 24, noiseW: 4 }],
      pauses: [],
      end: 'manual',
    },
    speed: 1,
    leadInS: 5,
  },
  {
    id: 'p5',
    label: 'Smoke run, 1 × 250 m at 4×',
    plan: { type: 'int', ints: [interval(250, 0, 210, 26)] },
    script: {
      pieces: [{ watts: 210, spm: 26, noiseW: 4 }],
      pauses: [],
      end: 'pm5',
    },
    speed: 4,
    leadInS: 5,
  },
]);
