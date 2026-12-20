import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { I18nProvider } from '@lingui/react';
import { i18n } from '@lingui/core';
import {
  clearBeatSession,
  getBeatSession,
} from '../../services/beatSessionState.js';
import {
  LIVE_ERG_FLAG_KEY,
  LIVE_ERG_FLAG_ON,
} from '../../live-erg/liveErgFlag.js';
import { CUES_ENABLED_KEY } from '../../utils/cueSettings.js';

const pm5Mock = vi.hoisted(() => ({
  status: 'idle',
  metrics: null,
  summary: null,
  connect: vi.fn(),
  reset: vi.fn(),
  finish: vi.fn(),
  simulated: false,
  saved: null,
  markSaved: vi.fn(),
  monitors: [],
  scanPhase: 'idle',
  connectingId: null,
  locationOff: false,
  choose: vi.fn(),
  retryScan: vi.fn(),
  cancelScan: vi.fn(),
  errorCode: null,
}));

const anchorsMock = vi.hoisted(() => ({
  cp: 200,
  cpAvailable: true,
}));

const supabaseMock = vi.hoisted(() => ({
  getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'u1' } } }),
  insert: vi.fn().mockResolvedValue({ error: null }),
}));

const queueMock = vi.hoisted(() => ({
  addToQueue: vi.fn().mockReturnValue(true),
}));

vi.mock('../../hooks/usePM5.js', () => ({
  usePM5: () => pm5Mock,
}));
vi.mock('../../hooks/useAnchors.js', () => ({
  useAnchors: () => anchorsMock,
}));
vi.mock('../../hooks/useOfflineQueue.js', () => ({
  useOfflineQueue: () => ({ addToQueue: queueMock.addToQueue, pending: 0 }),
}));
vi.mock('../../hooks/useSessionOwner.js', () => ({
  useSessionOwner: () => 'u1',
}));
vi.mock('../../hooks/useScreenWakeLock.js', () => ({
  useScreenWakeLock: () => {},
}));
vi.mock('../../supabaseClient.js', () => ({
  supabase: {
    auth: { getUser: (...a) => supabaseMock.getUser(...a) },
    from: () => ({ insert: (...a) => supabaseMock.insert(...a) }),
  },
}));
vi.mock('../../services/cueAudio.js', () => ({
  unlockCueAudio: vi.fn(),
}));
vi.mock('../../services/cueRuntime.js', () => ({
  getCueRuntime: () => ({
    player: {
      cancelAll: vi.fn(),
      cancelScript: vi.fn(),
      clearPending: vi.fn(),
      setMuted: vi.fn(),
      isMuted: () => false,
      hasScriptActivity: () => false,
    },
  }),
  playLifecycle: vi.fn().mockResolvedValue('started'),
  playScriptIntent: vi.fn().mockResolvedValue('started'),
  playStoryTail: vi.fn().mockResolvedValue('started'),
  warmScriptClips: vi.fn(),
}));

import StoryPlayerView from '../StoryPlayerView.jsx';

function renderPlayer(props = {}) {
  const qc = new QueryClient();
  return render(
    <QueryClientProvider client={qc}>
      <I18nProvider i18n={i18n}>
        <StoryPlayerView onExit={vi.fn()} {...props} />
      </I18nProvider>
    </QueryClientProvider>
  );
}

