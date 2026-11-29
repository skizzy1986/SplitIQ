import { render, screen } from '@testing-library/react';

// What the test is for (#467): /squat and /row must not download the
// dashboard's bootstrap: the react-query client, the Android Bluetooth shim or
// the local-notifications plugin. A mock's factory only runs if something
// imports the module, so its spy records exactly that. No QueryClientProvider
// sits above RouteRoot here, which is also how production now renders a tool.
// Registered before each test and unmocked after, as in RouteRoot.test.jsx.
const mocks = vi.hoisted(() => ({
  queryImported: vi.fn(),
  notificationsImported: vi.fn(),
  bluetoothImported: vi.fn(),
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => false },
}));
vi.mock('../utils/sentry.js', () => ({ captureError: vi.fn() }));
vi.mock('../squat/hooks/useCapabilities.js', () => ({
  useCapabilities: () => ({
    webgl: false,
    decompression: false,
    worker: false,
  }),
}));

async function renderAt(path) {
  window.history.replaceState(null, '', path);
  vi.resetModules();
  const { default: RouteRoot } = await import('../RouteRoot.jsx');
  return render(<RouteRoot />);
}

beforeEach(() => {
  for (const spy of Object.values(mocks)) spy.mockClear();
  vi.doMock('@tanstack/react-query', async (importOriginal) => {
    mocks.queryImported();
    return importOriginal();
  });
  vi.doMock('@capacitor/local-notifications', async (importOriginal) => {
    mocks.notificationsImported();
    return importOriginal();
  });
  vi.doMock('@capgo/capacitor-bluetooth-low-energy', async (importOriginal) => {
    mocks.bluetoothImported();
    return importOriginal();
  });
  globalThis.fetch = vi.fn(() => new Promise(() => {}));
});

afterEach(() => {
  vi.doUnmock('@tanstack/react-query');
  vi.doUnmock('@capacitor/local-notifications');
  vi.doUnmock('@capgo/capacitor-bluetooth-low-energy');
});

function expectNoDashboardBootstrap() {
  expect(mocks.queryImported).not.toHaveBeenCalled();
  expect(mocks.notificationsImported).not.toHaveBeenCalled();
  expect(mocks.bluetoothImported).not.toHaveBeenCalled();
}

describe('RouteRoot keeps the dashboard bootstrap off the tools', () => {
  it('renders /squat with no react-query, shim or notifications plugin', async () => {
    await renderAt('/squat');
    expect(
      await screen.findByRole(
        'heading',
        { level: 1, name: 'High-bar back squat' },
        { timeout: 5000 }
      )
    ).toBeInTheDocument();
    expectNoDashboardBootstrap();
  });

  it('renders /row with no react-query, shim or notifications plugin', async () => {
    await renderAt('/row');
    expect(
      await screen.findByRole(
        'heading',
        { level: 1, name: 'Rowing stroke' },
        { timeout: 5000 }
      )
    ).toBeInTheDocument();
    expectNoDashboardBootstrap();
  });

  it('the control: the dashboard does load react-query', async () => {
    vi.doMock('../supabaseClient.js', () => ({ supabase: { auth: {} } }));
    try {
      window.history.replaceState(null, '', '/');
      vi.resetModules();
      // Importing AuthGate is enough: the wrapper imports react-query.
      await import('../AuthGate.jsx');
      expect(mocks.queryImported).toHaveBeenCalled();
    } finally {
      vi.doUnmock('../supabaseClient.js');
    }
  });
});
