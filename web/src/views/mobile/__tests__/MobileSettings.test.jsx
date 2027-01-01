import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const backHandlers = [];
vi.mock('../../TrainingSettingsSection.jsx', () => ({ default: () => null }));
vi.mock('../../AdvancedSettingsSection.jsx', () => ({ default: () => null }));
vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => true },
}));
vi.mock('@capacitor/app', () => ({
  App: {
    addListener: (_e, fn) => {
      backHandlers.push(fn);
      return Promise.resolve({ remove: () => {} });
    },
    minimizeApp: () => {},
  },
}));

// The destinations are stubbed: this suite is about the shell, its top bar
// and Settings.
vi.mock('../MobileToday.jsx', () => ({ default: () => <p>TODAY</p> }));
vi.mock('../MobileProgress.jsx', () => ({ default: () => <p>PROGRESS</p> }));
vi.mock('../MobileRecovery.jsx', () => ({ default: () => <p>BODY</p> }));
vi.mock('../MobileTrain.jsx', () => ({ default: () => <p>TRAIN</p> }));
const signOut = vi.hoisted(() => vi.fn());
vi.mock('../../../supabaseClient.js', () => ({
  supabase: { auth: { signOut } },
}));
// SettingsView itself is real; only the panel's Supabase/Strava hooks are not.
vi.mock('../../../components/StravaConnectPanel.jsx', () => ({
  default: () => <div data-testid="strava-panel" />,
}));
// Records the query string it finds on mount: the panel reads its own return.
vi.mock('../../../components/Concept2ConnectPanel.jsx', () => ({
  default: () => (
    <div data-testid="concept2-panel" data-search={window.location.search} />
  ),
}));

import { i18n } from '@lingui/core';
import { messages as en } from '../../../locales/en.po';
import { messages as es } from '../../../locales/es.po';
import { messages as viewsEn } from '../../../locales/views/en.po';
import { messages as viewsEs } from '../../../locales/views/es.po';
import MobileApp from '../MobileApp.jsx';
import MobileSettings from '../MobileSettings.jsx';
import { DESTINATIONS } from '../../../constants/destinations.js';
import { THEME } from '../../../constants/theme.js';

const openSettings = async (user) => {
  render(<MobileApp />);
  await user.click(screen.getByRole('button', { name: 'Settings' }));
};
// Tabs are named by their visible label; "Back to Today" also matches /Today/,
// so tab lookups skip the aria-labelled controls.
const tab = (label) =>
  screen
    .getAllByRole('button', { name: new RegExp(label) })
    .find((b) => !b.hasAttribute('aria-label'));
const tabs = () => DESTINATIONS.map((d) => tab(d.label));

// Resets path, search and hash together: the OAuth tests put the outcome in the
// query string, and a leftover one would route every later test to Settings.
const setUrl = (url) => window.history.replaceState(null, '', url);

beforeEach(() => {
  setUrl('/');
  backHandlers.length = 0;
});
afterEach(() => {
  setUrl('/');
});

