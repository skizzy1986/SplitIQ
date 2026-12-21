import React, { Fragment, lazy, Suspense, useState } from 'react';
import { Plural, Trans, useLingui } from '@lingui/react/macro';
import { msg } from '@lingui/core/macro';
import { useSessions } from '../../hooks/useSessions.js';
import { THEME } from '../../constants/theme.js';
import Button from '../../components/Button.jsx';
import { alpha } from '../../utils/themeCss.js';
import { dateLocale } from '../../utils/displayLocale.js';
import {
  isCompletedStatus,
  isCancelledStatus,
} from '../../utils/sessionStatus.js';
import { canOpenSessionPage, sessionHref } from '../../utils/sessionPage.js';
import { durationLabel } from '../../utils/durationLabel.js';
import Concept2SessionState from '../../components/Concept2SessionState.jsx';
import { isConcept2Enabled } from '../../utils/concept2Flag.js';
import { concept2Eligibility } from '../../utils/concept2.js';

// Concept2 Logbook push (#1002), loaded only when a row shows it.
const Concept2PushControl = lazy(
  () => import('../../components/Concept2PushControl.jsx')
);

function typeColor(type) {
  const t = (type ?? '').toLowerCase();
  if (t.includes('erg') || t.includes('row')) return THEME.accent;
  if (t.includes('strength')) return THEME.accentAlt;
  return THEME.muted;
}

function srpeColor(srpe) {
  if (srpe <= 4) return THEME.positive;
  if (srpe <= 6) return THEME.caution;
  return THEME.warning;
}

// Whole words, not the filter code capitalised: a translation is not the code.
const FILTERS = [
  { id: 'all', label: msg({ message: 'All', comment: 'Session filter chip' }) },
  { id: 'erg', label: msg({ message: 'Erg', comment: 'Session filter chip' }) },
  {
    id: 'strength',
    label: msg({ message: 'Strength', comment: 'Session filter chip' }),
  },
];

function formatDate(dateStr, lang) {
  return new Date(dateStr).toLocaleDateString(dateLocale(lang, 'en-GB'), {
    day: 'numeric',
    month: 'short',
  });
}

