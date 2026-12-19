// Story Session Episode 01: The Flywheel Complaint (Dry) (#987).
// Pure data manifest + workout builder + offline asset list.
// No audio, no DOM, no engine logic.

import { createWorkout } from '../live-erg/intervalModel.js';
import { planSignatureOf } from '../coached/coachedSessions.js';

export const EP01_ID = 'story_ep01_dry';
export const EP01_PACK_TAG = 'story-ep01-dry-v1';

export const EP01_REUSED_DRY_CLIPS = [
  'dry/start-1',
  'dry/rest-2',
  'dry/go-4',
  'dry/rest-4',
  'dry/last-1',
  'dry/lastmin-1',
  'dry/finish-3',
];

export const EP01_CAPTIONS = {
  'tone/start': 'Work begins',
  'tone/rest': 'Recovery begins',
  'tone/open': 'Rate check starts',
  'tone/seal': 'Rate check ends',
  'tone/finish': 'Main set complete',
  'tone/wink': 'The last word',
  'dry/start-1': 'Right. Here we go. Try not to enjoy it too much.',
  'dry/rest-2': 'Rest. Breathe. And stop looking at the clock.',
  'dry/go-4': 'Rest’s over. I did mention it would end.',
  'dry/rest-4': 'Rest. Breathe. The next one’s already looking for you.',
  'dry/last-1':
    'Last split. Your legs have filed a complaint. It’s been noted. And ignored.',
  'dry/lastmin-1': 'Last minute. Now we find out.',
  'dry/finish-3': 'Finished. Aye, that’ll do.',
  'take/witness':
    'The monitor has volunteered as an independent witness. It’s bolted to the complainant.',
  'take/test1':
    'Twenty seconds at eighteen to twenty. The clerk will be taking the minutes.',
  'take/firsthigh':
    'Over twenty. The clerk has applied for permission to use shorthand.',
  'take/secondback':
    'Back between eighteen and twenty. The clerk has returned to ordinary handwriting.',
  'lines/summons':
    'Your flywheel has lodged a formal complaint. It says your stroke rate changes the moment you look away.',
  'lines/plan':
    'Three twelve-minute rows. One minute off between them. Eighteen to twenty strokes a minute. Keep it conversational.',
  'lines/marks':
    'Halfway through each row, two bells mark a twenty-second rhythm check. Keep rowing through both.',
  'lines/ready': 'Warm-up done? Start on the rising tones.',
  'lines/settle':
    'First twelve. Give yourself ten strokes to settle. Press with the legs, let the arms hang long, then swing and draw.',
  'lines/tape':
    'The clerk has put a strip of tape on the floor, just behind the machine. Apparently we’ll need that later.',
  'lines/recovery':
    'Let the hands move away, then tip from the hips. Let the knees bend once the handle is clear. Take your time coming forward.',
  'lines/breath':
    'Four minutes in. Try saying, “I deny the allegation.” If you need a breath halfway through, ease the pressure a little.',
  'lines/listen':
    'Listen to the wheel for five strokes. Give each stroke the same rise in pitch, and the same long fade.',
  'lines/firstok':
    'Eighteen to twenty. How inconvenient. The clerk’s already typed up the charge.',
  'lines/firstlow':
    'Under eighteen. Bring the rhythm up a touch. The clerk’s doing the minutes in calligraphy.',
  'lines/sealed1':
    'First exhibit sealed. Settle back into that easy rhythm. The clerk will find an envelope.',
  'lines/hands':
    'Check your grip. Hook the fingers round the handle and let the thumbs rest underneath. The handle has no plans to escape.',
  'lines/tapeCheck':
    'The monitor has submitted a distance. The clerk’s checked the tape on the floor and submitted a rather different one.',
  'lines/twoLeft':
    'Two minutes to the first rest. Keep the rate at eighteen to twenty. Let the seat roll quietly towards the catch.',
  'lines/firstEnd':
    'Keep the same pressure to the falling tones. Then you’ve got a minute to recover.',
  'lines/recess': 'One minute in recess. The handle is free to go.',
  'lines/resume':
    'Second twelve coming up. Same easy effort. Same eighteen to twenty. Start on the rising tones.',
  'lines/seat':
    'The seat has been called as a witness. It’s gone back and forth on its statement.',
  'lines/drive':
    'Think about pushing the footplates away. Let the seat and the handle begin moving together. Give that ten strokes.',
  'lines/chain':
    'The chain’s agreed to give evidence. Unfortunately, it’s only heard one side of the conversation. The bit where you pull.',
  'lines/four':
    'Four minutes into the second row. Keep the drive smooth. Allow about twice as long to roll forward as you take to push back.',
  'lines/quiet':
    'For the next few strokes, listen for the seat changing direction. See how quietly you can turn it round.',
  'lines/test2':
    'Halfway through the whole hearing at the next bell. Twenty seconds. Hold eighteen to twenty.',
  'lines/secondhigh':
    'Over twenty. Take a little longer on the way forward. We’re taking the minutes in seconds.',
  'lines/secondlow':
    'Below eighteen. A touch quicker on the return. Keep the pressure easy.',
  'lines/secondok': 'Eighteen to twenty. The clerk has underlined that twice.',
  'lines/sealed2':
    'Second exhibit sealed. The flywheel is making a low whirring noise. We’ll record that as an objection.',
  'lines/posture':
    'Sit tall. Let the shoulders drop. At the finish, draw the handle towards the lower ribs, then let it go away again.',
  'lines/tapeMeasure':
    'The clerk has now measured the gap between the machine and the tape. Zero metres. The monitor would like a word.',
  'lines/easy':
    'Two minutes to the break. If the effort’s starting to creep up, take a little pressure off each drive. Keep the rhythm.',
  'lines/secondEnd':
    'Finish this stretch at the same effort. There’s one more twelve after the break.',
  'lines/longer':
    'Your application for a longer rest will take two minutes to process.',
  'lines/lastCall':
    'Last twelve. Eighteen to twenty, still conversational. Wait for the tones.',
  'lines/counter':
    'The legs are appealing. The arms have offered to take over. Decline politely.',
  'lines/soft':
    'For six strokes, keep the elbows straight through the first part of the drive. Let the legs do the opening work.',
  'lines/form':
    'The clerk has produced a form. One box for distance rowed. Another for distance travelled. Finally, some progress.',
  'lines/pace':
    'Four minutes into the last row. Try the sentence again. “I deny the allegation.” Leave enough breath for the full stop.',
  'lines/catch':
    'As you come forward, let the shins approach vertical. Stop where you’re comfortable. Leave room to push.',
  'lines/test3':
    'Last sample. Twenty seconds, eighteen to twenty. The clerk has turned to a fresh page.',
  'lines/thirdhigh':
    'Above twenty. Let the slide take a little longer. The clerk’s pencil has just caught fire.',
  'lines/thirdok': 'Between eighteen and twenty. Entered into evidence.',
  'lines/thirdlow':
    'Below eighteen. Pick the rhythm up gently. Keep the effort easy.',
  'lines/sealed3':
    'That’s the last exhibit. The clerk has left a little boat in the margin.',
  'lines/sound':
    'Remember the sound of those first few strokes. Find that same rise and fall. Let the wheel do the counting.',
  'lines/signature':
    'The flywheel’s been asked to sign its statement. It’s drawn a circle. The clerk has turned the page over and tried again.',
  'lines/sprint':
    'Two minutes left. Hold your easy pressure. A sprint now would mean reopening the entire case.',
  'lines/dismissed':
    'Three readings in range. Complaint dismissed. The flywheel has been ordered to go round and think about what it’s done.',
  'lines/withdrawn':
    'You brought the rate back into range. The flywheel has withdrawn its complaint. Quietly, for a flywheel.',
  'lines/mistrial':
    'The last reading was outside the range. So was the clerk’s handwriting. The court will accept a steady finish.',
  'lines/unsigned':
    'The complaint has been dismissed. The flywheel was given three chances to sign its name. It put a ring round the question.',
  'lines/hold': 'Stay easy, all the way to the three notes. Then ease off.',
  'lines/receipt':
    'Distance travelled, zero. Distance rowed? Take a look. The clerk’s keeping the tape for next time.',
};

