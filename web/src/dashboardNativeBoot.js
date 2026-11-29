// The Android app's boot work, run as a side effect of importing this module.
// Only the dashboard needs it (the native app always lands on AuthGate), so it
// is imported from AuthGate.jsx and not from main.jsx: /squat and /row no
// longer download the Bluetooth shim or the notifications plugin (#467).
//
// ORDER IS LOAD-BEARING. AuthGate.jsx imports this file FIRST. ES modules
// evaluate their imports in order, so this finishes before any other module
// AuthGate reaches (the PM5 code reads navigator.bluetooth) is evaluated, and
// so before Gate renders. A call placed in AuthGate's own body would run after
// every import had evaluated. dashboardNativeBoot.test.js pins the order.
import { Capacitor } from '@capacitor/core';
import { createNotificationChannels } from './utils/notifications.js';
import { installNativeBluetooth } from './utils/nativeBluetooth.js';

if (Capacitor.isNativePlatform()) {
  installNativeBluetooth();
  createNotificationChannels();
}
