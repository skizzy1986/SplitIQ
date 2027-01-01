import {
  render,
  screen,
  act,
  fireEvent,
  waitFor,
} from '@testing-library/react';
import { __resetLocaleCacheForTests } from '../i18n/locale.js';
import LanguageProvider, { useLanguage } from '../i18n/LanguageProvider.jsx';
import '../i18n/dashboard.js';

vi.mock('../hooks/useSessions.js', () => ({
  useSessions: () => ({
    data: [],
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
  }),
}));
vi.mock('../utils/sentry.js', () => ({ captureError: vi.fn() }));
vi.mock('../hooks/useTSSHistory.js', () => ({
  useTSSHistory: () => ({ data: [], isLoading: false, isError: false }),
}));
vi.mock('../views/OverviewView.jsx', () => ({ default: () => null }));
// Surfaces the notice App hands down, so the test reads App's own output.
vi.mock('../views/SettingsView.jsx', () => ({
  default: ({ notice }) => <p data-testid="notice">{notice?.text}</p>,
}));

import App from '../App.jsx';

function Switch() {
  const { setLang } = useLanguage();
  return (
    <button type="button" onClick={() => setLang('es')}>
      to-es
    </button>
  );
}

async function mountAt(hash) {
  window.history.replaceState(null, '', `/${hash}`);
  await act(async () => {
    render(
      <LanguageProvider product="dashboard">
        <Switch />
        <App />
      </LanguageProvider>
    );
  });
}

// The switch resolves after the catalog's dynamic import, a macrotask later.
async function toSpanish() {
  fireEvent.click(screen.getByRole('button', { name: 'to-es' }));
  await waitFor(() =>
    expect(document.documentElement.getAttribute('lang')).toBe('es-CO')
  );
}

beforeEach(() => {
  __resetLocaleCacheForTests();
  window.localStorage.clear();
});

afterEach(() => {
  window.history.replaceState(null, '', '/');
});

describe('App in Spanish after a runtime switch', () => {
  it('re-reads the Strava callback notice in the new language', async () => {
    await mountAt('#/settings?strava=connected');
    const notice = await screen.findByTestId('notice');
    expect(notice).toHaveTextContent(/^Strava connected\./);

    await toSpanish();
    expect(screen.getByTestId('notice')).toHaveTextContent(
      /^Strava conectado\./
    );
    expect(screen.getByTestId('notice')).not.toHaveTextContent(
      /Strava connected/
    );
  });

  it('re-reads a failed callback, reason included', async () => {
    await mountAt('#/settings?strava=error&reason=state');
    expect(await screen.findByTestId('notice')).toHaveTextContent(
      /^Strava could not be connected\. The connection link had expired/
    );

    await toSpanish();
    expect(screen.getByTestId('notice')).not.toHaveTextContent(
      /could not be connected|connection link/
    );
  });

  it('translates the desktop footer and keeps the brand names', async () => {
    await mountAt('');
    expect(
      screen.getByText(/^Tap any session to expand · Share Concept2 links/)
    ).toBeInTheDocument();

    await toSpanish();
    const footer = screen.getByText(/^Toca cualquier sesión/);
    expect(footer).toHaveTextContent(/Concept2/);
    expect(footer).toHaveTextContent(/Fitbod/);
    expect(screen.queryByText(/Tap any session/)).toBeNull();
  });
  it('routes search callbacks to canonical Settings and spends the notice after leaving', async () => {
    window.history.replaceState(
      null,
      '',
      '/?strava=connected&keep=yes#/today/calendar'
    );
    await act(async () => {
      render(<App />);
    });
    expect(await screen.findByTestId('notice')).toHaveTextContent(
      /^Strava connected/
    );
    expect(window.location.search).toBe('?keep=yes');
    expect(window.location.hash).toBe('#/settings');
    fireEvent.click(screen.getByRole('button', { name: 'Today', exact: true }));
    fireEvent.click(
      screen.getByRole('button', { name: 'Settings', exact: true })
    );
    expect(await screen.findByTestId('notice')).toBeEmptyDOMElement();
  });
});

// The Concept2 Logbook return (#1002 AC1) opens Settings; the params stay in
// the URL for Concept2ConnectPanel, which reads and clears its own.
describe('the Concept2 OAuth return on desktop', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('lands on Settings with the flag on, leaving the params for the panel', async () => {
    vi.stubEnv('VITE_CONCEPT2_ENABLED', 'true');
    window.history.replaceState(
      null,
      '',
      '/?concept2=connected#/today/calendar'
    );
    await act(async () => {
      render(<App />);
    });
    expect(await screen.findByTestId('notice')).toBeInTheDocument();
    expect(window.location.hash).toBe('#/settings');
    expect(window.location.search).toBe('?concept2=connected');
  });

  it('is ignored with the flag off', async () => {
    window.history.replaceState(null, '', '/?concept2=connected#/today');
    await act(async () => {
      render(<App />);
    });
    expect(screen.queryByTestId('notice')).toBeNull();
  });
});