const storyClip = (id) => ({ pack: 'story', stem: id });
const dryClip = (id) => ({ pack: 'cues', stem: id });
const clipRef = (id) => (id.startsWith('dry/') ? dryClip(id) : storyClip(id));
const opt = (id) => ({ clips: [clipRef(id)], caption: EP01_CAPTIONS[id] });

const workBeat = (id, interval, atS, clipId, extra = {}) => ({
  id,
  kind: 'story',
  anchor: { interval, phase: 'work', atS },
  clips: [clipRef(clipId)],
  caption: EP01_CAPTIONS[clipId],
  ...extra,
});

const restBeat = (id, interval, atS, clipId, extra = {}) => ({
  id,
  kind: 'story',
  anchor: { interval, phase: 'rest', atS },
  clips: [clipRef(clipId)],
  caption: EP01_CAPTIONS[clipId],
  durationS: 6,
  minRemainingS: 4,
  ...extra,
});

export const EP01_CHECKS = [
  {
    id: 'c1',
    interval: 1,
    introAtS: 353,
    atS: 360,
    windowS: 20,
    slots: 20,
    replyBeatId: 'ep01_reply1',
  },
  {
    id: 'c2',
    interval: 2,
    introAtS: 348,
    atS: 360,
    windowS: 20,
    slots: 20,
    replyBeatId: 'ep01_reply2',
  },
  {
    id: 'c3',
    interval: 3,
    introAtS: 349,
    atS: 360,
    windowS: 20,
    slots: 20,
    replyBeatId: 'ep01_reply3',
  },
];