describe('StoryPlayerView (#1000)', () => {
  beforeEach(() => {
    clearBeatSession();
    vi.clearAllMocks();
    window.localStorage.setItem(LIVE_ERG_FLAG_KEY, LIVE_ERG_FLAG_ON);
    window.localStorage.setItem(CUES_ENABLED_KEY, '1');
    i18n.activate('en');
    Object.assign(pm5Mock, {
      status: 'idle',
      metrics: null,
      summary: null,
      simulated: false,
      saved: null,
      scanPhase: 'idle',
    });
    anchorsMock.cp = 200;
    anchorsMock.cpAvailable = true;
    supabaseMock.getUser.mockResolvedValue({ data: { user: { id: 'u1' } } });
    supabaseMock.insert.mockResolvedValue({ error: null });
  });

  afterEach(() => {
    cleanup();
    clearBeatSession();
    window.localStorage.clear();
  });

  it('renders ready hero, flywheel dial, warm-up/cool-down toggles, % CP slider, and modals (AC 2, AC 7, AC 8)', () => {
    renderPlayer();
    expect(screen.getByTestId('story-player-view')).toBeVisible();
    expect(screen.getByTestId('story-flywheel-dial')).toBeVisible();
    expect(screen.getByTestId('story-effort-readout')).toHaveTextContent(
      '63% CP · 126 W'
    );

    // Toggle 5 min warm-up and 5 min cool-down
    fireEvent.click(screen.getByTestId('story-warmup-300'));
    fireEvent.click(screen.getByTestId('story-cooldown-300'));
    expect(screen.getByTestId('story-stats')).toHaveTextContent(
      '5 min warm-up'
    );
    expect(screen.getByTestId('story-stats')).toHaveTextContent(
      '5 min cool-down'
    );

    // Adjust % CP via +5% nudge
    fireEvent.click(screen.getByTestId('story-effort-plus'));
    expect(screen.getByTestId('story-effort-readout')).toHaveTextContent(
      '68% CP · 136 W'
    );

    // Open Cue sheet and How it works modals
    fireEvent.click(screen.getByTestId('story-cue-sheet-btn'));
    expect(screen.getByTestId('story-modal-sheet')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByTestId('story-modal-sheet')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('story-how-it-works-btn'));
    expect(screen.getByTestId('story-modal-guide')).toBeVisible();
  });

  it('starts live workout on Start workout, shows live PM5 telemetry, and scales % CP live without clearing beat session (AC 3, AC 5, AC 8)', () => {
    pm5Mock.status = 'connected';
    pm5Mock.metrics = {
      watts: 130,
      pace500: 13500,
      strokeRate: 19,
      heartRate: 142,
      elapsedTime: 10,
      distance: 40,
      rowingState: 0,
    };
    renderPlayer();
    fireEvent.click(screen.getByTestId('story-start-workout-btn'));

    expect(getBeatSession().plannerStarted).toBe(true);
    expect(screen.getByTestId('story-live-stage')).toBeVisible();
    expect(screen.getByTestId('story-metric-watts')).toHaveTextContent('130');
    expect(screen.getByTestId('story-metric-spm')).toHaveTextContent('19');
    expect(screen.getByTestId('story-metric-hr')).toHaveTextContent('142');
    // pace500 is in 0.01 s units: 13500 -> 2:15.0 /500m (AC 3)
    expect(screen.getByTestId('story-metric-pace')).toHaveTextContent('2:15.0');

    // Rotor spin follows stroke rate: 95 / 19 spm = 5.00 s per turn (AC 3)
    const rotor = () =>
      screen.getByTestId('story-flywheel-dial').querySelector('.sp-rotor-spin');
    expect(rotor().style.getPropertyValue('--sp-spin-dur')).toBe('5.00s');

    // Slide % CP live mid-session -> updates target watts immediately without wiping story
    fireEvent.change(screen.getByTestId('story-effort-slider'), {
      target: { value: '75' },
    });
    expect(screen.getByTestId('story-effort-readout')).toHaveTextContent(
      '75% CP · 150 W'
    );
    expect(getBeatSession().sessionId).toBe('story_ep01_dry');
  });

  it('shows live /500m pace and speeds the flywheel rotor up as stroke rate rises (AC 3)', () => {
    pm5Mock.status = 'rowing';
    pm5Mock.metrics = {
      watts: 126,
      pace500: 13500,
      strokeRate: 19,
      heartRate: 140,
      elapsedTime: 60,
      distance: 220,
      rowingState: 1,
    };
    const { rerender } = renderPlayer();
    expect(screen.getByTestId('story-live-stage')).toBeVisible();
    expect(screen.getByTestId('story-metric-pace')).toHaveTextContent('2:15.0');
    const rotor = () =>
      screen.getByTestId('story-flywheel-dial').querySelector('.sp-rotor-spin');
    // 95 / 19 spm = 5.00 s
    expect(rotor().style.getPropertyValue('--sp-spin-dur')).toBe('5.00s');
    expect(rotor().getAttribute('data-paused')).toBe('false');

    // Faster stroke rate: 95 / 30 spm = 3.17 s, and pace 2:05.0 /500m
    pm5Mock.metrics = {
      ...pm5Mock.metrics,
      pace500: 12500,
      strokeRate: 30,
      elapsedTime: 90,
    };
    const qc = new QueryClient();
    rerender(
      <QueryClientProvider client={qc}>
        <I18nProvider i18n={i18n}>
          <StoryPlayerView onExit={vi.fn()} />
        </I18nProvider>
      </QueryClientProvider>
    );
    expect(screen.getByTestId('story-metric-spm')).toHaveTextContent('30');
    expect(screen.getByTestId('story-metric-pace')).toHaveTextContent('2:05.0');
    expect(rotor().style.getPropertyValue('--sp-spin-dur')).toBe('3.17s');
  });

  it('auto-arms briefing and enters live view when PM5 starts rowing directly from ready state (AC 5)', () => {
    pm5Mock.status = 'rowing';
    pm5Mock.metrics = {
      watts: 126,
      pace500: 136,
      strokeRate: 19,
      elapsedTime: 5,
      distance: 20,
      rowingState: 1,
    };
    renderPlayer();
    expect(getBeatSession().plannerStarted).toBe(true);
    expect(screen.getByTestId('story-live-stage')).toBeVisible();
  });

  it('displays calm warm-up ramp guide with zero miss badges during warm-up (AC 9)', () => {
    pm5Mock.status = 'connected';
    pm5Mock.metrics = {
      watts: 85,
      pace500: 145,
      strokeRate: 18,
      elapsedTime: 0,
      distance: 0,
      rowingState: 0,
    };
    renderPlayer();
    fireEvent.click(screen.getByTestId('story-warmup-300'));
    fireEvent.click(screen.getByTestId('story-start-workout-btn'));
    expect(screen.getByTestId('story-target-guide')).toHaveTextContent(
      /Warm-up guide · 88 W/
    );
    expect(screen.getByTestId('story-dial-foot')).toHaveTextContent(
      '88 → 120 W'
    );
  });

  it('prompts before exiting a connected session and leaves on confirm (AC 1)', () => {
    pm5Mock.status = 'connected';
    const onExit = vi.fn();
    renderPlayer({ onExit });
    fireEvent.click(screen.getByTestId('story-exit-btn'));
    expect(screen.getByTestId('story-exit-confirm')).toBeVisible();
    expect(onExit).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('story-exit-confirm-leave'));
    expect(onExit).toHaveBeenCalledTimes(1);
    expect(getBeatSession().sessionId).toBeNull();
  });

  it('saves real finished Story session to Supabase and hides Save on simulated pieces (AC 11)', async () => {
    pm5Mock.status = 'finished';
    pm5Mock.summary = { elapsedTime: 2280, distance: 8400, avgWatts: 128 };
    renderPlayer();
    expect(screen.getByTestId('story-verdict-stage')).toBeVisible();
    await act(async () => {
      fireEvent.click(screen.getByTestId('story-save-btn'));
    });
    expect(supabaseMock.insert).toHaveBeenCalledTimes(1);
    expect(supabaseMock.insert.mock.calls[0][0]).toMatchObject({
      type: 'erg',
      distance_m: 8400,
      avg_watts: 128,
      source: 'bluetooth',
      status: 'logged',
    });
    expect(screen.getByTestId('story-save-saved')).toBeVisible();

    cleanup();
    pm5Mock.simulated = true;
    renderPlayer();
    expect(screen.queryByTestId('story-save-btn')).not.toBeInTheDocument();
    expect(screen.getByTestId('story-done-btn')).toBeVisible();
  });

  it('calibrated: a valid rowing CP shows the % CP controls, CP-derived watt targets and the ramp guide', () => {
    anchorsMock.cp = 200;
    anchorsMock.cpAvailable = true;
    pm5Mock.status = 'connected';
    pm5Mock.metrics = {
      watts: 85,
      pace500: 145,
      strokeRate: 18,
      elapsedTime: 0,
      distance: 0,
      rowingState: 0,
    };
    renderPlayer();
    expect(screen.getByTestId('story-effort-slider')).toBeVisible();
    expect(screen.getByTestId('story-effort-minus')).toBeVisible();
    expect(screen.getByTestId('story-effort-plus')).toBeVisible();
    expect(screen.getByText('Effort (% CP)')).toBeVisible();
    expect(screen.getByTestId('story-stats')).toHaveTextContent('UT2 · 126 W');
    fireEvent.click(screen.getByTestId('story-how-it-works-btn'));
    expect(screen.getByTestId('story-modal-guide')).toHaveTextContent(
      'Adjust Effort (% CP)'
    );
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));

    fireEvent.click(screen.getByTestId('story-warmup-300'));
    fireEvent.click(screen.getByTestId('story-start-workout-btn'));
    expect(screen.getByTestId('story-live-effort')).toBeVisible();
    expect(screen.getByTestId('story-target-guide')).toHaveTextContent(
      'Warm-up guide · 88 W'
    );
  });

  it('uncalibrated: no valid rowing CP hides every CP label, % CP control and derived watt target, with no 200 W placeholder, while PM5 watts, rate checks and narration keep working', () => {
    for (const [cp, cpAvailable] of [
      [null, false],
      [0, true],
      [Number.NaN, true],
    ]) {
      cleanup();
      clearBeatSession();
      anchorsMock.cp = cp;
      anchorsMock.cpAvailable = cpAvailable;
      pm5Mock.status = 'connected';
      pm5Mock.metrics = {
        watts: 85,
        pace500: 145,
        strokeRate: 19,
        elapsedTime: 0,
        distance: 0,
        rowingState: 0,
      };
      renderPlayer();

      // Ready state: CP controls, CP labels and derived targets hidden.
      expect(screen.queryByTestId('story-effort-slider')).toBeNull();
      expect(screen.queryByTestId('story-effort-minus')).toBeNull();
      expect(screen.queryByTestId('story-effort-plus')).toBeNull();
      expect(screen.queryByTestId('story-effort-readout')).toBeNull();
      expect(screen.getByTestId('story-pre-controls')).toBeVisible();
      expect(screen.getByTestId('story-warmup-300')).toBeVisible();
      expect(screen.getByTestId('story-stats')).toHaveTextContent('UT2');
      expect(screen.getByTestId('story-stats')).not.toHaveTextContent('W');
      expect(screen.getByTestId('story-dial-foot')).not.toHaveTextContent('W');
      expect(screen.getByTestId('story-player-view')).not.toHaveTextContent(
        /\bCP\b/
      );
      expect(screen.getByTestId('story-player-view')).not.toHaveTextContent(
        '200 W'
      );

      fireEvent.click(screen.getByTestId('story-how-it-works-btn'));
      const guide = screen.getByTestId('story-modal-guide');
      expect(guide).not.toHaveTextContent(/\bCP\b/);
      expect(guide).toHaveTextContent('40-second');
      fireEvent.click(screen.getByRole('button', { name: 'Close' }));

      // Live warm-up: no ramp guide and no live effort slider, but measured
      // PM5 watts, stroke rate, check pills and the caption stage stay.
      fireEvent.click(screen.getByTestId('story-warmup-300'));
      fireEvent.click(screen.getByTestId('story-start-workout-btn'));
      expect(screen.getByTestId('story-live-stage')).toBeVisible();
      expect(screen.queryByTestId('story-live-effort')).toBeNull();
      expect(screen.queryByTestId('story-target-guide')).toBeNull();
      expect(screen.getByTestId('story-dial-foot')).not.toHaveTextContent(
        'guide'
      );
      expect(screen.getByTestId('story-live-caption')).not.toHaveTextContent(
        'guide'
      );
      expect(screen.getByTestId('story-metric-watts')).toHaveTextContent('85');
      expect(screen.getByTestId('story-metric-spm')).toHaveTextContent('19');
      expect(screen.getByTestId('story-readings')).toHaveTextContent('Check 1');
      expect(screen.getByTestId('story-live-caption')).toBeVisible();
      expect(screen.getByTestId('story-player-view')).not.toHaveTextContent(
        /\bCP\b/
      );
      expect(getBeatSession().sessionId).toBe('story_ep01_dry');
    }
  });
});
