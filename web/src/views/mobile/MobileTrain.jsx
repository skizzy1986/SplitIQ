import React, { Suspense, lazy, useMemo, useState } from 'react';
import { Trans, useLingui } from '@lingui/react/macro';
import { msg } from '@lingui/core/macro';
import ErgLiveView from '../ErgLiveView.jsx';
import StrengthLogger from '../../StrengthLogger.jsx';
import { THEME } from '../../constants/theme.js';
import SessionExitBar from '../../components/mobile/SessionExitBar.jsx';
import ScreenHeader from '../../components/ScreenHeader.jsx';
import SportChips from '../../components/train/SportChips.jsx';
import StartPanel from '../../components/train/StartPanel.jsx';
import WeekStrip from '../../components/train/WeekStrip.jsx';
import UpNextList from '../../components/train/UpNextList.jsx';
import EmptyPlanCue from '../../components/train/EmptyPlanCue.jsx';
import ToolsRow from '../../components/train/ToolsRow.jsx';
import CoachedSessions from '../../components/train/CoachedSessions.jsx';
// Story Sessions (#987) load lazily so their code and captions stay out of
// the MobileTrain chunk.
const StorySessions = lazy(
  () => import('../../components/train/StorySessions.jsx')
);
// Dedicated dark full-screen Story Player (#1000), lazy so it stays out of
// phone first paint and MobileTrain.
const StoryPlayerView = lazy(
  () => import('../../story-player/StoryPlayerView.jsx')
);
import { SPACE, TYPE } from '../../constants/tokens.js';
import { useSessions } from '../../hooks/useSessions.js';
import { useEasyBand } from '../../hooks/useEasyBand.js';
import { PLANNED_STATUS } from '../../constants/sessionStatus.js';
import { readLiveErgFlag } from '../../live-erg/liveErgFlag.js';
import { dateLocale } from '../../utils/displayLocale.js';
import {
  defaultChip,
  plannedToday,
  todayIso,
  upNext,
  weekDays,
} from '../../utils/trainPlan.js';

// Train is the doing: the session in front of you. It absorbs what were the
// separate "Live" and "Strength" tabs — DESIGN_BRIEF.md §2.2.
//
// Today's planned session, when it exists, is started from Today. This
// screen's always-on entries are Erg and Strength. With the v10 live screen
// on, Plan a session sits next to Erg so a workout can be built before the
// PM5 is in range.
const ENTRIES = [
  {
    mode: 'erg',
    label: 'Erg session',
    detail: 'Connect the PM5 and row against a watt band',
    token: 'accent',
  },
  {
    mode: 'strength',
    label: 'Strength session',
    detail: 'Log sets against today’s template',
    token: 'accentAlt',
  },
];

// What each entry says on screen; ENTRIES keeps its English for code and tests.
export const ENTRY_MESSAGES = {
  erg: {
    label: msg({ message: 'Erg session', comment: 'Start a rowing session' }),
    detail: msg`Connect the PM5 and row against a watt band`,
  },
  plan: {
    label: msg({
      message: 'Plan a session',
      comment: 'Build an interval workout before connecting the PM5',
    }),
    detail: msg`Build your intervals now, no PM5 needed`,
  },
  strength: {
    label: msg({
      message: 'Strength session',
      comment: 'Start a strength session',
    }),
    detail: msg`Log sets against today’s template`,
  },
};

// Not in ENTRIES: it only exists while the v10 live screen is on.
const PLAN_ENTRY = {
  mode: 'plan',
  label: 'Plan a session',
  detail: 'Build your intervals now, no PM5 needed',
  token: 'accent',
};

const cuesOn = () => {
  try {
    return window.localStorage.getItem('splitiq.cues.enabled') === '1';
  } catch {
    return false;
  }
};

export { ENTRIES, PLAN_ENTRY };

