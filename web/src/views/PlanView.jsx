import { Trans, useLingui } from '@lingui/react/macro';
import LogEntry from '../components/LogEntry.jsx';
import ScreenHeader from '../components/ScreenHeader.jsx';
import WeekStrip from '../components/train/WeekStrip.jsx';
import StartPanel from '../components/train/StartPanel.jsx';
import EmptyPlanCue from '../components/train/EmptyPlanCue.jsx';
import ToolsRow from '../components/train/ToolsRow.jsx';
import { THEME } from '../constants/theme.js';
import { RADIUS, SPACE, TYPE } from '../constants/tokens.js';
import { useEasyBand } from '../hooks/useEasyBand.js';
import { todayIso, upNext, weekDays } from '../utils/trainPlan.js';

function Section({ id, first = false, children }) {
  return (
    <h2
      id={id}
      style={{
        margin: `${first ? 0 : SPACE.xl}px 0 ${SPACE.sm}px`,
        fontSize: TYPE.label.size,
        fontWeight: TYPE.label.weight,
        letterSpacing: TYPE.label.letterSpacing,
        color: THEME.textSubtle,
      }}
    >
      {children}
    </h2>
  );
}

// ── PLAN VIEW (desktop Train Option A, #869) ──
// Two columns on wide desktop (isWide >= 900 px), stacked below:
// left has the 7-day strip and Up next (reusing LogEntry); right has the
// Start rail and Tools. Loading/error replaces only the left plan column.
export default function PlanView({
  plannedSessions = [],
  sessions = [],
  loggedKeys = new Set(),
  dbStatus = 'ok',
  isWide = false,
  onStartErg,
  onStartStrength,
}) {
  const { t, i18n } = useLingui();
  const band = useEasyBand();
  const today = todayIso();
  const { low: from, high: to } = band ?? {};
  const hasRows = sessions.length > 0 || plannedSessions.length > 0;
  // selectSessionLog drops `id` and keeps `_id`; restore `id` so same-day
  // tie-breaks in trainPlan.upNext match the phone's order.
  const next = upNext(
    plannedSessions.map((e) => ({ ...e, id: e._id })),
    today,
    3
  );

  const statusCard = (message) => (
    <div
      style={{
        background: THEME.surface,
        border: `1px solid ${THEME.border}`,
        borderRadius: RADIUS.md,
        padding: SPACE.lg,
        fontSize: TYPE.bodySm.size,
        color: THEME.muted,
      }}
    >
      {message}
    </div>
  );

  let planColumn;
  if (dbStatus === 'loading') {
    planColumn = statusCard(t`Loading sessions…`);
  } else if (dbStatus === 'error' && !hasRows) {
    planColumn = statusCard(t`Sessions could not be loaded.`);
  } else {
    planColumn = (
      <>
        <Section id="plan-week" first>
          <Trans comment="Section heading, all capitals">THIS WEEK</Trans>
        </Section>
        <WeekStrip
          labelledBy="plan-week"
          days={weekDays(sessions, today)}
          locale={i18n.locale}
          markText={{
            done: t({ message: 'Done', comment: 'A day with a session done' }),
            planned: t({
              message: 'Planned',
              comment: 'A day with a session planned',
            }),
            none: t`Nothing planned`,
          }}
        />

        <Section id="plan-next">
          <Trans comment="Section heading, all capitals">UP NEXT</Trans>
        </Section>
        {next.length > 0 ? (
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: SPACE.xs,
            }}
          >
            {next.map((e, i) => (
              <LogEntry
                key={`plan-${e._id ?? e.date}-${e.label}-${i}`}
                entry={e}
                done={loggedKeys.has(`${e.date}|${e.type}`)}
              />
            ))}
          </div>
        ) : (
          <EmptyPlanCue
            heading={t`Nothing planned`}
            text={t`Easy base work is steady rowing you could keep going for a long time.`}
            guide={
              band
                ? t`Keep your heart rate between ${from} and ${to} bpm.`
                : t`Keep the effort easy enough to speak in full sentences.`
            }
          />
        )}
      </>
    );
  }

  const startEntries = [
    {
      mode: 'erg',
      label: t({ message: 'Erg session', comment: 'Start a rowing session' }),
      detail: t`Connect the PM5 and row against a watt band`,
    },
    {
      mode: 'strength',
      label: t({
        message: 'Strength session',
        comment: 'Start a strength session',
      }),
      detail: t`Log sets against today’s template`,
    },
  ];

  return (
    <>
      <ScreenHeader title={<Trans>Plan</Trans>} />
      <div
        data-testid="plan-layout"
        style={{
          display: isWide ? 'grid' : 'flex',
          gridTemplateColumns: isWide ? 'minmax(0, 1fr) 300px' : undefined,
          flexDirection: isWide ? undefined : 'column',
          gap: SPACE.xl,
          alignItems: isWide ? 'start' : undefined,
        }}
      >
        <div>{planColumn}</div>
        <aside>
          <StartPanel
            entries={startEntries}
            onStart={(mode) =>
              mode === 'erg' ? onStartErg?.() : onStartStrength?.()
            }
            locale={i18n.locale}
          />
          <ToolsRow
            heading={t({
              message: 'TOOLS',
              comment: 'Section heading, all capitals',
            })}
            label={t({
              message: 'Squat',
              comment: 'Link to the squat movement tool',
            })}
            note={t`Modelled reference, not a measurement of you`}
          />
        </aside>
      </div>
    </>
  );
}
