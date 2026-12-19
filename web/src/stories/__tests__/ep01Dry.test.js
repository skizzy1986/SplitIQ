import { describe, expect, it } from 'vitest';
import {
  EP01_CAPTIONS,
  EP01_CHECKS,
  EP01_MANIFEST,
  EP01_REUSED_DRY_CLIPS,
  EP01_TAIL_CLIPS,
  buildEp01Workout,
  ep01OfflineUrls,
} from '../ep01Dry.js';

describe('EP01_MANIFEST (The Flywheel Complaint, Dry)', () => {
  it('defines a 3 x 12:00 / 1:00 rest Dry story session with 3 checks at 6:00 and verdict at beforeEndS 44', () => {
    expect(EP01_MANIFEST.kind).toBe('story');
    expect(EP01_MANIFEST.voiceOverride).toBe('dry');
    expect(EP01_MANIFEST.intervalCount).toBe(3);

    const w = buildEp01Workout(200);
    expect(w.type).toBe('int');
    expect(w.ints).toHaveLength(3);
    w.ints.forEach((iv, i) => {
      expect(iv.work).toBe(720);
      expect(iv.unit).toBe('s');
      expect(iv.rest).toBe(i < 2 ? 60 : 0);
    });

    expect(
      EP01_CHECKS.map((c) => [c.interval, c.atS, c.windowS, c.slots])
    ).toEqual([
      [1, 360, 20, 20],
      [2, 360, 20, 20],
      [3, 360, 20, 20],
    ]);

    const verdict = EP01_MANIFEST.beats.find((b) => b.id === 'ep01_verdict');
    expect(verdict.anchor).toEqual({
      interval: 3,
      phase: 'work',
      beforeEndS: 44,
    });
    expect(EP01_TAIL_CLIPS.map((c) => c.stem)).toEqual([
      'tone/finish',
      'dry/finish-3',
      'lines/receipt',
      'tone/wink',
    ]);
  });

  it('references the 7 reused dry/ clips from cues pack without duplicating them in story pack', () => {
    expect(EP01_REUSED_DRY_CLIPS).toHaveLength(7);
    const urls = ep01OfflineUrls();
    expect(urls.story).toHaveLength(64); // story.index.json + 63 story clips
    expect(urls.story.some((u) => u.includes('/dry/'))).toBe(false);
    expect(urls.cues).toHaveLength(8); // cues.index.json + 7 reused dry/ clips
    for (const stem of EP01_REUSED_DRY_CLIPS) {
      expect(urls.cues).toContain(`/audio/cues/${stem}.mp3`);
      expect(EP01_CAPTIONS[stem]).toBeTruthy();
    }
  });
});
