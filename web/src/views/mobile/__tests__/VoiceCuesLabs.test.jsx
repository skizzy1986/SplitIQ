import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

// Settings now renders the Training and Advanced sections, which need a
// QueryClient; they are not under test here (same mocks as MobileSettings.labs).
vi.mock('../../TrainingSettingsSection.jsx', () => ({ default: () => null }));
vi.mock('../../AdvancedSettingsSection.jsx', () => ({ default: () => null }));
vi.mock('../../../supabaseClient.js', () => ({
  supabase: { auth: { signOut: vi.fn() } },
}));
vi.mock('../../../components/StravaConnectPanel.jsx', () => ({
  default: () => <div data-testid="strava-panel" />,
}));
const unlockCueAudio = vi.hoisted(() => vi.fn());
const playLifecycle = vi.hoisted(() => vi.fn());
const captureError = vi.hoisted(() => vi.fn());
vi.mock('../../../services/cueAudio.js', () => ({ unlockCueAudio }));
vi.mock('../../../services/cueRuntime.js', () => ({ playLifecycle }));
vi.mock('../../../utils/sentry.js', async (importOriginal) => ({
  ...(await importOriginal()),
  captureError,
}));

import { i18n } from '@lingui/core';
import { messages as en } from '../../../locales/en.po';
import { messages as es } from '../../../locales/es.po';
import { messages as viewsEn } from '../../../locales/views/en.po';
import { messages as viewsEs } from '../../../locales/views/es.po';
import MobileSettings from '../MobileSettings.jsx';
import { readCueVoice, readCuesEnabled } from '../../../utils/cueSettings.js';

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
});
afterEach(() => {
  window.localStorage.clear();
  i18n.activate('en');
});

describe('Settings › Labs › Voice cues (#785)', () => {
  it('is off by default, and turns on and off', async () => {
    const user = userEvent.setup();
    render(<MobileSettings onBack={() => {}} />);
    // The Labs block is lazy-loaded, so wait for it to arrive.
    const box = await screen.findByRole('checkbox', {
      name: /Voice cues \(beta\)/,
    });
    expect(box).not.toBeChecked();
    await user.click(box);
    expect(box).toBeChecked();
    expect(readCuesEnabled()).toBe(true);
    await user.click(box);
    expect(readCuesEnabled()).toBe(false);
  });

  it('chooses the voice and remembers it', async () => {
    const user = userEvent.setup();
    render(<MobileSettings onBack={() => {}} />);
    expect(await screen.findByRole('radio', { name: 'Dry' })).toBeChecked();
    await user.click(screen.getByRole('radio', { name: 'Technical' }));
    expect(screen.getByRole('radio', { name: 'Technical' })).toBeChecked();
    expect(readCueVoice()).toBe('technical');
  });

  it('plays a test cue, unlocking the audio inside the tap', async () => {
    const user = userEvent.setup();
    playLifecycle.mockResolvedValue('started');
    window.localStorage.setItem('splitiq.cues.voice', 'encouraging');
    render(<MobileSettings onBack={() => {}} />);
    await user.click(
      await screen.findByRole('button', { name: 'Play a test cue' })
    );
    expect(unlockCueAudio).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(playLifecycle).toHaveBeenCalledWith('test', 'encouraging')
    );
    expect(
      await screen.findByText(/Did your music keep going/)
    ).toBeInTheDocument();
  });

  it('says so when the cue cannot play', async () => {
    const user = userEvent.setup();
    playLifecycle.mockResolvedValue('failed');
    render(<MobileSettings onBack={() => {}} />);
    await user.click(
      await screen.findByRole('button', { name: 'Play a test cue' })
    );
    expect(
      await screen.findByText(/Couldn.t play the cue/)
    ).toBeInTheDocument();
  });

  it('reports a player that fails to load, and says so', async () => {
    const user = userEvent.setup();
    // The runtime chunk fails to load: its import throws.
    vi.doMock('../../../services/cueRuntime.js', () => {
      throw new Error('chunk failed to load');
    });
    vi.resetModules();
    try {
      const { default: Settings } = await import('../MobileSettings.jsx');
      render(<Settings onBack={() => {}} />);
      await user.click(
        await screen.findByRole('button', { name: 'Play a test cue' })
      );
      expect(
        await screen.findByText(/Couldn.t play the cue/)
      ).toBeInTheDocument();
      expect(captureError).toHaveBeenCalledTimes(1);
      expect(captureError).toHaveBeenCalledWith(expect.any(Error), {
        source: 'VoiceCuesLabs',
      });
    } finally {
      vi.doMock('../../../services/cueRuntime.js', () => ({ playLifecycle }));
      vi.resetModules();
    }
  });

  it('reads in Spanish, with the clips staying English', async () => {
    i18n.load('es', { ...en, ...viewsEn, ...es, ...viewsEs });
    i18n.activate('es');
    render(<MobileSettings onBack={() => {}} />);
    expect(
      await screen.findByRole('checkbox', {
        name: /Indicaciones de voz \(beta\)/,
      })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', {
        name: 'Reproducir una indicación de prueba',
      })
    ).toBeInTheDocument();
  });
});
