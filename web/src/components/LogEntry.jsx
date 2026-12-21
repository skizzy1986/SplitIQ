import { lazy, Suspense, useState } from 'react';
import { Trans, useLingui } from '@lingui/react/macro';
import { C, ICON } from '../constants/ui.js';
import { THEME } from '../constants/theme.js';
import { RADIUS, TYPE } from '../constants/tokens.js';
import { alpha } from '../utils/themeCss.js';
import { displayLogDate } from '../utils/displayLocale.js';
import { canOpenSessionPage, sessionHref } from '../utils/sessionPage.js';
import {
  isCancelledStatus,
  isCompletedStatus,
} from '../utils/sessionStatus.js';
import { PLANNED_STATUS } from '../constants/sessionStatus.js';
import { rpeCopyFor } from '../constants/rpeCopy.js';
import SampleDataBadge from './SampleDataBadge.jsx';

// canRate (#819 S6): the caller has rate_my_session() to hand (027 is applied),
// so a completed session with no rating offers "Add RPE". Off by default; only
// the Log passes it.
// Loaded on the first "Add RPE" tap: LogEntry renders on several screens and
// only the Log can rate, so the prompt and its writer stay out of their chunks.
const SessionRpePrompt = lazy(() => import('./SessionRpePrompt.jsx'));

