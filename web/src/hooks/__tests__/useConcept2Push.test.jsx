import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const invokeMock = vi.fn();
vi.mock('../../supabaseClient.js', () => ({
  supabase: { functions: { invoke: (...args) => invokeMock(...args) } },
}));
vi.mock('../../utils/sentry.js', () => ({ captureError: vi.fn() }));

import { useConcept2Push } from '../useConcept2Push.js';

let client;
function wrapper({ children }) {
  return React.createElement(QueryClientProvider, { client }, children);
}

beforeEach(() => {
  invokeMock.mockReset();
  // The app default retries mutations; the hook must override it.
  client = new QueryClient({
    defaultOptions: { mutations: { retry: 3, retryDelay: 0 } },
  });
});

describe('useConcept2Push (AC9)', () => {
  it('sends the session id and the device time zone, with an abort signal', async () => {
    invokeMock.mockResolvedValue({
      data: {
        status: 'sent',
        result_id: 42,
        duplicate: false,
        already_sent: false,
      },
      error: null,
    });
    const { result } = renderHook(() => useConcept2Push(), { wrapper });
    act(() => result.current.mutate(7));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(invokeMock).toHaveBeenCalledTimes(1);
    const [name, opts] = invokeMock.mock.calls[0];
    expect(name).toBe('concept2-push');
    expect(opts.body).toEqual({
      session_id: 7,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    });
    expect(opts.signal).toBeInstanceOf(globalThis.AbortSignal);
    expect(result.current.data.status).toBe('sent');
  });

  it('never retries a failed send on its own', async () => {
    invokeMock.mockResolvedValue({ data: null, error: new Error('offline') });
    const { result } = renderHook(() => useConcept2Push(), { wrapper });
    act(() => result.current.mutate(7));
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(invokeMock).toHaveBeenCalledTimes(1);
  });

  it('throws on a status outside the contract', async () => {
    invokeMock.mockResolvedValue({ data: { status: 'ok' }, error: null });
    const { result } = renderHook(() => useConcept2Push(), { wrapper });
    act(() => result.current.mutate(7));
    await waitFor(() => expect(result.current.isError).toBe(true));
  });

  it('is pending while the request is out, and refetches pushes and connection after', async () => {
    let resolve;
    invokeMock.mockReturnValue(
      new Promise((r) => {
        resolve = r;
      })
    );
    const spy = vi.spyOn(client, 'invalidateQueries');
    const { result } = renderHook(() => useConcept2Push(), { wrapper });
    act(() => result.current.mutate(7));
    await waitFor(() => expect(result.current.isPending).toBe(true));
    await act(async () =>
      resolve({
        data: { status: 'failed', reason: 'timeout', retryable: true },
        error: null,
      })
    );
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(spy).toHaveBeenCalledWith({ queryKey: ['concept2', 'pushes'] });
    expect(spy).toHaveBeenCalledWith({ queryKey: ['concept2', 'connection'] });
  });
});
