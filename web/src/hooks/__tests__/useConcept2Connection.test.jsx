import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SessionOwnerContext } from '../useSessionOwner.js';

// One chainable fake per call to from(): records the calls, resolves to the
// result the test set.
const calls = [];
let result;
function builder(table) {
  const rec = { table, ops: [] };
  calls.push(rec);
  const b = {};
  for (const op of ['select', 'eq', 'update', 'abortSignal']) {
    b[op] = (...args) => {
      rec.ops.push([op, ...args]);
      return b;
    };
  }
  b.maybeSingle = () => {
    rec.ops.push(['maybeSingle']);
    return Promise.resolve(result);
  };
  b.then = (ok, bad) => Promise.resolve(result).then(ok, bad);
  return b;
}
vi.mock('../../supabaseClient.js', () => ({
  supabase: { from: (t) => builder(t) },
}));
vi.mock('../../utils/sentry.js', () => ({ captureError: vi.fn() }));

import { useConcept2Connection } from '../useConcept2Connection.js';
import { useConcept2Pushes } from '../useConcept2Pushes.js';
import { useConcept2WeightClass } from '../useConcept2WeightClass.js';

const USER = 'user-a';
let client;
function wrapper({ children }) {
  return React.createElement(
    QueryClientProvider,
    { client },
    React.createElement(SessionOwnerContext.Provider, { value: USER }, children)
  );
}

beforeEach(() => {
  calls.length = 0;
  result = { data: null, error: null };
  client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
});

describe('useConcept2Connection (AC1, AC12)', () => {
  it('reads the signed-in user own row, never a token column', async () => {
    result = {
      data: {
        user_id: USER,
        weight_class: 'H',
        connected_at: '2026-12-20T10:00:00Z',
        needs_reconnect: false,
      },
      error: null,
    };
    const { result: hook } = renderHook(() => useConcept2Connection(), {
      wrapper,
    });
    await waitFor(() => expect(hook.current.isSuccess).toBe(true));
    expect(hook.current.isConnected).toBe(true);
    expect(hook.current.needsReconnect).toBe(false);
    const [rec] = calls;
    expect(rec.table).toBe('concept2_connections');
    const select = rec.ops.find(([op]) => op === 'select')[1];
    expect(select).toBe('user_id, weight_class, connected_at, needs_reconnect');
    expect(select).not.toMatch(/token/);
    expect(rec.ops).toContainEqual(['eq', 'user_id', USER]);
  });

  it('no row is not connected', async () => {
    const { result: hook } = renderHook(() => useConcept2Connection(), {
      wrapper,
    });
    await waitFor(() => expect(hook.current.isSuccess).toBe(true));
    expect(hook.current.isConnected).toBe(false);
  });

  it('runs no query when disabled (the flag is off)', () => {
    renderHook(() => useConcept2Connection({ enabled: false }), { wrapper });
    expect(calls).toHaveLength(0);
  });
});

describe('useConcept2Pushes (AC2, AC12)', () => {
  it('returns the user push rows keyed by session id', async () => {
    result = {
      data: [
        { session_id: 7, status: 'sent' },
        { session_id: 9, status: 'failed' },
      ],
      error: null,
    };
    const { result: hook } = renderHook(() => useConcept2Pushes(), {
      wrapper,
    });
    await waitFor(() => expect(hook.current.isSuccess).toBe(true));
    expect(hook.current.pushes.get(7).status).toBe('sent');
    expect(hook.current.pushes.get(9).status).toBe('failed');
    expect(calls[0].table).toBe('concept2_pushes');
    expect(calls[0].ops).toContainEqual(['eq', 'user_id', USER]);
  });

  it('is an empty map when disabled', () => {
    const { result: hook } = renderHook(
      () => useConcept2Pushes({ enabled: false }),
      { wrapper }
    );
    expect(hook.current.pushes.size).toBe(0);
    expect(calls).toHaveLength(0);
  });
});

describe('useConcept2WeightClass (AC14)', () => {
  it('updates only weight_class and updated_at on the user own row', async () => {
    result = { data: [{ weight_class: 'L' }], error: null };
    const { result: hook } = renderHook(() => useConcept2WeightClass(), {
      wrapper,
    });
    act(() => hook.current.mutate('L'));
    await waitFor(() => expect(hook.current.isSuccess).toBe(true));
    const rec = calls[0];
    expect(rec.table).toBe('concept2_connections');
    const update = rec.ops.find(([op]) => op === 'update')[1];
    expect(Object.keys(update).sort()).toEqual(['updated_at', 'weight_class']);
    expect(update.weight_class).toBe('L');
    expect(rec.ops).toContainEqual(['eq', 'user_id', USER]);
  });

  it('refuses a value that is not H or L, writing nothing', async () => {
    const { result: hook } = renderHook(() => useConcept2WeightClass(), {
      wrapper,
    });
    act(() => hook.current.mutate('X'));
    await waitFor(() => expect(hook.current.isError).toBe(true));
    expect(calls).toHaveLength(0);
  });

  it('is an error when no row was updated', async () => {
    result = { data: [], error: null };
    const { result: hook } = renderHook(() => useConcept2WeightClass(), {
      wrapper,
    });
    act(() => hook.current.mutate('H'));
    await waitFor(() => expect(hook.current.isError).toBe(true));
  });
});
