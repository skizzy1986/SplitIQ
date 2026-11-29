// With the react-query client gone from main.jsx (#467), nothing sits above
// AuthGate in production: it must supply its own client or useInitialDataReady
// throws. Like rootsWithoutShim.test.jsx, this renders by RTL's real entry so
// no provider is added from outside.
import { render, screen, cleanup } from '@testing-library/react/dist/index.js';
import AuthGate from '../AuthGate.jsx';

vi.mock('../supabaseClient.js', () => ({
  supabase: {
    auth: {
      getSession: () => Promise.resolve({ data: { session: null } }),
      onAuthStateChange: () => ({
        data: { subscription: { unsubscribe: () => {} } },
      }),
    },
  },
}));
vi.mock('../utils/sentry.js', () => ({ captureError: vi.fn() }));
vi.mock('../hooks/useIsMobile.js', () => ({ useIsMobile: () => false }));
vi.mock('../hooks/useSplashGate.js', () => ({ useSplashGate: () => false }));

afterEach(cleanup);

it('reaches the login card with no QueryClientProvider above it, using the real useInitialDataReady', async () => {
  window.localStorage.clear();
  window.history.replaceState(null, '', '/');
  render(<AuthGate />);
  expect(await screen.findByText('Sign in to continue')).toBeInTheDocument();
});
