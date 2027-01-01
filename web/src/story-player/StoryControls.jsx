import React from 'react';
import { useLingui } from '@lingui/react';
import { msg } from '@lingui/core/macro';
import {
  COOLDOWN_DURATIONS_S,
  EFFORT_CP_MAX,
  EFFORT_CP_MIN,
  WARMUP_DURATIONS_S,
} from '../live-erg/intervalModel.js';

const WARMUP_LBL = msg({
  message: 'Warm-up',
  comment: 'Story Player pre-row toggle label',
});
const COOLDOWN_LBL = msg({
  message: 'Cool-down',
  comment: 'Story Player pre-row toggle label',
});
const OFF_LBL = msg({
  message: 'Off',
  comment: 'Toggle option for warm-up or cool-down',
});
const EFFORT_LBL = msg({
  message: 'Effort (% CP)',
  comment: 'Slider label for percentage of critical power',
});

const clampPct = (v) =>
  Math.max(EFFORT_CP_MIN, Math.min(EFFORT_CP_MAX, Math.round(v)));

export default function StoryControls({
  warmupS = 0,
  cooldownS = 0,
  onWarmupChange,
  onCooldownChange,
  effortPct,
  onEffortChange,
  targetWatts,
  cpAvailable = false,
  compact = false,
}) {
  const { i18n } = useLingui();

  return (
    <div
      className={compact ? 'sp-card' : 'sp-card sp-controls-grid'}
      data-testid={compact ? 'story-live-effort' : 'story-pre-controls'}
    >
      {!compact && (
        <>
          <div className="sp-control-row">
            <span className="sp-mono">{i18n._(WARMUP_LBL)}</span>
            <div
              className="sp-seg-group"
              role="group"
              aria-label={i18n._(WARMUP_LBL)}
            >
              {WARMUP_DURATIONS_S.map((sec) => (
                <button
                  key={sec}
                  type="button"
                  className="sp-seg-btn"
                  aria-pressed={warmupS === sec}
                  data-testid={`story-warmup-${sec}`}
                  onClick={() => onWarmupChange?.(sec)}
                >
                  {sec === 0 ? i18n._(OFF_LBL) : `${sec / 60} min`}
                </button>
              ))}
            </div>
          </div>

          <div className="sp-control-row">
            <span className="sp-mono">{i18n._(COOLDOWN_LBL)}</span>
            <div
              className="sp-seg-group"
              role="group"
              aria-label={i18n._(COOLDOWN_LBL)}
            >
              {COOLDOWN_DURATIONS_S.map((sec) => (
                <button
                  key={sec}
                  type="button"
                  className="sp-seg-btn"
                  aria-pressed={cooldownS === sec}
                  data-testid={`story-cooldown-${sec}`}
                  onClick={() => onCooldownChange?.(sec)}
                >
                  {sec === 0 ? i18n._(OFF_LBL) : `${sec / 60} min`}
                </button>
              ))}
            </div>
          </div>
        </>
      )}

      {cpAvailable && (
        <div>
          <div className="sp-control-row" style={{ marginBottom: 6 }}>
            <label
              className="sp-mono"
              htmlFor={compact ? 'sp-effort-live' : 'sp-effort-pre'}
            >
              {i18n._(EFFORT_LBL)}
            </label>
            <span className="sp-mono" data-testid="story-effort-readout">
              {effortPct}% CP · {targetWatts} W
            </span>
          </div>
          <div className="sp-effort-row">
            <button
              type="button"
              className="sp-nudge"
              data-testid="story-effort-minus"
              onClick={() => onEffortChange(clampPct(effortPct - 5))}
            >
              −5%
            </button>
            <input
              id={compact ? 'sp-effort-live' : 'sp-effort-pre'}
              type="range"
              className="sp-slider"
              data-testid="story-effort-slider"
              min={EFFORT_CP_MIN}
              max={EFFORT_CP_MAX}
              step={1}
              value={effortPct}
              aria-label={i18n._(EFFORT_LBL)}
              onChange={(e) => onEffortChange(clampPct(Number(e.target.value)))}
            />
            <button
              type="button"
              className="sp-nudge"
              data-testid="story-effort-plus"
              onClick={() => onEffortChange(clampPct(effortPct + 5))}
            >
              +5%
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