export const EP01_TAIL_CLIPS = [
  { pack: 'story', stem: 'tone/finish', caption: EP01_CAPTIONS['tone/finish'] },
  {
    pack: 'cues',
    stem: 'dry/finish-3',
    caption: EP01_CAPTIONS['dry/finish-3'],
  },
  {
    pack: 'story',
    stem: 'lines/receipt',
    caption: EP01_CAPTIONS['lines/receipt'],
  },
  { pack: 'story', stem: 'tone/wink', caption: EP01_CAPTIONS['tone/wink'] },
];

export const EP01_MANIFEST = {
  id: EP01_ID,
  kind: 'story',
  voiceOverride: 'dry',
  intervalCount: 3,
  checks: EP01_CHECKS,
  tail: {
    id: 'ep01_closing',
    clips: EP01_TAIL_CLIPS.map(({ pack, stem }) => ({ pack, stem })),
    captions: EP01_TAIL_CLIPS.map(({ caption }) => caption),
  },
  beats: [
    // Opening briefing (wall time from PM5 connected + planner Start pressed).
    {
      id: 'ep01_b1_summons',
      kind: 'story',
      anchor: { wall: { from: 'readyConnected', atS: 0.6 } },
      skipOnStroke: true,
      clips: [storyClip('lines/summons')],
      caption: EP01_CAPTIONS['lines/summons'],
    },
    {
      id: 'ep01_b2_witness',
      kind: 'story',
      anchor: { wall: { from: 'readyConnected', atS: 9.4 } },
      skipOnStroke: true,
      clips: [storyClip('take/witness')],
      caption: EP01_CAPTIONS['take/witness'],
    },
    {
      id: 'ep01_b3_plan',
      kind: 'story',
      anchor: { wall: { from: 'readyConnected', atS: 15.8 } },
      skipOnStroke: true,
      clips: [storyClip('lines/plan')],
      caption: EP01_CAPTIONS['lines/plan'],
    },
    {
      id: 'ep01_b4_marks',
      kind: 'story',
      anchor: { wall: { from: 'readyConnected', atS: 26 } },
      skipOnStroke: true,
      clips: [storyClip('lines/marks')],
      caption: EP01_CAPTIONS['lines/marks'],
    },
    {
      id: 'ep01_b5_ready',
      kind: 'story',
      anchor: { wall: { from: 'readyConnected', atS: 34.5 } },
      skipOnStroke: true,
      clips: [storyClip('lines/ready')],
      caption: EP01_CAPTIONS['lines/ready'],
    },
    // Opening rising tones: play independently at 0:40 of briefing wall time
    // even if no stroke has happened, or immediately on early first stroke.
    {
      id: 'ep01_open_tone',
      kind: 'tone',
      anchor: {
        wall: { from: 'readyConnected', atS: 40 },
        onFirstStroke: true,
      },
      protect: true,
      clips: [storyClip('tone/start')],
      caption: EP01_CAPTIONS['tone/start'],
    },

    // Chapter 1: The complaint (12:00)
    workBeat('ep01_c1_start', 1, 0, 'dry/start-1', {
      protect: true,
      minRemainingS: 0,
    }),
    workBeat('ep01_c1_settle', 1, 13, 'lines/settle'),
    workBeat('ep01_c1_tape', 1, 86, 'lines/tape'),
    workBeat('ep01_c1_recovery', 1, 162, 'lines/recovery'),
    workBeat('ep01_c1_breath', 1, 240, 'lines/breath'),
    workBeat('ep01_c1_listen', 1, 310, 'lines/listen'),
    workBeat('ep01_c1_test1', 1, 353, 'take/test1', { reserve: true }),
    workBeat('ep01_c1_open', 1, 360, 'tone/open', {
      kind: 'tone',
      reserve: true,
      protect: true,
    }),
    workBeat('ep01_c1_seal', 1, 380, 'tone/seal', {
      kind: 'tone',
      reserve: true,
      protect: true,
    }),
    {
      id: 'ep01_reply1',
      kind: 'story',
      anchor: { interval: 1, phase: 'work', atS: 380.8 },
      reserve: true,
      choice: {
        on: 'reply1',
        fallback: 'neutral',
        options: {
          high: opt('take/firsthigh'),
          ok: opt('lines/firstok'),
          low: opt('lines/firstlow'),
          neutral: opt('lines/sealed1'),
        },
      },
    },
    workBeat('ep01_c1_hands', 1, 439, 'lines/hands'),
    workBeat('ep01_c1_tapeCheck', 1, 527, 'lines/tapeCheck'),
    workBeat('ep01_c1_twoLeft', 1, 600, 'lines/twoLeft'),
    workBeat('ep01_c1_firstEnd', 1, 693, 'lines/firstEnd'),

    // Rest 1: First recess (1:00)
    {
      id: 'ep01_r1_start',
      kind: 'story',
      anchor: { interval: 1, phase: 'rest', atS: 0 },
      protect: true,
      durationS: 3,
      minRemainingS: 0,
      clips: [storyClip('tone/rest'), dryClip('dry/rest-2')],
      caption: EP01_CAPTIONS['dry/rest-2'],
    },
    restBeat('ep01_r1_recess', 1, 11, 'lines/recess'),
    restBeat('ep01_r1_resume', 1, 42, 'lines/resume'),

    // Chapter 2: The witnesses (12:00)
    {
      id: 'ep01_c2_start',
      kind: 'story',
      anchor: { interval: 2, phase: 'work', atS: 0 },
      protect: true,
      minRemainingS: 0,
      clips: [storyClip('tone/start'), dryClip('dry/go-4')],
      caption: EP01_CAPTIONS['dry/go-4'],
    },
    workBeat('ep01_c2_seat', 2, 12, 'lines/seat'),
    workBeat('ep01_c2_drive', 2, 90, 'lines/drive'),
    workBeat('ep01_c2_chain', 2, 170, 'lines/chain'),
    workBeat('ep01_c2_four', 2, 240, 'lines/four'),
    workBeat('ep01_c2_quiet', 2, 305, 'lines/quiet'),
    workBeat('ep01_c2_test2', 2, 348, 'lines/test2', { reserve: true }),
    workBeat('ep01_c2_open', 2, 360, 'tone/open', {
      kind: 'tone',
      reserve: true,
      protect: true,
    }),
    workBeat('ep01_c2_seal', 2, 380, 'tone/seal', {
      kind: 'tone',
      reserve: true,
      protect: true,
    }),
    {
      id: 'ep01_reply2',
      kind: 'story',
      anchor: { interval: 2, phase: 'work', atS: 380.8 },
      reserve: true,
      choice: {
        on: 'reply2',
        fallback: 'neutral',
        options: {
          high: opt('lines/secondhigh'),
          ok: opt('lines/secondok'),
          low: opt('lines/secondlow'),
          back: opt('take/secondback'),
          neutral: opt('lines/sealed2'),
        },
      },
    },
    workBeat('ep01_c2_posture', 2, 448, 'lines/posture'),
    workBeat('ep01_c2_tapeMeasure', 2, 534, 'lines/tapeMeasure'),
    workBeat('ep01_c2_easy', 2, 600, 'lines/easy'),
    workBeat('ep01_c2_secondEnd', 2, 693, 'lines/secondEnd'),

    // Rest 2: Second recess (1:00)
    {
      id: 'ep01_r2_start',
      kind: 'story',
      anchor: { interval: 2, phase: 'rest', atS: 0 },
      protect: true,
      durationS: 3,
      minRemainingS: 0,
      clips: [storyClip('tone/rest'), dryClip('dry/rest-4')],
      caption: EP01_CAPTIONS['dry/rest-4'],
    },
    restBeat('ep01_r2_longer', 2, 13, 'lines/longer'),
    restBeat('ep01_r2_lastCall', 2, 44, 'lines/lastCall'),

    // Chapter 3: The counterclaim (12:00)
    {
      id: 'ep01_c3_start',
      kind: 'story',
      anchor: { interval: 3, phase: 'work', atS: 0 },
      protect: true,
      minRemainingS: 0,
      clips: [storyClip('tone/start'), dryClip('dry/last-1')],
      caption: EP01_CAPTIONS['dry/last-1'],
    },
    workBeat('ep01_c3_counter', 3, 13, 'lines/counter'),
    workBeat('ep01_c3_soft', 3, 80, 'lines/soft'),
    workBeat('ep01_c3_form', 3, 165, 'lines/form'),
    workBeat('ep01_c3_pace', 3, 240, 'lines/pace'),
    workBeat('ep01_c3_catch', 3, 306, 'lines/catch'),
    workBeat('ep01_c3_test3', 3, 349, 'lines/test3', { reserve: true }),
    workBeat('ep01_c3_open', 3, 360, 'tone/open', {
      kind: 'tone',
      reserve: true,
      protect: true,
    }),
    workBeat('ep01_c3_seal', 3, 380, 'tone/seal', {
      kind: 'tone',
      reserve: true,
      protect: true,
    }),
    {
      id: 'ep01_reply3',
      kind: 'story',
      anchor: { interval: 3, phase: 'work', atS: 380.8 },
      reserve: true,
      choice: {
        on: 'reply3',
        fallback: 'neutral',
        options: {
          high: opt('lines/thirdhigh'),
          ok: opt('lines/thirdok'),
          low: opt('lines/thirdlow'),
          neutral: opt('lines/sealed3'),
        },
      },
    },
    workBeat('ep01_c3_sound', 3, 447, 'lines/sound'),
    workBeat('ep01_c3_signature', 3, 510, 'lines/signature'),
    workBeat('ep01_c3_sprint', 3, 600, 'lines/sprint'),
    {
      id: 'ep01_c3_lastmin',
      kind: 'story',
      anchor: { interval: 3, phase: 'work', beforeEndS: 60 },
      clips: [dryClip('dry/lastmin-1')],
      caption: EP01_CAPTIONS['dry/lastmin-1'],
      minRemainingS: 0,
    },
    {
      id: 'ep01_verdict',
      kind: 'story',
      anchor: { interval: 3, phase: 'work', beforeEndS: 44 },
      minRemainingS: 0,
      choice: {
        on: 'verdict',
        fallback: 'neutral',
        options: {
          clean: opt('lines/dismissed'),
          back: opt('lines/withdrawn'),
          mixed: opt('lines/mistrial'),
          neutral: opt('lines/unsigned'),
        },
      },
    },
    {
      id: 'ep01_c3_hold',
      kind: 'story',
      anchor: { interval: 3, phase: 'work', beforeEndS: 18 },
      clips: [storyClip('lines/hold')],
      caption: EP01_CAPTIONS['lines/hold'],
      minRemainingS: 0,
    },
  ],
};