// Section label for the landing (#869): an h2 styled as Today's eyebrows.
function Section({ id, children }) {
  return (
    <h2
      id={id}
      style={{
        margin: `${SPACE.xl}px 0 ${SPACE.sm}px`,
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

export default function MobileTrain({ mode, onMode, planExitTo = 'train' }) {
  const { t, i18n } = useLingui();
  const { data: sessions, isLoading } = useSessions({ mode: 'all' });
  // Above the early returns (hooks rule): the chip survives a live session,
  // because this stays mounted while one replaces its content. null until
  // the user picks one, so the default follows the data once it arrives.
  const [picked, setPicked] = useState(null);
  const band = useEasyBand();
  // Minimal shape for ErgLiveView — don't pull sessionLog.js into the
  // MobileApp chunk just to pick today's planned erg.
  const plannedSessions = useMemo(
    () =>
      (sessions ?? [])
        .filter((row) => row.status === PLANNED_STATUS && row.type !== 'Test')
        .map((row) => ({
          ...row,
          _isErg: (row.type || '').toLowerCase() === 'erg',
        })),
    [sessions]
  );
  // A live session owns the screen — no tab bar, no chrome (HANDOFF.md §4) —
  // but always with a way back to this screen. Erg asks first when leaving
  // would drop a connection or an unsaved piece; strength keeps its own draft,
  // so leaving it loses nothing.
  if (mode === 'erg')
    return (
      <ErgLiveView
        onExit={() => onMode(null)}
        plannedSessions={plannedSessions}
      />
    );
  if (mode === 'plan')
    return (
      <ErgLiveView
        onExit={() => onMode(null)}
        plannedSessions={plannedSessions}
        exitTo={planExitTo}
      />
    );
  if (mode === 'story')
    return (
      <Suspense fallback={null}>
        <StoryPlayerView onExit={() => onMode(null)} />
      </Suspense>
    );
  if (mode === 'strength')
    return (
      <>
        <SessionExitBar onExit={() => onMode(null)} />
        <StrengthLogger />
      </>
    );

  // The landing (#869, phone Option C): sport first, then the plan, which is
  // never filtered by the chip (Gate 2, decision 1), then the tools.
  const today = todayIso();
  const chip = picked ?? defaultChip(sessions, today);
  const showCoached = chip === 'erg' && readLiveErgFlag() && cuesOn();
  const entries =
    chip === 'strength'
      ? [ENTRIES[1]]
      : readLiveErgFlag()
        ? [ENTRIES[0], PLAN_ENTRY]
        : [ENTRIES[0]];
  const next = upNext(sessions, today, 3);
  const { low: from, high: to } = band ?? {};
  const dateMeta = new Date(`${today}T00:00:00`).toLocaleDateString(
    dateLocale(i18n.locale, 'en-GB'),
    { weekday: 'short', day: 'numeric', month: 'short' }
  );

  return (
    <div
      style={{
        padding: `${SPACE.lg}px ${SPACE.lg}px ${SPACE.xl}px`,
        background: THEME.bg,
        minHeight: '100vh',
      }}
    >
      <ScreenHeader title={<Trans>Train</Trans>} meta={dateMeta} />

      <SportChips
        label={t({
          message: 'Choose a sport',
          comment: 'Screen reader name of the Erg and Strength choice',
        })}
        options={[
          { id: 'erg', label: t`Erg` },
          { id: 'strength', label: t`Strength` },
        ]}
        value={chip}
        onChange={setPicked}
      />
      <StartPanel
        planned={plannedToday(sessions, today, chip)}
        plannedEyebrow={t({
          message: 'TODAY · PLANNED',
          comment: "Eyebrow over today's planned session, all capitals",
        })}
        entries={entries.map((e) => ({
          mode: e.mode,
          label: i18n._(ENTRY_MESSAGES[e.mode].label),
          detail: i18n._(ENTRY_MESSAGES[e.mode].detail),
        }))}
        onStart={onMode}
        locale={i18n.locale}
      />

      {showCoached && (
        <CoachedSessions locale={i18n.locale} onSelect={() => onMode('erg')} />
      )}
      {showCoached && (
        <Suspense fallback={null}>
          <StorySessions
            locale={i18n.locale}
            onSelect={() => onMode('story')}
          />
        </Suspense>
      )}

      <Section id="train-week">
        <Trans comment="Section heading, all capitals">THIS WEEK</Trans>
      </Section>
      <WeekStrip
        labelledBy="train-week"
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

      <Section id="train-next">
        <Trans comment="Section heading, all capitals">UP NEXT</Trans>
      </Section>
      {next.length ? (
        <UpNextList
          labelledBy="train-next"
          rows={next}
          today={today}
          todayLabel={t`Today`}
          locale={i18n.locale}
        />
      ) : !isLoading ? (
        <EmptyPlanCue
          heading={t`Nothing planned`}
          text={t`Easy base work is steady rowing you could keep going for a long time.`}
          guide={
            band
              ? t`Keep your heart rate between ${from} and ${to} bpm.`
              : t`Keep the effort easy enough to speak in full sentences.`
          }
        />
      ) : null}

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
    </div>
  );
}
