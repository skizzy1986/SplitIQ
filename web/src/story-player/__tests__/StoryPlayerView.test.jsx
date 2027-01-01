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
import { messages as storyEs } from '../../locales/story/es.po';
import {
  clearBeatSession,
  getBeatSession,
  setBeatCheckState,
} from '../../services/beatSessionState.js';
import {
  LIVE_ERG_FLAG_KEY,
  LIVE_ERG_FLAG_ON,
} from '../../live-erg/liveErgFlag.js';
import { CUES_ENABLED_KEY } from '../../utils/cueSettings.js';

const cancelScriptMock = vi.hoisted(() => vi.fn());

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
      cancelScript: cancelScriptMock,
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
import { playStoryTail } from '../../services/cueRuntime.js';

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
    vi.spyOn(window, 'confirm').mockReturnValue(true);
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
    vi.restoreAllMocks();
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
    expect(pm5Mock.reset).toHaveBeenCalledTimes(1);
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
  it('protects a finished summary from Connect and rejects an empty save', async () => {
    pm5Mock.status = 'finished';
    pm5Mock.summary = { elapsedTime: 0, distance: 0, avgWatts: 0 };
    renderPlayer();
    expect(screen.getByTestId('story-connect-pm5-btn')).toBeDisabled();
    expect(screen.getByTestId('story-save-btn')).toBeDisabled();
    fireEvent.click(screen.getByTestId('story-connect-pm5-btn'));
    fireEvent.click(screen.getByTestId('story-save-btn'));
    expect(pm5Mock.connect).not.toHaveBeenCalled();
    expect(supabaseMock.insert).not.toHaveBeenCalled();
    expect(queueMock.addToQueue).not.toHaveBeenCalled();
  });
  it('retains a finished summary across disconnect and queues real work offline', async () => {
    pm5Mock.status = 'finished';
    pm5Mock.summary = { elapsedTime: 400, distance: 1520, avgWatts: 130 };
    const { rerender } = renderPlayer();
    pm5Mock.status = 'idle';
    supabaseMock.getUser.mockRejectedValueOnce(new Error('offline'));
    rerender(
      <QueryClientProvider client={new QueryClient()}>
        <I18nProvider i18n={i18n}>
          <StoryPlayerView onExit={vi.fn()} />
        </I18nProvider>
      </QueryClientProvider>
    );
    expect(screen.getByTestId('story-verdict-stage')).toBeVisible();
    expect(screen.getByTestId('story-connect-pm5-btn')).toBeDisabled();
    await act(async () =>
      fireEvent.click(screen.getByTestId('story-save-btn'))
    );
    expect(queueMock.addToQueue).toHaveBeenCalledWith(
      expect.objectContaining({ distance_m: 1520 })
    );
    expect(screen.getByTestId('story-save-queued')).toBeVisible();
  });
  it('keeps the live view after a pause and advances phone recovery without packets', async () => {
    vi.useFakeTimers();
    try {
      pm5Mock.status = 'rowing';
      pm5Mock.metrics = {
        elapsedTime: 0,
        distance: 0,
        workoutState: 1,
        rowingState: 1,
        strokeRate: 19,
      };
      const qc = new QueryClient();
      const tree = () => (
        <QueryClientProvider client={qc}>
          <I18nProvider i18n={i18n}>
            <StoryPlayerView onExit={vi.fn()} />
          </I18nProvider>
        </QueryClientProvider>
      );
      const { rerender } = render(tree());
      pm5Mock.metrics = {
        ...pm5Mock.metrics,
        elapsedTime: 1,
        distance: 4,
        rowingState: 0,
      };
      rerender(tree());
      expect(screen.getByTestId('story-live-stage')).toBeVisible();
      pm5Mock.metrics = {
        ...pm5Mock.metrics,
        elapsedTime: 720,
        distance: 2800,
        rowingState: 1,
      };
      rerender(tree());
      expect(screen.getByTestId('story-flywheel-dial')).toHaveTextContent(
        'Recovery'
      );
      act(() => vi.advanceTimersByTime(30500));
      expect(screen.getByTestId('story-flywheel-dial')).toHaveTextContent(
        '0:30'
      );
      act(() => vi.advanceTimersByTime(30000));
      expect(screen.getByTestId('story-flywheel-dial')).toHaveTextContent(
        'Interval 2 of 3'
      );
      pm5Mock.metrics = {
        ...pm5Mock.metrics,
        elapsedTime: 781,
        distance: 2810,
      };
      rerender(tree());
      pm5Mock.metrics = {
        ...pm5Mock.metrics,
        elapsedTime: 1501,
        distance: 5610,
      };
      rerender(tree());
      expect(screen.getByTestId('story-flywheel-dial')).toHaveTextContent(
        'Recovery'
      );
      act(() => vi.advanceTimersByTime(60500));
      expect(screen.getByTestId('story-flywheel-dial')).toHaveTextContent(
        'Interval 3 of 3'
      );
      pm5Mock.metrics = {
        ...pm5Mock.metrics,
        elapsedTime: 1562,
        distance: 5620,
      };
      rerender(tree());
      pm5Mock.metrics = {
        ...pm5Mock.metrics,
        elapsedTime: 2282,
        distance: 8420,
      };
      rerender(tree());
      expect(pm5Mock.finish).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
  it('advances from warm-up through the third interval into cool-down before finishing', () => {
    vi.useFakeTimers();
    try {
      const qc = new QueryClient();
      const tree = () => (
        <QueryClientProvider client={qc}>
          <I18nProvider i18n={i18n}>
            <StoryPlayerView onExit={vi.fn()} />
          </I18nProvider>
        </QueryClientProvider>
      );
      const { rerender } = render(tree());
      fireEvent.click(screen.getByTestId('story-warmup-300'));
      fireEvent.click(screen.getByTestId('story-cooldown-300'));
      pm5Mock.status = 'rowing';
      const sample = (elapsedTime, distance) => {
        pm5Mock.metrics = {
          elapsedTime,
          distance,
          workoutState: 1,
          rowingState: 1,
          strokeRate: 19,
        };
        rerender(tree());
      };
      sample(0, 0);
      sample(300, 1000);
      expect(screen.getByTestId('story-flywheel-dial')).toHaveTextContent(
        'Recovery'
      );
      act(() => vi.advanceTimersByTime(60500));
      sample(361, 1010);
      sample(1081, 3810);
      act(() => vi.advanceTimersByTime(60500));
      sample(1142, 3820);
      sample(1862, 6620);
      act(() => vi.advanceTimersByTime(60500));
      sample(1923, 6630);
      sample(2643, 9430);
      expect(screen.getByTestId('story-flywheel-dial')).toHaveTextContent(
        'Cool-down'
      );
      expect(pm5Mock.finish).not.toHaveBeenCalled();
      expect(playStoryTail).toHaveBeenCalledTimes(1);
      sample(2943, 10430);
      expect(pm5Mock.finish).toHaveBeenCalledTimes(1);
      expect(playStoryTail).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
  it('keeps verified checks on manual End when the narrative state clears', () => {
    pm5Mock.status = 'rowing';
    pm5Mock.metrics = {
      elapsedTime: 30,
      distance: 100,
      workoutState: 1,
      rowingState: 1,
    };
    renderPlayer();
    act(() =>
      setBeatCheckState({ entries: {}, results: { c1: 'ok', c2: 'high' } })
    );
    fireEvent.click(screen.getByTestId('story-end-session-btn'));
    act(() => clearBeatSession());
    expect(screen.getByTestId('story-verdict-stage')).toHaveTextContent(
      'Check 1: ok'
    );
    expect(screen.getByTestId('story-verdict-stage')).toHaveTextContent(
      'Check 2: high'
    );
  });
  it.each(['scanning', 'choosing', 'connecting'])(
    'disables Connect while %s',
    (status) => {
      pm5Mock.status = status;
      renderPlayer();
      expect(screen.getByTestId('story-connect-pm5-btn')).toBeDisabled();
      fireEvent.click(screen.getByTestId('story-connect-pm5-btn'));
      expect(pm5Mock.connect).not.toHaveBeenCalled();
    }
  );
  it('does not offer End before work begins', () => {
    renderPlayer();
    fireEvent.click(screen.getByTestId('story-start-workout-btn'));
    expect(screen.getByTestId('story-end-session-btn')).toBeDisabled();
    fireEvent.click(screen.getByTestId('story-end-session-btn'));
    expect(pm5Mock.finish).not.toHaveBeenCalled();
    expect(screen.queryByTestId('story-verdict-stage')).not.toBeInTheDocument();
  });

  it('resets the provider when exiting a saved finish', () => {
    pm5Mock.status = 'finished';
    pm5Mock.saved = 'saved';
    pm5Mock.summary = { elapsedTime: 100, distance: 400 };
    const onExit = vi.fn();
    renderPlayer({ onExit });
    expect(screen.getByTestId('story-connect-pm5-btn')).toBeDisabled();
    fireEvent.click(screen.getByTestId('story-exit-btn'));
    expect(pm5Mock.reset).toHaveBeenCalledOnce();
    expect(onExit).toHaveBeenCalledOnce();
  });
  it('retains work on disconnect, confirms End and clears the narrative', async () => {
    const qc = new QueryClient();
    const tree = () => (
      <QueryClientProvider client={qc}>
        <I18nProvider i18n={i18n}>
          <StoryPlayerView onExit={vi.fn()} />
        </I18nProvider>
      </QueryClientProvider>
    );
    pm5Mock.status = 'connected';
    const { rerender } = render(tree());
    fireEvent.click(screen.getByTestId('story-start-workout-btn'));
    pm5Mock.status = 'rowing';
    pm5Mock.metrics = {
      elapsedTime: 1,
      distance: 4,
      rowingState: 1,
      workoutState: 1,
      strokeRate: 19,
    };
    rerender(tree());
    pm5Mock.metrics = {
      elapsedTime: 91,
      distance: 364,
      rowingState: 1,
      workoutState: 1,
      strokeRate: 19,
    };
    rerender(tree());
    act(() => setBeatCheckState({ entries: {}, results: { c1: 'ok' } }));
    pm5Mock.status = 'idle';
    pm5Mock.metrics = null;
    await act(async () => rerender(tree()));
    expect(screen.getByTestId('story-dial-clock')).toHaveTextContent('10:29');
    const end = screen.getByTestId('story-end-session-btn');
    expect(end).toBeEnabled();
    window.confirm.mockReturnValueOnce(false);
    fireEvent.click(end);
    expect(pm5Mock.finish).not.toHaveBeenCalled();
    fireEvent.click(end);
    expect(pm5Mock.finish).toHaveBeenCalledOnce();
    expect(screen.getByTestId('story-verdict-stage')).toHaveTextContent(
      'Check 1: ok'
    );
    pm5Mock.status = 'finished';
    await act(async () => rerender(tree()));
    expect(getBeatSession().sessionId).toBeNull();
  });

  it('does not carry previous work into a reconnect attempt', async () => {
    const qc = new QueryClient();
    const tree = () => (
      <QueryClientProvider client={qc}>
        <I18nProvider i18n={i18n}>
          <StoryPlayerView onExit={vi.fn()} />
        </I18nProvider>
      </QueryClientProvider>
    );
    pm5Mock.status = 'connected';
    const { rerender } = render(tree());
    fireEvent.click(screen.getByTestId('story-start-workout-btn'));
    pm5Mock.status = 'rowing';
    pm5Mock.metrics = {
      elapsedTime: 91,
      distance: 364,
      rowingState: 1,
      workoutState: 1,
    };
    rerender(tree());
    pm5Mock.status = 'idle';
    pm5Mock.metrics = null;
    rerender(tree());
    window.confirm.mockReturnValueOnce(false);
    fireEvent.click(screen.getByTestId('story-connect-pm5-btn'));
    expect(pm5Mock.connect).not.toHaveBeenCalled();
    expect(window.confirm).toHaveBeenLastCalledWith(
      'Connect PM5 · Discard 364 m?'
    );
    expect(screen.getByTestId('story-end-session-btn')).toBeEnabled();
    act(() => {
      i18n.load('es', storyEs);
      i18n.activate('es');
    });
    window.confirm.mockReturnValueOnce(false);
    fireEvent.click(screen.getByTestId('story-connect-pm5-btn'));
    expect(window.confirm).toHaveBeenLastCalledWith(
      'Conectar PM5 · Descartar 364 m?'
    );
    fireEvent.click(screen.getByTestId('story-connect-pm5-btn'));
    expect(pm5Mock.connect).toHaveBeenCalledOnce();
    expect(screen.getByTestId('story-end-session-btn')).toBeDisabled();
    fireEvent.click(screen.getByTestId('story-end-session-btn'));
    expect(pm5Mock.finish).not.toHaveBeenCalled();
  });
  it('direct pull cancels preview before live narration', async () => {
    const { playScriptIntent } = await import('../../services/cueRuntime.js');
    vi.useFakeTimers();
    try {
      const qc = new QueryClient();
      const tree = () => (
        <QueryClientProvider client={qc}>
          <I18nProvider i18n={i18n}>
            <StoryPlayerView onExit={vi.fn()} />
          </I18nProvider>
        </QueryClientProvider>
      );
      pm5Mock.status = 'connected';
      const { rerender } = render(tree());
      fireEvent.click(screen.getByTestId('story-preview-btn'));
      expect(screen.getByTestId('story-preview-panel')).toBeVisible();
      await act(async () => vi.advanceTimersByTimeAsync(200));
      pm5Mock.status = 'rowing';
      pm5Mock.metrics = {
        elapsedTime: 1,
        distance: 4,
        rowingState: 1,
        workoutState: 1,
        strokeRate: 19,
      };
      await act(async () => rerender(tree()));
      expect(screen.getByTestId('story-live-stage')).toBeVisible();
      expect(cancelScriptMock).toHaveBeenCalled();
      cancelScriptMock.mockClear();
      pm5Mock.status = 'connected';
      pm5Mock.metrics = { ...pm5Mock.metrics, rowingState: 0 };
      await act(async () => rerender(tree()));
      pm5Mock.status = 'rowing';
      pm5Mock.metrics = { ...pm5Mock.metrics, rowingState: 1 };
      await act(async () => rerender(tree()));
      expect(cancelScriptMock).not.toHaveBeenCalled();
      playScriptIntent.mockClear();
      await act(async () => vi.advanceTimersByTimeAsync(16000));
      const ids = playScriptIntent.mock.calls.map(([intent]) => intent.id);
      expect(ids.filter((id) => id?.startsWith('aud_'))).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });
  it.each([
    [0, 0, '38:00', '38:56'],
    [300, 0, '44:00', '44:16'],
    [0, 300, '43:00', '43:40'],
    [300, 300, '49:00', '49:00'],
    [600, 600, '59:00', '59:00'],
  ])(
    'derives the ready duration for warm-up %i and cool-down %i',
    (warmup, cooldown, total, withAudio) => {
      renderPlayer();
      if (warmup) fireEvent.click(screen.getByTestId(`story-warmup-${warmup}`));
      if (cooldown)
        fireEvent.click(screen.getByTestId(`story-cooldown-${cooldown}`));
      expect(screen.getByTestId('story-dial-clock')).toHaveTextContent(total);
      expect(screen.getByTestId('story-under-dial')).toHaveTextContent(
        `${withAudio} with briefing & finish`
      );
    }
  );

  it('shows the warm-up clock before and after the first stroke', () => {
    const qc = new QueryClient();
    const tree = () => (
      <QueryClientProvider client={qc}>
        <I18nProvider i18n={i18n}>
          <StoryPlayerView onExit={vi.fn()} />
        </I18nProvider>
      </QueryClientProvider>
    );
    pm5Mock.status = 'connected';
    pm5Mock.metrics = {
      elapsedTime: 0,
      distance: 0,
      workoutState: 0,
      rowingState: 0,
    };
    const { rerender } = render(tree());
    fireEvent.click(screen.getByTestId('story-warmup-300'));
    fireEvent.click(screen.getByTestId('story-start-workout-btn'));
    expect(screen.getByTestId('story-dial-label')).toHaveTextContent('Warm-up');
    expect(screen.getByTestId('story-dial-clock')).toHaveTextContent('5:00');
    pm5Mock.status = 'rowing';
    pm5Mock.metrics = {
      elapsedTime: 1,
      distance: 4,
      workoutState: 1,
      rowingState: 1,
      strokeRate: 19,
    };
    rerender(tree());
    pm5Mock.metrics = { ...pm5Mock.metrics, elapsedTime: 30, distance: 100 };
    rerender(tree());
    expect(screen.getByTestId('story-dial-clock')).toHaveTextContent('4:30');
  });
});
