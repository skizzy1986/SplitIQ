import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { I18nProvider } from '@lingui/react';
import { i18n } from '@lingui/core';
import '../../../i18n/views.js';

vi.mock('../../../supabaseClient.js', () => ({ supabase: {} }));
vi.mock('../../../hooks/useSessions.js', () => ({
  useSessions: () => ({ data: [], isLoading: false }),
}));
vi.mock('../../../hooks/useEasyBand.js', () => ({
  useEasyBand: () => null,
}));

import MobileTrain from '../MobileTrain.jsx';
import {
  LIVE_ERG_FLAG_KEY,
  LIVE_ERG_FLAG_ON,
} from '../../../live-erg/liveErgFlag.js';
import { CUES_ENABLED_KEY } from '../../../utils/cueSettings.js';

function renderTrain(props = {}) {
  const qc = new QueryClient();
  return render(
    <QueryClientProvider client={qc}>
      <I18nProvider i18n={i18n}>
        <MobileTrain
          mode={props.mode ?? null}
          onMode={props.onMode ?? vi.fn()}
        />
      </I18nProvider>
    </QueryClientProvider>
  );
}

describe('MobileTrain — Story Sessions gating (#987 AC 1)', () => {
  beforeEach(() => {
    window.localStorage.clear();
    i18n.activate('en');
  });
  afterEach(() => {
    cleanup();
    window.localStorage.clear();
  });

  it('shows Story Sessions Episode 01 card with Dry voice when both beta switches are on and Erg chip is selected', async () => {
    window.localStorage.setItem(LIVE_ERG_FLAG_KEY, LIVE_ERG_FLAG_ON);
    window.localStorage.setItem(CUES_ENABLED_KEY, '1');
    renderTrain();
    // StorySessions loads lazily (#987 phone first load), so wait for it.
    expect(await screen.findByTestId('story-sessions')).toBeVisible();
    expect(screen.getByText('The Flywheel Complaint')).toBeVisible();
    expect(screen.getByTestId('story-voice-badge')).toHaveTextContent(
      'Dry voice'
    );

    // Switching to Strength chip hides Story Sessions
    fireEvent.click(screen.getByRole('button', { name: 'Strength' }));
    expect(screen.queryByTestId('story-sessions')).not.toBeInTheDocument();
  });

  it('hides Story Sessions when either beta switch is off', () => {
    window.localStorage.setItem(LIVE_ERG_FLAG_KEY, LIVE_ERG_FLAG_ON);
    renderTrain();
    expect(screen.queryByTestId('story-sessions')).not.toBeInTheDocument();
    cleanup();

    window.localStorage.clear();
    window.localStorage.setItem(CUES_ENABLED_KEY, '1');
    renderTrain();
    expect(screen.queryByTestId('story-sessions')).not.toBeInTheDocument();
  });

  it('launches Story Player directly via mode="story" instead of mode="erg" (#1000 AC 1)', async () => {
    window.localStorage.setItem(LIVE_ERG_FLAG_KEY, LIVE_ERG_FLAG_ON);
    window.localStorage.setItem(CUES_ENABLED_KEY, '1');
    const onMode = vi.fn();
    renderTrain({ onMode });
    await screen.findByTestId('story-sessions');
    fireEvent.click(screen.getByRole('button', { name: 'Start' }));
    expect(onMode).toHaveBeenCalledWith('story');
    expect(onMode).not.toHaveBeenCalledWith('erg');
  });
});
