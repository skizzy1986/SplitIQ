import React from 'react';

const SPOKES = Array.from({ length: 12 }, (_, i) => i * 30);

// Circular SVG flywheel rotor dial + central chapter clock (#1000 AC 2, AC 3).
// Spins proportionally to live stroke rate; freezes when paused/idle or under
// prefers-reduced-motion: reduce.
export default function FlywheelDial({
  phaseLabel,
  clock,
  footLabel,
  underLabel,
  strokeRate = 0,
  spinning = false,
  isRest = false,
}) {
  // Higher stroke rate -> faster spin (3.2 s at 30 spm, ~5 s at 19 spm, 14 s idle).
  const spm = Number.isFinite(strokeRate) && strokeRate > 0 ? strokeRate : 0;
  const spinDuration = spm > 0 ? Math.max(2.6, Math.min(12, 95 / spm)) : 14;
  const ringStroke = isRest ? 'rgb(243, 190, 101)' : 'rgb(107, 222, 244)';

  return (
    <aside className="sp-aside">
      <div className="sp-dial" data-testid="story-flywheel-dial">
        <svg
          viewBox="0 0 412 412"
          className="sp-rotor"
          aria-hidden="true"
          focusable="false"
        >
          <defs>
            <radialGradient id="sp-rim">
              <stop offset="55%" stopColor="rgb(22, 29, 40)" />
              <stop offset="76%" stopColor="rgb(12, 17, 24)" />
              <stop offset="94%" stopColor="rgb(20, 32, 43)" />
              <stop offset="100%" stopColor="rgb(8, 11, 16)" />
            </radialGradient>
            <radialGradient id="sp-hub" cx="50%" cy="22%" r="84%">
              <stop offset="0%" stopColor="rgb(22, 31, 40)" />
              <stop offset="100%" stopColor="rgb(10, 14, 19)" />
            </radialGradient>
          </defs>
          <circle
            cx="206"
            cy="206"
            r="198"
            fill="url(#sp-rim)"
            stroke="rgb(43, 46, 55)"
            strokeWidth="2"
          />
          <g
            className="sp-rotor-spin"
            data-paused={spinning ? 'false' : 'true'}
            style={{ '--sp-spin-dur': `${spinDuration.toFixed(2)}s` }}
          >
            {SPOKES.map((deg) => (
              <line
                key={deg}
                x1="206"
                y1="26"
                x2="206"
                y2="68"
                stroke="rgba(183, 187, 199, 0.24)"
                strokeWidth="3"
                strokeLinecap="round"
                transform={`rotate(${deg} 206 206)`}
              />
            ))}
            <circle
              cx="206"
              cy="206"
              r="182"
              fill="none"
              stroke={ringStroke}
              strokeOpacity="0.45"
              strokeWidth="2"
              strokeDasharray="18 14"
            />
          </g>
          <circle
            cx="206"
            cy="206"
            r="138"
            fill="url(#sp-hub)"
            stroke="rgb(43, 46, 55)"
            strokeWidth="1.5"
          />
        </svg>
        <div className="sp-dial-face">
          <span className="sp-mono" data-testid="story-dial-label">
            {phaseLabel}
          </span>
          <strong className="sp-clock" data-testid="story-dial-clock">
            {clock}
          </strong>
          <span className="sp-mono sp-dial-foot" data-testid="story-dial-foot">
            {footLabel}
          </span>
        </div>
      </div>
      {underLabel && (
        <div className="sp-mono sp-under-dial" data-testid="story-under-dial">
          {underLabel}
        </div>
      )}
    </aside>
  );
}
