import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '../../../i18n/views.js';
import {
  LIVE_ERG_FLAG_KEY,
  LIVE_ERG_FLAG_ON,
  readSavedWorkout,
} from '../../../live-erg/liveErgFlag.js';
import { CUES_ENABLED_KEY } from '../../../utils/cueSettings.js';
import {
  clearBeatSession,
  getBeatSession,
} from '../../../services/beatSessionState.js';

vi.mock('../../../hooks/useSessions.js', () => ({
  useSessions: () => ({ data: [] }),
}));
vi.mock('../../../hooks/useEasyBand.js', () => ({
  useEasyBand: () => null,
}));
vi.mock('../../../supabaseClient.js', () => ({
  supabase: {
    from: () => ({
      select: () => ({
        is: async () => ({
          data: [{ key: 'rowing_cp', value: '200' }],
          error: null,
        }),
      }),
    }),
  },
}));
vi.mock('../../ErgLiveView.jsx', () => ({ default: () => <p>ERG LIVE</p> }));
vi.mock('../../../StrengthLogger.jsx', () => ({
  default: () => <p>STRENGTH LOGGER</p>,
}));

import MobileTrain from '../MobileTrain.jsx';

function renderTrain(onMode = vi.fn()) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  qc.setQueryData(['anchors'], {
    rowing_cp: { key: 'rowing_cp', value: '200' },
  });
  return render(
    <QueryClientProvider client={qc}>
      <MobileTrain mode={null} onMode={onMode} />
    </QueryClientProvider>
  );
}

beforeEach(() => {
  window.localStorage.clear();
  clearBeatSession();
});

afterEach(() => {
  window.localStorage.clear();
  clearBeatSession();
});

describe('MobileTrain — Coached sessions gating & launch', () => {
  it('hides Coached sessions when either beta switch is off', () => {
    const { unmount } = renderTrain();
    expect(screen.queryByTestId('coached-sessions-list')).toBeNull();
    unmount();

    window.localStorage.setItem(LIVE_ERG_FLAG_KEY, LIVE_ERG_FLAG_ON);
    const r2 = renderTrain();
    expect(screen.queryByTestId('coached-sessions-list')).toBeNull();
    r2.unmount();

    window.localStorage.removeItem(LIVE_ERG_FLAG_KEY);
    window.localStorage.setItem(CUES_ENABLED_KEY, '1');
    renderTrain();
    expect(screen.queryByTestId('coached-sessions-list')).toBeNull();
  });

  it('shows all four Coached sessions under Erg when both beta switches are on, and launches erg', async () => {
    window.localStorage.setItem(LIVE_ERG_FLAG_KEY, LIVE_ERG_FLAG_ON);
    window.localStorage.setItem(CUES_ENABLED_KEY, '1');
    const onMode = vi.fn();
    renderTrain(onMode);

    expect(await screen.findByTestId('coached-sessions-list')).toBeTruthy();
    expect(screen.getByText('COACHED SESSIONS')).toBeTruthy();
    expect(screen.getByText('Steady 3 × 12')).toBeTruthy();
    expect(screen.getByText('Threshold 4 × 8')).toBeTruthy();
    expect(screen.getByText('Hard 6 × 3')).toBeTruthy();
    expect(screen.getByText('Step-down 1000/750/500/250')).toBeTruthy();

    fireEvent.click(screen.getByTestId('coached-card-hard'));
    expect(onMode).toHaveBeenCalledWith('erg');
    expect(getBeatSession().sessionId).toBe('hard');
    expect(readSavedWorkout().ints).toHaveLength(6);
    expect(readSavedWorkout().ints[0].rate).toBe(29);
  });
});
