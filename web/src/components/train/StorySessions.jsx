import { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useLingui } from '@lingui/react';
import { msg } from '@lingui/core/macro';
import { i18n } from '@lingui/core';
import { messages as storyEn } from '../../locales/story/en.po';
import { registerCatalogs } from '../../i18n/locale.js';
import { THEME } from '../../constants/theme.js';
import { FONT } from '../../constants/type.js';
import { RADIUS, SPACE, TYPE } from '../../constants/tokens.js';
import {
  EP01_AUDITION_CHECKS,
  EP01_AUDITION_MANIFEST,
  EP01_ID,
  EP01_MANIFEST,
  EP01_PACK_TAG,
  buildEp01Workout,
  ep01OfflineUrls,
} from '../../stories/ep01Dry.js';
import { planSignatureOf } from '../../coached/coachedSessions.js';
import { saveWorkout } from '../../live-erg/liveErgFlag.js';
import { selectBeatSession } from '../../services/beatSessionState.js';
import { unlockCueAudio } from '../../services/cueAudio.js';
import {
  getCueRuntime,
  playScriptIntent,
  playStoryTail,
} from '../../services/cueRuntime.js';
import { createBeatState, stepBeats } from '../../utils/beatEngine.js';
import { createCheckState, stepStoryChecks } from '../../utils/storyChecks.js';
import StoryCaptions from '../../live-erg/StoryCaptions.jsx';

// Story Sessions' own words live in a lazy catalog (src/locales/story),
// registered when this lazy module loads, keeping them out of phone first paint.
i18n.load('en', storyEn);
registerCatalogs('dashboard', {
  name: 'story',
  source: storyEn,
  loaders: { es: () => import('../../locales/story/es.po') },
});

const CUES_CACHE = 'cues-v1';

const HEADING = msg({
  message: 'STORY SESSIONS',
  comment: 'Section heading on phone Train, all capitals',
});
const TITLE = msg({
  message: 'The Flywheel Complaint',
  comment: 'Story Session Episode 01 title',
});
const EPISODE = msg({
  message: 'Episode 01',
  comment: 'Story Session episode eyebrow',
});
const STRUCTURE = msg({
  message: '3 × 12:00 · 1:00 rest',
  comment: 'Story Session structure: intervals × length, rest',
});
const DURATION = msg({
  message: '38 min',
  comment: 'Story Session duration',
});
const RATE = msg({
  message: '18–20 spm',
  comment: 'Story Session target stroke rate; spm stays as is',
});
const VOICE_LABEL = msg({
  message: 'Dry voice',
  comment: 'Badge showing the episode plays in the Dry voice throughout',
});
const AUDITION_BTN = msg({
  message: 'Audition',
  comment: 'Button to play the interactive condensed story preview',
});
const STOP_AUDITION_BTN = msg({
  message: 'Stop audition',
  comment: 'Button to stop the interactive story preview',
});
const SIM_RATE_LABEL = msg({
  message: 'Simulated stroke rate',
  comment: 'Label above the stroke-rate buttons during the story audition',
});
const DOWNLOAD_BTN = msg({
  message: 'Download for offline',
  comment: 'Button to pre-cache the story audio pack for offline rowing',
});
const DOWNLOADING_BTN = msg({
  message: 'Downloading…',
  comment: 'Shown while the story audio pack is being cached for offline use',
});
const READY_OFFLINE = msg({
  message: 'Ready offline',
  comment: 'Shown once the story pack and reused clips are cached offline',
});
const DOWNLOAD_FAILED = msg({
  message: 'Download failed — retry',
  comment: 'Shown if caching the story audio pack fails',
});
const START_BTN = msg({
  message: 'Start',
  comment: 'Button to open the dedicated Story Player directly',
});

const AUDITION_RATES = [16, 19, 22];
const AUDITION_CH_LEN = [38, 24, 30];

const sub = {
  fontSize: TYPE.bodySm.size,
  lineHeight: TYPE.bodySm.lineHeight,
  color: THEME.muted,
};
const lbl = {
  fontSize: TYPE.label.size,
  fontWeight: TYPE.label.weight,
  letterSpacing: TYPE.label.letterSpacing,
  color: THEME.muted,
};
const btnBase = {
  minHeight: 40,
  padding: `0 ${SPACE.md}px`,
  borderRadius: RADIUS.sm,
  fontFamily: FONT.sans,
  fontSize: TYPE.bodySm.size,
  fontWeight: 600,
  cursor: 'pointer',
};

function useSessionCp() {
  const { data } = useQuery({
    queryKey: ['sessions'],
    queryFn: () => null,
    enabled: false,
  });
  return data?.anchors?.cp ?? null;
}