describe('mobile Settings', () => {
  it('opens from the top bar: heading and Strava panel, Today gone', async () => {
    const user = userEvent.setup();
    await openSettings(user);
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Settings' })
    ).toBeInTheDocument();
    expect(screen.getByText('Integrations')).toBeInTheDocument();
    expect(screen.getByTestId('strava-panel')).toBeInTheDocument();
    expect(screen.queryByText('TODAY')).toBeNull();
    expect(window.location.hash).toBe('#/settings');
  });

  it('keeps the four-tab bar with no tab active', async () => {
    const user = userEvent.setup();
    await openSettings(user);
    const bar = tabs();
    expect(bar).toHaveLength(4);
    for (const t of bar) {
      // The tab bar marks the active tab by colour alone.
      const label = within(t).getByText(/./, { selector: 'span + span' });
      expect(label.style.color, t.textContent).toBe(THEME.textSubtle);
    }
  });

  it('leaves Settings for whichever tab is chosen', async () => {
    const user = userEvent.setup();
    await openSettings(user);
    await user.click(tab('Progress'));
    expect(await screen.findByText('PROGRESS')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Settings' })).toBeNull();
  });

  it('the Back control returns to Today', async () => {
    const user = userEvent.setup();
    await openSettings(user);
    await user.click(
      await screen.findByRole('button', { name: 'Back to Today' })
    );
    expect(screen.getByText('TODAY')).toBeInTheDocument();
    expect(window.location.hash).toBe('#/today');
  });

  it('the hardware back button returns to Today', async () => {
    const user = userEvent.setup();
    await openSettings(user);
    act(() => backHandlers.at(-1)?.());
    expect(await screen.findByText('TODAY')).toBeInTheDocument();
  });

  it('the browser back (a hash change) leaves Settings', async () => {
    const user = userEvent.setup();
    await openSettings(user);
    act(() => {
      window.location.hash = '#/today';
      window.dispatchEvent(new window.Event('hashchange'));
    });
    expect(await screen.findByText('TODAY')).toBeInTheDocument();
  });

  it('the Back control is a 44px target', async () => {
    const user = userEvent.setup();
    await openSettings(user);
    const back = await screen.findByRole('button', { name: 'Back to Today' });
    expect(back).toHaveStyle({ width: '44px', height: '44px' });
  });

  it('carries sign-out as a 44px button', async () => {
    signOut.mockClear();
    const user = userEvent.setup();
    await openSettings(user);
    const button = await screen.findByRole('button', { name: 'Sign out' });
    expect(button).toHaveStyle({ minHeight: '44px' });
    await user.click(button);
    expect(signOut).toHaveBeenCalledTimes(1);
  });

  it('deep-links from #/settings', async () => {
    window.location.hash = '#/settings';
    render(<MobileApp />);
    expect(
      await screen.findByRole('heading', { name: 'Settings' })
    ).toBeInTheDocument();
  });
});

