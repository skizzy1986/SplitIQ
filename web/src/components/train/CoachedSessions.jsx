import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useLingui } from '@lingui/react';
import { msg } from '@lingui/core/macro';
import { i18n } from '@lingui/core';
import { messages as coachedEn } from '../../locales/coached/en.po';
import { registerCatalogs } from '../../i18n/locale.js';
import { THEME } from '../../constants/theme.js';
import { FONT } from '../../constants/type.js';
import { RADIUS, SPACE, TYPE } from '../../constants/tokens.js';
import {
  COACHED_SESSIONS,
  buildCoachedWorkout,
  coachedSessionById,
  planSignatureOf,
} from '../../coached/coachedSessions.js';
import { saveWorkout } from '../../live-erg/liveErgFlag.js';
import { selectBeatSession } from '../../services/beatSessionState.js';

// Coached Sessions' own words live in a lazy catalog (src/locales/coached),
// registered when this lazy module loads, so none of them ride in the
// phone-first chunk or the eager views catalog (#983 Gate 2 amendment).
i18n.load('en', coachedEn);
registerCatalogs('dashboard', {
  name: 'coached',
  source: coachedEn,
  loaders: { es: () => import('../../locales/coached/es.po') },
});

// Every on-screen string, as Lingui descriptors extracted into
// src/locales/coached/{en,es}.po.
const HEADING = msg({
  message: 'COACHED SESSIONS',
  comment: 'Section heading on phone Train, all capitals',
});
const NOTE = msg({
  message: 'Warm up first — main set only.',
  comment: 'Under the Coached sessions heading',
});
const LOADING = msg({
  message: 'Loading targets…',
  comment:
    'Shown on a Coached session card while the power targets are still loading',
});
const CARD = {
  steady: {
    name: msg({ message: 'Steady 3 × 12', comment: 'Coached session name' }),
    structure: msg({
      message: '3 × 12:00 · 1:00 rest',
      comment: 'Coached session structure: intervals × length, rest',
    }),
    duration: msg({ message: '38 min', comment: 'Coached session duration' }),
    zone: msg({ message: 'UT2', comment: 'Rowing zone; keep as is' }),
    rate: msg({
      message: '18–20 spm',
      comment: 'Coached session stroke-rate range; spm stays as is',
    }),
  },
  threshold: {
    name: msg({ message: 'Threshold 4 × 8', comment: 'Coached session name' }),
    structure: msg({
      message: '4 × 8:00 · 2:00 rest',
      comment: 'Coached session structure: intervals × length, rest',
    }),
    duration: msg({ message: '38 min', comment: 'Coached session duration' }),
    zone: msg({ message: 'TR', comment: 'Rowing zone; keep as is' }),
    rate: msg({
      message: '24–26 spm',
      comment: 'Coached session stroke-rate range; spm stays as is',
    }),
  },
  hard: {
    name: msg({ message: 'Hard 6 × 3', comment: 'Coached session name' }),
    structure: msg({
      message: '6 × 3:00 · 3:00 rest',
      comment: 'Coached session structure: intervals × length, rest',
    }),
    duration: msg({ message: '33 min', comment: 'Coached session duration' }),
    zone: msg({ message: 'AN', comment: 'Rowing zone; keep as is' }),
    rate: msg({
      message: '28–30 spm',
      comment: 'Coached session stroke-rate range; spm stays as is',
    }),
  },
  stepdown: {
    name: msg({
      message: 'Step-down 1000/750/500/250',
      comment: 'Coached session name',
    }),
    structure: msg({
      message: '1,000 / 750 / 500 / 250 m · 2:00 rest',
      comment: 'Coached session structure: distances, rest',
    }),
    duration: msg({ message: '~16 min', comment: 'Coached session duration' }),
    zone: msg({ message: 'UT1–AN', comment: 'Rowing zones; keep as is' }),
    rate: msg({
      message: '22–28 spm',
      comment: 'Coached session stroke-rate range; spm stays as is',
    }),
  },
};

