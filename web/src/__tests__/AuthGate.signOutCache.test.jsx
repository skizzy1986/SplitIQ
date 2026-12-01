import { useContext, useLayoutEffect } from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { SessionOwnerContext } from '../hooks/useSessionOwner.js';
import { DRAFT_KEY } from '../utils/strengthDraft.js';

// #900: a SIGNED_OUT that lands between a commit and that commit's passive
// effects. The sign-out clears the cache, then React flushes the pending
// useQuery effects, which rebuild the queries and start fetches with the
// signed-out client. These tests force that ordering: the event fires in a
// microtask queued from the commit's layout phase.
const mocks = vi.hoisted(() => ({
  session: null,
  authCb: null,
  owner: null,
  calls: [],
  pending: [],
  hold: false,
  armed: false,
  atSignOut: undefined,
  client: null,
}));

// Every query function goes through here, so the tests can see which ones ran
// while signed out and can hold their responses back.
function respond(key, value) {
  mocks.calls.push({ key, owner: mocks.owner });
  return new Promise((resolve) => {
    if (mocks.hold) mocks.pending.push(() => resolve(value));
    else setTimeout(() => resolve(value), 0);
  });
}

vi.mock('../supabaseClient.js', () => ({
  supabase: {
    auth: {
      getSession: () => mocks.session,
      onAuthStateChange: (cb) => {
        mocks.authCb = cb;
        return { data: { subscription: { unsubscribe: vi.fn() } } };
      },
    },
    from: (table) => ({
      select: () => ({
        maybeSingle: () => respond(table, { data: null, error: null }),
      }),
    }),
  },
}));
vi.mock('../hooks/useIsMobile.js', () => ({ useIsMobile: () => false }));
vi.mock('../hooks/useSplashGate.js', () => ({ useSplashGate: () => false }));
vi.mock('../hooks/useInitialDataReady.js', () => ({
  useInitialDataReady: () => true,
}));
vi.mock('../hooks/usePWAInstall.js', () => ({
  usePWAInstall: () => ({ canInstall: false }),
}));
vi.mock('../utils/sentry.js', () => ({ captureError: vi.fn() }));

const cacheShape = (client) =>
  client
    .getQueryCache()
    .getAll()
    .map((q) => `${JSON.stringify(q.queryKey)}:obs${q.getObserversCount()}`)
    .sort();

vi.mock('../App.jsx', () => ({
  default: function PrivateProbe() {
    const owner = useContext(SessionOwnerContext);
    const client = useQueryClient();
    // Unscoped on purpose, like the account test's probe.
    const { data } = useQuery({
      queryKey: ['private-test'],
      queryFn: () => respond('private-test', `record-${owner}`),
      staleTime: Infinity,
    });
    // Layout effects run after the commit and before its passive effects,
    // where useQuery subscribes. A microtask queued here runs before them.
    useLayoutEffect(() => {
      if (!mocks.armed) return;
      mocks.armed = false;
      Promise.resolve().then(() => {
        mocks.atSignOut = cacheShape(client);
        mocks.owner = null;
        mocks.authCb('SIGNED_OUT', null);
      });
    }, [client]);
    return (
      <div data-testid="private-probe">
        {owner}:{data ?? 'pending'}
      </div>
    );
  },
}));
import AuthGate from '../AuthGate.jsx';

const session = (id) => ({ user: { id } });
const macrotask = () => new Promise((resolve) => setTimeout(resolve, 0));
const signedOutCalls = () => mocks.calls.filter((c) => c.owner === null);

function fire(event, next) {
  mocks.owner = next?.user?.id ?? null;
  act(() => mocks.authCb(event, next));
}

function mount() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  mocks.client = client;
  render(
    <QueryClientProvider client={client}>
      <AuthGate />
    </QueryClientProvider>
  );
  return client;
}

// Signs A in and out once so the lazy TrainingPathPrompt chunk has resolved:
// the next sign-in then builds ['private-test'] and ['trainingSettings'] in
// the same commit.
async function signedInOnceThenOut() {
  mocks.owner = 'A';
  mocks.session = Promise.resolve({ data: { session: session('A') } });
  const client = mount();
  await waitFor(() =>
    expect(screen.getByTestId('private-probe')).toHaveTextContent('A:record-A')
  );
  await waitFor(() =>
    expect(client.getQueryState(['trainingSettings'])?.status).toBe('success')
  );
  fire('SIGNED_OUT', null);
  return client;
}

// Signs A back in with the sign-out armed for that commit's layout phase. The
// act environment is off so React schedules the commit and its passive effects
// as it does in the browser instead of flushing them together.
async function signOutInTheWindow(client) {
  const actEnv = globalThis.IS_REACT_ACT_ENVIRONMENT;
  globalThis.IS_REACT_ACT_ENVIRONMENT = false;
  try {
    mocks.hold = true;
    mocks.armed = true;
    mocks.owner = 'A';
    mocks.authCb('SIGNED_IN', session('A'));
    await waitFor(() => expect(mocks.atSignOut).toBeDefined());
    await waitFor(() =>
      expect(screen.queryByTestId('private-probe')).toBeNull()
    );
    await macrotask();
  } finally {
    globalThis.IS_REACT_ACT_ENVIRONMENT = actEnv;
  }
  return client;
}