export async function isEp01Cached(cacheStorage = globalThis.caches) {
  if (!cacheStorage) return false;
  const urls = ep01OfflineUrls();
  const [storyCache, cuesCache] = await Promise.all([
    cacheStorage.open(EP01_PACK_TAG),
    cacheStorage.open(CUES_CACHE),
  ]);
  const [storyHits, cuesHits] = await Promise.all([
    Promise.all(urls.story.map((u) => storyCache.match(u))),
    Promise.all(urls.cues.map((u) => cuesCache.match(u))),
  ]);
  return storyHits.every(Boolean) && cuesHits.every(Boolean);
}

export async function downloadEp01Offline({
  cacheStorage = globalThis.caches,
  fetchFn = globalThis.fetch,
} = {}) {
  if (!cacheStorage || !fetchFn) {
    throw new Error('Offline cache unavailable');
  }
  const urls = ep01OfflineUrls();
  const [storyCache, cuesCache] = await Promise.all([
    cacheStorage.open(EP01_PACK_TAG),
    cacheStorage.open(CUES_CACHE),
  ]);
  const cacheOne = async (cache, url) => {
    const res = await fetchFn(url);
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
    await cache.put(url, res);
  };
  await Promise.all([
    ...urls.story.map((u) => cacheOne(storyCache, u)),
    ...urls.cues.map((u) => cacheOne(cuesCache, u)),
  ]);
}

export function useStoryAudition(tickMs) {
  const [auditioning, setAuditioning] = useState(false);
  const [simRate, setSimRate] = useState(19);
  const [caption, setCaption] = useState(null);
  const rateRef = useRef(simRate);
  const auditionTimer = useRef(null);
  const stopAudition = useCallback(() => {
    if (auditionTimer.current != null) {
      clearInterval(auditionTimer.current);
      auditionTimer.current = null;
    }
    setAuditioning(false);
    setCaption(null);
    getCueRuntime().player.cancelScript();
  }, []);

  useEffect(() => () => stopAudition(), [stopAudition]);

  const startAudition = () => {
    unlockCueAudio();
    stopAudition();
    setAuditioning(true);
    let engState = createBeatState();
    let chkState = createCheckState(EP01_AUDITION_CHECKS);
    let tickNo = 0;
    const stepS = 0.4;
    let t = 0;
    const chStarts = [
      0,
      AUDITION_CH_LEN[0],
      AUDITION_CH_LEN[0] + AUDITION_CH_LEN[1],
    ];
    const totalS = chStarts[2] + AUDITION_CH_LEN[2];
    const workout = {
      type: 'int',
      ints: AUDITION_CH_LEN.map((w) => ({ work: w, unit: 's', rest: 0 })),
    };

    const tick = () => {
      if (t >= totalS) {
        if (auditionTimer.current != null) {
          clearInterval(auditionTimer.current);
          auditionTimer.current = null;
        }
        playStoryTail(EP01_AUDITION_MANIFEST, {
          onCaption: (c) => {
            setCaption(c);
            if (!c) setAuditioning(false);
          },
        }).then((r) => {
          if (r !== 'started' && r !== 'queued') setAuditioning(false);
        });
        return;
      }
      const intervalNo = t < chStarts[1] ? 1 : t < chStarts[2] ? 2 : 3;
      const baseT = chStarts[intervalNo - 1];
      const tracker = {
        phase: 'work',
        intervalNo,
        base: { t: baseT, d: 0 },
        source: 'phone',
      };
      const sample = {
        elapsedTime: t,
        distance: t * 3.5,
        rowingState: 1,
        strokeRate: rateRef.current,
        strokeRateElapsedTime: t,
      };
      const stepped = stepStoryChecks(chkState, EP01_AUDITION_CHECKS, {
        sample,
        tracker,
      });
      chkState = stepped.state;
      const res = stepBeats(engState, EP01_AUDITION_MANIFEST, {
        sample,
        tracker,
        workout,
        nowMs: t * 1000,
        wallMs: t * 1000,
        checks: stepped.checks,
        events: { connected: true, ready: false },
      });
      engState = res.state;
      for (const intent of res.intents) {
        const cap = intent.caption ?? null;
        if (cap) setCaption(cap);
        playScriptIntent(intent, 'dry', {
          onPartStart: cap ? () => setCaption(cap) : undefined,
        });
      }
      // Integer ticks: t is computed, never accumulated.
      tickNo += 1;
      t = Math.round(tickNo * stepS * 10) / 10;
    };

    tick();
    auditionTimer.current = setInterval(tick, tickMs);
  };

  const setRate = (rate) => {
    rateRef.current = rate;
    setSimRate(rate);
  };
  return {
    auditioning,
    simRate,
    caption,
    setCaption,
    setRate,
    stopAudition,
    startAudition,
  };
}

