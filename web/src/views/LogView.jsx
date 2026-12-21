import { lazy, Suspense } from 'react';
import { Trans, useLingui } from '@lingui/react/macro';
import LogSessionForm from '../components/LogSessionForm.jsx';
import LogEntry from '../components/LogEntry.jsx';
import { SRPE_GUIDE } from '../constants/trainingConfig.js';
import { SRPE_GUIDE_MESSAGES } from '../constants/srpeGuideMessages.js';
import { THEME } from '../constants/theme.js';
import ScreenHeader from '../components/ScreenHeader.jsx';
import { useTrainingSettings } from '../hooks/useTrainingSettings.js';
import { useConcept2Connection } from '../hooks/useConcept2Connection.js';
import { useConcept2Pushes } from '../hooks/useConcept2Pushes.js';
import { isConcept2Enabled } from '../utils/concept2Flag.js';

// Concept2 Logbook push (#1002), loaded with the first expanded erg entry
// that shows it.
const Concept2PushControl = lazy(
  () => import('../components/Concept2PushControl.jsx')
);

// ── LOG VIEW (session log form + sRPE reference + logged history) ──
export default function LogView({ logDisplaySessions, isWide, onSaved }) {
  const { i18n } = useLingui();
  // Rating later needs rate_my_session() from 027, which ships with the
  // training-settings table, so the same check gates it (#819 S6).
  const { available: canRate } = useTrainingSettings();
  // Concept2 Logbook push (#1002): off unless the build flag is on, and then
  // only once the user has connected.
  const concept2On = isConcept2Enabled();
  const { isConnected: concept2Connected, needsReconnect } =
    useConcept2Connection({ enabled: concept2On });
  const { pushes } = useConcept2Pushes({
    enabled: concept2On && concept2Connected,
  });
  const concept2For = (entry) => {
    const id = entry._id ?? entry.id;
    if (!concept2On || !concept2Connected || !entry._isErg) return null;
    if (!Number.isSafeInteger(id)) return null;
    return (
      <Suspense fallback={null}>
        <Concept2PushControl
          session={{
            id,
            isErg: true,
            source: entry.source,
            status: entry.status,
            distance_m: entry.distance_m,
            duration: entry.duration,
          }}
          push={pushes.get(id) ?? null}
          needsReconnect={needsReconnect}
        />
      </Suspense>
    );
  };
  return (
    <>
      <ScreenHeader title={<Trans>History</Trans>} />
      <div
        style={{
          background: THEME.raised,
          border: `1px solid ${THEME.border}`,
          borderLeft: `3px solid ${THEME.caution}`,
          borderRadius: 6,
          padding: '11px 14px',
          marginBottom: 14,
          fontSize: 11,
          color: THEME.textSubtle,
          lineHeight: 1.6,
        }}
      >
        <span style={{ color: THEME.caution, fontWeight: 700 }}>
          <Trans comment="Banner lead-in, all capitals">
            SESSION LOG:
          </Trans>{' '}
        </span>
        <Trans comment="Concept2 and Fitbod are brand names: keep them">
          Share Concept2 links or Fitbod screenshots to add sessions. sRPE
          captured every session.
        </Trans>
      </div>

      {/* Interactive log form — writes to the database */}
      <LogSessionForm onSaved={onSaved} />

      {/* sRPE scale reference */}
      <div
        style={{
          background: THEME.raised,
          border: `1px solid ${THEME.border}`,
          borderLeft: `3px solid ${THEME.warning}`,
          borderRadius: 6,
          padding: '12px 14px',
          marginBottom: 14,
        }}
      >
        <div
          style={{
            fontSize: 9,
            letterSpacing: 2,
            color: THEME.warning,
            marginBottom: 8,
          }}
        >
          <Trans comment="sRPE stays as is; the rest is in capitals except the parenthesis">
            sRPE SCALE · TALK-TEST ANCHORED (asked every session)
          </Trans>
        </div>
        {SRPE_GUIDE.map((s, i) => (
          <div
            key={i}
            style={{
              display: 'flex',
              gap: 10,
              marginBottom: 6,
              alignItems: 'baseline',
            }}
          >
            <span
              style={{
                flexShrink: 0,
                width: 30,
                fontSize: 12,
                fontWeight: 700,
                color: s.color,
              }}
            >
              {s.range}
            </span>
            <div style={{ flex: 1 }}>
              <span
                style={{
                  fontSize: 11,
                  color: THEME.text,
                  fontWeight: 600,
                }}
              >
                {i18n._(SRPE_GUIDE_MESSAGES[s.range].label)}
              </span>
              <span
                style={{
                  fontSize: 10,
                  color: THEME.neutralAccent,
                  marginLeft: 6,
                }}
              >
                — {i18n._(SRPE_GUIDE_MESSAGES[s.range].anchor)}
              </span>
            </div>
          </div>
        ))}
        <div
          style={{
            fontSize: 8,
            color: THEME.muted,
            lineHeight: 1.5,
            marginTop: 6,
            fontStyle: 'italic',
          }}
        >
          <Trans comment="Strava is a brand; RE is relative effort; HR is heart rate">
            Over-rating easy work is the common error — anchor to the talk test.
            TRIANGULATION: sRPE (felt) + Strava RE (HR-dist) + watts/HR (output)
            cross-checked every session. All agree = confidence; diverge = early
            fatigue/stress signal.
          </Trans>
        </div>
      </div>
      <div
        style={{
          display: isWide ? 'grid' : 'flex',
          gridTemplateColumns: isWide ? '1fr 1fr' : undefined,
          flexDirection: 'column',
          gap: 6,
          alignItems: isWide ? 'start' : undefined,
        }}
      >
        {logDisplaySessions.map((entry, i) => (
          <LogEntry
            key={`${entry.date}-${entry.label}-${i}`}
            entry={entry}
            canRate={canRate}
            concept2={concept2For(entry)}
          />
        ))}
      </div>
    </>
  );
}
