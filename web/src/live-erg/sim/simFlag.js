import { safeStorage } from '../../utils/themePreference.js';

// The Labs switch for the simulated PM5 (#909). Off unless turned on; always
// available under `vite dev`. Its own key, so liveErgFlag.js is untouched.
export const SIM_FLAG_KEY = 'splitiq.simPM5';

function storageOf(storage) {
  if (storage !== undefined) return storage;
  return typeof window === 'undefined' ? null : safeStorage(window);
}

export function readSimFlag(storage) {
  try {
    return storageOf(storage)?.getItem(SIM_FLAG_KEY) === 'on';
  } catch {
    return false;
  }
}

export function writeSimFlag(on, storage) {
  try {
    const s = storageOf(storage);
    if (!s) return false;
    if (on) s.setItem(SIM_FLAG_KEY, 'on');
    else s.removeItem(SIM_FLAG_KEY);
    return true;
  } catch {
    return false;
  }
}

export function simAvailable(storage, dev = import.meta.env.DEV) {
  return !!dev || readSimFlag(storage);
}
