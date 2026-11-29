import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// What this pins (#467): the Android app's shim and notification channel are
// installed by dashboardNativeBoot.js, which AuthGate imports FIRST. ES modules
// evaluate imports in order, so the install finishes before any other module
// AuthGate reaches is evaluated, and so before the PM5 code (which reads
// navigator.bluetooth) can run. Each test re-imports with fresh modules, and
// the mocks record the order in which module factories and calls happen.
const mocks = vi.hoisted(() => ({ native: false, log: [] }));

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => mocks.native },
}));
vi.mock('../utils/nativeBluetooth.js', () => ({
  installNativeBluetooth: () => mocks.log.push('install-shim'),
}));
vi.mock('../utils/notifications.js', () => ({
  createNotificationChannels: () => mocks.log.push('create-channels'),
}));
vi.mock('../utils/sentry.js', () => ({ captureError: vi.fn() }));

beforeEach(() => {
  mocks.log.length = 0;
  vi.resetModules();
});

describe('dashboardNativeBoot', () => {
  it('on the native app installs the shim, then creates the channels', async () => {
    mocks.native = true;
    await import('../dashboardNativeBoot.js');
    expect(mocks.log).toEqual(['install-shim', 'create-channels']);
  });

  it('on the web does neither', async () => {
    mocks.native = false;
    await import('../dashboardNativeBoot.js');
    expect(mocks.log).toEqual([]);
  });
});

describe('AuthGate evaluates the boot module before its other imports', () => {
  afterEach(() => {
    vi.doUnmock('../supabaseClient.js');
    vi.doUnmock('../utils/privateSessionState.js');
  });

  it('runs the shim install before supabaseClient and the rest of the graph', async () => {
    mocks.native = true;
    vi.doMock('../supabaseClient.js', () => {
      mocks.log.push('eval:supabaseClient');
      return { supabase: { auth: {} } };
    });
    vi.doMock('../utils/privateSessionState.js', async (importOriginal) => {
      mocks.log.push('eval:privateSessionState');
      return importOriginal();
    });
    await import('../AuthGate.jsx');
    const at = (entry) => mocks.log.indexOf(entry);
    expect(at('install-shim')).toBe(0);
    expect(at('create-channels')).toBe(1);
    expect(at('install-shim')).toBeLessThan(at('eval:supabaseClient'));
    expect(at('install-shim')).toBeLessThan(at('eval:privateSessionState'));
  });
});
