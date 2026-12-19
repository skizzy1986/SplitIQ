import { useEffect } from 'react';

export function useScreenWakeLock(active) {
  useEffect(() => {
    if (
      !active ||
      typeof navigator === 'undefined' ||
      !navigator.wakeLock?.request
    ) {
      return undefined;
    }
    let dead = false;
    let lock = null;
    const release = () => {
      const s = lock;
      lock = null;
      s?.release?.().catch(() => {});
    };
    const acquire = () => {
      if (dead || (typeof document !== 'undefined' && document.hidden)) return;
      navigator.wakeLock
        .request('screen')
        .then((s) => {
          if (dead) s?.release?.().catch(() => {});
          else lock = s;
        })
        .catch(() => {});
    };
    acquire();
    const onVis = () => (document.hidden ? release() : acquire());
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVis);
    }
    return () => {
      dead = true;
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVis);
      }
      release();
    };
  }, [active]);
}
