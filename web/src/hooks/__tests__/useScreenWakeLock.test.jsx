import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, act } from '@testing-library/react';
import { useScreenWakeLock } from '../useScreenWakeLock.js';

function Harness({ active }) {
  useScreenWakeLock(active);
  return null;
}

describe('useScreenWakeLock', () => {
  let originalWakeLock;
  let release;
  let request;

  beforeEach(() => {
    originalWakeLock = navigator.wakeLock;
    release = vi.fn().mockResolvedValue(undefined);
    request = vi.fn().mockResolvedValue({ release });
    Object.defineProperty(navigator, 'wakeLock', {
      configurable: true,
      value: { request },
    });
  });

  afterEach(() => {
    Object.defineProperty(navigator, 'wakeLock', {
      configurable: true,
      value: originalWakeLock,
    });
  });

  it('requests wake lock while active and releases on deactivate or unmount', async () => {
    const { rerender, unmount } = render(<Harness active={true} />);
    await act(async () => {});
    expect(request).toHaveBeenCalledWith('screen');

    rerender(<Harness active={false} />);
    await act(async () => {});
    expect(release).toHaveBeenCalledTimes(1);

    rerender(<Harness active={true} />);
    await act(async () => {});
    expect(request).toHaveBeenCalledTimes(2);
    unmount();
    expect(release).toHaveBeenCalledTimes(2);
  });

  it('is a clean no-op when wakeLock is missing or rejected', async () => {
    Object.defineProperty(navigator, 'wakeLock', {
      configurable: true,
      value: undefined,
    });
    expect(() => render(<Harness active={true} />)).not.toThrow();

    Object.defineProperty(navigator, 'wakeLock', {
      configurable: true,
      value: { request: vi.fn().mockRejectedValue(new Error('denied')) },
    });
    render(<Harness active={true} />);
    await act(async () => {});
  });
});
