import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { cwd } from 'node:process';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const invokeMock = vi.fn();
vi.mock('../../supabaseClient.js', () => ({
  supabase: { functions: { invoke: (...args) => invokeMock(...args) } },
}));
vi.mock('../../utils/sentry.js', () => ({ captureError: vi.fn() }));

import { useConcept2Connect } from '../useConcept2Connect.js';

let client;
let realLocation;
let fetchSpy;
function wrapper({ children }) {
  return React.createElement(QueryClientProvider, { client }, children);
}

beforeEach(() => {
  invokeMock.mockReset();
  client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  realLocation = window.location;
  Object.defineProperty(window, 'location', {
    configurable: true,
    writable: true,
    value: { href: 'http://localhost/', pathname: '/', search: '', hash: '' },
  });
  fetchSpy = vi.fn();
  vi.stubGlobal('fetch', fetchSpy);
});

afterEach(() => {
  Object.defineProperty(window, 'location', {
    configurable: true,
    writable: true,
    value: realLocation,
  });
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('useConcept2Connect — start (AC1, AC14)', () => {
  it('sends the chosen weight class and navigates to the authorize URL', async () => {
    invokeMock.mockResolvedValue({
      data: { ok: true, authorize_url: 'https://example.test/oauth/authorize' },
      error: null,
    });
    const { result } = renderHook(() => useConcept2Connect(), { wrapper });
    act(() => result.current.start.mutate('L'));
    await waitFor(() => expect(result.current.start.isSuccess).toBe(true));
    expect(invokeMock).toHaveBeenCalledWith('concept2-connect', {
      body: { action: 'start', weight_class: 'L' },
    });
    expect(window.location.href).toBe('https://example.test/oauth/authorize');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('refuses to start without a weight class, calling nothing', async () => {
    const { result } = renderHook(() => useConcept2Connect(), { wrapper });
    act(() => result.current.start.mutate(null));
    await waitFor(() => expect(result.current.start.isError).toBe(true));
    expect(invokeMock).not.toHaveBeenCalled();
    expect(window.location.href).toBe('http://localhost/');
  });

  it('does not navigate when the function returns no URL', async () => {
    invokeMock.mockResolvedValue({ data: { ok: true }, error: null });
    const { result } = renderHook(() => useConcept2Connect(), { wrapper });
    act(() => result.current.start.mutate('H'));
    await waitFor(() => expect(result.current.start.isError).toBe(true));
    expect(window.location.href).toBe('http://localhost/');
  });
});

describe('useConcept2Connect — disconnect (AC13)', () => {
  it('confirms, then refetches the connection', async () => {
    invokeMock.mockResolvedValue({
      data: { ok: true, disconnected: true },
      error: null,
    });
    const spy = vi.spyOn(client, 'invalidateQueries');
    const { result } = renderHook(() => useConcept2Connect(), { wrapper });
    act(() => result.current.disconnect.mutate());
    await waitFor(() => expect(result.current.disconnect.isSuccess).toBe(true));
    expect(invokeMock).toHaveBeenCalledWith('concept2-connect', {
      body: { action: 'disconnect', confirm: true },
    });
    expect(spy).toHaveBeenCalledWith({ queryKey: ['concept2', 'connection'] });
  });

  it('is an error when the function fails', async () => {
    invokeMock.mockResolvedValue({ data: null, error: new Error('502') });
    const { result } = renderHook(() => useConcept2Connect(), { wrapper });
    act(() => result.current.disconnect.mutate());
    await waitFor(() => expect(result.current.disconnect.isError).toBe(true));
  });
});

// The browser never calls Concept2 (AC11): no Concept2 host anywhere under
// src/, so the CSP needs none.
describe('the browser bundle never references Concept2 directly', () => {
  const SRC = resolve(cwd(), 'src');
  const walk = (dir) =>
    readdirSync(dir).flatMap((entry) => {
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) return walk(full);
      return /\.(js|jsx)$/.test(entry) ? [full] : [];
    });
  // Built by concatenation so this guard does not itself carry the needle.
  const NEEDLES = ['concept2' + '.com', 'VITE_' + 'CONCEPT2_CLIENT'];

  it('has no Concept2 host literal and no Concept2 client env var in src/', () => {
    const offenders = walk(SRC).filter((file) => {
      const text = readFileSync(file, 'utf8').toLowerCase();
      return NEEDLES.some((needle) => text.includes(needle.toLowerCase()));
    });
    expect(offenders).toEqual([]);
  });
});
