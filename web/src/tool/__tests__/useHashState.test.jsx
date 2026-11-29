import { act, renderHook } from '@testing-library/react';
import { useHashState } from '../hooks/useHashState.js';
import { createHashGrammar } from '../utils/hashGrammar.js';

// The shell's hook, on a made-up grammar with an extra key and `show`. The
// squat's binding (useSquatHashState) is pinned by hooks.test.jsx, unedited.
const GRAMMAR = createHashGrammar({
  path: '/rowish',
  guidePanes: ['phases'],
  tabs: ['force'],
  layers: {
    ids: ['muscles', 'skin'],
    hashKey: 'show',
    defaults: { muscles: false, skin: true },
  },
  extras: [{ key: 'spm', parse: (s) => (/^\d{2}$/.test(s) ? +s : null) }],
});

const setHash = (hash) => {
  window.history.replaceState(null, '', `/rowish${hash}`);
};

describe('useHashState', () => {
  afterEach(() => {
    setHash('');
    vi.restoreAllMocks();
  });

  it('reads the grammar’s state from the address bar at mount', () => {
    setHash('#spm=24&show=muscles,skin');
    const { result } = renderHook(() => useHashState(GRAMMAR));
    const [state, , arrival] = result.current;
    expect(state.spm).toBe(24);
    expect(state.show).toEqual(['muscles', 'skin']);
    expect(arrival).toBe(0);
  });

  it('writes through the grammar with replaceState, never pushState', () => {
    const push = vi.spyOn(window.history, 'pushState');
    const replace = vi.spyOn(window.history, 'replaceState');
    const { result } = renderHook(() => useHashState(GRAMMAR));
    act(() => result.current[1]({ spm: 30, show: ['muscles', 'skin'] }));
    expect(window.location.hash).toBe('#spm=30&show=muscles,skin');
    expect(replace).toHaveBeenCalledTimes(1);
    expect(push).not.toHaveBeenCalled();
    expect(result.current[0].spm).toBe(30);
  });

  it('keeps the same state and writes nothing for a no-op patch', () => {
    setHash('#spm=24');
    const { result } = renderHook(() => useHashState(GRAMMAR));
    const before = result.current[0];
    const replace = vi.spyOn(window.history, 'replaceState');
    act(() => result.current[1]({ spm: 24 }));
    expect(result.current[0]).toBe(before);
    expect(replace).not.toHaveBeenCalled();
  });

  it('counts arrivals on hashchange only, and re-reads the link', () => {
    const { result } = renderHook(() => useHashState(GRAMMAR));
    act(() => result.current[1]({ spm: 20 }));
    expect(result.current[2]).toBe(0);
    act(() => {
      setHash('#spm=26');
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });
    expect(result.current[2]).toBe(1);
    expect(result.current[0].spm).toBe(26);
  });
});