const sub = {
  fontSize: TYPE.bodySm.size,
  lineHeight: TYPE.bodySm.lineHeight,
  color: THEME.muted,
};
const lbl = {
  fontSize: TYPE.label.size,
  fontWeight: TYPE.label.weight,
  letterSpacing: TYPE.label.letterSpacing,
};
const btn = {
  display: 'flex',
  flexDirection: 'column',
  gap: SPACE.xxs,
  width: '100%',
  minHeight: 44,
  textAlign: 'left',
  padding: `${SPACE.md}px ${SPACE.lg}px`,
  background: THEME.surface,
  color: THEME.text,
  border: `1px solid ${THEME.border}`,
  borderRadius: RADIUS.md,
  fontFamily: FONT.sans,
  cursor: 'pointer',
};

function useSessionCp() {
  // Read-only view of the ['anchors'] cache that useAnchors() fills; this
  // query never fetches, but still needs a queryFn or TanStack Query logs
  // "No queryFn was passed" on every render.
  const q = useQuery({
    queryKey: ['anchors'],
    queryFn: () => null,
    enabled: false,
  });
  const n = Number(q.data?.rowing_cp?.value);
  return {
    cp: n > 0 ? n : null,
    cpLoading: q.fetchStatus === 'fetching' && q.status === 'pending',
  };
}

export default function CoachedSessions({
  onSelect,
  storage,
  cpOverride,
  cpLoadingOverride,
}) {
  const live = useSessionCp();
  const cp = cpOverride !== undefined ? cpOverride : live.cp;
  const cpLoading = cpLoadingOverride ?? live.cpLoading;
  const [pendingId, setPendingId] = useState(null);
  const launchedRef = useRef(null);
  const { i18n: lingui } = useLingui();

  const launch = (id, resolved) => {
    const w = buildCoachedWorkout(id, resolved);
    if (!w) return;
    saveWorkout(w, storage);
    selectBeatSession(
      id,
      planSignatureOf(w),
      coachedSessionById(id)?.manifest ?? null
    );
    onSelect();
  };

  useEffect(() => {
    if (!pendingId || cpLoading || launchedRef.current === pendingId) return;
    launchedRef.current = pendingId;
    launch(pendingId, cp);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingId, cpLoading, cp]);

  return (
    <>
      <h2
        id="train-coached"
        style={{
          ...lbl,
          margin: `${SPACE.xl}px 0 ${SPACE.sm}px`,
          color: THEME.textSubtle,
        }}
      >
        {lingui._(HEADING)}
      </h2>
      <section
        aria-labelledby="train-coached"
        data-testid="coached-sessions-list"
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: SPACE.sm,
          fontFamily: FONT.sans,
        }}
      >
        <p style={{ ...sub, margin: 0 }}>{lingui._(NOTE)}</p>
        {COACHED_SESSIONS.map((s) => (
          <button
            key={s.id}
            type="button"
            data-testid={`coached-card-${s.id}`}
            onClick={() => (cpLoading ? setPendingId(s.id) : launch(s.id, cp))}
            style={btn}
          >
            <span
              style={{
                display: 'flex',
                alignItems: 'baseline',
                justifyContent: 'space-between',
                gap: SPACE.sm,
                width: '100%',
              }}
            >
              <span
                style={{
                  fontSize: TYPE.body.size,
                  fontWeight: TYPE.title.weight,
                }}
              >
                {lingui._(CARD[s.id].name)}
              </span>
              <span style={{ ...lbl, color: THEME.accent }}>
                {lingui._(CARD[s.id].zone)}
              </span>
            </span>
            <span style={sub}>
              {lingui._(CARD[s.id].structure)} · {lingui._(CARD[s.id].duration)}{' '}
              · {lingui._(CARD[s.id].rate)}
            </span>
            {pendingId === s.id && (
              <span style={{ fontSize: TYPE.bodySm.size, color: THEME.accent }}>
                {lingui._(LOADING)}
              </span>
            )}
          </button>
        ))}
      </section>
    </>
  );
}