// Condensed interactive audition (uses the same engine & branch rules,
// speech at normal speed, 3 checks shortened to 8 s each).
export const EP01_AUDITION_CHECKS = [
  {
    id: 'c1',
    interval: 1,
    introAtS: 19,
    atS: 25,
    windowS: 8,
    slots: 20,
    replyBeatId: 'aud_reply1',
  },
  {
    id: 'c2',
    interval: 2,
    introAtS: 4,
    atS: 10,
    windowS: 8,
    slots: 20,
    replyBeatId: 'aud_reply2',
  },
  {
    id: 'c3',
    interval: 3,
    introAtS: 4,
    atS: 10,
    windowS: 8,
    slots: 20,
    replyBeatId: 'aud_reply3',
  },
];

export const EP01_AUDITION_MANIFEST = {
  id: 'story_ep01_audition',
  kind: 'story',
  voiceOverride: 'dry',
  intervalCount: 3,
  checks: EP01_AUDITION_CHECKS,
  tail: EP01_MANIFEST.tail,
  beats: [
    workBeat('aud_summons', 1, 0, 'lines/summons', { minRemainingS: 0 }),
    workBeat('aud_witness', 1, 7, 'take/witness', { minRemainingS: 0 }),
    workBeat('aud_start', 1, 13, 'dry/start-1', { minRemainingS: 0 }),
    workBeat('aud_test1', 1, 19, 'take/test1', {
      reserve: true,
      minRemainingS: 0,
    }),
    workBeat('aud_open1', 1, 25, 'tone/open', {
      kind: 'tone',
      reserve: true,
      minRemainingS: 0,
    }),
    workBeat('aud_seal1', 1, 33, 'tone/seal', {
      kind: 'tone',
      reserve: true,
      minRemainingS: 0,
    }),
    {
      id: 'aud_reply1',
      kind: 'story',
      anchor: { interval: 1, phase: 'work', atS: 33.8 },
      reserve: true,
      minRemainingS: 0,
      choice: EP01_MANIFEST.beats.find((b) => b.id === 'ep01_reply1').choice,
    },
    workBeat('aud_seat', 2, 0, 'lines/seat', { minRemainingS: 0 }),
    workBeat('aud_test2', 2, 4, 'lines/test2', {
      reserve: true,
      minRemainingS: 0,
    }),
    workBeat('aud_open2', 2, 10, 'tone/open', {
      kind: 'tone',
      reserve: true,
      minRemainingS: 0,
    }),
    workBeat('aud_seal2', 2, 18, 'tone/seal', {
      kind: 'tone',
      reserve: true,
      minRemainingS: 0,
    }),
    {
      id: 'aud_reply2',
      kind: 'story',
      anchor: { interval: 2, phase: 'work', atS: 18.8 },
      reserve: true,
      minRemainingS: 0,
      choice: EP01_MANIFEST.beats.find((b) => b.id === 'ep01_reply2').choice,
    },
    workBeat('aud_last', 3, 0, 'dry/last-1', { minRemainingS: 0 }),
    workBeat('aud_test3', 3, 4, 'lines/test3', {
      reserve: true,
      minRemainingS: 0,
    }),
    workBeat('aud_open3', 3, 10, 'tone/open', {
      kind: 'tone',
      reserve: true,
      minRemainingS: 0,
    }),
    workBeat('aud_seal3', 3, 18, 'tone/seal', {
      kind: 'tone',
      reserve: true,
      minRemainingS: 0,
    }),
    {
      id: 'aud_reply3',
      kind: 'story',
      anchor: { interval: 3, phase: 'work', atS: 18.8 },
      reserve: true,
      minRemainingS: 0,
      choice: EP01_MANIFEST.beats.find((b) => b.id === 'ep01_reply3').choice,
    },
    {
      id: 'aud_verdict',
      kind: 'story',
      anchor: { interval: 3, phase: 'work', atS: 25 },
      minRemainingS: 0,
      choice: EP01_MANIFEST.beats.find((b) => b.id === 'ep01_verdict').choice,
    },
  ],
};

export function buildEp01Workout(cp) {
  return createWorkout(
    {
      type: 'int',
      reps: 3,
      unit: 's',
      work: 720,
      rest: 60,
      zone: 'UT2',
      rate: 19,
    },
    cp
  );
}

export function ep01PlanSignature(cp) {
  return planSignatureOf(buildEp01Workout(cp));
}

// All URLs required for complete fresh-install offline playback:
// - story.index.json + all 63 story clips (lines/, take/, tone/)
// - cues.index.json + all 7 reused dry/ clips from voice-cues-v1
export function ep01OfflineUrls(
  storyBase = '/audio/story',
  cuesBase = '/audio/cues'
) {
  const storyStems = Object.keys(EP01_CAPTIONS).filter(
    (k) => !k.startsWith('dry/')
  );
  return {
    story: [
      `${storyBase}/story.index.json`,
      ...storyStems.map((s) => `${storyBase}/${s}.mp3`),
    ],
    cues: [
      `${cuesBase}/cues.index.json`,
      ...EP01_REUSED_DRY_CLIPS.map((s) => `${cuesBase}/${s}.mp3`),
    ],
  };
}
