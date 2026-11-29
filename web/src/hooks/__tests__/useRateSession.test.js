import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React from 'react';

const rateMock = vi.fn();
vi.mock('../../utils/rateMySession.js', () => ({
  rateMySession: (...a) => rateMock(...a),
}));

import { useRateSession } from '../useRateSession.js';

function setup() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const spy = vi.spyOn(client, 'invalidateQueries');
  const wrapper = ({ children }) =>
    React.createElement(QueryClientProvider, { client }, children);
  const hook = renderHook(() => useRateSession(), { wrapper });
  return { client, spy, ...hook };
}

beforeEach(() => rateMock.mockReset());

describe('useRateSession (#819 S6)', () => {
  it('passes the id, rating and heart rate to the writer', async () => {
    rateMock.mockResolvedValue({ ok: true });
    const { result } = setup();
    await act(() =>
      result.current.mutateAsync({ id: 4, rpe: 6, avgHr: '140' })
    );
    expect(rateMock).toHaveBeenCalledWith(4, 6, { avgHr: '140' });
  });

  it('refreshes every session query after a saved rating', async () => {
    rateMock.mockResolvedValue({ ok: true });
    const { result, spy } = setup();
    await act(() => result.current.mutateAsync({ id: 4, rpe: 6 }));
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(3));
    expect(spy).toHaveBeenCalledWith({ queryKey: ['sessions'] });
    expect(spy).toHaveBeenCalledWith({ queryKey: ['erg-sessions'] });
    expect(spy).toHaveBeenCalledWith({ queryKey: ['tss-history'] });
  });

  it.each(['gone', 'error', 'invalid'])(
    'refreshes nothing when the rating was not saved (%s)',
    async (cause) => {
      rateMock.mockResolvedValue({ ok: false, cause });
      const { result, spy } = setup();
      const out = await act(() =>
        result.current.mutateAsync({ id: 4, rpe: 6 })
      );
      expect(out).toEqual({ ok: false, cause });
      expect(spy).not.toHaveBeenCalled();
    }
  );

  it('uses a mutation key that carries no value', async () => {
    rateMock.mockResolvedValue({ ok: true });
    const { result, client } = setup();
    await act(() =>
      result.current.mutateAsync({ id: 987, rpe: 9, avgHr: '177' })
    );
    const keys = client
      .getMutationCache()
      .getAll()
      .map((m) => m.options.mutationKey);
    expect(keys).toEqual([['rateSession']]);
    expect(JSON.stringify(keys)).not.toMatch(/987|177|9/);
  });
});
