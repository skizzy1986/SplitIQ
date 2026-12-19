import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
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

const COPY = {
  en: [
    'COACHED SESSIONS',
    'Warm up first — main set only.',
    'Loading targets…',
    'rest',
  ],
  es: [
    'SESIONES GUIADAS',
    'Calienta primero — solo el bloque principal.',
    'Cargando objetivos…',
    'de descanso',
    {
      steady: 'Constante 3 × 12',
      threshold: 'Umbral 4 × 8',
      hard: 'Duro 6 × 3',
      stepdown: 'Descendente 1000/750/500/250',
    },
  ],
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
  const q = useQuery({
    queryKey: ['anchors'],
    enabled: false,
  });
  const n = Number(q.data?.rowing_cp?.value);
  return {
    cp: n > 0 ? n : null,
    cpLoading: q.fetchStatus === 'fetching' && q.status === 'pending',
  };
}

export default function CoachedSessions({
  locale = 'en',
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
  const [heading, note, loading, rest, names] = String(locale).startsWith('es')
    ? COPY.es
    : COPY.en;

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
        {heading}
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
        <p style={{ ...sub, margin: 0 }}>{note}</p>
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
                {names?.[s.id] ?? s.name}
              </span>
              <span style={{ ...lbl, color: THEME.accent }}>{s.zoneLabel}</span>
            </span>
            <span style={sub}>
              {s.structure.replace('rest', rest)} · {s.durationLabel} ·{' '}
              {s.rateRangeLabel}
            </span>
            {pendingId === s.id && (
              <span style={{ fontSize: TYPE.bodySm.size, color: THEME.accent }}>
                {loading}
              </span>
            )}
          </button>
        ))}
      </section>
    </>
  );
}