describe('the Strava OAuth return on mobile', () => {
  // strava-oauth-callback redirects to the app root with the outcome in the
  // query string (`searchParams.set`), so it arrives as `/?strava=…`, usually
  // with no hash at all.
  it.each([
    ['no hash', '/?strava=connected'],
    ['a stale #/today', '/?strava=connected#/today'],
    ['#/settings', '/?strava=connected#/settings'],
  ])(
    'lands on Settings with the notice from %s, then cleans the URL',
    async (_label, url) => {
      setUrl(url);
      render(<MobileApp />);
      expect(
        await screen.findByRole('heading', { name: 'Settings' })
      ).toBeInTheDocument();
      expect(screen.queryByText('TODAY')).toBeNull();
      expect(screen.getByRole('status')).toHaveTextContent('Strava connected.');
      expect(window.location.search).toBe('');
      expect(window.location.hash).toBe('#/settings');
    }
  );

  it('reports a cancellation in the same place', async () => {
    setUrl('/?strava=error&reason=denied');
    render(<MobileApp />);
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Strava connection cancelled.'
    );
    expect(window.location.search).toBe('');
  });

  it('shows the notice once: Back then Settings does not replay it', async () => {
    const user = userEvent.setup();
    setUrl('/?strava=connected');
    render(<MobileApp />);
    expect(await screen.findByRole('status')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Back to Today' }));
    await user.click(screen.getByRole('button', { name: 'Settings' }));
    expect(
      screen.getByRole('heading', { name: 'Settings' })
    ).toBeInTheDocument();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('shows no notice on an ordinary visit', async () => {
    const user = userEvent.setup();
    await openSettings(user);
    expect(screen.queryByRole('status')).toBeNull();
  });
});

// The Concept2 Logbook return (#1002 AC1) lands on Settings the same way, and
// the panel still finds its params when it mounts.
describe('the Concept2 OAuth return on mobile', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('lands on Settings with the flag on, the params kept for the panel', async () => {
    vi.stubEnv('VITE_CONCEPT2_ENABLED', 'true');
    setUrl('/?concept2=connected#/today');
    render(<MobileApp />);
    expect(
      await screen.findByRole('heading', { name: 'Settings' })
    ).toBeInTheDocument();
    expect(window.location.hash).toBe('#/settings');
    expect(await screen.findByTestId('concept2-panel')).toHaveAttribute(
      'data-search',
      '?concept2=connected'
    );
  });

  it('is ignored with the flag off', () => {
    setUrl('/?concept2=connected');
    render(<MobileApp />);
    expect(screen.getByText('TODAY')).toBeInTheDocument();
  });
});

describe('focus', () => {
  it('moves to the Settings heading when the screen opens', async () => {
    const user = userEvent.setup();
    await openSettings(user);
    expect(
      await screen.findByRole('heading', { name: 'Settings' })
    ).toHaveFocus();
  });

  it('returns to the Settings button when Back is used', async () => {
    const user = userEvent.setup();
    await openSettings(user);
    await user.click(
      await screen.findByRole('button', { name: 'Back to Today' })
    );
    expect(screen.getByRole('button', { name: 'Settings' })).toHaveFocus();
  });

  it('does not grab the Settings button when Today is reached by a tab', async () => {
    const user = userEvent.setup();
    await openSettings(user);
    await user.click(tab('Progress'));
    await user.click(tab('Today'));
    expect(screen.getByRole('button', { name: 'Settings' })).not.toHaveFocus();
  });
});

describe('Back returns to where Settings was opened', () => {
  it.each([
    ['Train', 'TRAIN', '#/train'],
    ['Progress', 'PROGRESS', '#/progress'],
    ['Body', 'BODY', '#/body'],
  ])(
    'from %s: names it, returns to it and focuses its Settings button',
    async (label, text, hash) => {
      const user = userEvent.setup();
      render(<MobileApp />);
      await user.click(tab(label));
      await user.click(screen.getByRole('button', { name: 'Settings' }));
      await user.click(
        await screen.findByRole('button', { name: `Back to ${label}` })
      );
      expect(screen.getByText(text)).toBeInTheDocument();
      expect(window.location.hash).toBe(hash);
      expect(screen.getByRole('button', { name: 'Settings' })).toHaveFocus();
    }
  );

  it('the hardware back button returns to the origin too', async () => {
    const user = userEvent.setup();
    render(<MobileApp />);
    await user.click(tab('Body'));
    await user.click(screen.getByRole('button', { name: 'Settings' }));
    act(() => backHandlers.at(-1)?.());
    expect(await screen.findByText('BODY')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Settings' })).toHaveFocus();
  });

  it('a #/settings reload returns to Today', async () => {
    const user = userEvent.setup();
    window.location.hash = '#/settings';
    render(<MobileApp />);
    await user.click(
      await screen.findByRole('button', { name: 'Back to Today' })
    );
    expect(screen.getByText('TODAY')).toBeInTheDocument();
  });
});

describe('the destinations are unchanged', () => {
  it('still exports exactly four', () => {
    expect(DESTINATIONS.map((d) => d.id)).toEqual([
      'today',
      'train',
      'progress',
      'body',
    ]);
  });
});

describe('in Spanish', () => {
  it('names Back after the origin tab in Spanish', async () => {
    i18n.load('es', { ...en, ...viewsEn, ...es, ...viewsEs });
    i18n.activate('es');
    const user = userEvent.setup();
    render(<MobileApp />);
    await user.click(tab('Progreso'));
    await user.click(screen.getByRole('button', { name: 'Configuración' }));
    expect(
      await screen.findByRole('button', { name: 'Volver a Progreso' })
    ).toBeInTheDocument();
  });

  it('names the screen, Back and Sign out in Spanish', async () => {
    i18n.load('es', { ...en, ...viewsEn, ...es, ...viewsEs });
    i18n.activate('es');
    window.location.hash = '#/settings';
    render(<MobileApp />);
    expect(
      await screen.findByRole('heading', { name: 'Configuración' })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Volver a Hoy' })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Cerrar sesión' })
    ).toBeInTheDocument();
  });
});

describe('without a returnLabel', () => {
  it('names Back after Today', () => {
    render(<MobileSettings onBack={() => {}} />);
    expect(
      screen.getByRole('button', { name: 'Back to Today' })
    ).toBeInTheDocument();
  });
});