beforeEach(() => {
  localStorage.clear();
  Object.assign(mocks, {
    authCb: null,
    owner: null,
    calls: [],
    pending: [],
    hold: false,
    armed: false,
    atSignOut: undefined,
  });
});

it('empties the cache when sign-out lands before the last commit subscribed its queries', async () => {
  const client = await signOutInTheWindow(await signedInOnceThenOut());
  // Precondition: the race was hit. Both queries were built and unobserved.
  expect(mocks.atSignOut).toEqual([
    '["private-test"]:obs0',
    '["trainingSettings"]:obs0',
  ]);
  expect(screen.queryByTestId('private-probe')).toBeNull();
  expect(cacheShape(client)).toEqual([]);
});

it('leaves no fetch running and nothing lands after that sign-out', async () => {
  const client = await signOutInTheWindow(await signedInOnceThenOut());
  expect(mocks.atSignOut).toHaveLength(2);
  expect(client.isFetching()).toBe(0);
  const settled = signedOutCalls().length;
  // Let any request React started during sign-out answer.
  act(() => mocks.pending.splice(0).forEach((release) => release()));
  await macrotask();
  await macrotask();
  expect(signedOutCalls()).toHaveLength(settled);
  expect(client.getQueryCache().getAll()).toEqual([]);
});

it("shows the next account's data when it signs in straight after that sign-out", async () => {
  const client = await signOutInTheWindow(await signedInOnceThenOut());
  expect(mocks.atSignOut).toHaveLength(2);
  act(() => mocks.pending.splice(0).forEach((release) => release()));
  mocks.hold = false;
  fire('SIGNED_IN', session('B'));
  await waitFor(() =>
    expect(screen.getByTestId('private-probe')).toHaveTextContent('B:record-B')
  );
  expect(client.getQueryData(['private-test'])).toBe('record-B');
});

it('still clears the cache and quarantines the draft on a settled sign-out', async () => {
  mocks.owner = 'A';
  mocks.session = Promise.resolve({ data: { session: session('A') } });
  const client = mount();
  await waitFor(() =>
    expect(screen.getByTestId('private-probe')).toHaveTextContent('A:record-A')
  );
  localStorage.setItem(DRAFT_KEY, 'draft A');
  fire('SIGNED_OUT', null);
  await macrotask();
  expect(screen.queryByTestId('private-probe')).toBeNull();
  expect(client.getQueryCache().getAll()).toEqual([]);
  expect(localStorage.getItem(DRAFT_KEY)).toBeNull();
});

it('never clears on a same-account token refresh', async () => {
  localStorage.setItem('splitiq.data-owner', 'A');
  mocks.owner = 'A';
  mocks.session = Promise.resolve({ data: { session: session('A') } });
  const client = mount();
  await waitFor(() =>
    expect(screen.getByTestId('private-probe')).toHaveTextContent('A:record-A')
  );
  const clear = vi.spyOn(client, 'clear');
  fire('TOKEN_REFRESHED', session('A'));
  await macrotask();
  expect(clear).not.toHaveBeenCalled();
  expect(client.getQueryData(['private-test'])).toBe('record-A');
  expect(screen.getByTestId('private-probe')).toHaveTextContent('A:record-A');
});

// The effect must not stand in for the synchronous clear in acceptSession:
// the cache is empty as the event arrives, while the signed-in tree is still
// on screen and before any effect has run.
it('empties the cache as the sign-out event arrives, before the re-render', async () => {
  mocks.owner = 'A';
  mocks.session = Promise.resolve({ data: { session: session('A') } });
  const client = mount();
  await waitFor(() =>
    expect(screen.getByTestId('private-probe')).toHaveTextContent('A:record-A')
  );
  mocks.owner = null;
  act(() => {
    mocks.authCb('SIGNED_OUT', null);
    expect(screen.getByTestId('private-probe')).toHaveTextContent('A:record-A');
    expect(client.getQueryCache().getAll()).toEqual([]);
  });
});

// The extra clear runs once, when the signed-out tree commits. It must never
// reach the next account, even when that account signs in in the same task.
it("keeps the next account's cache when it signs in straight after a sign-out commits", async () => {
  mocks.owner = 'A';
  mocks.session = Promise.resolve({ data: { session: session('A') } });
  const client = mount();
  await waitFor(() =>
    expect(screen.getByTestId('private-probe')).toHaveTextContent('A:record-A')
  );
  fire('SIGNED_OUT', null);
  expect(screen.queryByTestId('private-probe')).toBeNull();
  fire('SIGNED_IN', session('B'));
  await waitFor(() =>
    expect(screen.getByTestId('private-probe')).toHaveTextContent('B:record-B')
  );
  await macrotask();
  await macrotask();
  expect(client.getQueryData(['private-test'])).toBe('record-B');
  expect(screen.getByTestId('private-probe')).toHaveTextContent('B:record-B');
});