export default function LogEntry({
  entry,
  done = false,
  canRate = false,
  // concept2 (#1002): null, or the Concept2 Logbook push control the Log
  // builds for this entry, shown in the expanded body of an erg entry. A slot
  // rather than an import: the control pulls in its lazy catalog (a .po
  // file), which the design-sync barrel that re-exports LogEntry cannot bundle.
  concept2 = null,
}) {
  const { t, i18n } = useLingui();
  const [open, setOpen] = useState(false);
  const [focused, setFocused] = useState(false);
  const [rating, setRating] = useState(false);
  const [rated, setRated] = useState(null); // the saved result, for its message
  const color = C[entry.type] || THEME.neutralAccent;
  const isErg = !!entry._isErg;
  const duration = entry.duration;
  const planned = entry.status === PLANNED_STATUS;
  const cancelled = isCancelledStatus(entry.status);
  const canOpen = canOpenSessionPage(entry);
  const sessionId = entry._id ?? entry.id;
  // 0 reads as rest, not a rating, so it can be rated too (sessionLoad scores
  // srpe > 0 only).
  const rateable =
    canRate &&
    isCompletedStatus(entry.status) &&
    !(entry.srpe >= 1) &&
    Number.isSafeInteger(sessionId);
  const rpeCopy = rpeCopyFor(i18n.locale);
  const label = entry.label ?? '';
  // Flat erg metrics replaced the removed `splits` field. Planned erg rows
  // carry null metrics — we show the prescription (label + coach_note) instead.
  const hasErgMetrics =
    entry.distance_m != null || entry.avg_watts != null || entry.avg_hr != null;
  const fmtDist = (m) =>
    m == null
      ? ''
      : m >= 1000
        ? `${(m / 1000).toFixed(m % 1000 === 0 ? 0 : 1)}km`
        : `${m}m`;
  return (
    <div
      style={{
        borderTop: `1px solid ${open ? alpha(color, '50') : THEME.border}`,
        borderRight: `1px solid ${open ? alpha(color, '50') : THEME.border}`,
        borderBottom: `1px solid ${open ? alpha(color, '50') : THEME.border}`,
        borderLeft: cancelled
          ? `3px dotted ${THEME.muted}`
          : `3px ${planned ? 'dashed' : 'solid'} ${color}`,
        borderRadius: 6,
        overflow: 'hidden',
        background: open ? alpha(color, '10') : THEME.raised,
        opacity: done ? 0.5 : cancelled ? 0.8 : 1,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'stretch' }}>
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          style={{
            flex: 1,
            minWidth: 0,
            margin: 0,
            padding: canOpen ? '13px 8px 13px 14px' : '13px 14px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
            border: 'none',
            background: 'transparent',
            color: 'inherit',
            font: 'inherit',
            textAlign: 'left',
            cursor: 'pointer',
            // The card sets overflow:hidden, which clips an outside outline.
            // An inset ring stays visible on the dark surface.
            boxShadow: focused ? `inset 0 0 0 2px ${THEME.accent}` : undefined,
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 11,
              minWidth: 0,
              flex: 1,
            }}
          >
            <div style={{ fontSize: 15, flexShrink: 0 }}>
              {ICON[entry.type] || '•'}
            </div>
            <div style={{ minWidth: 0 }}>
              <div
                style={{
                  fontSize: 13,
                  fontWeight: 700,
                  color: THEME.textStrong,
                  lineHeight: 1.3,
                  textDecoration: cancelled ? 'line-through' : undefined,
                }}
              >
                {entry.label}
                <SampleDataBadge session={entry} locale={i18n.locale} />
                {done && (
                  <span
                    style={{
                      marginLeft: 8,
                      fontSize: 8,
                      letterSpacing: 1.5,
                      fontWeight: 700,
                      color: THEME.positive,
                      border:
                        '1px solid color-mix(in srgb, var(--color-positive) 40%, transparent)',
                      borderRadius: 3,
                      padding: '1px 5px',
                      verticalAlign: 'middle',
                    }}
                  >
                    <Trans comment="Badge, all capitals">✓ DONE</Trans>
                  </span>
                )}
                {planned && !done && (
                  <span
                    style={{
                      marginLeft: 8,
                      fontSize: 8,
                      letterSpacing: 1.5,
                      fontWeight: 700,
                      color,
                      border: `1px solid ${alpha(color, '66')}`,
                      borderRadius: 3,
                      padding: '1px 5px',
                      verticalAlign: 'middle',
                    }}
                  >
                    <Trans comment="Badge, all capitals">PLANNED</Trans>
                  </span>
                )}
                {cancelled && !done && (
                  <span
                    style={{
                      marginLeft: 8,
                      fontSize: 8,
                      letterSpacing: 1.5,
                      fontWeight: 700,
                      color: THEME.textSubtle,
                      border:
                        '1px solid color-mix(in srgb, var(--color-text-subtle) 60%, transparent)',
                      borderRadius: 3,
                      padding: '1px 5px',
                      verticalAlign: 'middle',
                    }}
                  >
                    <Trans comment="Badge, all capitals">CANCELLED</Trans>
                  </span>
                )}
              </div>
              <div style={{ fontSize: 11, color: THEME.muted }}>
                {displayLogDate(i18n.locale, entry.date)}
                {entry.duration ? ` · ${entry.duration}` : ''}
                {entry.srpe != null && (
                  <span style={{ color: THEME.caution }}>
                    {' '}
                    · sRPE {entry.srpe}
                  </span>
                )}
              </div>
            </div>
          </div>
          {isErg && hasErgMetrics && (
            <div style={{ textAlign: 'right', flexShrink: 0 }}>
              {entry.avg_watts != null && (
                <div style={{ fontSize: 12, fontWeight: 700, color }}>
                  {entry.avg_watts}W
                </div>
              )}
              <div style={{ fontSize: 10, color: THEME.muted }}>
                {fmtDist(entry.distance_m)}
                {entry.avg_hr != null ? ` · ${entry.avg_hr}bpm` : ''}
              </div>
            </div>
          )}
          {!isErg && entry.prs > 0 && (
            <div
              style={{
                background: alpha(color, '20'),
                border: `1px solid ${alpha(color, '40')}`,
                borderRadius: 4,
                padding: '3px 7px',
                flexShrink: 0,
                fontSize: 10,
                color,
                fontWeight: 700,
                letterSpacing: 1,
                whiteSpace: 'nowrap',
              }}
            >
              🏆 {entry.prs}
            </div>
          )}
        </button>
        {canOpen && (
          <a
            href={sessionHref(sessionId)}
            data-session-link={sessionId}
            aria-label={t`Open the session page for ${label}`}
            onClick={(e) => e.stopPropagation()}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              alignSelf: 'center',
              minWidth: 44,
              minHeight: 44,
              marginRight: 14,
              flexShrink: 0,
              borderRadius: RADIUS.sm,
              border: `1px solid ${THEME.border}`,
              color: THEME.accent,
              fontSize: TYPE.bodySm.size,
              fontWeight: 700,
              textDecoration: 'none',
            }}
          >
            <Trans comment="Link from a log row to its session page">
              Open
            </Trans>
          </a>
        )}
      </div>
      {open && (
        <div style={{ padding: '0 16px 14px' }}>
          {isErg ? (
            hasErgMetrics ? (
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(4,1fr)',
                  gap: 6,
                  marginBottom: entry.coachNote ? 10 : 0,
                }}
              >
                {[
                  [
                    'duration',
                    t({ message: 'DURATION', comment: 'Metric, all capitals' }),
                    entry.duration || '',
                  ],
                  [
                    'distance',
                    t({ message: 'DISTANCE', comment: 'Metric, all capitals' }),
                    fmtDist(entry.distance_m),
                  ],
                  [
                    'watts',
                    t({
                      message: 'AVG WATTS',
                      comment: 'Average power, all capitals',
                    }),
                    entry.avg_watts != null ? `${entry.avg_watts}W` : '',
                  ],
                  [
                    'hr',
                    t({
                      message: 'AVG HR',
                      comment: 'Average heart rate, all capitals',
                    }),
                    entry.avg_hr != null ? `${entry.avg_hr}` : '',
                  ],
                ].map(([id, k, v]) => (
                  <div
                    key={id}
                    style={{
                      background: THEME.bg,
                      borderRadius: 4,
                      padding: '7px 8px',
                    }}
                  >
                    <div
                      style={{
                        fontSize: 8,
                        color: THEME.muted,
                        letterSpacing: 2,
                        marginBottom: 2,
                      }}
                    >
                      {k}
                    </div>
                    <div style={{ fontSize: 11, color, fontWeight: 600 }}>
                      {v}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div
                style={{
                  fontSize: 10,
                  color: THEME.muted,
                  fontStyle: 'italic',
                  marginBottom: entry.coachNote ? 8 : 0,
                }}
              >
                {planned
                  ? t`Prescription — targets below.`
                  : cancelled
                    ? t`Cancelled — this session was not completed.`
                    : t`No metrics logged for this session.`}
              </div>
            )
          ) : entry.exercises ? (
            <table
              style={{
                width: '100%',
                borderCollapse: 'collapse',
                fontSize: 11,
                tableLayout: 'fixed',
              }}
            >
              <thead>
                <tr style={{ borderBottom: `1px solid ${THEME.border}` }}>
                  {[
                    ['exercise', t`Exercise`, '42%'],
                    [
                      'top',
                      t({
                        message: 'Top Wt',
                        comment: 'Column: heaviest weight lifted, abbreviated',
                      }),
                      '19%',
                    ],
                    [
                      'vol',
                      t({
                        message: 'Vol',
                        comment: 'Column: total volume lifted, abbreviated',
                      }),
                      '20%',
                    ],
                    ['1rm', '1RM', '19%'],
                  ].map(([id, h, w]) => (
                    <td
                      key={id}
                      style={{
                        padding: '5px 4px',
                        color: THEME.muted,
                        fontSize: 9,
                        letterSpacing: 0.5,
                        width: w,
                      }}
                    >
                      {h}
                    </td>
                  ))}
                </tr>
              </thead>
              <tbody>
                {entry.exercises.map((ex, i) => (
                  <tr
                    key={i}
                    style={{ borderBottom: `1px solid ${THEME.surfaceAlt}` }}
                  >
                    <td
                      style={{
                        padding: '6px 4px',
                        color: ex.pr ? THEME.caution : THEME.textSubtle,
                        wordBreak: 'break-word',
                        lineHeight: 1.3,
                      }}
                    >
                      {ex.pr && '🏆 '}
                      {ex.name}
                    </td>
                    <td
                      style={{
                        padding: '6px 4px',
                        color: THEME.text,
                        fontWeight: ex.pr ? 700 : 400,
                        wordBreak: 'break-word',
                      }}
                    >
                      {ex.weight}
                    </td>
                    <td
                      style={{
                        padding: '6px 4px',
                        color: THEME.textSubtle,
                        wordBreak: 'break-word',
                      }}
                    >
                      {ex.volume}
                    </td>
                    <td
                      style={{
                        padding: '6px 4px',
                        color: THEME.textSubtle,
                        wordBreak: 'break-word',
                      }}
                    >
                      {ex.e1rm}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <div
              style={{
                fontSize: 10,
                color: THEME.muted,
                fontStyle: 'italic',
                marginBottom: entry.coachNote ? 8 : 0,
              }}
            >
              {planned
                ? t`Prescription — targets below.`
                : cancelled
                  ? t`Cancelled — this session was not completed.`
                  : entry.duration
                    ? t`Session · ${duration}`
                    : t`Session logged.`}
            </div>
          )}
          {entry.coachNote && (
            <div
              style={{
                marginTop: 10,
                background: THEME.bg,
                borderRadius: 4,
                padding: '10px 12px',
                fontSize: 11,
                color: THEME.caution,
                lineHeight: 1.7,
              }}
            >
              {entry.coachNote}
            </div>
          )}
          {rated && (
            <div
              role="status"
              style={{ marginTop: 10, fontSize: 11, color: THEME.muted }}
            >
              {rated.hrKept ? rpeCopy.hrKept : rpeCopy.saved}
            </div>
          )}
          {concept2 && isErg && concept2}
          {rateable && !rated && (
            <div style={{ marginTop: 10 }}>
              {rating ? (
                <Suspense fallback={null}>
                  <SessionRpePrompt
                    session={{ id: sessionId }}
                    onDone={(result) => {
                      setRating(false);
                      setRated(result);
                    }}
                    onCancel={() => setRating(false)}
                  />
                </Suspense>
              ) : (
                <button
                  type="button"
                  onClick={() => setRating(true)}
                  style={{
                    minHeight: 44,
                    padding: '0 16px',
                    borderRadius: RADIUS.pill,
                    border: `1px solid ${THEME.border}`,
                    background: THEME.raised,
                    color: THEME.text,
                    fontFamily: 'inherit',
                    fontSize: TYPE.body.size,
                    fontWeight: TYPE.label.weight,
                    cursor: 'pointer',
                  }}
                >
                  {rpeCopy.addRpe}
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
