import React from 'react';
import { useLingui } from '@lingui/react';
import { msg } from '@lingui/core/macro';
import { EP01_MANIFEST } from '../stories/ep01Dry.js';
import { formatDuration } from '../live-erg/intervalModel.js';

const CUE_SHEET_TITLE = msg({
  message: 'Cue sheet',
  comment: 'Modal heading for episode script',
});
const HOW_IT_WORKS_TITLE = msg({
  message: 'How it works',
  comment: 'Modal heading for Story Player guide',
});
const CLOSE_LBL = msg({ message: 'Close', comment: 'Close dialog button' });
const PLAY_LINE_LBL = msg({
  message: 'Play',
  comment: 'Audition a single story line',
});
const BRIEFING_TAG = msg({
  message: 'Briefing',
  comment: 'Cue sheet phase label',
});
const REST_TAG = msg({ message: 'Rest', comment: 'Cue sheet phase label' });
const CHECK_TAG = msg({
  message: 'Rate check',
  comment: 'Cue sheet label for branching check reply',
});
const GUIDE_BRIEFING = msg({
  message:
    'A 40-second dry-wit briefing plays once the PM5 connects and you press Start workout (or begin pulling).',
  comment: 'How it works bullet 1',
});
const GUIDE_CHECKS = msg({
  message:
    'At 6:00 of each 12-minute interval, 20 distinct PM5 stroke-rate readings are sampled against 18–20 spm to branch the story.',
  comment: 'How it works bullet 2',
});
const GUIDE_RAMPS = msg({
  message:
    'Optional 5 or 10 min warm-up and cool-down segments use gentle progressive watt ramps with zero miss callouts, leaving Story intervals 1–3 untouched.',
  comment: 'How it works bullet 3',
});
const GUIDE_EFFORT = msg({
  message:
    'Adjust Effort (% CP) before or during the row without resetting the PM5, beats, or rate checks.',
  comment: 'How it works bullet 4',
});

function cueTimeLabel(beat, i18n) {
  const a = beat.anchor;
  if (a?.wall?.atS != null)
    return `${i18n._(BRIEFING_TAG)} ${formatDuration(a.wall.atS)}`;
  if (a?.phase === 'rest')
    return `${i18n._(REST_TAG)} ${a.interval} · ${formatDuration(a.atS ?? 0)}`;
  if (a?.phase === 'work')
    return `Int ${a.interval} · ${formatDuration(a.atS ?? 0)}`;
  return '';
}

function cuePreviewText(beat, i18n) {
  if (beat.caption) return beat.caption;
  if (beat.choice?.options?.ok?.caption) {
    return `${i18n._(CHECK_TAG)}: ${beat.choice.options.ok.caption}`;
  }
  return beat.id;
}

export default function StoryModals({
  openModal,
  onClose,
  canAuditionLine = false,
  onAuditionBeat,
  cpAvailable = false,
}) {
  const { i18n } = useLingui();
  if (!openModal) return null;

  const isSheet = openModal === 'sheet';

  return (
    <div
      className="sp-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="sp-modal-title"
      data-testid={isSheet ? 'story-modal-sheet' : 'story-modal-guide'}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="sp-modal">
        <div className="sp-modal-bar">
          <h2 id="sp-modal-title" style={{ margin: 0, fontSize: 18 }}>
            {i18n._(isSheet ? CUE_SHEET_TITLE : HOW_IT_WORKS_TITLE)}
          </h2>
          <button
            type="button"
            className="sp-btn sp-btn-ghost"
            onClick={onClose}
            aria-label={i18n._(CLOSE_LBL)}
          >
            {i18n._(CLOSE_LBL)}
          </button>
        </div>

        {isSheet ? (
          <div>
            {EP01_MANIFEST.beats.map((beat) => (
              <div key={beat.id} className="sp-sheet-line">
                <div>
                  <div className="sp-mono" style={{ color: 'var(--sp-tone)' }}>
                    {cueTimeLabel(beat, i18n)}
                  </div>
                  <div style={{ marginTop: 4, fontSize: 14, lineHeight: 1.4 }}>
                    {cuePreviewText(beat, i18n)}
                  </div>
                </div>
                {canAuditionLine &&
                  (beat.clips?.length ||
                    beat.choice?.options?.ok?.clips?.length) && (
                    <button
                      type="button"
                      className="sp-btn"
                      onClick={() => onAuditionBeat?.(beat)}
                    >
                      {i18n._(PLAY_LINE_LBL)}
                    </button>
                  )}
              </div>
            ))}
          </div>
        ) : (
          <ul
            style={{
              margin: 0,
              paddingLeft: 18,
              display: 'grid',
              gap: 10,
              lineHeight: 1.5,
            }}
          >
            <li>{i18n._(GUIDE_BRIEFING)}</li>
            <li>{i18n._(GUIDE_CHECKS)}</li>
            <li>{i18n._(GUIDE_RAMPS)}</li>
            {cpAvailable && <li>{i18n._(GUIDE_EFFORT)}</li>}
          </ul>
        )}
      </div>
    </div>
  );
}
