// The Android app's boot work, run as a side effect of importing this module.
// Only the dashboard needs it (the native app always lands on AuthGate), so it
// is imported from AuthGate.jsx and not from main.jsx: /squat and /row no
// longer download the Bluetooth shim or the notifications plugin (#467).
//
// ORDER IS LOAD-BEARING. AuthGate.jsx imports this file first among its source
// imports. ES modules evaluate those in order, so this runs before
// supabaseClient creates its client, before AuthGate's own body, and before
// Gate renders. PM5 code (which reads navigator.bluetooth) lives in lazy
// chunks and cannot run first. In the bundled AuthGate chunk some library
// definitions may appear earlier; that does not change the order that
// matters. A call placed in AuthGate's own body would run after every import
// had evaluated. dashboardNativeBoot.test.jsx pins the source order.
import { Capacitor } from '@capacitor/core';
import { createNotificationChannels } from './utils/notifications.js';
import { installNativeBluetooth } from './utils/nativeBluetooth.js';

if (Capacitor.isNativePlatform()) {
  installNativeBluetooth();
  createNotificationChannels();
}