export default function StorySessions({
  onSelect,
  storage,
  locale,
  cp: cpProp,
  cacheStorage,
  fetchFn,
  tickMs = 200,
}) {
  const { i18n: activeI18n } = useLingui();
  const queriedCp = useSessionCp();
  const cp = cpProp ?? queriedCp;
  const {
    auditioning,
    simRate,
    caption,
    setRate,
    stopAudition,
    startAudition,
  } = useStoryAudition(tickMs);
  const [offlineState, setOfflineState] = useState('idle');

  useEffect(() => {
    let alive = true;
    isEp01Cached(cacheStorage)
      .then((ok) => {
        if (alive && ok) setOfflineState('ready');
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [cacheStorage]);

  const handleDownload = async () => {
    if (offlineState === 'loading') return;
    setOfflineState('loading');
    try {
      await downloadEp01Offline({ cacheStorage, fetchFn });
      setOfflineState('ready');
    } catch {
      setOfflineState('error');
    }
  };

  const handleStart = () => {
    stopAudition();
    unlockCueAudio();
    const workout = buildEp01Workout(cp);
    saveWorkout(workout, storage);
    selectBeatSession(EP01_ID, planSignatureOf(workout), EP01_MANIFEST);
    onSelect();
  };

  const dlLabel =
    offlineState === 'loading'
      ? activeI18n._(DOWNLOADING_BTN)
      : offlineState === 'ready'
        ? activeI18n._(READY_OFFLINE)
        : offlineState === 'error'
          ? activeI18n._(DOWNLOAD_FAILED)
          : activeI18n._(DOWNLOAD_BTN);

  return (
    <section
      aria-labelledby="train-story"
      data-locale={locale ?? activeI18n.locale}
      data-testid="story-sessions"
      style={{ marginTop: SPACE.xl }}
    >
      <div id="train-story" style={{ ...lbl, marginBottom: SPACE.sm }}>
        {activeI18n._(HEADING)}
      </div>
      <div
        data-testid="story-card-ep01"
        style={{
          padding: `${SPACE.md}px ${SPACE.lg}px`,
          borderRadius: RADIUS.md,
          border: `1px solid ${THEME.border}`,
          background: THEME.surface,
        }}
      >
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: SPACE.sm,
          }}
        >
          <span style={lbl}>{activeI18n._(EPISODE)}</span>
          <span
            data-testid="story-voice-badge"
            style={{
              ...lbl,
              color: THEME.accent,
            }}
          >
            {activeI18n._(VOICE_LABEL)}
          </span>
        </div>
        <div
          style={{
            marginTop: 4,
            fontSize: TYPE.body.size,
            fontWeight: 700,
            color: THEME.text,
            fontFamily: FONT.sans,
          }}
        >
          {activeI18n._(TITLE)}
        </div>
        <div style={{ ...sub, marginTop: 4 }}>
          {activeI18n._(STRUCTURE)} · {activeI18n._(DURATION)} ·{' '}
          {activeI18n._(RATE)}
        </div>

        {auditioning && (
          <div
            data-testid="story-audition-panel"
            style={{ marginTop: SPACE.md }}
          >
            <StoryCaptions text={caption} />
            <div style={{ ...lbl, marginBottom: SPACE.xs }}>
              {activeI18n._(SIM_RATE_LABEL)}
            </div>
            <div style={{ display: 'flex', gap: SPACE.xs }}>
              {AUDITION_RATES.map((r) => (
                <button
                  key={r}
                  type="button"
                  aria-pressed={simRate === r}
                  onClick={() => {
                    setRate(r);
                  }}
                  style={{
                    ...btnBase,
                    minHeight: 36,
                    border: `1px solid ${simRate === r ? THEME.accent : THEME.border}`,
                    background: simRate === r ? THEME.raised : THEME.bg,
                    color: simRate === r ? THEME.accent : THEME.text,
                  }}
                >
                  {r} spm
                </button>
              ))}
            </div>
          </div>
        )}

        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: SPACE.sm,
            marginTop: SPACE.md,
          }}
        >
          <button
            type="button"
            onClick={handleStart}
            style={{
              ...btnBase,
              border: 'none',
              background: THEME.accent,
              color: THEME.bg,
            }}
          >
            {activeI18n._(START_BTN)}
          </button>
          <button
            type="button"
            onClick={auditioning ? stopAudition : startAudition}
            style={{
              ...btnBase,
              border: `1px solid ${THEME.border}`,
              background: THEME.raised,
              color: THEME.text,
            }}
          >
            {auditioning
              ? activeI18n._(STOP_AUDITION_BTN)
              : activeI18n._(AUDITION_BTN)}
          </button>
          <button
            type="button"
            onClick={handleDownload}
            disabled={offlineState === 'loading'}
            style={{
              ...btnBase,
              border: `1px solid ${THEME.border}`,
              background: THEME.bg,
              color: offlineState === 'ready' ? THEME.accent : THEME.muted,
            }}
          >
            {dlLabel}
          </button>
        </div>
      </div>
    </section>
  );
}