export default function MobileSessionLog() {
  const { i18n } = useLingui();
  const [activeFilter, setActiveFilter] = useState('all');
  const [LogForm, setLogForm] = useState(null);
  const { data, isLoading, error } = useSessions({ mode: 'all' });

  const filtered = (data ?? []).filter((s) => {
    if (s.status === 'planned' || s.type === 'Test') return false;
    if (activeFilter === 'erg')
      return (
        s.type?.toLowerCase().includes('erg') ||
        s.type?.toLowerCase().includes('row')
      );
    if (activeFilter === 'strength')
      return s.type?.toLowerCase().includes('strength');
    return true;
  });
  const count = filtered.filter((session) =>
    isCompletedStatus(session.status)
  ).length;

  const pillBase = {
    border: 'none',
    borderRadius: 20,
    padding: '6px 14px',
    fontSize: 11,
    letterSpacing: 1,
    cursor: 'pointer',
    fontFamily: 'inherit',
  };

  // c2: null, or { pushes, needsReconnect } once Concept2 is connected (#1002).
  const renderRows = (c2) => {
    return filtered.map((s) => {
      const dot = typeColor(s.type);
      const isStrength = (s.type ?? '').toLowerCase().includes('strength');
      // A completed rowing or cycling row is a real link to its page.
      const opens = canOpenSessionPage(s);
      const Row = opens ? 'a' : 'div';
      const duration = durationLabel(s.duration, i18n);
      // The control sits below the row, never inside its link: a button
      // inside an <a> would also open the session page.
      const c2Session = {
        id: s.id,
        isErg: s.type === 'erg',
        source: s.source,
        status: s.status,
        distance_m: s.distance_m,
        duration: s.duration,
      };
      const c2Push = c2?.pushes.get(s.id) ?? null;
      const showConcept2 =
        !!c2 &&
        Number.isSafeInteger(s.id) &&
        (c2Push?.status === 'sent' ||
          concept2Eligibility(c2Session).reason !== 'not_eligible');
      const separator =
        '1px solid color-mix(in srgb, var(--color-border) 20%, transparent)';
      return (
        <Fragment key={s.id}>
          <Row
            {...(opens
              ? {
                  href: sessionHref(s.id),
                  'data-session-link': s.id,
                }
              : {})}
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'flex-start',
              padding: '12px 0',
              minHeight: opens ? 44 : undefined,
              color: 'inherit',
              textDecoration: 'none',
              borderBottom: showConcept2 ? 'none' : separator,
            }}
          >
            <div>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                  marginBottom: 4,
                }}
              >
                <span
                  style={{
                    width: 8,
                    height: 8,
                    borderRadius: '50%',
                    background: dot,
                    flexShrink: 0,
                  }}
                />
                <span
                  style={{ fontSize: 13, color: THEME.text, fontWeight: 500 }}
                >
                  {s.label ?? s.type}
                </span>
                {isCancelledStatus(s.status) && (
                  <span
                    style={{
                      color: THEME.muted,
                      fontSize: 10,
                      border: `1px solid ${THEME.border}`,
                      borderRadius: 4,
                      padding: '1px 5px',
                    }}
                  >
                    <Trans>Cancelled</Trans>
                  </span>
                )}
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span style={{ fontSize: 10, color: THEME.muted }}>
                  {s.date ? formatDate(s.date, i18n.locale) : ''}
                </span>
                {duration && (
                  <span style={{ fontSize: 10, color: THEME.muted }}>
                    {duration}
                  </span>
                )}
                {s.srpe != null && (
                  <span
                    style={{
                      background: alpha(srpeColor(s.srpe), '22'),
                      color: srpeColor(s.srpe),
                      borderRadius: 4,
                      padding: '1px 5px',
                      fontSize: 9,
                      fontWeight: 700,
                      marginLeft: 6,
                    }}
                  >
                    RPE {s.srpe}
                  </span>
                )}
              </div>
            </div>

            <div style={{ textAlign: 'right' }}>
              {s.avg_watts != null ? (
                <span
                  style={{ fontSize: 12, fontWeight: 700, color: THEME.accent }}
                >
                  {s.avg_watts}w
                </span>
              ) : s.distance_m != null ? (
                <span style={{ fontSize: 12, color: THEME.muted }}>
                  {(s.distance_m / 1000).toFixed(1)}km
                </span>
              ) : isStrength ? (
                <span
                  style={{
                    background:
                      'color-mix(in srgb, var(--color-accent-alt) 13.33%, transparent)',
                    color: THEME.accentAlt,
                    borderRadius: 4,
                    padding: '2px 6px',
                    fontSize: 9,
                  }}
                >
                  <Trans comment="Badge, all capitals">STRENGTH</Trans>
                </span>
              ) : null}
            </div>
          </Row>
          {showConcept2 && (
            <div style={{ paddingBottom: 12, borderBottom: separator }}>
              <Suspense fallback={null}>
                <Concept2PushControl
                  session={c2Session}
                  push={c2Push}
                  needsReconnect={c2.needsReconnect}
                />
              </Suspense>
            </div>
          )}
        </Fragment>
      );
    });
  };

  return (
    <div
      style={{
        padding: '16px 16px 24px',
        background: THEME.bg,
        minHeight: '100vh',
      }}
    >
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
        }}
      >
        <span
          style={{
            fontSize: 13,
            fontWeight: 700,
            letterSpacing: 2,
            color: THEME.positive,
          }}
        >
          <Trans comment="Screen heading, all capitals">SESSIONS</Trans>
        </span>
        <span style={{ fontSize: 11, color: THEME.muted }}>
          <Plural
            value={count}
            one={`${count} logged`}
            other={`${count} logged`}
          />
        </span>
      </div>

      <div
        style={{
          display: 'flex',
          flexDirection: 'row',
          gap: 8,
          marginBottom: 16,
          marginTop: 12,
        }}
      >
        {FILTERS.map(({ id: f, label }) => {
          const isActive = activeFilter === f;
          return (
            <button
              key={f}
              onClick={() => setActiveFilter(f)}
              style={{
                ...pillBase,
                background: isActive ? THEME.positive : THEME.raised,
                color: isActive ? THEME.bg : THEME.muted,
                fontWeight: isActive ? 700 : 400,
              }}
            >
              {i18n._(label)}
            </button>
          );
        })}
      </div>

      {isLoading && (
        <div
          style={{
            textAlign: 'center',
            color: THEME.muted,
            marginTop: 40,
            fontSize: 12,
          }}
        >
          <Trans>Loading…</Trans>
        </div>
      )}

      {error && (
        <div
          style={{
            textAlign: 'center',
            color: THEME.critical,
            marginTop: 40,
            fontSize: 12,
          }}
        >
          <Trans>Failed to load sessions</Trans>
        </div>
      )}

      {!isLoading && !error && filtered.length === 0 && (
        <div
          style={{
            textAlign: 'center',
            color: THEME.muted,
            marginTop: 40,
            fontSize: 12,
          }}
        >
          <Trans>No sessions found</Trans>
          <div style={{ marginTop: 16 }}>
            {LogForm ? (
              <LogForm />
            ) : (
              <Button
                onClick={() =>
                  import('../../components/LogSessionForm.jsx').then((mod) =>
                    setLogForm(() => mod.default)
                  )
                }
              >
                <Trans>Log a session</Trans>
              </Button>
            )}
          </div>
        </div>
      )}

      {isConcept2Enabled() ? (
        <Concept2SessionState>{(c2) => renderRows(c2)}</Concept2SessionState>
      ) : (
        renderRows(null)
      )}
    </div>
  );
}
